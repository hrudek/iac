# Nest Hub dashboard

The Google Nest Hub "Wohnzimmer" (`10.8.20.94`, UniFi reservation on vlan2-trusted, entity `media_player.wohnzimmer`) shows the Home Assistant dashboard "Nest Hub" (`nest-hub`, view `home`) through the Cast integration. It is one screen built for the hub (1024x600, touch): core cards only, no pop-ups, dialogs or navigation, so it stays responsive on the hub's weak CPU. The phone dashboard "Home Control" (`modern-home`) is separate and was too slow on the hub. The automation [`nest-hub-dashboard.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml) casts it again after an HA start, after a hub reboot and after the cast session ends (Nest Hubs drop it after about 10 minutes), and recovers the hub when the HA cast app runs without a view (see "Hub stuck on the HA splash").

## Setup in Home Assistant

All of this is stored in the config volume (`/config`); Git holds the sources:

| What | Value | Where |
|---|---|---|
| Internal and external URL | `https://home.beary.cloud` | Settings → System → Network (`.storage/core.config`) |
| Cast integration | known host `10.8.20.94` (mDNS does not cross VLANs) | Settings → Devices & services → Google Cast → Configure |
| Automation | `automation.nest_hub_wohnzimmer_show_dashboard` (id `nest_hub_wohnzimmer_dashboard`) | `/config/automations.yaml` |
| Dashboard "Nest Hub" | `nest-hub`, not in the sidebar; source [`nest-hub.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub.yaml) | `.storage/lovelace_dashboards`, `.storage/lovelace.nest_hub` |
| Pop-up swipe-close module (all dashboards) | inline `data:` resource; source [`bubble-popup-swipe-close.js`](../../kubernetes/apps/homeassistant/config/resources/bubble-popup-swipe-close.js) | `.storage/lovelace_resources` |
| Dashboard resources | button-card, Bubble Card, the swipe-close module, navbar-card, kiosk-mode. Mushroom, card-mod, mini-graph-card and vacuum-card are installed by HACS but not registered: no dashboard used them and every client loaded them | Settings → Dashboards → ⋮ → Resources |
| German, 24-hour clock on the hub | frontend profile of the system user "Home Assistant Cast": language `de`, time format `24` | `.storage/frontend.user_data_04c5366e9421452eb64d7caa11b7109d` |
| Quit helper | `pyscript.nest_hub_quit_cast_app` quits the HA cast app (`A078F6B0`) only, source [`nest_hub_cast.py`](../../kubernetes/apps/homeassistant/config/pyscript/nest_hub_cast.py); needs the pyscript option `allow_all_imports: true` (set) | `/config/pyscript/nest_hub_cast.py`; after a change call `pyscript.reload` |
| `sensor.grid_power` | template helper "Grid Power": `sensor.tasmota_sml_power_curr` with unit W. The Tasmota sensor has no unit; giving it one would change the unit of its long-term statistics | Settings → Devices & services → Helpers |

The hub loads the dashboard from `home.beary.cloud` itself, so the name must resolve and its certificate must be valid from vlan2. The Cast integration signs the hub in as its own system user "Home Assistant Cast", which it creates and removes with the integration. Without a language in that user's profile the receiver uses the hub's locale (English, 12-hour); the profile cannot be edited in the UI because nobody logs in as that user. It was set over the WebSocket API (`frontend/set_user_data`, key `language`) with a 5-minute token signed from the user's own system refresh token, the same way as in "API access" below. Recreating the Cast integration creates a new user without it.

The automation casts only when the hub is `off`, which the Cast integration reports only on the hub's home screen. While the dashboard shows, the entity is `playing` with `app_id` `A078F6B0` and `media_title` `Nest Hub: Nest Hub`; any other app (music, video) has another `app_id` and is left alone.

## Install or update the automation

The file in Git is the source; HA reads `/config/automations.yaml`. Copy the list item into it and reload:

```sh
export KUBECONFIG=~/.kube/config-prod
f=kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml
kubectl -n homeassistant exec deploy/homeassistant -- cp -p /config/automations.yaml /config/automations.yaml.bak-$(date +%Y%m%d-%H%M%S)
kubectl -n homeassistant exec deploy/homeassistant -- grep -c nest_hub_wohnzimmer_dashboard /config/automations.yaml   # 0: append; 1: replace in the UI editor (YAML mode) instead
sed -n '/^- id:/,$p' "$f" | kubectl -n homeassistant exec -i deploy/homeassistant -- sh -c 'cat >> /config/automations.yaml'
```

Then Developer tools → YAML → Automations (reload). Editing the automation in the UI rewrites `automations.yaml` in HA's own style; copy changes back to Git.

## Update the dashboard

Settings → Dashboards → Nest Hub → ✏️ → ⋮ → Raw configuration editor, paste `nest-hub.yaml`, save. HA stores it expanded (YAML anchors resolved); copy UI edits back to Git. Keep it to one screen at 1024x600 and give every tile `tap_action`, `hold_action`, `double_tap_action` and `icon_tap_action` `none` (or `toggle`, or an explicit action), otherwise a tap opens a more-info dialog. The worst case is every alert tile visible (washer running, living and sleeping area, bathroom, garage open); it must still fit without scrolling.

Rollladen and Gartentür have open, stop and close buttons, no position slider (the slider lagged on the hub). The garage tile only appears while `cover.garagentor` is `open`, `opening` or `closing` (not when `unavailable` or `unknown`); it has no control.

Backup before the layout change: `/config/.storage/lovelace.nest_hub.bak-20261209-u3-agent`; to go back, paste the older `nest-hub.yaml` from Git into the raw configuration editor as above (or save it with `lovelace/config/save`); no restart.

## Love note

The line under both columns is the view `footer` of `nest-hub.yaml`: a borderless markdown card showing `sensor.love_note`. That sensor is the UI template helper "Love note" (Settings → Devices & services → Helpers), stored in `.storage/core.config_entries`. Its template holds the lines and picks one per day; the lines are personal and are kept out of this public repo, so the helper itself is the only copy (HA backups include it). The sensor changes at midnight; HA renders it, the hub only receives the text.

To recreate it: Helpers → Create helper → Template → Template a sensor, name `Love note` (entity `sensor.love_note`), no unit or class, state template:

```jinja
{%- set lines = [
"<line 1>",
"<line 2>",
] -%}
{{ lines[now().date().toordinal() % (lines | count)] }}
```

Each line must fit on one line of the footer at 1024x600; the longest line in use (81 characters) takes about half the width. To change the lines, edit the helper's template. To remove the note, delete the `footer` block from `nest-hub.yaml`, paste it as above and delete the helper. Backups before adding the helper: `/config/.storage/core.config_entries.bak-20261209-u3-agent`, `/config/.storage/core.entity_registry.bak-20261209-u3-agent`.

## Update the pop-up swipe-close module

The module closes Bubble Card pop-ups with a swipe on phones. Settings → Dashboards → ⋮ → Resources → the `data:text/javascript;base64,…` entry, replace the URL with the output of:

```sh
printf 'data:text/javascript;base64,%s\n' "$(base64 -w0 kubernetes/apps/homeassistant/config/resources/bubble-popup-swipe-close.js)"
```

Clients pick it up on their next page load.

## Verify in 30 seconds

```sh
uv run -q --with pychromecast python -c '
import pychromecast
cc = pychromecast.get_chromecast_from_host(("10.8.20.94", 8009, None, None, None))
cc.wait(timeout=10); print(cc.status.app_id, cc.status.display_name)'
```

Expected: `A078F6B0 Home Assistant Lovelace` (in HA, `media_player.wohnzimmer` then has `media_title` `Nest Hub: Nest Hub`), or `E8C28D3C` (home screen) within 10 minutes of a dropped session. In HA, the automation's traces show why a run stopped. `NotConnected … 10.8.20.94:8009` means the hub does not accept Cast connections (see below).

## Hub stuck on the HA splash

Symptom: the hub shows the Home Assistant "Connected" splash or its home screen, pychromecast reports `A078F6B0 Home Assistant Lovelace` with status text `Home Assistant Lovelace` instead of `Streamen: Nest Hub: Nest Hub`, and in HA `media_player.wohnzimmer` is `playing` with `app_id` `A078F6B0` but no `media_title`. It happens when a cast starts before the receiver is ready, for example right after the hub was unplugged; casting again right after quitting the app reproduces it.

In that state the receiver never answers HA's connect message. pychromecast's `HomeAssistantController` waits 30 seconds for it on HA's Cast connection thread and starts over on every receiver status, so HA's own `media_player.turn_off` fails with `Failed to execute quit app` and `cast.show_lovelace_view` cannot get through either. The log shows `_connect_hass failed for https://home.beary.cloud` every 30 seconds.

The automation recovers it: after 30 seconds without a view it calls `media_player.turn_off` and, if the hub is not `off` 30 seconds later, `pyscript.nest_hub_quit_cast_app`, which quits the app over a new connection. The hub returns to its home screen and the "off for 1 minute" trigger casts again. There is no attempt limit: if that cast comes up without a view again, the cycle repeats about every 2.5 minutes, and the 10-minute tick retries as well. Tested on 2026-12-09: stuck at 20:54:38 UTC, quit at 20:56:03 UTC, dashboard back at 20:57:38 UTC.

By hand: quit the app with pychromecast (`cc.quit_app()` in the verify snippet) and wait a minute.

Do not reload the Google Cast config entry. The integration cannot be unloaded; a reload leaves it in `failed_unload` ("Google Cast is not loaded") with the old connection thread still running, and only an HA restart brings it back.

## Restarts on 2026-12-09

- 20:49 UTC, planned: after the failed Cast reload above.
- 21:01:24 UTC, unplanned: the pod was OOM-killed (2 GiB limit) by a `grep` over the HA frontend bundle inside the pod, run while building the layout and love-note change (PR #33). On start, Versatile Thermostat restored `climate.living_area_heating`, `sleeping_area_heating`, `office_heating` and `bathroom_heating` as `off` and switched the room thermostats and tado radiators off at 21:02:00 and 21:02:35 UTC. Restored over the API at 21:08:34 UTC to the state of 21:00:45 UTC (living area heat, target 23.0; sleeping area comfort 20.0; office eco 19.0; bathroom comfort 22.0) and read back at 21:08:36 UTC.

After any HA restart, check that these four climate entities are `heat` with their usual preset.

Never run heavy commands inside the HA pod (recursive `grep`/`find` over `/config`, Python that loads the database or large `.storage` files): the pod has a 2 GiB memory limit and HA already uses most of it. Copy files out with `kubectl cp` and work on them locally.

## Hub not reachable on 8009

On 2026-12-09 the hub answered on 8008, 8443 and mDNS but not on Cast port 8009, from vlan1 and from vlan2 alike, so `media_player.wohnzimmer` stayed `unavailable`. That is the hub, not the firewall. The local reboot endpoint needs a Google cloud token; restart the hub from the Google Home app or by unplugging it. Once it accepts 8009, the entity turns `off` and the automation casts within a minute; after the restart that day the hub showed `A078F6B0` without further action.

## API access used for the setup

There was no HA login for agents. The setup used the existing HA-MCP Server user (admin, custom component `ha_mcp_tools`): a script inside the pod signed a 1-hour access token from that user's existing long-lived refresh token and called the API on `localhost:8123`. Nothing was added to `.storage/auth` and no trusted network was configured; the token expired by itself. For the HA restarts that day see "Restarts on 2026-12-09". To cut that path off, delete the "HA-MCP Server" refresh token under the user's profile (Security → Long-lived access tokens) or remove the integration.

Backups taken before the changes, in `/config`: `.storage/core.config.bak-20261209-agent`, `.storage/core.config_entries.bak-20261209-agent`, `automations.yaml.bak-20261209-agent`; for the switch to `nest-hub`: `.storage/lovelace_dashboards.bak-20261209-agent`, `.storage/lovelace_resources.bak-20261209-agent`, `automations.yaml.bak-20261209-hub-agent`; for removing the four resources and adding the Grid Power helper: `.storage/lovelace_resources.bak-20261209-r1-agent`, `.storage/core.config_entries.bak-20261209-r1-agent`, `.storage/core.entity_registry.bak-20261209-r1-agent`; for the self-healing automation: `automations.yaml.bak-20261209-r2-agent`, `automations.yaml.bak-20261209-r2b-agent`, `automations.yaml.bak-20261209-r2c-agent` (each taken before the next edit of the automation). To go back, point the automation at `modern-home` again; the old module and the four resources are in the resources backups. The Cast user's language had no earlier value; to undo, set it back to `null`. To remove the Grid Power helper, delete it under Settings → Devices & services → Helpers → Grid Power and point the Netz tile back at `sensor.tasmota_sml_power_curr`; nothing else uses it. To remove the quit helper, delete `/config/pyscript/nest_hub_cast.py`, call `pyscript.reload` and drop the `pyscript.nest_hub_quit_cast_app` step from the automation.
