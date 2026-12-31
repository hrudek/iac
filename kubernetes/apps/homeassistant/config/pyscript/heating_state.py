"""Bring the heating areas back after an HA restart, and pause them while Vaillant heating is off.

`data` is what each area should do when nothing pauses it. It is written on every change,
because HA itself saves states only every 15 minutes and, wrongly for Versatile Thermostat,
right after a start. An area is followed only while it is in `settled`; otherwise it is
first brought to its saved state. Rules, install and test: docs/runbooks/homeassistant.md
"""

import time
from datetime import datetime

from homeassistant.core import Context
from homeassistant.helpers.storage import Store
from homeassistant.helpers.target import TargetSelection, async_extract_referenced_entity_ids

AREAS = {
    "climate.living_area_heating": ("Wohnbereich", "schedule.living_area_comfort"),
    "climate.sleeping_area_heating": ("Schlafbereich", "schedule.sleeping_area_comfort"),
    "climate.office_heating": ("Büro", "schedule.office_comfort"),
    "climate.bathroom_heating": ("Badezimmer", "schedule.bathroom_comfort"),
}
VAILLANT = "climate.home_zone_1_circuit_0_climate"
SCHEDULE_SWITCH = "input_boolean.heating_automation"

TICK_S = 10
VAILLANT_STABLE_S = 5 * 60
VAILLANT_WAIT_S = 5 * 60
READY_WAIT_S = 15 * 60
CONFIRM_S = 10
MAX_ATTEMPTS = 5

store = Store(hass, 1, "heating_state", atomic_writes=True)
data = None
settled = set()
unsettled_since = {}
attempts = {}
reported = set()
started = time.monotonic()
vaillant = {"value": None, "since": started}


@pyscript_compile
def _listen_early(hass):
    """Pyscript triggers start only after HA has; the app can already send calls before."""
    from homeassistant.core import callback

    calls = []

    @callback
    def remember(event):
        calls.append(event)

    return calls, hass.bus.async_listen("call_service", remember)


early_calls, stop_early_calls = _listen_early(hass)


def _save():
    store.async_save(data)


def _requested(area):
    """What VTherm was asked to do; unlike the state, windows and safety do not change it."""
    current = hass.states.get(area)
    if current is None or not current.attributes.get("is_ready"):
        return None
    requested = current.attributes["requested_state"]
    wanted = {
        "mode": requested["hvac_mode"],
        "preset": requested["preset"] or "none",
        "temperature": requested["target_temperature"],
    }
    if wanted["preset"] != "none":
        wanted["temperature"] = None
    timed = current.attributes.get("timed_preset_manager") or {}
    if timed.get("is_active") and area in data["areas"]:
        wanted["preset"] = data["areas"][area]["preset"]
        wanted["temperature"] = data["areas"][area]["temperature"]
    return wanted


def _push(message):
    try:
        pyscript.notify_persons(title="Heizung prüfen", message=message)
    except Exception as err:
        log.error(f"heating_state: push failed: {err}")


def _next_switch(area):
    schedule = hass.states.get(AREAS[area][1])
    next_event = schedule.attributes.get("next_event") if schedule else None
    return next_event.timestamp() if isinstance(next_event, datetime) else None


def _target(area):
    record = data["areas"][area]
    target = {key: record[key] for key in ("mode", "preset", "temperature")}
    if record["held"]:
        target["mode"] = "off"
    schedule = hass.states.get(AREAS[area][1])
    if (
        target["mode"] != "off"
        and target["preset"] in ("comfort", "eco")
        and record["next_switch"] is not None
        and time.time() >= record["next_switch"]
        and hass.states.is_state(SCHEDULE_SWITCH, "on")
        and schedule is not None
        and schedule.state in ("on", "off")
    ):
        target["preset"] = "comfort" if schedule.state == "on" else "eco"
    return target


def _follow(area):
    """Save what a settled area does now."""
    wanted = _requested(area)
    if wanted is None or area not in settled:
        return
    record = data["areas"].get(area)
    if record and record["held"] and wanted["mode"] == "off":
        return
    held = record is None and data["paused"] and wanted["mode"] != "off"
    new = {**wanted, "held": held, "next_switch": _next_switch(area)}
    if new != record:
        data["areas"][area] = new
        _save()


def _call(area, service_name, **fields):
    # The parent marks the call as automatic for heating_state_person_changed.
    hass.services.async_call(
        "climate",
        service_name,
        {"entity_id": area, **fields},
        blocking=True,
        context=Context(parent_id=Context().id),
    )


def _apply(area, target):
    """The preset goes first, so that the radiators do not start at the old temperature."""
    current = _requested(area)
    if target["preset"] == "none" and target["temperature"] is not None:
        if (current["preset"], current["temperature"]) != ("none", target["temperature"]):
            _call(area, "set_temperature", temperature=target["temperature"])
    elif current["preset"] != target["preset"]:
        _call(area, "set_preset_mode", preset_mode=target["preset"])
    if current["mode"] != target["mode"]:
        _call(area, "set_hvac_mode", hvac_mode=target["mode"])


def _unsettle(area):
    settled.discard(area)
    reported.discard(area)
    unsettled_since[area] = time.monotonic()
    attempts[area] = 0


def _settle(area):
    """Bring one area to its target. Returns True when the household has to be told."""
    if _requested(area) is None:
        if time.monotonic() - unsettled_since[area] < READY_WAIT_S or area in reported:
            return False
        log.error(f"heating_state: {area} is not ready")
        reported.add(area)
        return True
    if area not in data["areas"]:
        settled.add(area)
        _follow(area)
        if not data["areas"][area]["held"]:
            return False
        _unsettle(area)
    if attempts[area] >= MAX_ATTEMPTS:
        return False

    target = _target(area)
    if _requested(area) != target:
        attempts[area] += 1
        log.info(f"heating_state: {area} to {target}, attempt {attempts[area]}")
        try:
            _apply(area, target)
        except Exception as err:
            log.warning(f"heating_state: {area} failed: {err}")
        deadline = time.monotonic() + CONFIRM_S
        while _requested(area) != _target(area) and time.monotonic() < deadline:
            task.sleep(0.5)
    if _requested(area) == _target(area):
        settled.add(area)
        reported.discard(area)
        attempts[area] = 0
        _follow(area)
        return False
    if attempts[area] < MAX_ATTEMPTS:
        return False
    log.error(f"heating_state: {area} did not reach {_target(area)}")
    reported.add(area)
    return True


def _read_vaillant():
    zone = hass.states.get(VAILLANT)
    if zone is None or zone.state in ("unavailable", "unknown"):
        value = None
    elif zone.state == "off" or zone.attributes.get("preset_mode") == "system_off":
        value = "off"
    else:
        value = "on"
    if value != vaillant["value"]:
        vaillant["value"] = value
        vaillant["since"] = time.monotonic()
    return value


def _switch_pause(paused):
    log.info(f"heating_state: Vaillant heating {'off, pausing' if paused else 'on, resuming'}")
    data["paused"] = paused
    for area, record in data["areas"].items():
        if paused and record["mode"] != "off":
            record["held"] = True
            _unsettle(area)
        elif not paused and record["held"]:
            record["held"] = False
            record["next_switch"] = 0
            _unsettle(area)
    _save()


@time_trigger("startup")
def heating_state_run():
    global data
    task.unique("heating_state")
    data = store.async_load()
    lost = data is None
    if lost:
        data = {"paused": False, "areas": {}}
    for area in AREAS:
        _unsettle(area)
    if lost:
        _push("Der gespeicherte Zustand der Heizung fehlt. Bitte alle Bereiche in Home Assistant prüfen.")
    # Overlaps with the start of the event trigger; replaying a call in order is harmless.
    task.sleep(1)
    stop_early_calls()
    for event in early_calls:
        if event.data["domain"] == "climate" and event.context.parent_id is None:
            heating_state_person_changed(**{key: event.data[key] for key in ("service", "service_data")})
    while True:
        try:
            _tick()
        except Exception as err:
            log.error(f"heating_state: {err}")
        task.sleep(TICK_S)


@time_trigger("shutdown")
def heating_state_stop():
    """Pyscript does not stop a running loop when the file is removed."""
    task.unique("heating_state")


def _tick():
    value = _read_vaillant()
    now = time.monotonic()
    if value and (value == "off") != data["paused"] and now - vaillant["since"] >= VAILLANT_STABLE_S:
        _switch_pause(value == "off")
    if not (data["paused"] or value == "on" or (value is None and now - started >= VAILLANT_WAIT_S)):
        return
    failed = [AREAS[area][0] for area in AREAS if area not in settled and _settle(area)]
    if failed:
        _push(
            f"{', '.join(failed)}: Die Heizung ließ sich nicht wie gewünscht einstellen. "
            "Bitte in Home Assistant prüfen."
        )


@state_trigger([f"{area}{part}" for area in AREAS for part in ("", ".is_ready", ".requested_state")])
def heating_state_area_changed(var_name=None, value=None):
    if data is None:
        return
    ready = value is not None and getattr(value, "is_ready", False)
    if not ready and (var_name in settled or attempts[var_name]):
        _unsettle(var_name)
    _follow(var_name)


@state_trigger([f"{schedule}.next_event" for _, schedule in AREAS.values()])
def heating_state_schedule_changed(var_name=None):
    if data is None:
        return
    for area, (_, schedule) in AREAS.items():
        if schedule == var_name:
            _follow(area)


@event_trigger("call_service", "domain == 'climate' and context.parent_id is None")
def heating_state_person_changed(service=None, service_data=None):
    """A call before an area is back changes the saved state, which is then applied."""
    if data is None:
        return
    selected = async_extract_referenced_entity_ids(hass, TargetSelection(service_data))
    for area in AREAS:
        if (
            area in settled
            or area not in data["areas"]
            or area not in selected.referenced | selected.indirectly_referenced
        ):
            continue
        record = data["areas"][area]
        mode = {"turn_on": "heat", "turn_off": "off"}.get(service, service_data.get("hvac_mode"))
        if mode:
            record["mode"] = str(mode)
            record["held"] = False
        if service == "set_preset_mode":
            record["preset"] = service_data["preset_mode"]
            record["temperature"] = None
        elif service == "set_temperature" and "temperature" in service_data:
            record["preset"] = "none"
            record["temperature"] = service_data["temperature"]
        record["next_switch"] = _next_switch(area)
        _save()
        _unsettle(area)
