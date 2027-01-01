# Home Assistant

Git holds the sources of the files under `kubernetes/apps/homeassistant/config/`; HA keeps the live copies in `/config` (`.storage`, `automations.yaml`). Copy UI edits of these back to Git. These exist only in HA and its backups, not in Git: `/config/pyscript/bedroom_ac_soft_wind.py`, `/config/pyscript/test_mcp_access.py`, `/config/pyscript/requirements.txt`, `/config/configuration.yaml` (template sensors, `alexa:`), the `modern-home` dashboard, most automations, and scripts and helpers.

- Never run heavy commands inside the HA pod (recursive `grep`/`find`, loading the database or large `.storage` files): the 2 GiB limit OOM-kills HA. `kubectl cp` files out instead.
- After an HA restart, [`heating_state.py`](../../kubernetes/apps/homeassistant/config/pyscript/heating_state.py) brings the four Versatile Thermostat areas back to their previous state, see [Heating after a restart and Vaillant pause](#heating-after-a-restart-and-vaillant-pause).

## Nest Hub

The Nest Hub "Wohnzimmer" (`10.8.30.36`, vlan3-iot on SSID "Susi IoT", `media_player.wohnzimmer`) shows dashboard `nest-hub-v2` via Google Cast; `nest-hub` (V1) is the fallback. The automation [`nest-hub-dashboard.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml) keeps it there, since the hub has no touch lock: it recasts 10 s after the hub falls back to its home screen or ambient mode (`off`, no `app_id`), after an HA start and every 10 min as a fallback, and stops any other cast app (YouTube, Spotify, a cast from a phone) after 10 s and casts the dashboard again. Digital Wellbeing filters and Quick Gestures (off) are set by hand in the Google Home app.

| What | Value |
|---|---|
| Internal and external URL | `https://home.beary.cloud`; must resolve and have a valid certificate from vlan3 (DHCP DNS `1.1.1.1`, so the public Cloudflare record) |
| Cast integration | known host `10.8.30.36` (mDNS does not cross VLANs). After a hub reset or Wi-Fi rejoin the hub can come back with a new Cast UUID: HA then adds a second `media_player`, and the automation's `media_player.wohnzimmer` stays unavailable until the new entity is renamed to it |
| Network | SSID "Susi IoT" (vlan3-iot), fixed IP in UniFi. A per-client VLAN override does not work for Wi-Fi clients here: to move the hub, rejoin it to the SSID in the Google Home app. USG rule "Block trusted → Nest Hub" (LAN_IN, drop vlan2-trusted → `10.8.30.36`) keeps phones off the hub; otherwise Android shows HA's permanent cast session as a "Home Assistant Lovelace · Wohnzimmer" media notification. HA casts from vlan1 and is not affected |
| Quit helper | `pyscript.nest_hub_quit_cast_app` ([`nest_hub_cast.py`](../../kubernetes/apps/homeassistant/config/pyscript/nest_hub_cast.py)), needs pyscript `allow_all_imports: true`; call `pyscript.reload` after a change |
| `sensor.grid_power` | template helper: `sensor.tasmota_sml_power_curr` with unit W. Do not set a unit on the Tasmota sensor itself: that changes its statistics |
| `input_boolean.wasche_wartet` | UI helper "Wäsche wartet", set by the automation [`waesche-wartet.yaml`](../../kubernetes/apps/homeassistant/config/automations/waesche-wartet.yaml) (install like the one below, id `waesche_wartet`). The display shows "Wäsche fertig" while it is on: until the washer is switched on again, at most one hour |
| Hub language | frontend profile of the system user "Home Assistant Cast": `de`, 24 h. Only settable over the WebSocket API (`frontend/set_user_data`); recreating the Cast integration loses it |

### Update the automation

```sh
export KUBECONFIG=~/.kube/config-prod
f=kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml
kubectl -n homeassistant exec deploy/homeassistant -- cp -p /config/automations.yaml /config/automations.yaml.bak-$(date +%Y%m%d-%H%M%S)
kubectl -n homeassistant exec deploy/homeassistant -- grep -c nest_hub_wohnzimmer_dashboard /config/automations.yaml   # 0: append; 1: replace in the UI editor
sed -n '/^- id:/,$p' "$f" | kubectl -n homeassistant exec -i deploy/homeassistant -- sh -c 'cat >> /config/automations.yaml'
```

Then Developer tools → YAML → reload automations. Switch V1/V2 with `dashboard_path` in the `cast.show_lovelace_view` step.

`nest-hub-doorbell.yaml` (id `nest_hub_wohnzimmer_doorbell`) is installed the same way. The files in [`scripts/`](../../kubernetes/apps/homeassistant/config/scripts) go into `/config/scripts.yaml` (each file is one top-level key; back it up first), then reload scripts.

### V1 dashboard

Raw configuration editor, paste [`nest-hub.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub.yaml). One screen at 1024x600 without scrolling, even with every alert tile visible. Give every tile `tap_action`, `hold_action`, `double_tap_action` and `icon_tap_action` (otherwise a tap opens a dialog). No pop-ups, sliders or navigation.

The footer shows `sensor.love_note`, a UI template helper. Its lines are private and exist only in HA (and its backups). The template also holds an if-chain of special-day messages that override the daily line. To recreate: Helpers → Template sensor `Love note`:

```jinja
{%- set lines = ["<line 1>", "<line 2>"] -%}
{{ lines[now().date().toordinal() % (lines | count)] }}
```

### V2 page (`nest-display`)

[`nest-hub-v2.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub-v2.yaml) is a full-screen webpage card for `https://nest.prod.beary.cloud/`, served by [`kubernetes/apps/nest-display`](../../kubernetes/apps/nest-display). The cast receiver is cross-origin and cannot use the HA session, so nginx proxies only the needed `GET`s and adds the token itself.

- Token: HA user "Nest Display" (`system-read-only`), Deadbolt item `nest-display-ha-token` (tag "Infra", field `notes`). The pod reads it from the hand-made Secret `nest-display/nest-display` (key `HA_TOKEN`): after rotating, update the Deadbolt item and recreate the Secret with its line in [k3s-prod.md](k3s-prod.md#4-argo-cd-and-the-app-secrets), which also says how to restart the pod. Revoke by deleting the user.
- nginx forwards only the paths allowlisted in `values.yaml`: a new entity on the page needs an entry there.
- Page: edit `manifests/site/`; test with `?now=2026-12-11T15:10`. Calendar event times are wrong; the page parses them from the title (`Spät 13:00 - 20:30 Uhr`).
- Waste pickups: nginx proxies the public ENNI feed (`abfallkalender.enni.de/ics-kalender/drosselstrasse`, no login) as `/abfall.ics`; the page loads it hourly, keeps only Gelber Sack, Papier ("Blaue Tonne") and Restabfall (`WASTE` in `app.js`) and lists the next pickup day under "Demnächst" until noon on that day.
- Alexa timers: the page polls the Alexa Devices sensors `sensor.*_nachster_timer` (`TIMERS` in `app.js`, allowlisted in `values.yaml`) every 10 s and counts down each running timer to the second. Only the next timer per device exists; a new Echo needs an entry in both places.
- Echo Dot timers (voice satellite): `ECHO_DOT` in `app.js` reads `sensor.echo_dot_3_9c7387_next_timer`, `_next_timer_name` and `_ringing_timers`. `next_timer` is in UTC and `unknown` when no timer runs; a past value is ignored. "abgelaufen" stays only while `ringing_timers` is non-empty.

### Front door on the hub

When the Ring doorbell rings, [`nest-hub-doorbell.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-doorbell.yaml) starts `script.nest_hub_show_doorbell`: it casts view `doorbell` of `nest-hub-v2` (live WebRTC video from `camera.front_door_live_view`), waits 60 s and casts `home` again if the view is still open. Another ring starts the 60 s over without interrupting the video. It runs apart from the [Echo Dot announcement](#doorbell). The camera is not on `nest.prod.beary.cloud`, because that page has no login.

- The first picture takes 4–5 s when the battery doorbell is asleep and about 2 s when it is awake.
- The script checks `media_title` and casts up to six times until the view is loaded. A ring while the cast app is still launching the dashboard would otherwise be lost, because pychromecast sends queued views newest first and the older dashboard view wins. While the script runs, `nest-hub-dashboard.yaml` leaves the hub alone.
- **By voice**: "Zeig mir die Haustür", "Wer ist an der Tür?" or "Zeig mir die Klingelkamera" shows the same view for the same 60 s. Both assistants call `script.nest_hub_show_front_door` ("Haustürkamera anzeigen", exposed to Assist), which starts `script.nest_hub_show_doorbell` and answers at once, because Gemini Live waits at most 15 s. The assistants do not see the picture.
- "Es hat geklingelt" is only on the view when the ring automation ran after the last request by voice (`last_triggered` of both), so a ring during a requested view adds it.
- `script.nest_hub_show_dashboard` ("Display zurück") returns to the dashboard and is exposed to Assist; `script.nest_hub_show_doorbell` is not exposed. "Display zurück" within about a second of a ring can be overridden by the script casting the view again; saying it a second time works.
- From the camera view, that script quits the cast app first (about 5 s until the dashboard is back). Casting `home` straight over the live video left the receiver page hidden (`document.visibilityState`), and the next live view then stayed on its first frame. Casting `home` while it is already shown does the same about 60 s later, so the script then skips the cast. HA's player state and Cast's `is_stand_by` do not show this. If the live view stays on its first frame, call `media_player.turn_off` for the hub; the automation casts the dashboard again after 10 s.
- The view is one `button-card` that holds the video and the overlays, because card-mod is not loaded as a resource. `--video-max-height` removes the header space that HA otherwise leaves below the video.
- The "Schließen" button uses `navigate`, not the script: the hub runs as the non-admin user "Home Assistant Cast", and `cast.show_lovelace_view` is admin-only.
- The scripts and `nest-hub-dashboard.yaml` recognise the view by the `media_title` "Nest Hub V2: Haustür" (dashboard title: view title), so change them together. If the view is open while `script.nest_hub_show_doorbell` is not running (HA restart), `nest-hub-dashboard.yaml` closes it after 10 s.

### Content on request

"Such mir ein Rezept für Lasagne und zeig es mir an", "Zeig mir ein Bild von ihm", "Mach mir dazu ein Diagramm", "Zeig mir den Stromverbrauch von heute" or "Zeig mir das mal an" after an answer works on the Echo Dot and in the Assist input of the dashboard. Both assistants call `script.nest_hub_show_content` ("Auf dem Display anzeigen", exposed to Assist) with the request and, for "das", the conversation so far. The script returns at once and tells the model to confirm in one short sentence.

- **Preparation**: `pyscript.nest_hub_show_content` ([`nest_hub_content.py`](../../kubernetes/apps/homeassistant/config/pyscript/nest_hub_content.py)) has `ai_task.nest_hub_inhalt` write the content (usually 3–10 s), checks and shortens it, and publishes it as `sensor.nest_hub_content`: state `idle`, `preparing`, `ready` or `error`, with `id`, `expires` (epoch ms), `title`, `subtitle` and `blocks`. The state is lost on an HA restart.
- **AI task**: subentry "Nest Hub Inhalt" of the Anthropic integration: `claude-sonnet-5-6`, effort low, 6000 tokens, web search and web fetch on (max 2 each), code execution off. It has no Assist tools, so text from the web cannot switch anything. `claude-haiku-5-5` was faster but showed wrong and garbled numbers.
- **Recipe links**: if the request has exactly one https link and does not ask for a picture, comparison or the like, the script loads that page itself, with the limits of the picture download below but up to 3 MB, and shows its schema.org recipe (JSON-LD). The AI only shortens the steps to bullet points (normally 6–12, without storage tips and explanations); if that fails or takes more than 50 s after the request, the original steps show in full, one sentence each. Without such a recipe, or on an error (warning in the log), the AI path follows, and the AI must say if it cannot load the page.
  - Reason: Anthropic's web fetch refuses chefkoch.de, so the AI cannot load the page. The site's `robots.txt` blocks training crawlers but not Claude on a user's request, so the AI may get the steps. It also forbids recipe addresses with a query, so the script removes the query for chefkoch.de. Other sites keep it, because it can select the recipe.
  - Servings come from the request, else from `portionen` in the link. The script converts the amount at the start of each ingredient and the subtitle says so; an ingredient with another number that is not clearly a size is marked "(nicht umgerechnet)" or "(nicht alles umgerechnet)"; the AI converts the amounts inside the steps. The original steps are not converted; their heading says so. A yield that is not a number of servings ("1 Blech", "4-6 Portionen") is not converted.
- **Pictures**: the AI searches the web and names result pages. The script keeps only addresses that are in the search results of the task's chat log, takes the main picture (`og:image`) of up to 8 pages, and has the AI look at up to 4 of them and pick one or none ("Dazu habe ich kein passendes Bild gefunden."). Usually 7–9 s in all. Many shops and picture agencies refuse the download (401/403).
  - The download runs on the server and only over https, port 443, to public IPv4 addresses, checked again for the connected address and after each of at most 3 redirects. IPv6 is off because LAN devices have public IPv6 addresses. Limits: 5 s per answer, 6 MB, 25 megapixels for JPEG (decoded at reduced size) and 6 for the other formats, one picture decoded at a time: up to about 200 MiB of memory for a moment (progressive CMYK JPEG). Pillow accepts JPEG, PNG, WebP and GIF and encodes the pixels again as JPEG.
  - The picture is `/media/nest_hub/<id>.jpg` in the pod until the item ends; nginx serves it as `/bild/<id>.jpg` through HA's `/media` view, which needs the token.
- **Charts of the house**: the AI only picks keys of `HOME_DATA` and a period; the script reads the recorder statistics. Only the values of the shown chart reach the page, which has no login: add an entity to `HOME_DATA` only if anyone on the LAN may see it. The running hour is not in the statistics yet. Missing values are marked, and a line under the chart says for each entity from when it has data or that it has gaps.
  - Energy is the difference between meter readings, not the recorder's `change`: a meter that drops to 0 for a moment would make `change` count the whole reading again (see [Electricity meter sensors](#electricity-meter-sensors)).
- **Charts from the web**: the AI names the result pages with the numbers. The source line shows the hosts of those that are in the search results of the task; if there are none, the page says that there are no reliable numbers instead of showing the chart. `app.js` draws all charts (line, bar, donut) as SVG.
- **Shopping list and to-dos**: "Zeig mir die Einkaufsliste" and "Zeig mir meine To-dos an" call `script.nest_hub_show_todo_list` ([`nest_hub_show_todo_list.yaml`](../../kubernetes/apps/homeassistant/config/scripts/nest_hub_show_todo_list.yaml), "Einkaufsliste oder To-dos anzeigen", exposed to Assist). The assistant only picks the list. `pyscript.nest_hub_show_todo_list` (same file as above) reads the open items of `todo.einkaufsliste` or `todo.erinnerungen` (`TODO_LISTS`) without an AI call, so they show about a second later.
  - The title has the number of open items. Description and due date are small beside the item; the note "Per Sprache hinzugefügt" is hidden. More than 4 items use two columns, filled top to bottom; so does any other single list whose entries have at most 40 characters.
  - The script reads the list again every 5 s while it is shown, and the page follows. If the list is unavailable then, the last items stay; if it is unavailable at the request, the usual error shows.
  - Without "zeig" ("Was steht auf der Einkaufsliste?", "Welche To-dos habe ich?") the assistant answers by voice. Only the script's description tells it so: before it named to-do questions, Gemini Live showed the list in 3 of 16 runs of "Welche To-dos habe ich?"; since then in 0 of 35 to-do questions. Repeat such a test after changing the description. No custom sentence is needed: HA's local sentences do not match these requests, so they reach Claude.
  - While a list is shown, anyone on the LAN can read it on the page, which has no login. Add a list to `TODO_LISTS` only if that is fine.
- **Duration**: a recipe (any `ingredients` block) stays 60 minutes, everything else 5 minutes. A new request replaces the old one. After 90 s without an answer, or on an error, a short message shows for 15 s.
- **Update the script**: copy `nest_hub_content.py` to `/config/pyscript/` while the state is `idle`, after a backup in the same folder. pyscript reloads it by itself. A running item is not stopped: its old code goes on until the item ends or is replaced.
- **Closing**: the × on the page, or "Display zurück". While the front door is open, "Display zurück" only closes the door and the content comes back; say it again to remove the content. A ring does not remove the content or extend its time.
- **× button**: nginx forwards `POST /dismiss/<id>` without the token to the local-only webhook of [`nest-hub-content-dismiss.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-content-dismiss.yaml), which can only remove the item with that id.
- **Page**: polls every 3 s and shows running and ringing timers and "Wäsche fertig" in the header. A new block type needs an entry in `BLOCKS` (`app.js`), in `_prepare` or `_block` and in `STRUCTURE`/`INSTRUCTIONS`; the page skips types it does not know. Set text with `textContent` only: it comes from a model and the web.
- **Follow-ups**: "das" works while the conversation lasts (5 minutes in HA). In [conversation mode](#conversation-mode) Gemini Live also keeps it after a command that only played the tone.
- **Install**: copy `nest_hub_content.py` to `/config/pyscript/` and call `pyscript.reload`; install the script and the automation [as above](#update-the-automation).

### Swipe-close module

Settings → Dashboards → Resources → the `data:text/javascript;base64,…` entry, replace with:

```sh
printf 'data:text/javascript;base64,%s\n' "$(base64 -w0 kubernetes/apps/homeassistant/config/resources/bubble-popup-swipe-close.js)"
```

### Troubleshooting

```sh
uv run -q --with pychromecast python -c '
import pychromecast
cc = pychromecast.get_chromecast_from_host(("10.8.30.36", 8009, None, None, None))
cc.wait(timeout=10); print(cc.status.app_id, cc.status.display_name)'
```

`A078F6B0` is the HA dashboard, `E8C28D3C` the home screen.

- **Stuck on the HA splash** (`playing`, `app_id` `A078F6B0`, no `media_title`): the receiver ignores HA, so `media_player.turn_off` fails. The automation quits the app via the pyscript helper and recasts. By hand: `cc.quit_app()`.
- **Never reload the Google Cast config entry**: it ends in `failed_unload`; only an HA restart fixes it.
- **`NotConnected … :8009`**: the hub itself refuses Cast; restart it from the Google Home app or unplug it.

## Dashboard `home-dash`

The dashboard itself exists only in HA. It has five views: `home` with the detail pop-ups (rooms, energy, air conditioner, cover schedule, maps), and `lights`, `covers`, `vacuum` and `laundry`, which the [navigation bar](#navigation-bar) opens as full pages. The first card of `home` is [`assist-hero-card.js`](../../kubernetes/apps/homeassistant/config/resources/assist-hero-card.js): clock, Assist input (text and microphone) and a status line. The card works without other files and takes every colour from the HA theme.

- **Install or update**: Settings → Dashboards → Resources → add a JavaScript module, or replace the URL of the existing entry (the [swipe-close module](#swipe-close-module) is also a `data:` entry: compare the text after `base64,`). Reload the browser or app afterwards.

  ```sh
  printf 'data:text/javascript;base64,%s\n' "$(base64 -w0 kubernetes/apps/homeassistant/config/resources/assist-hero-card.js)"
  ```

- **Pipeline**: always HA's preferred pipeline ("Claude (de)"), stages up to `intent`, so answers are shown but not spoken. Voice uses the same pipeline's STT. Without microphone access through the browser (no HTTPS, some app webviews) the button opens HA's own Assist dialog.
- **Recording**: after a tap on the microphone the field stays grey with a spinner ("Einen Moment …"); a tap now cancels. It turns to the accent colour with "Jetzt sprechen", a stop button and a level display at the first audio block with sound; everything from that block on is sent. A starting microphone can deliver only zeros at first; if that lasts longer than 1 s (muted microphone), the recording starts anyway. "Ich höre zu …" means HA has detected speech. A tap stops and sends, then "Wird bearbeitet …" stays until the answer. The microphone is only open between tap and stop. The companion app also gives a haptic at the start, which iOS may suppress while the microphone is on.
- **Echo cancellation** is off by default, noise suppression and automatic gain stay on. `echo_cancellation: true` leaves all three to the browser, as before, to compare the start time on a device.
- **Start time**: every recording writes one line with the milliseconds from the tap to the microphone, the recorder module, the first audio block, the first block with sound and `stt-start` (`-`: not reached). `sound=-` with a value for `stt_start` means the 1 s limit started the recording. `mic` includes the time a permission prompt is open.

  ```sh
  kubectl -n homeassistant exec deploy/homeassistant -- grep -h assist_hero /config/voice_debug/assist.log | tail -n 20
  # … INFO voice_debug.chat.assist_hero: mic=559 module=65 audio=620 sound=812 stt_start=963 echo_cancellation=false platform=ios-app
  ```

  The card calls `system_log.write` with level `info`. HA's own log drops `info`, so nothing shows up under Settings → System → Logs; the line is only kept while [`voice_debug.py`](#command-log) is installed, because its logger `voice_debug.chat` accepts `info` for everything below it.
- **Go back**: save the raw dashboard configuration before a change and paste it back in the raw configuration editor. Remove the card from the dashboard before deleting its resource.

Card config; `kind` sets icon, colour and wording, actions are normal HA actions:

```yaml
type: custom:assist-hero-card
timeout: 60 # optional, seconds without an answer until an error is shown
echo_cancellation: false # optional, true: microphone with the browser's default processing
grid_options: { columns: full, rows: auto }
items:
  - kind: lights # counts the lights in `entities` that are on
    entity: light.all_lights
    entities: [light.kitchen_ceiling, light.bedroom_ceiling]
    tap_action: { action: call-service, service: light.turn_off, target: { entity_id: light.all_lights } }
    hold_action: { action: none }
  - kind: solar # also `grid`: signed value, red when importing
    entity: sensor.solar_power
    tap_action: { action: navigate, navigation_path: "#energy" }
    hold_action: { action: more-info, entity: sensor.solar_power }
  - kind: person
    name: Alex
    entity: person.alex
    tap_action: { action: navigate, navigation_path: "#map-alex" }
  - kind: covers # next opening time, "aus" while `schedule` is off
    entity: input_datetime.next_cover_open_time
    schedule: input_boolean.cover_auto_schedule
    tap_action: { action: navigate, navigation_path: "#cover-schedule" }
```

### Navigation bar

The bar with Start, Licht, Rollläden, Sauger and Wäsche, one item per view: a floating pill at the bottom on a phone, a vertical pill in the system bar at the side of an iPhone Duo. From 768px width without that system bar it is the normal navbar-card desktop bar, which an open pop-up covers. The items are normal page links, so the active one follows the path and Back works.

- [`navbar-card-templates.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/navbar-card-templates.yaml): the bar with all styles as the shared template `home-dash` of `custom:navbar-card` (1.8.0). navbar-card reads shared templates from a dashboard with exactly the URL `navbar-card-templates`; the file is its complete raw configuration. Every view of `home-dash` contains only:

  ```yaml
  type: custom:navbar-card
  template: home-dash
  ```

- [`navbar-companion.js`](../../kubernetes/apps/homeassistant/config/resources/navbar-companion.js): closes an open pop-up on a bar tap and drops its history entries, so Back does not open it again; adds button roles; keeps Bubble pop-ups out of the Duo's system bar. It patches `updated` of navbar-card and `updateBubbleCard` of bubble-card: check both after an update of these cards.
- **Install or update**: save the raw configuration of both dashboards and the old resource URL first.
  1. Settings → Dashboards → add a dashboard with the URL `navbar-card-templates`, not shown in the sidebar and not admin-only (once), and paste the YAML file into its raw configuration editor.
  2. Settings → Dashboards → Resources → add a JavaScript module, or replace the URL of the entry whose decoded text contains `__navbarCompanion`:

     ```sh
     printf 'data:text/javascript;base64,%s\n' "$(base64 -w0 kubernetes/apps/homeassistant/config/resources/navbar-companion.js)"
     ```

  3. A new view needs the two-line card above and an item under `routes` in the template.
  4. Reload the browser and **fully quit and restart the companion app** on every device. An open app gets a new dashboard configuration live but keeps the old module until it restarts; the two then do not match, for example pop-ups lie under the Duo's system bar.
- **Go back**: restore the saved configuration of `home-dash` first, then the old resource URL, and restart the apps. Delete the dashboard `navbar-card-templates` only when no card uses the template any more.

The HA header is always hidden by [kiosk-mode](https://github.com/NemesisRE/kiosk-mode) (16.1.0), configured at the top of the raw configuration of `home-dash`:

```yaml
kiosk_mode:
  hide_header: true
```

To get the header back once, for example to edit by hand, open `/home-dash/home?disable_km`. Do not use `mobile_settings` for this: kiosk-mode checks the width only once, when the dashboard loads, so an app started on the open Duo (951px, limit 812px) kept the header after folding.

How the Duo is detected: its system bar reaches the page as a safe-area inset of 84px on **one** side. A normal iPhone in landscape has insets on both sides, a desktop has none, so the CSS asks for more than 70px on one side and less than 20px on the other. Measured on the iPhone Duo simulator (iOS 27.2) in a web view set up like the companion app's (edge to edge, no navigation container):

| Posture | Viewport | Top | Right | Bottom | Left |
|---------|----------|-----|-------|--------|------|
| Folded, portrait | 466 × 678 | 0 | **84** | 34 | 0 |
| Folded, landscape left | 678 × 466 | 0 | 0 | 34 | **84** |
| Folded, landscape right | 678 × 466 | 0 | **84** | 34 | 0 |
| Open, landscape | 951 × 669 | 0 | **84** | 34 | 0 |
| Open, portrait | 669 × 951 | 82 | 0 | 34 | 0 |

Folded in landscape right, the camera is at the lower end of the bar, so the pill moves to the top there.

## Alexa Devices

Core integration, logged in with the Amazon account; Amazon's 2FA must use an authenticator app (not SMS). Each Echo/Fire TV gets `Nächster Timer`, `Nächster Wecker` and `Nächste Erinnerung` timestamp sensors, `unavailable` when nothing is scheduled. On "Reauthentication required", log in again in the UI with a fresh OTP code.

## Shopping list

`todo.einkaufsliste` is the shared Bring! list, from the core integration "Bring!" (login: Deadbolt item `6b95` "Bring!", stored in HA's config entry). It is exposed to Assist, so "Pack Milch auf die Einkaufsliste" and "Was steht auf der Einkaufsliste?" work with both assistants; "Zeig mir die Einkaufsliste" shows it on the [Nest Hub](#content-on-request). Items added by voice reach Bring! at once; changes made in the Bring! app reach HA within about 90 s.

The Amazon lists `todo.amazon_beary_cloud_einkaufsliste` and `todo.amazon_beary_cloud_to_do_liste` come with "Alexa Devices" and are disabled in the entity registry: nobody uses them, and a second "Einkaufsliste" would confuse the assistants. Keep them disabled; the integration would recreate deleted ones.

## Reminders

`todo.erinnerungen` (core integration "Local to-do") is Henry's reminder list. The iOS app keeps it in step with a list in Apple Reminders: Settings → Companion app → Reminders Sync, "Two-way". Set this up on one Apple device only; iCloud carries the list to the others. The app syncs when it is opened, and in the background only when iOS allows it, so new items can reach the iPhone late.

- **Voice**: "Erinnere mich morgen um 18 Uhr an die Mülltonne" calls `script.add_reminder` ([`add_reminder.yaml`](../../kubernetes/apps/homeassistant/config/scripts/add_reminder.yaml), exposed to Assist). The built-in to-do tool cannot set a due date. Everyone's reminders go to Henry's list. Repeating reminders are not possible.
- **Alert**: the iOS app creates reminders without an alert, so [`erinnerung-faellig.yaml`](../../kubernetes/apps/homeassistant/config/automations/erinnerung-faellig.yaml) pushes them to Henry at the due time. It only handles items with a time and the note "Per Sprache hinzugefügt", which the script sets; reminders created on the iPhone alert there. Removing the note stops the push.
- **Install**: like the [Nest Hub](#nest-hub) automations and scripts.

## Voice

"Alexa" on the Echo Dot runs the pipeline "Gemini Live (de)" (trial since 23 December 2026). The previous pipeline "Claude (de)" stays configured as the way back.

### Gemini Live

Custom integration [ha-gemini-live](https://github.com/matt123p/ha-gemini-live) (`gemini_live`), v1.0.14, commit `8cb29eaac0184cfdf6063576327b551e55aa9e2d`. The audio after the wake word goes straight to the Google model `gemini-4-live`, which listens, calls the Assist tools and speaks the answer; there is no separate speech-to-text or text-to-speech.

- **Pipeline**: `stt.gemini_live`, `conversation.gemini_live` and `tts.gemini_live` only work together. `prefer_local_intents` must be off and no `tts_voice` set. The custom sentences below therefore do not apply, and there is no fallback without internet or when the Gemini API fails.
- **Options** (Gemini Live → Configure): `speech_language` `de` (`de-DE` is rejected), voice `Sulafat`, thinking `minimal`, Google Search on, [conversation mode](#conversation-mode) on (then "follow-up only after a question" has no effect), response timeout 15 s, `transcribe_gemini` off, sound responses on, LLM API "Assist". The German system prompt is in the same dialog: short answers, no speech after a successful command (only the `play_sound` tone), a bare room means its lights, "Wie bitte?" when nothing was understood, the rules for conversation mode, and the [calendar rules](#google-calendar).
- **No speech after commands**: keep `enable_sound_responses` on, the prompt relies on its `play_sound` tool. It plays a 0.4 s tone and ends the request at once.
- **Key**: Deadbolt item `7bf8` "Gemini API key (home assistant)", stored in HA's config entry. Billed per use to its Google AI Studio project.
- **Fixed text**: `tts.gemini_live` cannot read a given text, so `assist_satellite.announce` with only a `message` stays silent. Pass a `media_id` spoken by another TTS, as the [doorbell](#doorbell) does.
- **Unclear requests**: when Gemini does not react at all, the request ends silently after 3 s.
- **Spending cap**: when the Google project reaches its monthly cap, Google refuses every session ("rate-limited to prevent exceeding its monthly spending cap") and the Echo Dot cannot answer. Google text-to-speech uses the same key. Do not benchmark with this key.
- **Install or update**: no HACS. Upstream plus our patch, see [`config/custom_components/gemini_live`](../../kubernetes/apps/homeassistant/config/custom_components/gemini_live/README.md). `requirements` in `manifest.json` is only `google-genai>=2.25.0`: the upstream list also has `aws-sdk-bedrock-runtime` (only for Amazon Nova) and `msgpack==1.1.2` (unused; would downgrade HA's own version).
- **Back to Claude**: set `select.echo_dot_3_9c7387_assistent` to "Claude (de)".

### Conversation mode

Our patch to Gemini Live. "Alexa" starts a conversation that tolerates pauses and goes on without the wake word.

| Situation | What happens |
|---|---|
| Complete command or question | after the first pause (0.6 s after "Alexa", 1.25 s in a follow-up) Gemini judges it. As soon as it calls a tool or starts to answer, the microphone closes and nothing said later changes the request. Then the tone or the answer; the context stays for the next "Alexa" |
| Sentence breaks off ("mach das Licht …") | Gemini calls `wait_for_more`; nothing is switched. The rest within 10 s completes the request, also after several pauses, in follow-ups, and when it was said while Gemini was still judging; otherwise it ends silently. The whole request has to fit into 25 s |
| Spoken answer | the microphone opens again; 12 s without speech end the conversation, without asking Gemini |
| "Tschüss", "Danke, das war's" | the conversation ends silently |
| Speech without "Alexa" | Gemini must first call `check_follow_up` (who is speaking?). Until it says "to the assistant" in this round, the integration refuses every Home Assistant tool, and an answer opens no further round |
| The latest action was refused or failed | no success tone: Gemini says so, and if it stays silent for 3 s the Dot says "Das hat nicht geklappt". A successful retry counts as done. Limit: with two different actions, the tone can play when the first failed and the second worked. Speech judged as not meant for the assistant stays without any reaction |

The integration detects the pause itself; the Dot's setting "Finished speaking detection" does not apply. "Licht im Wohnzimmer an … und in der Küche" can therefore carry out only the first part: say "und" before the pause, or give the second part after the tone. A very short, faint rest such as a single "an" may go unnoticed by the speech detector; after "Alexa" this can happen from a pause of 0.6 s on, before from 1.25 s. When Gemini first reads a state and only then notices that a word is missing, the microphone is already closed: it is told to ask for the word, and the integration refuses every action in that round.

Measured with a fake model that reacts after 0.7 s, in real time, time from the last word to the closed microphone:

| Case after "Alexa" | Before (1.25 s pause) | Now (0.6 s) |
|---|---|---|
| Complete command or question, then silence | 2.0 s | 1.3 s |
| "spiele WDR 2", others keep talking (speech times of a real recording) | 20.7 s | 1.3 s |
| "spiele Weihnachtsmusik", same | 7.3 s | 1.3 s |

With the real speech detector it takes about 0.5 s longer. A follow-up still needs 1.25 s of silence, but also closes at the first action or answer.

**Television**: the protection is Gemini's own judgement in `check_follow_up`. If Gemini takes television speech for the user, it can switch something and keep the conversation going. This is why a follow-up keeps the longer pause: speech without a pause of 1.25 s goes to Gemini after 8 s in a follow-up (6 s when it starts late), so a television usually ends the conversation there. If Gemini takes it for a request, nothing is switched until there is a pause of 1.25 s. After 20 follow-ups in a row the next one needs "Alexa".

Latest time at which the microphone closes, counted from its opening:

| Situation | Follow-up | After "Alexa" |
|---|---|---|
| No speech | 12 s | 12 s |
| Speech or music without a pause | 15 s; 18 s when it starts in the last seconds of the window | 15 s |
| Speech or music with pauses (television, or people who pause) | 25 s | 25 s |

It closes earlier as soon as Gemini judges the speech or a request is complete. Pauses take priority over closing early: a shorter limit cut off people who pause, so a television or music with pauses can keep the microphone open for the full 25 s when Gemini does not judge it. The Dot itself gives up after 30 s. A request spoken for 15 s without any pause is not carried out in a follow-up. There is no loudness gate: in 126 recordings real commands were up to 19 dB quieter than their own wake word, and the Dot's automatic gain raises a television to speech level within about 2 s.

**Real Gemini API with the 0.6 s pause: one single run on 27 December 2026**, before the last fixes (longer pause in follow-ups, sound after `wait_for_more`, asking for a missing word), each case once, fake devices, synthetic speech, the prompt from the [README](../../kubernetes/apps/homeassistant/config/custom_components/gemini_live/README.md#prompt). It shows that it works in principle, not how often:

| Case | Result |
|---|---|
| "Spiele Weihnachtsmusik", then other speech | called the music tool, microphone closed 1.4 s after the last word; no tone, because Gemini stayed silent after the tool |
| "Warum ist der Himmel blau?" | answer started 1.2 s after the last word |
| "Mach das Licht" … 2.5 s … "in der Küche an" | `wait_for_more`, then one switch call and the tone 2.7 s after the last word |

Not measured: how reliably Gemini judges completeness after 0.6 s, other phrases ("Küche aus und", timers, a bare "Alexa"), follow-ups and television, asking for a missing word, and tool arguments (the test declared its tools without any).

**Older measurement, 26 December 2026, with a pause of 1.25 s and an earlier version of the patch; not valid for the current behaviour** (fake devices, synthetic speech):

| Case | Correct |
|---|---|
| Pause of 2–3 s in light command, timer, two-part command, or after "Alexa" | 34 of 34 |
| Unfinished light command or question, then silence | 18 of 18, nothing switched |
| Complete light command | 16 of 16, but about 0.3 s slower than without the mode |
| Follow-up, "and the kitchen again", calendar confirmation | 16 of 18; the other 2 hit the spending cap |
| Goodbye (3 phrases), people talking to each other | 20 of 20 |
| Question with a pause ("warum … ist der Himmel blau") | 3 of 5; one was answered too early, one hit the spending cap |
| Follow-up over a quiet television | 6 of 6 |
| Loud television in a follow-up, including "mach das Licht aus" | nothing switched in 18 of 18, no further round; in 3 Gemini said something |
| Quiet television, music | 12 of 12 silent |
| Silence after an answer | 4 of 5 ended after 12 s; the other hit the spending cap |
| "Alexa" plus a light command over a television | 6 of 6 |

**Changed afterwards, not measured with Gemini**: everything about follow-up rounds and refusals above, namely no tool and no further round without the check, the limits for speech without a pause (after "Alexa" the microphone closed after 16–17 s), the end after 20 rounds, no success tone when the latest action was refused or failed, and closing the microphone at the first action. A real-time test with a fake model covers them: about 2,900 combinations of speech, pauses of 1–9 s, background speech, reaction times of 0.3–1.5 s and tool orders. If Gemini answers a real follow-up without calling `check_follow_up`, the conversation ends after that answer. Open: Gemini sometimes answers loud television speech with a sentence. This needs prompt work with measurements.

**Switch off** (no reinstall, no restart): Gemini Live → Configure → conversation mode off, and put the previous prompt back from `system_instruction.txt` in the backup folder. With the option off but the new prompt, commands work, but Gemini may refer to tools it does not have and may close the microphone after a question.

**Full rollback**: switch off as above, then restore the folder and restart HA:

```sh
kubectl -n homeassistant exec deploy/homeassistant -- sh -ec 'B=/config/backup-gemini-live-20261226-100319
rm -r /config/custom_components/gemini_live; cp -a $B/gemini_live /config/custom_components/'
```

Do not copy the backed-up `core.config_entries` back: it holds all integrations, and others renew their login tokens in it.

### Pipeline "Claude (de)"

Speech services, added in HA as Wyoming Protocol integrations:

| Service | Host:port | Model |
|---|---|---|
| `parakeet-stt` (STT, `stt.parakeet_wyoming`) | `10.8.10.20:10300` (devbox, Docker) | Google `gemini-transcribe-1` (cloud); local Whisper `small` int8 (faster-whisper) as fallback |
| Whisper (STT, not used by a pipeline) | `whisper.whisper.svc.cluster.local:10300` | `base-int8`, German, beam size 1 (`kubernetes/apps/whisper/values.yaml`) |
| Piper (TTS, `tts.piper`, not used; local fallback) | `piper.piper.svc.cluster.local:10200` | `de_DE-kerstin-medium` |

Text-to-speech is the core integration "Google Generative AI" (`google_generative_ai_conversation`, same key as Gemini Live and `parakeet-stt`: Deadbolt item `7bf8`). It keeps only TTS subentries; the conversation, AI task and STT subentries were deleted:

- "Google AI TTS Lite" (`tts.google_ai_tts_lite`, model `gemini-3.8-flash-lite-tts`): used by the pipeline.
- "Google AI TTS" (`tts.google_ai_tts`, model `gemini-3.8-flash-tts`): not used; starts about 0.5 s later and costs 50 % more.

The voice is set per pipeline (`tts_voice`). The previous TTS, the OpenAI integration "ChatGPT" (`tts.openai_tts`, `gpt-4o-mini-tts`), is still set up but unused; OpenAI shuts the model down on 6 January 2027.

Pipeline "Claude (de)" (preferred, not selected on the Echo Dot): STT `stt.parakeet_wyoming`, `prefer_local_intents` on (HA handles simple commands itself, the rest goes to Claude), TTS `tts.google_ai_tts_lite`, voice `sulafat`, language `de-DE` (cloud, about 0.3 US cents per 10 s of speech from January 2027). If Google's TTS fails, set the pipeline's TTS to `tts.piper` (local).

### Speech-to-text

`parakeet-stt` runs from `ansible/roles/parakeet_stt` (`/opt/parakeet-stt`, container `parakeet-stt-parakeet-1`). Deploy only this role, under Deadbolt for the Gemini key (the one text-to-speech uses):

```sh
cd ansible
deadbolt run --env GEMINI_API_KEY="deadbolt://7bf8/credential" -- \
  ansible-playbook playbooks/devbox.yml --tags parakeet_stt -c local -K
```

- **Gemini**: the audio of every command after the wake word goes to Google, with `store: false`. Silence and noise give an empty transcript. The server uses the local model when the call fails, does not complete or takes longer than `parakeet_stt_gemini_timeout` (4 s); each log line says `(gemini)` or `(local)`. The role writes the key to `/opt/parakeet-stt/gemini.env` (root, 0600). Local only: `parakeet_stt_gemini_model: ''`.
- **Vocabulary**: `parakeet_stt_prompt` lists the areas, exposed device names and timer words for both engines. Add new rooms and devices there. Keep it a word list: with example sentences Whisper writes them out on noise.
- **Local model**: repo, commit and checksums are the role defaults. The server downloads the files into the volume `parakeet-stt_models` on first start and refuses files whose checksum differs. To change the model, edit the defaults, deploy the role and delete the old model folder from the volume. Whisper decodes in a single pass (`temperature=0.0`).
- **Wake word**: the Echo Dot sends "Alexa" along; the server strips it (`parakeet_stt_strip_prefixes`) so HA's local sentences match.
- Judge changes on real recordings from `/config/voice_debug/recordings/`.

### Conversation agent

Anthropic integration "Claude", `conversation.claude_conversation`: model `claude-haiku-5-5`, thinking off, effort low, prompt caching on, web search on (max 3), LLM API "Assist". The API key is only in HA's config entry.

The German prompt is written for the app (dashboard card, preferred pipeline), where answers are read, not spoken: short plain text without Markdown (the card does not render it), one line per entry in lists, and one short sentence saying what was switched. A bare room means its lights. Requests are typed or dictated: for lights the clearly most likely reading is carried out; Claude asks back when several rooms or devices fit equally, when on/off is unclear, or when a request for heating, the air conditioner or blinds is unclear. Only the latest request is switched. It has no timer rules, because the card sends no device that supports timers; add them again if the Echo Dot goes back to "Claude (de)". It also has the [calendar rules](#google-calendar). Edit it in the UI (Claude → "Claude conversation" → reconfigure); the second step keeps the model options. Every save looks up the web search city again from the home location, so it can change to a neighbouring town.

### Satellite

Device "Echo Dot" (area `living_room`), ESPHome integration at `10.8.30.103:26053`, `assist_satellite.echo_dot_3_9c7387_assist_satellit`, wake word "Alexa" on the device. With "Claude (de)", locally handled commands for devices in the same area are answered with a tone instead of speech; Gemini Live answers every successful command with a tone. Settings page `http://10.8.30.103:28931` (login by pressing the action button):

| Setting | Value |
|---|---|
| Noise reduction | on |
| "Wake word in request" | on; off, the start of a command spoken straight after the wake word is lost |
| Wake sound (`select.echo_dot_3_9c7387_wake_sound`, set in HA) | Automatic: the tone plays only after a pause; "On" plays it over the start of a command spoken straight after the wake word and speech-to-text mishears it |
| "Any request stops a ringing timer" (`timer_stop_any`) | on; the action button also stops a ring |
| Finished speaking detection (`select.echo_dot_3_9c7387_sprechpausen_erkennung`, set in HA) | relaxed: a request ends after 1.25 s of silence; no effect in [conversation mode](#conversation-mode) |
| "End of request" (Requests, experimental) | off |
| Mic level | −23 dBFS |

Volume: 60 %. [`echo-dot-lautstaerke.yaml`](../../kubernetes/apps/homeassistant/config/automations/echo-dot-lautstaerke.yaml) sets it 5 s after the media player comes back, so after a power loss or reboot, but also after any ESPHome reconnect and after an HA restart; a volume set by hand is lost then.

### Music

"Alexa, spiele Musik", "spiele Rock", "spiele Queen auf Spotify", "spiel 1LIVE" plays on the Echo Dot through [Music Assistant](music-assistant.md#voice-control). The set-up steps are there.

- **Start**: [`play_music.yaml`](../../kubernetes/apps/homeassistant/config/scripts/play_music.yaml) (`script.play_music`) takes a radio station, or a genre, artist, album, song or playlist and optionally the service. Without a service it uses Apple Music, and Spotify only if Apple Music finds nothing. A named service is never replaced by the other one.
- **"Spiele Musik"** plays an endless mix of the service's own library, or a "Hits" playlist if the library is empty. A genre plays a matching playlist, or else a radio station.
- **Radio**: the field `radio` plays a live station and ignores the other fields.
  - 1LIVE, WDR 2 and WDR 4 (region Rhein und Ruhr), WDR 5, Deutschlandfunk, RADIO BOB! and STAR FM (both national), ROCK ANTENNE, JAM FM Black Label, bigFM Deutschrap and sunshine live are in the script under `favourites`, with the address of their stream. They need no search and work without radio-browser.info. Spoken forms such as "eins live" or "WDR zwei" are turned into the key; other names go under `aliases`. If a broadcaster moves a stream, change the address there.
  - Every other station is searched on RadioBrowser. It lists many stations several times: the same name wins, then a name that ends in the wish ("FFH" → "Hit Radio FFH"), then one that starts with it, each time the shortest. HA does not get the country, so a name used in several countries can give the wrong station; then add it to `favourites`.
  - When Music Assistant cannot open the stream, the script returns the error at once. Otherwise it waits up to 6 s until HA shows the player playing the station; if that does not happen, it returns the same error.
- **Errors**: the script returns `error` in German when nothing was found, a service is not signed in or not reachable, a station or the radio search is not reachable, or the Dot is not connected to MA.
- **Several requests**: the newest one wins. An older one that is still searching ends without playing.
- **Pause, resume, next, volume**: the built-in Assist tools do this on `media_player.living_room_music` "Musik" ([`living_room_music.yaml`](../../kubernetes/apps/homeassistant/config/media_players/living_room_music.yaml)), a universal player in front of Music Assistant's `media_player.echo_dot_music`. "Musik aus" pauses, "lauter" and "leiser" change the volume by 10 points.
- **Expose only "Musik"**, neither Music Assistant's player nor the ESPHome one. If Music Assistant's player is exposed, HA answers "Spiele Rock" itself in "Claude (de)" and plays the first hit of any service, "lauter" changes only 3 points, and "Musik aus" reports success while the music plays on.

Add to the prompt of Gemini Live:

> Musik: Ruf für jeden Musik- und Radiowunsch play_music auf und fülle nur aus, was gesagt wurde; service nur, wenn Apple Music oder Spotify genannt wurde. Einen Radiosender wie 1LIVE oder WDR 2 schreibst du nur ins Feld radio. Steht in der Antwort error, sag das in einem kurzen Satz, sonst ruf nur play_sound auf. Für Pause, Weiter, nächstes Lied und Lautstärke nimm die Media-Player-Werkzeuge mit dem Namen "Musik". "Musik aus" und, wenn es um die Musik geht, "stopp" bedeuten Pause; beende dafür nicht einfach das Gespräch. "Lauter" und "leiser" ohne Gerät meinen "Musik". Ein Radiosender läuft live, dort gibt es kein nächstes Lied: Sag das kurz, statt ein Werkzeug aufzurufen.

Add to the prompt of Claude:

> Musik: Ruf für jeden Musik- und Radiowunsch play_music auf und fülle nur aus, was genannt wurde; service nur, wenn Apple Music oder Spotify genannt wurde. Einen Radiosender wie 1LIVE oder WDR 2 schreibst du nur ins Feld radio. Sag danach in einem kurzen Satz, was läuft, oder nenne den Fehler aus error. Für Pause, Weiter, nächstes Lied und Lautstärke nimm die Media-Player-Werkzeuge mit dem Namen "Musik". "Musik aus" und "stopp" bedeuten Pause. Ein Radiosender läuft live, dort gibt es kein nächstes Lied: Sag das kurz, statt ein Werkzeug aufzurufen.

Both know that a station is playing only from the same conversation. "Nächstes Lied" in a new one skips nothing, but Claude then says that the next song is playing.

### Sentences

Files in [`custom_sentences/de/`](../../kubernetes/apps/homeassistant/config/custom_sentences/de), installed by copying them to `/config/custom_sentences/de/` and calling `conversation.reload`:

- `room_lights.yaml`: bare room sentences ("Wohnzimmer an", "mach die Küche aus") switch every exposed light of the area, never a cover or switch.
- `heating.yaml`: "Thermostat/Heizung im <Raum> auf 20 Grad" sets the climate entity named "Heizung", also in the bedroom with its second climate entity.
- `air_conditioner.yaml`: "Klimaanlage [im Schlafzimmer] auf 20 Grad" sets "Klimaanlage" from any room; the built-in sentences would set the satellite room's heating.
- `front_door.yaml`: "Wer ist an der Tür?", "Zeig mir die Haustür" and similar run `script.nest_hub_show_front_door`. Without it the built-in sentence for where people are answers "Wer ist an der Tür?" with "Keins", and Claude never gets the question.

Test with Assist, agent "Home Assistant", so the sentence does not reach Claude.

### Doorbell

[`haustuer-klingel.yaml`](../../kubernetes/apps/homeassistant/config/automations/haustuer-klingel.yaml) announces a Ring press on the Echo Dot: volume 90 % for the chime and announcement, then back to the previous level. `tts.google_ai_tts_lite` (voice `sulafat`) speaks the text (`media_id`), because the Gemini Live pipeline cannot. HA keeps the audio in `/config/tts/`, so only the first announcement after a text or voice change, or after that folder is cleared, needs Google. Local alternative: `tts.piper` with `language=de_DE` and no `tts_options`. The trigger is the Ring push `event.haustur_klingeln`, at most one announcement per 30 s.

firebase-messaging 0.4.5, shipped with HA 2026.12, fails on Ring pushes (`binascii.Error: Incorrect padding`). [`ring_fcm_padding_fix.py`](../../kubernetes/apps/homeassistant/config/pyscript/ring_fcm_padding_fix.py) patches it at pyscript startup and reloads Ring. Install: copy it to `/config/pyscript/`, call `pyscript.reload` and check the log for `ring_fcm_padding_fix: patched`. Remove it once HA ships a fixed version (sdb9696/firebase-messaging#50, home-assistant/core#198093).

### Command log

[`voice_debug.py`](../../kubernetes/apps/homeassistant/config/pyscript/voice_debug.py) keeps pipeline runs in `/config/voice_debug/`:

- `assist.log` (rotated at 5 MB, 9 old files): the `assist_pipeline` debug lines (transcript as `speech-to-text result`, VAD timing) and, as `voice_debug.chat` JSON per conversation id, the request, the answer and every tool call with its result. With Gemini Live only the request is logged: tool calls never appear, the text of the answer is missing because `transcribe_gemini` is off.
- `recordings/<device_id>/<pipeline>/<run>/01_stt-*.wav` (16 kHz mono): the audio after the wake word. `configuration.yaml` sets `assist_pipeline: debug_recording_dir: /config/voice_debug/recordings` (needs a restart). The script deletes the oldest runs every hour while the recordings exceed 1 GB.

Install: copy the script to `/config/pyscript/` (pyscript reloads on file change). Fetch: `kubectl -n homeassistant exec deploy/homeassistant -- tar -C /config -cf - voice_debug > voice_debug.tar`. Turn off: delete the script and the `assist_pipeline:` block, restart HA, delete `/config/voice_debug`.

### Naming

Everything code-like (entity_id, area_id, floor_id, file names, YAML keys, comments) is English; only UI names, aliases and spoken sentences are German. A name says what a thing is ("Deckenlicht", "Lichterkette", "Rollo"); the area says where. This holds for devices too: HA builds the friendly name from device name plus entity name, so a device is named after what it switches ("Deckenlicht", "Rollo", "Staubsauger"; a Shelly 2.5 carrying two lights is "Lichtschalter", each channel after its light), and the entity that *is* the device has no name of its own (`use_device_name`, "Main entity of the device"), so it reads "Rollo", not "Rollo Wohnzimmer Rollo". No exposed entity may be named like an area or an area alias, or a bare "<Raum> an" switches it, and no entity is called just "Licht": the built-in sentence "Licht im <Raum> an" then matches it by name and fails in every other room.

| area_id | Name | Aliases | Floor |
|---|---|---|---|
| `living_room` | Wohnzimmer | | `ground_floor` |
| `kitchen` | Küche | | `ground_floor` |
| `dining_room` | Esszimmer | | `ground_floor` |
| `entrance_hall` | Eingang | | `ground_floor` |
| `stairwell` | Treppenhaus | Treppe, Treppenflur | `ground_floor` |
| `gallery` | Galerie | | `ground_floor` |
| `guest_bathroom` | Gäste-WC | Gästetoilette, Gästeklo | `ground_floor` |
| `garden` | Garten | | `ground_floor` |
| `garage` | Garage | | `ground_floor` |
| `bedroom` | Schlafzimmer | | `upper_floor` |
| `dressing_room` | Ankleidezimmer | Ankleide | `upper_floor` |
| `office` | Büro | | `upper_floor` |
| `bathroom` | Badezimmer | Bad | `upper_floor` |
| `utility_room` | Hauswirtschaftsraum | HWR | `basement` |
| `waschraum` | Waschraum | | `basement` |

Floors: `ground_floor` "Erdgeschoss" (0, alias EG), `upper_floor` "Obergeschoss" (1, aliases OG, erste Etage), `basement` "Keller" (-1, alias UG); "Licht im Obergeschoss aus" switches the floor's lights. `waschraum` is the one German area_id; area ids cannot be changed. Most lights are `switch_as_x` wrappers of Shelly or Tasmota relays: the wrapper is exposed, the relay hidden and not exposed. The Echo Dot light ring is not exposed, so "Wohnzimmer an" leaves it alone. The Shelly blinds are devices "Rollo" with the alias "Rollo" on the cover: "Rollo im Wohnzimmer hoch" only matches by alias, because HA reads "Rollo" as device class `blind` and these report `shutter`. The dressing-room blind's Shelly (Plus 2PM, `10.8.30.21`) has firmware 0.14.1, which HA does not support, so its config entry is disabled and `cover.dressing_room` has no state until the firmware is updated.

Exposed to Assist are lights, covers, the Versatile Thermostat heating per room, the air conditioner, the vacuum, room temperatures and humidity, windows and doors, the heating system and hot water, the weather (`weather.forecast_home` "Wetter", for "Wie warm ist es draußen"), media players (for the Echo Dot only [`media_player.living_room_music`](#music)), lists, the [Google calendars](#google-calendar) and the scripts `script.nest_hub_show_dashboard` "Display zurück", `script.nest_hub_show_front_door` "Haustürkamera anzeigen", `script.nest_hub_show_content` "Auf dem Display anzeigen", `script.nest_hub_show_todo_list` "Einkaufsliste oder To-dos anzeigen", `script.add_reminder` "Erinnerung hinzufügen", `script.add_calendar_event` "Termin eintragen", `script.get_calendar_events` "Termine nachsehen" and `script.play_music` "Musik abspielen". Not exposed: the radiator thermostats under the Versatile Thermostats (tado and Sonoff `climate.*`; the Versatile Thermostat overrides any setpoint set on them), `light.all_lights` "Alle Lichter" (it would capture "alle Lichter im <Raum> an"; the built-in "alle Lichter aus" switches all exposed lights off, "alle Lichter an" switches on the satellite's room), the garage door `cover.garagentor` (no voice opening; area `garage`), relays behind `switch_as_x` lights, the raw AC switches (`switch.ac_power`, `switch.bedroom_ac_*`, the AC plug `switch.bedroom_air_conditioner_plug`; the AC is `climate.bedroom_air_conditioner_bedroom` "Klimaanlage"), `switch.server`, `switch.garage_door` (the garage door is `cover.garagentor`), the solar relay, the Robert dock switches, Zigbee2MQTT permit join, ESP32 temperatures, Versatile Thermostat internals (EMA, regulated temperature, window/presence state, "follow underlying temp change") and the Sonoff "smart temperature control" switches.

`switch.dressing_room_vacuum_charger` "Staubsauger" (area `dressing_room`) is the Tasmota plug of the vacuum's charger; it glows while charging. The automation "Vacuum charger schedule" (`automation.bedroom_vacuum_schedule`) switches it on at 10:00 and off at 22:00. "Staubsauger an/aus" switches the plug; the Roborock is `vacuum.robert` "Robert".

Heating: each Versatile Thermostat device is "Heizung" (alias "Thermostat" on its climate entity), and the radiator thermostats under it are devices "Thermostat" with sensors "Temperatur" and "Luftfeuchtigkeit". Window contacts are "Fenster", the garden-door contact "Gartentürkontakt", the garage door's BTHome contact "Torsensor" (device class `garage_door`, no aliases). The Vaillant devices in `utility_room` are "Heizungsanlage" (Außentemperatur, Abwesenheitsmodus), "Heizkreis" (Solltemperatur, Lüftung Boost) and "Warmwasser" (Solltemperatur, Speichertemperatur, Boost); entity_ids stay `*.home_*`. The AC's Tasmota plug "Steckdose Klimaanlage" has the ids `switch.bedroom_air_conditioner_plug` and `sensor.bedroom_air_conditioner_plug_*`; the energy dashboard uses `…_energy_total` and `…_energy_power`.

### Stair light

Two Shelly 1PM Mini Gen3 in area `stairwell`: "Treppenlicht" (hostname `switch-1st-stairs-down`, upper floor) carries the light (~96 W); the automation "Stairs light (1st stairs down): auto-off after 2 min" (`automation.auto_off`) switches it off 2 minutes after it turns on (the Shellys have no auto-off of their own). "Treppentaster unten" (hostname `switch-gf-stairs-up`, ground floor) carries no load and only reports its wall button. The automation "Stairs switch: 'up' toggles 1st-stairs-down light" (`automation.trigger_switch_1st_stairs_down`) toggles the upper relay whenever the lower one changes, so the lower relay's state says nothing about the light. `light.stairwell` "Treppenlicht" wraps the upper relay; both relays are hidden and not exposed.

## Electricity meter sensors

The electricity meter (Tasmota SML) feeds `sensor.tasmota_sml_total_in` and `sensor.tasmota_sml_power_curr`. The energy dashboard uses guarded sensors built on them; `home-dash` shows the raw power (`sensor.tasmota_sml_power_curr`).

| Entity | Where | Available when |
|---|---|---|
| `sensor.power_meter_consumption` | `template:` in `/config/configuration.yaml` | the reading is between a floor just below the current meter reading and 100000 kWh, and at most 1 kWh below or 5 kWh above the previous value |
| `sensor.electricity_meter_consumption_clean` | UI template helper "Stromzähler Verbrauch Clean", used by the energy dashboard | `sensor.power_meter_consumption` is numeric (passthrough) |
| `sensor.power_return_to_grid` | `template:`; integrated by `sensor.energy_return_to_grid` | the power is numeric and within ±45000 W |

- Rule: a bad reading makes the sensor `unavailable`, never 0. No `float(0)` in the `state` of a meter sensor: with `total_increasing`, a drop to 0 counts as a meter reset, and the next good reading adds the whole meter reading to the consumption.
- Corrupt SML readings matter as much as outages: the meter has sent `0`, `999.999` and values above 10^11 kWh, and power values far beyond the house connection. `999.999` can follow directly after an outage, when there is no previous value to compare with; only the floor catches it.
- After a rejected or missing reading the sensor stays `unavailable` for at least 30 s. HA renders the template again on the sensor's own change to `unavailable`, and without the wait it would accept the same bad value at once. Then only floor and ceiling apply, so the sensor cannot get stuck. A wrong value between floor and ceiling that lasts longer than 30 s still gets through.
- **Meter swap:** set the floor in the `availability` template just below the new meter's reading, otherwise the sensor stays `unavailable`. The first reading of the new meter then counts as a reset or a jump; correct the sum as below. If the new meter starts below 1000 kWh, a floor just below its reading does not catch `999.999` after an outage until the reading is past 1000 and the floor is raised above it.
- Do not change the unit or other settings of the Tasmota sensors: that changes their statistics.

To change a template, back up the file (`cp -p /config/configuration.yaml /config/configuration.yaml.bak-$(date +%Y%m%d-%H%M%S)`), edit it, run Developer tools → YAML → Check configuration, then reload template entities; no restart needed. Test it first in a local container of the same HA version: put the `template:` block in its `configuration.yaml`, rename the entity with unique_id `energy_used` to `sensor.power_meter_consumption` (a new HA derives another id from the name), set the source states with `POST /api/states/<entity>` and check normal values, `unavailable`, `unknown`, `0`, `999.999`, a huge value, a small dip, a jump, a template reload and a restart. For `sum`, let the outage cross a 5-minute and an hour boundary and read `recorder/statistics_during_period`.

The guard does not repair past statistics. Make an HA backup first, then correct the wrong hour under Developer tools → Statistics (the ramp icon of the entity) or with the WebSocket command `recorder/adjust_sum_statistics`. The cost sensor `sensor.electricity_meter_consumption_clean_cost` has its own statistics and needs its own correction.

The false jumps up to 2026-12-23 in the statistics of `sensor.power_meter_consumption`, `sensor.electricity_meter_consumption_clean`, its cost sensor and `sensor.energy_return_to_grid` were corrected on 2026-12-23 with `recorder/adjust_sum_statistics`. The state of `sensor.energy_return_to_grid` itself still shows about 7.8e8 kWh; this is harmless, the energy dashboard uses the sum.

## Google Calendar

Core Google Calendar integration, read/write (`google.create_event` works). The OAuth client lives in the calendar owner's Google Cloud project: Web application, redirect `https://my.home-assistant.io/redirect/oauth`, app **published** (in *Testing* the token expires after 7 days). Client ID and secret are in Deadbolt (item `5053`, Google Calendar OAuth: username and password) and HA's application credential "Google Calendar".

Shared household calendar: `calendar.familie_partner`. `calendar.home_*` comes from the heating integration.

Exposed to Assist, so both voice pipelines can answer questions about them: `calendar.familie_partner`, `calendar.hendrik_rudek_googlemail_com`, `calendar.geburtstage` and `calendar.feiertage_in_deutschland`. HA's built-in tool returns only today or the next 7 days (today included) and cannot create events; two scripts do the rest. Anyone in the room can ask the Echo Dot, and the events read go to Google (Gemini Live) or Anthropic (Claude).

- **Create**: "Trag am 5. Januar um 14 Uhr Zahnarzt ein" calls `script.add_calendar_event` ([`add_calendar_event.yaml`](../../kubernetes/apps/homeassistant/config/scripts/add_calendar_event.yaml)). The event goes to `calendar.familie_partner`, or to `calendar.hendrik_rudek_googlemail_com` for "in meinen Kalender"; no other calendar is possible. Without an end time it lasts one hour.
- **Confirmation**: the first call writes nothing. It checks the details and returns the question and a code derived from them; only a second call with that code creates the event, so changed details need a new question. The script then looks for the event in the calendar and reports an error when it is missing.
- **Look up**: `script.get_calendar_events` ([`get_calendar_events.yaml`](../../kubernetes/apps/homeassistant/config/scripts/get_calendar_events.yaml)) reads the four calendars for up to 92 days and 80 events and says when it cut something off. Start and end times of shifts in the calendar are unreliable, so for a title with a time it returns only the date and the title. `first_days_without_shift` lists days without Früh, Spät, Nacht, Bereitschaft or another entry with a time span in its title.
- **Prompts**: both assistants' prompts say that events need a yes first, that they cannot be changed or deleted by voice, and whose shifts Früh, Spät, Nacht and Bereitschaft are.
- **Not possible by voice**: changing or deleting events, repeating events.
- **Install**: like the [Nest Hub](#nest-hub) scripts, then expose both to Assist.

On "Reauthentication required", start the repair in HA and sign in with the owner's account. The flow ends on a blank `/auth/external/callback` page; that is expected.

## Push notifications

Every push goes through `pyscript.notify_persons` ([`notify_persons.py`](../../kubernetes/apps/homeassistant/config/pyscript/notify_persons.py)), never through a `notify.<device>` entity or a fixed device list. At send time it collects every Companion app registration that has push enabled and is logged in with the HA user of one of the given persons, and calls each device's `notify.mobile_app_<device name>`. A newly logged-in phone or tablet therefore gets pushes at once; an app that logs out or is deleted drops out. Fields: `message`, `title`, `persons` (person entities, empty = all persons), `data` (passed to the app: `actions`, `tag`, `push.sound`, …) and `dry_run` (only returns the devices). The response lists `devices` and `failed`.

```yaml
- action: pyscript.notify_persons
  data:
    title: Waschmaschine fertig
    message: Der Waschgang ist abgeschlossen.
    persons: [person.henry]   # optional
```

- Senders: [`waschmaschine-fertig.yaml`](../../kubernetes/apps/homeassistant/config/automations/waschmaschine-fertig.yaml) (all persons), [`erinnerung-faellig.yaml`](../../kubernetes/apps/homeassistant/config/automations/erinnerung-faellig.yaml) (Henry), [`gas-meter-total-lost.yaml`](../../kubernetes/apps/homeassistant/config/automations/gas-meter-total-lost.yaml) (Henry) and [`heating_state.py`](../../kubernetes/apps/homeassistant/config/pyscript/heating_state.py) (all persons). The doorbell is announced on the Echo Dot; Ring's own app pushes the ring itself.
- A device belongs to the person whose HA account the app logged in with, not to the person's `device_trackers`. A tablet logged in with a shared account goes to that account's person.
- Install: copy the file to `/config/pyscript/` (pyscript reloads on change); needs `allow_all_imports` and `hass_is_global`. Check with `pyscript.notify_persons` `dry_run: true` (Developer tools → Actions, "Antwort zurückgeben").

## Heating after a restart and Vaillant pause

[`heating_state.py`](../../kubernetes/apps/homeassistant/config/pyscript/heating_state.py) (pyscript) keeps what each of `climate.living_area_heating`, `climate.sleeping_area_heating`, `climate.office_heating` and `climate.bathroom_heating` should do in `/config/.storage/heating_state`, brings the areas back to it after a start, and switches them off while the Vaillant heating is off. It writes to no other entity.

**Cause**: HA writes all states to `core.restore_state` right after its start, then every 15 minutes and at a clean stop. At the start the Versatile Thermostat (VTherm) entities still show a placeholder `off` without preset, so a crash in the next 15 minutes makes VTherm restore `off`/`none`/7 °C. Seen with VTherm 12.0.0; there is no setting for it, and the release notes up to 14.0.0-beta1 name no fix.

- **Saved state**: mode, preset, and the temperature when no preset is active, from VTherm's `requested_state`, so an open window does not count as `off`. The file is written on every change; only a change in the last moment before a crash (well under a second) can be lost. While an area is not ready or not yet restored, its state is not saved.
- **Restore**: as soon as VTherm reports `is_ready`, which needs all radiator thermostats of the area. The same happens after a reload of VTherm. An area that was off stays off. A change by a person before the restore (app, voice) goes into the saved state and wins. `climate.toggle` and calls from scripts or automations do not count as a person's change then. A change in the first seconds of the start, before pyscript has loaded, is lost.
- **Schedule**: if the area's schedule switched while HA was down and `input_boolean.heating_automation` is on, `comfort` and `eco` become what the schedule wants now. Without a switch, a preset chosen by hand stays. `frost`, `boost` and a set temperature always stay. After a Vaillant pause, `comfort` and `eco` always follow the schedule.
- **Timed presets** of VTherm are not saved; the preset from before comes back.
- **Failure**: after 5 attempts, or 15 minutes without the area getting ready, all persons get one push "Heizung prüfen". An area that gets ready later is still restored. After 5 failed attempts the saved state stays until someone sets the area, or until the next restart.
- **Saved state missing or damaged**: all persons get a push, because the areas are then taken as they are, possibly wrongly `off`. Set each area in the app to what it should do; this is saved again. HA keeps a damaged file as `/config/.storage/heating_state.corrupt.<time>`.

Vaillant pause:

- **Off** means `climate.home_zone_1_circuit_0_climate` is `off` or has the preset `system_off` for 5 minutes (the API reports the two separately). Night setback, away, idle, `unavailable` and `unknown` are not off. The integration polls every 30 minutes, so a change in the Vaillant app arrives late.
- Each area that is on is set to `off` once; its saved state stays. VTherm then sends nothing while the radiator thermostats are off too. If one switches itself on, VTherm switches it off again: on 2026-12-30 the office tado did so at 17:00 and 00:03, which looks like a schedule in the tado app.
- When Vaillant has been on for 5 minutes, the areas get their saved state back. Areas that were off before the pause stay off.
- **An area switched on by hand during a pause** stays on, also after a restart, and this becomes its saved state. Switching it off again then counts as switched off by hand: it stays off after the pause.
- **An area that the pause switched off** ignores a new preset, temperature or another "off" until the pause ends. To keep it off afterwards, switch it on and off once.
- **After a restart**, a pause that was active goes on until Vaillant reports on. Otherwise the areas are restored at once when Vaillant is on, and after 5 minutes when it reports nothing. If it then reports `off`, the pause starts.

Install or update:

```sh
export KUBECONFIG=~/.kube/config-prod
f=kubernetes/apps/homeassistant/config/pyscript/heating_state.py
ts=$(date +%Y%m%d-%H%M%S)
kubectl -n homeassistant exec deploy/homeassistant -- sh -c "for p in pyscript/heating_state.py .storage/heating_state; do [ ! -e /config/\$p ] || cp -p /config/\$p /config/\$p.bak-$ts; done"
kubectl -n homeassistant exec -i deploy/homeassistant -- sh -c 'cat > /config/heating_state.new && mv /config/heating_state.new /config/pyscript/heating_state.py' < "$f"
sleep 30
kubectl -n homeassistant exec deploy/homeassistant -- cat /config/.storage/heating_state
kubectl -n homeassistant logs deploy/homeassistant --since=2m | grep heating_state
```

pyscript loads the file by itself, no restart is needed. Before the first install, check that every area shows what it should do: that becomes the saved state. Without the first-install step below, everyone gets the push about the missing saved state. When Vaillant is off or unavailable, the file is complete only after 5 minutes. It must list four areas with their current mode and preset, and the log no error.

First install only, before the commands above, never for an update: let HA write an empty saved state. HA lists `.storage` only at its start, so a file made by hand is not seen.

```sh
printf '%s\n' 'from homeassistant.helpers.storage import Store' 'Store(hass, 1, "heating_state", atomic_writes=True).async_save({"paused": False, "areas": {}})' | kubectl -n homeassistant exec -i deploy/homeassistant -- sh -c 'cat > /config/s.new && mv /config/s.new /config/pyscript/heating_state_seed.py'
sleep 5
kubectl -n homeassistant exec deploy/homeassistant -- cat /config/.storage/heating_state   # must exist
kubectl -n homeassistant exec deploy/homeassistant -- rm /config/pyscript/heating_state_seed.py
```

`heating_state_seed.py` must be gone before HA restarts, or it empties the saved state.

Remove: the script first, then its saved state. During a pause the areas then stay off: switch them on by hand.

```sh
kubectl -n homeassistant exec deploy/homeassistant -- rm /config/pyscript/heating_state.py
sleep 5
kubectl -n homeassistant exec deploy/homeassistant -- rm /config/.storage/heating_state
```

Test: change a preset in the app and check that the file follows. Test restarts and the pause only in a local container of the same HA version with VTherm, pyscript and fake radiator thermostats, not on the live HA.

## Gas meter

A Tasmota reader on the meter (`10.8.30.27`) counts pulses of 0.01 m³ as `sensor.tasmota_counter_c1`. [`gas-meter-accumulate.yaml`](../../kubernetes/apps/homeassistant/config/automations/gas-meter-accumulate.yaml) adds each increase since `input_number.gas_last_counter` to `input_number.gas_total`. `sensor.gas_meter_total` publishes the total to the Energy dashboard; it lives in `/config/configuration.yaml`:

```yaml
template:
  - sensor:
      - name: "Gas Meter Total"
        unique_id: gas_meter_total
        unit_of_measurement: "m³"
        device_class: gas
        state_class: total_increasing
        availability: "{{ states('input_number.gas_total') | float(0) > 0 }}"
        state: "{{ states('input_number.gas_total') }}"
```

- `gas_total` is a UI helper (0–1000000, step 0.01, m³), `gas_last_counter` a YAML helper in `configuration.yaml` (0–10000000, step 1). Neither may get `initial`: it would reset them on every restart.
- Pulses that arrive while HA is down are added with the first raw update after the start. Never sync `gas_last_counter` to the raw counter at start: that discards them.
- `gas_last_counter` at 0 means its restore was lost: the next raw update sets it without counting, so the pulses in between are missing. Recalibrate.
- `gas_total` unavailable or 0: the sensor is unavailable (a published 0 would book the whole reading as consumption later), counting stops, and [`gas-meter-total-lost.yaml`](../../kubernetes/apps/homeassistant/config/automations/gas-meter-total-lost.yaml) sends Henry a push after one minute, and again after each restart until it is fixed.
- After a power loss the reader goes back to its midnight value. The automation then only moves `gas_last_counter`. Lost are at most the pulses since the reader's last report plus those while it was off. `TelePeriod` is 60 s since 2026-12-23.
- Until 2026-12-23 15:59 UTC the reader counted twice per meter revolution (pulse intervals alternated between 9 s and 75 s), so consumption booked before that is too high. The cause is probably contact bounce on release, which `CounterDebounce` 1000 does not cover; `CounterDebounceLow` and `CounterDebounceHigh` are 500 ms since then. To check: at a constant flow the pulse intervals must be even, not alternating short and long.
- Install: replace the automations by `id` in `/config/automations.yaml` (back it up first, see [Update the automation](#update-the-automation)), then reload automations; after a change to the sensor, reload template entities.

### Recalibrate

`total_increasing` books every jump of the sensor as consumption, so a correction has two parts:

1. Read the meter. If `gas_last_counter` differs from `sensor.tasmota_counter_c1`, set it to the raw value first. Then set `input_number.gas_total` to the reading (Developer tools → Actions → `input_number.set_value`). Note the jump: new total minus the last valid value `sensor.gas_meter_total` published (never 0 after a lost total). Gas that was really used but not counted is real consumption: leave that part of the jump in the sum and correct only the rest.
2. Wait for the next 5-minute statistics run, then send over the WebSocket API, with the start of the 5-minute period that contains the jump:

```json
{"type": "recorder/adjust_sum_statistics", "statistic_id": "sensor.gas_meter_total",
 "start_time": "<5-minute start, UTC>", "adjustment": -12.34, "adjustment_unit_of_measurement": "m³"}
```

Sums corrected this way so far (UTC): 2026-04-13 18:00 (-5050) and 19:00 (-4915.11), 2026-05-29 13:00 (-56.15), 2026-12-23 15:30 (-4587).

## Samsung washer (LocalThings)

The washer (`10.8.30.34`, vlan3-iot, fixed IP in UniFi, model `DA_WM_TP1_21_COMMON`) runs over the custom integration [LocalThings](https://github.com/mbillow/localthings) 0.42.0 (OCF/CoAP over DTLS on the LAN, no Samsung account). There is no HACS: to update, replace `/config/custom_components/localthings` with the content of the release's `localthings.zip` and restart HA.

Entities used by the automations, dashboards and `nest-display`:

| Entity | Meaning |
|---|---|
| `sensor.waschraum_waschmaschine_vorgangsstatus` | phase (`wash`, `rinse`, `spin`, `finish`, `idle`, …); stays `finish` after the washer powers off |
| `sensor.waschraum_waschmaschine_fortschritt` | progress in percent |
| `sensor.waschraum_waschmaschine_fertigstellungszeit` | expected end (timestamp); `…_restzeit` is the remaining time in minutes |
| `binary_sensor.waschraum_waschmaschine_stromversorgung` | power; goes `off` when the washer powers itself off |
| `sensor.waschraum_waschmaschine_maschinenzustand` | UI template helper "Waschmaschine Maschinenzustand": maps `…_maschinenzustand_lokal` (`active`/`idle`/`pause`) to `run`/`stop`/`pause` |

The washer has no door sensor and no power sensor (W). These entity ids are set by hand in the entity registry; after re-adding the integration, rename them again. The SmartThings entry "Mein Zuhause" is disabled, its entities are named `*_smartthings`; enabling it needs a paid SmartThings Developer Plan and a Personal Access Token.
