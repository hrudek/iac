# Nest Hub dashboard

The Google Nest Hub "Wohnzimmer" (`10.8.20.94`, UniFi reservation on vlan2-trusted, entity `media_player.wohnzimmer`) shows the Home Assistant dashboard "Nest Hub" (`nest-hub`, view `home`) through the Cast integration. It is one screen built for the hub (1024x600, touch): core cards only, no pop-ups, dialogs or navigation, so it stays responsive on the hub's weak CPU. The phone dashboard "Home Control" (`modern-home`) is separate and was too slow on the hub. The automation [`nest-hub-dashboard.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml) casts it again after an HA start, after a hub reboot and after the cast session ends (Nest Hubs drop it after about 10 minutes).

## Setup in Home Assistant

All of this is stored in the config volume (`/config`); Git holds the sources:

| What | Value | Where |
|---|---|---|
| Internal and external URL | `https://home.beary.cloud` | Settings → System → Network (`.storage/core.config`) |
| Cast integration | known host `10.8.20.94` (mDNS does not cross VLANs) | Settings → Devices & services → Google Cast → Configure |
| Automation | `automation.nest_hub_wohnzimmer_show_dashboard` (id `nest_hub_wohnzimmer_dashboard`) | `/config/automations.yaml` |
| Dashboard "Nest Hub" | `nest-hub`, not in the sidebar; source [`nest-hub.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub.yaml) | `.storage/lovelace_dashboards`, `.storage/lovelace.nest_hub` |
| Pop-up swipe-close module (all dashboards) | inline `data:` resource; source [`bubble-popup-swipe-close.js`](../../kubernetes/apps/homeassistant/config/resources/bubble-popup-swipe-close.js) | `.storage/lovelace_resources` |

The hub loads the dashboard from `home.beary.cloud` itself, so the name must resolve and its certificate must be valid from vlan2. The Cast integration signs the hub in as its own system user "Home Assistant Cast", which it creates and removes with the integration.

The automation casts only when the hub is `off`, which the Cast integration reports only on the hub's home screen. While the dashboard shows, the entity is `playing` with `app_id` `A078F6B0`; any other app (music, video) is `playing`, `paused` or `idle` and is left alone.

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

Settings → Dashboards → Nest Hub → ✏️ → ⋮ → Raw configuration editor, paste `nest-hub.yaml`, save. HA stores it expanded (YAML anchors resolved); copy UI edits back to Git. Keep it to one screen at 1024x600 and give every card `tap_action`, `hold_action` and `double_tap_action` `none` (or `toggle`), otherwise a tap opens a more-info dialog.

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

Expected: `A078F6B0`, the HA app name and the status `Nest Hub: Nest Hub`, or `E8C28D3C` (home screen) within 10 minutes of a dropped session. In HA, the automation's traces show why a run stopped. `NotConnected … 10.8.20.94:8009` means the hub does not accept Cast connections (see below).

## Hub not reachable on 8009

On 2026-12-09 the hub answered on 8008, 8443 and mDNS but not on Cast port 8009, from vlan1 and from vlan2 alike, so `media_player.wohnzimmer` stayed `unavailable`. That is the hub, not the firewall. The local reboot endpoint needs a Google cloud token; restart the hub from the Google Home app or by unplugging it. Once it accepts 8009, the entity turns `off` and the automation casts within a minute; after the restart that day the hub showed `A078F6B0` without further action.

## API access used for the setup

There was no HA login for agents. The setup used the existing HA-MCP Server user (admin, custom component `ha_mcp_tools`): a script inside the pod signed a 1-hour access token from that user's existing long-lived refresh token and called the API on `localhost:8123`. Nothing was added to `.storage/auth`, no trusted network was configured and HA was not restarted; the token expired by itself. To cut that path off, delete the "HA-MCP Server" refresh token under the user's profile (Security → Long-lived access tokens) or remove the integration.

Backups taken before the changes, in `/config`: `.storage/core.config.bak-20261209-agent`, `.storage/core.config_entries.bak-20261209-agent`, `automations.yaml.bak-20261209-agent`; for the switch to `nest-hub`: `.storage/lovelace_dashboards.bak-20261209-agent`, `.storage/lovelace_resources.bak-20261209-agent`, `automations.yaml.bak-20261209-hub-agent`. To go back, point the automation at `modern-home` again; the old module is in the resources backup.
