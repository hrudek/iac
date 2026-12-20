"""Push a notification to every mobile app device of the given persons.

A device counts when the Companion app is logged in with the person's HA user and has push
enabled; it is looked up at send time, so a newly logged-in phone or tablet gets pushes without
any change here or in the automations. Sends through each device's legacy service
`notify.mobile_app_<device name>`, which passes `data` (actions, sound, image) to the app.
Needs pyscript `allow_all_imports: true` and `hass_is_global: true`.
Install and verify: docs/runbooks/homeassistant.md ("Push notifications")
"""

from homeassistant.components.mobile_app.const import (
    ATTR_DEVICE_NAME,
    DATA_CONFIG_ENTRIES,
    DOMAIN as MOBILE_APP,
)
from homeassistant.components.mobile_app.notify import push_registrations
from homeassistant.util import slugify


def _user_ids(persons):
    """HA user ids of the given person entities; all persons when none are given."""
    if not persons:
        persons = state.names(domain="person")
    elif isinstance(persons, str):
        persons = [p.strip() for p in persons.split(",") if p.strip()]
    ids = set()
    for person in persons:
        user_id = state.getattr(person).get("user_id") if state.exist(person) else None
        if user_id:
            ids.add(user_id)
        else:
            log.warning(f"notify_persons: {person} has no HA user, skipped")
    return ids


def _devices(user_ids):
    """Device name of every push-capable app logged in as one of the users."""
    entries = hass.data[MOBILE_APP][DATA_CONFIG_ENTRIES]
    return sorted([
        entries[webhook_id].data[ATTR_DEVICE_NAME]
        for webhook_id in push_registrations(hass).values()
        if entries[webhook_id].data.get("user_id") in user_ids
    ])


@service(supports_response="optional")
def notify_persons(message, title=None, persons=None, data=None, dry_run=False):
    """yaml
name: Push an Personen
description: >-
  Push to every Companion app device of the persons (all persons when empty). Devices are
  looked up at send time, so new logins are included automatically.
fields:
  message:
    description: Text of the notification
    required: true
    selector:
      text:
  title:
    description: Title of the notification
    selector:
      text:
  persons:
    description: Person entities; empty means all persons
    selector:
      entity:
        domain: person
        multiple: true
  data:
    description: Extra app data (actions, sound, image, tag), passed through unchanged
    selector:
      object:
  dry_run:
    description: Only return the devices that would get the push
    selector:
      boolean:
"""
    devices = _devices(_user_ids(persons))
    if not devices:
        log.warning("notify_persons: no push-capable device found")
    if dry_run or not devices:
        return {"devices": devices}
    kwargs = {"message": message}
    if title:
        kwargs["title"] = title
    if data:
        kwargs["data"] = data
    failed = []
    for device in devices:
        try:
            service.call("notify", f"mobile_app_{slugify(device)}", **kwargs)
        except Exception as err:
            failed.append(device)
            log.error(f"notify_persons: {device} failed: {err}")
    devices = [d for d in devices if d not in failed]
    log.info(f"notify_persons: sent to {', '.join(devices)}")
    return {"devices": devices, "failed": failed}
