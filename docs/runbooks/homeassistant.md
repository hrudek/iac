# Home Assistant

Git holds the sources under `kubernetes/apps/homeassistant/config/`; HA keeps the live copies in `/config` (`.storage`, `automations.yaml`). Copy UI edits back to Git.

- Never run heavy commands inside the HA pod (recursive `grep`/`find`, loading the database or large `.storage` files): the 2 GiB limit OOM-kills HA. `kubectl cp` files out instead.
- After an HA restart, check that the four Versatile Thermostat `climate.*_heating` entities are `heat` with their usual preset; they can come back `off`.

## Nest Hub

The Nest Hub "Wohnzimmer" (`10.8.30.36`, vlan3-iot on SSID "Susi IoT", `media_player.wohnzimmer`) shows dashboard `nest-hub-v2` via Google Cast; `nest-hub` (V1) is the fallback. The automation [`nest-hub-dashboard.yaml`](../../kubernetes/apps/homeassistant/config/automations/nest-hub-dashboard.yaml) keeps it there, since the hub has no touch lock: it recasts 10 s after the hub falls back to its home screen or ambient mode (`off`, no `app_id`), after an HA start and every 10 min as a fallback, and stops any other cast app (YouTube, Spotify, a cast from a phone) after 10 s and casts the dashboard again. Digital Wellbeing filters and Quick Gestures (off) are set by hand in the Google Home app.

| What | Value |
|---|---|
| Internal and external URL | `https://home.beary.cloud`; must resolve and have a valid certificate from vlan3 (DHCP DNS `1.1.1.1`, so the public Cloudflare record) |
| Cast integration | known host `10.8.30.36` (mDNS does not cross VLANs). After a hub reset or Wi-Fi rejoin the hub can come back with a new Cast UUID: HA then adds a second `media_player`, and the automation's `media_player.wohnzimmer` stays unavailable until the new entity is renamed to it |
| Network | SSID "Susi IoT" (vlan3-iot), fixed IP in UniFi. A per-client VLAN override does not work for Wi-Fi clients here: to move the hub, rejoin it to the SSID in the Google Home app. USG rule "Block trusted → Nest Hub" (LAN_IN, drop vlan2-trusted → `10.8.30.36`) keeps phones off the hub; otherwise Android shows HA's permanent cast session as a "Home Assistant Lovelace · Wohnzimmer" media notification. HA casts from vlan1 and is not affected |
| Quit helper | `pyscript.nest_hub_quit_cast_app` ([`nest_hub_cast.py`](../../kubernetes/apps/homeassistant/config/pyscript/nest_hub_cast.py)), needs pyscript `allow_all_imports: true`; call `pyscript.reload` after a change |
| `sensor.grid_power` | template helper: `sensor.tasmota_sml_power_curr` with unit W (setting a unit on the Tasmota sensor would change its statistics) |
| `input_boolean.wasche_wartet` | UI helper "Wäsche wartet", set by the automation [`waesche-wartet.yaml`](../../kubernetes/apps/homeassistant/config/automations/waesche-wartet.yaml) (install like the one below, id `waesche_wartet`). The washer has no door sensor and `vorgangsstatus` stays `finish` after it powers off, so the display shows "Wäsche fertig" only from this flag: until the washer is switched on again, at most one hour |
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

### V1 dashboard

Raw configuration editor, paste [`nest-hub.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub.yaml). One screen at 1024x600 without scrolling, even with every alert tile visible. Give every tile `tap_action`, `hold_action`, `double_tap_action` and `icon_tap_action` (otherwise a tap opens a dialog). No pop-ups, sliders or navigation: the hub's CPU is too slow.

The footer shows `sensor.love_note`, a UI template helper. Its lines are private and exist only in HA (and its backups). To recreate: Helpers → Template sensor `Love note`:

```jinja
{%- set lines = ["<line 1>", "<line 2>"] -%}
{{ lines[now().date().toordinal() % (lines | count)] }}
```

### V2 page (`nest-display`)

[`nest-hub-v2.yaml`](../../kubernetes/apps/homeassistant/config/dashboards/nest-hub-v2.yaml) is a full-screen webpage card for `https://nest.prod.beary.cloud/`, served by [`kubernetes/apps/nest-display`](../../kubernetes/apps/nest-display). The cast receiver is cross-origin and cannot use the HA session, so nginx proxies only the needed `GET`s and adds the token itself.

- Token: HA user "Nest Display" (`system-read-only`), Deadbolt item `nest-display-ha-token` (tag "Infra", field `notes`). The pod reads it from the hand-made Secret `nest-display/nest-display` (key `HA_TOKEN`): after rotating, update the Deadbolt item and recreate the Secret with its line in [k3s-prod.md](k3s-prod.md#4-argo-cd-and-the-app-secrets), which also says how to restart the pod. Revoke by deleting the user.
- Page: edit `manifests/site/`; test with `?now=2026-12-11T15:10`. Calendar event times are wrong; the page parses them from the title (`Spät 13:00 - 20:30 Uhr`).
- Waste pickups: nginx proxies the public ENNI feed (`abfallkalender.enni.de/ics-kalender/drosselstrasse`, no login) as `/abfall.ics`; the page loads it hourly, keeps only Gelber Sack, Papier ("Blaue Tonne") and Restabfall (`WASTE` in `app.js`) and lists the next pickup day under "Demnächst" until noon on that day.

- Alexa timers: the page polls the Alexa Devices sensors `sensor.*_nachster_timer` (`TIMERS` in `app.js`, allowlisted in `values.yaml`) every 10 s and counts down each running timer to the second. Only the next timer per device exists; a new Echo needs an entry in both places.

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

## Alexa Devices

Core integration, logged in with the Amazon account; Amazon's 2FA must use an authenticator app (SMS codes are refused). Each Echo/Fire TV gets `Nächster Timer`, `Nächster Wecker` and `Nächste Erinnerung` timestamp sensors, `unavailable` when nothing is scheduled. On "Reauthentication required", log in again in the UI with a fresh OTP code.

## Voice

Local speech services, added in HA as Wyoming Protocol integrations:

| Service | Host:port | Model |
|---|---|---|
| Parakeet (STT) | `10.8.10.20:10300` (devbox, Docker) | OpenAI `gpt-transcribe` (cloud) since 2026-12-22, Whisper `small` int8 (faster-whisper) as fallback; German, vocabulary prompt |
| Whisper (STT, fallback) | `whisper.whisper.svc.cluster.local:10300` | `base-int8`, German, beam size 1 |
| Piper (TTS) | `piper.piper.svc.cluster.local:10200` | `de_DE-kerstin-medium` |

Parakeet runs from `ansible/roles/parakeet_stt` (`/opt/parakeet-stt`, container `parakeet-stt-parakeet-1`). Deploy only this role, under Deadbolt for the OpenAI key (the role refuses to run without it):

```sh
cd ansible
deadbolt run --env OPENAI_API_KEY="deadbolt://OpenAI API key/credential" -- \
  ansible-playbook playbooks/devbox.yml --tags parakeet_stt -c local -K
```

**OpenAI first** (`parakeet_stt_openai_model: gpt-transcribe`): the server sends each command as WAV to OpenAI's transcription API with the same vocabulary prompt, and falls back to the local model when the call fails or takes longer than `parakeet_stt_openai_timeout` (4 s); the log line says `(openai)` or `(local)`. The key is the Deadbolt item "OpenAI API key" (tag "Infra"), written by the role to `/opt/parakeet-stt/openai.env` (root, 0600). The audio of every command (after the wake word) goes to OpenAI. Local only: `parakeet_stt_openai_model: ''`. On the 13 real Echo Dot recordings of 2026-12-21/22: `gpt-transcribe` 12 right, median 0.5 s; `gpt-4o-transcribe` 12, 0.5 s; `gpt-4o-mini-transcribe-2025-12-15` 10; `whisper-1` 12, ~1.3 s; local Whisper small 7, ~1.9 s. The one all missed ("Küche aus" → "schalte aus") lost the room in the audio. The model repo, commit and file checksums are the role defaults; the server downloads the files into the volume `parakeet-stt_models` on first start and refuses files whose checksum differs. To change the model, edit the defaults, run the devbox playbook and delete the old model folder from the volume.

The service is still called Parakeet (entity `stt.parakeet_wyoming`); the role runs one of three engines (`parakeet_stt_model_type`): `whisper` (deployed since 2026-12-18), `canary` or `transducer` (Parakeet TDT v3). Parakeet v3 has no language setting and heard a 1 s "Wohnzimmer an" as "What's the balance?"; Canary pins German but has no way to expect particular words. Whisper takes `parakeet_stt_prompt`, a list of the areas and exposed device names, and recognizes those far more often on the Echo Dot's far-field audio: on the 7 real commands recorded after "Wake word in request" was switched on, Whisper small with the prompt got 6 (one lost its "an"), Canary 4, Parakeet v3 5. It costs ~1.7 s per command instead of 0.3 s (4 CPUs); `temperature=0.0` keeps it at one pass, the default retries took up to 10 s on unclear audio. Add new rooms or devices to the prompt. Since 2026-12-20 it also has "Timer, Minuten": without them, Whisper heard "Timer" as "Treppenleimer", "Teilant", "Tiber" or a list of room names; on the 18 recordings of 2026-12-19/20 the right keywords went from 18 to 21 of 27, at the same speed. Example sentences in the prompt scored 23, but on noise Whisper then wrote out a whole example ("schalte das Licht im Esszimmer aus") and once took "Küche aus" for "Timer aus", so the prompt stays a word list. Back to Canary: `parakeet_stt_model_type: canary` with repo `csukuangfj/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8`, revision `9077164e0d3dd1d5353743e89ceaa1d3a770838c` and its three sums (role defaults of #58). Back to Parakeet v3: `parakeet_stt_model_type: transducer`, repo `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8`, revision `47ae16ffe8296c615b38407145d645adf5f9e8c0` and its four sums (role defaults of #49).

Benchmark 2026-12-18 on devbox (4 CPUs, as deployed): 20 German commands synthesized by Piper, slowed or sped up, filtered, with reverb and pink noise, plus two real Echo Dot recordings; word error rate over 90 words, latency per command:

| Model | WER | Exact | Median | Max |
|---|---|---|---|---|
| **canary-180m-flash int8, `de` (deployed until 2026-12-18)** | 10 % | 16/22 | 0.28 s | 0.47 s |
| parakeet-tdt-0.6b-v3 int8 (before) | 13 % | 15/22 | 0.25 s | 0.36 s |
| parakeet-primeline (German fine-tune of v3) int8 | 16 % | 13/22 | 0.32 s | 0.44 s |
| NVIDIA FastConformer de int8 | 16 % | 12/22 | 0.12 s | 0.16 s |
| Whisper large-v3-turbo int8, `de`, beam 5 | 11 % | 16/22 | 9.7 s | 10.8 s |
| Whisper large-v3-turbo int8, `de`, beam 1 | 17 % | 15/22 | 8.1 s | 9.7 s |
| Whisper small int8, `de` | 22 % | 9/22 | 1.6 s | 5.2 s |
| Whisper base int8, `de` (as on homebase) | 46 % | 3/22 | 0.56 s | 1.7 s |

Whisper turbo recognizes about as well as Canary but takes ~30× as long on CPU. The real "Wohnzimmer an" recording failed in every model (the speech is ~1 s and indistinct), so judge further changes on real recordings from `/config/voice_debug/recordings/`.

Benchmark 2026-12-17, 13 German commands synthesized by Piper (1.2–3.4 s), latency from end of audio to transcript, word errors out of 86:

| Model | Median | Max | Word errors |
|---|---|---|---|
| parakeet-tdt-0.6b-v3 int8 (deployed) | 0.30 s | 0.47 s | 3 |
| Parakeet Ultra int8 (`leogaudin/sherpa-onnx-nemo-parakeet-ultra-int8`) | 0.34 s | 0.50 s | 4 |
| Orukeet v0.1.0 int8 (`oruk/orukeet`) | 0.29 s | 0.43 s | 5 |
| Whisper base-int8 on homebase | 4.35 s | 5.69 s | 17 |

Whisper on homebase: `small-int8` took ~8 s for a 4 s phrase, `base-int8` ~6 s; change `--model` in `kubernetes/apps/whisper/values.yaml`. Models download once into each app's PVC.

- **Conversation agent**: Anthropic integration "Claude", `conversation.claude_conversation`, model `claude-haiku-5-5` since 2026-12-22 (was `claude-sonnet-5-5`; Haiku answers faster), thinking off, effort low, prompt caching "Full" (system prompt and tools), web search on (max 3), LLM API "Assist". The German voice prompt asks for short plain-text answers and, after switching or setting a device, only "Okay." Since 2026-12-18 it also says that requests come from speech-to-text and may be misheard: since 2026-12-22, for lights the clearly most likely reading is carried out with just "Okay." ("Küche Haus" → Küche aus, "esht immer aus" → Esszimmer aus); a short question ("Esszimmer aus?", the Echo keeps listening for the answer) only comes when two rooms or devices fit equally, an/aus cannot be told, or it is heating, the air conditioner or blinds. Only the latest request is switched: on 2026-12-22 a confirmed "Wohnzimmer an" also switched on the dressing room from an earlier misheard "Wohnzimmer, Ankleidezimmer". Before that, every misheard request got a question back and nothing was switched on a guess. Since 2026-12-20 it also lists how "Timer" gets misheard ("Tiber", "Teilant", "Tyler", "China", "Treppenleimer"): a request that sounds like "Timer aus" checks the timer status and cancels a running timer instead of asking about lights. Edit the prompt in the UI (Claude → "Claude conversation" → reconfigure); the second step keeps the model options. Short commands spoken straight after the wake word ("Alexa, Esszimmer …") are the ones Whisper still mishears, about 1 in 7. The API key is only in HA's config entry; the owner should add it to Deadbolt as item "Anthropic API key (Home Assistant)", tag "Infra".
- **Satellite**: device "Echo Dot" (area `living_room`), ESPHome integration at `10.8.30.103:26053`, `assist_satellite.echo_dot_3_9c7387_assist_satellit`, wake word "Alexa" on the device. With the area set, local commands for devices in the same area answer with a confirmation tone instead of speech. Echo settings page `http://10.8.30.103:28931` (login by pressing the action button): noise reduction on; **"Wake word in request" on** since 2026-12-18. Off, the Echo cuts the audio where it thinks the wake word ends; spoken straight on, that took the start of the command with it ("Alexa, Wohnzimmer an" reached STT as "…mmer an" and came out as "T S F" or "eins eins"). On, STT hears "Alexa Wohnzimmer an", and the server strips the leading wake word (`parakeet_stt_strip_prefixes`, `--strip-prefix`) so HA's local sentences still match. **"Any request stops a ringing timer"** (`timer_stop_any`) on since 2026-12-20: whatever is said after "Alexa" while a timer rings stops it, however STT hears it. Without it only "Alexa, stop" does; "Alexa, Timer aus" goes to HA, which has forgotten the finished timer, so on 2026-12-19 seven tries over the ringing tone did not stop it. The action button also stops a ring. Finished speaking detection (`select.echo_dot_3_9c7387_sprechpausen_erkennung`) is **relaxed** since 2026-12-22: HA ends a request after 1.25 s of silence instead of 0.7 s, because 3 of 20 commands lost their end at a short pause ("Wohnzimmer." for "Wohnzimmer an"); it costs ~0.5 s per command. The Echo's own "end of request" (web UI, Requests, experimental) stays off: it only ends a request sooner, when other voices keep the room loud. Mic level is −23 dBFS (found so on 2026-12-20; default −26): speech already arrives at about −27 dB, and loud commands peak near −1 dBFS.
- **Pipeline** "Claude (de)" (preferred, selected on the Echo Dot): Parakeet STT (Whisper small, German), `prefer_local_intents` on (HA handles simple commands itself, the rest goes to Claude), TTS Google Translate (`google_translate`, cloud, female; trial). Piper `de_DE-kerstin-medium` is the local alternative; Microsoft neural voices (Katja, Amala, Seraphina) via Azure Speech are the candidates if a more natural voice is wanted.
- **Room commands**: [`custom_sentences/de/room_lights.yaml`](../../kubernetes/apps/homeassistant/config/custom_sentences/de/room_lights.yaml) adds bare room sentences ("Wohnzimmer an", "mach die Küche aus", "Schlafzimmer ausschalten") as `HassTurnOn`/`HassTurnOff` with `domain: light`, so they switch every exposed light of the area and never a cover or switch. The built-in German sentences need the word "Licht" ("Licht im Wohnzimmer an"). Install: copy the file to `/config/custom_sentences/de/` and call `conversation.reload`; no restart needed. [`heating.yaml`](../../kubernetes/apps/homeassistant/config/custom_sentences/de/heating.yaml) maps "Thermostat/Heizung im <Raum> auf 20 Grad" to `HassClimateSetTemperature` with the name "Heizung": the built-in sentences match the area only, and set-temperature needs exactly one climate entity, so they fail in the bedroom next to the air conditioner. [`air_conditioner.yaml`](../../kubernetes/apps/homeassistant/config/custom_sentences/de/air_conditioner.yaml) maps "Klimaanlage [im Schlafzimmer] auf 20 Grad" to the name "Klimaanlage" from any room; the built-in sentences count "Klimaanlage" as a word for heating and would set the satellite room's heating. Test with Assist (Settings → Voice assistants → Assist, agent "Home Assistant") so the sentence does not reach Claude.
- **Doorbell**: [`haustuer-klingel.yaml`](../../kubernetes/apps/homeassistant/config/automations/haustuer-klingel.yaml) announces a Ring press on the Echo Dot within seconds: volume 90 % for the chime and announcement, then back to the previous level. Trigger is the Ring push (`event.haustur_klingeln`) only, at most one announcement per 30 s; Ring's history poll (`sensor.front_door_last_activity`) is not used, it arrives 1–3 min late.
- **Command log**: pipeline runs are kept in `/config/voice_debug/` by size, not age, so real recordings for troubleshooting and benchmarks stay available after days without a command. [`voice_debug.py`](../../kubernetes/apps/homeassistant/config/pyscript/voice_debug.py) writes `assist.log` (rotated at 5 MB, 9 old files `assist.log.1`…`.9`, ~50 kB a day; the hourly files `assist.log.2026-12-*` predate this and can go): the `assist_pipeline` debug lines (STT transcript as `speech-to-text result`, VAD timing) and, as `voice_debug.chat` JSON per conversation id, what was asked, the answer, and every tool call with its result. HA records the audio the satellite streams after the wake word (`recordings/<device_id>/<pipeline>/<run>/01_stt-*.wav`, 16 kHz mono, ~32 kB/s) because `configuration.yaml` has `assist_pipeline: debug_recording_dir: /config/voice_debug/recordings` (needs a restart). The wake word runs on the Echo Dot, so nothing is recorded between commands. Every hour (and at start) the script deletes the oldest runs while the recordings exceed 1 GB, about 6000 commands at ~160 kB each. Install: copy the file to `/config/pyscript/` (pyscript reloads on file change, or call `pyscript.reload`). Fetch for analysis: `kubectl -n homeassistant exec deploy/homeassistant -- tar -C /config -cf - voice_debug > voice_debug.tar`. Turn off: delete `/config/pyscript/voice_debug.py` and the `assist_pipeline:` block, then restart HA (the logger handler stays until then); delete `/config/voice_debug`.
- **Ring push fix**: firebase-messaging 0.4.5 (HA 2026.11) fails on every Ring push since early December 2026 (`binascii.Error: Incorrect padding`, FcmPushClient shuts down; FCM now sends `crypto-key: dh=…;p256ecdsa=…` unpadded). [`ring_fcm_padding_fix.py`](../../kubernetes/apps/homeassistant/config/pyscript/ring_fcm_padding_fix.py) patches `FcmPushClient._decrypt_raw_data` at pyscript startup and reloads Ring. Install: copy it to `/config/pyscript/` and call `pyscript.reload`; check the log for `ring_fcm_padding_fix: patched`. Remove it once HA ships a fixed firebase-messaging (upstream sdb9696/firebase-messaging#50, home-assistant/core#198093). Re-auth in December 2026 gave HA a new Ring hardware id; the old entry under Ring app → Control Center → Authorized Client Devices can go.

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

Floors: `ground_floor` "Erdgeschoss" (0, alias EG), `upper_floor` "Obergeschoss" (1, aliases OG, erste Etage), `basement` "Keller" (-1, alias UG); "Licht im Obergeschoss aus" switches the floor's lights. `waschraum` is a German area_id from before the rule; area ids cannot be changed. Most lights are `switch_as_x` wrappers of Shelly or Tasmota relays: the wrapper is exposed, the relay hidden and not exposed. The Echo Dot light ring is not exposed, so "Wohnzimmer an" leaves it alone. The Shelly blinds are devices "Rollo" with the alias "Rollo" on the cover: "Rollo im Wohnzimmer hoch" only matches by alias, because HA reads "Rollo" as device class `blind` and these report `shutter`. The dressing-room blind's Shelly (Plus 2PM, `10.8.30.21`) answers on the network, but its firmware 0.14.1 is too old for HA (repair "unsupported firmware", current 1.3.3), so its config entry stays disabled and `cover.dressing_room` has no state until the firmware is updated.

Exposed to Assist are lights, covers, the Versatile Thermostat heating per room, the air conditioner, the vacuum, room temperatures and humidity, windows and doors, the heating system and hot water, the weather (`weather.forecast_home` "Wetter", for "Wie warm ist es draußen"), media players and lists. Not exposed: the radiator thermostats under the Versatile Thermostats (tado and Sonoff `climate.*`; the Versatile Thermostat overrides any setpoint set on them), `light.all_lights` "Alle Lichter" (it would capture "alle Lichter im <Raum> an"; the built-in "alle Lichter aus" switches all exposed lights off, "alle Lichter an" switches on the satellite's room), the garage door `cover.garagentor` (no voice opening; area `garage`), relays behind `switch_as_x` lights, the raw AC switches (`switch.ac_power`, `switch.bedroom_ac_*`, the AC plug `switch.bedroom_air_conditioner_plug`; the AC is `climate.bedroom_air_conditioner_bedroom` "Klimaanlage"), `switch.server`, `switch.garage_door` (the garage door is `cover.garagentor`), the solar relay, the Robert dock switches, Zigbee2MQTT permit join, ESP32 temperatures, Versatile Thermostat internals (EMA, regulated temperature, window/presence state, "follow underlying temp change") and the Sonoff "smart temperature control" switches.

`switch.dressing_room_vacuum_charger` "Staubsauger" (area `dressing_room`) is the Tasmota plug of the vacuum's charger; it glows while charging. The automation "Vacuum charger schedule" (`automation.bedroom_vacuum_schedule`) switches it on at 10:00 and off at 22:00. "Staubsauger an/aus" switches the plug; the Roborock is `vacuum.robert` "Robert".

Heating: each Versatile Thermostat device is "Heizung" (alias "Thermostat" on its climate entity), and the radiator thermostats under it are devices "Thermostat" with sensors "Temperatur" and "Luftfeuchtigkeit". Window contacts are "Fenster", the garden-door contact "Gartentürkontakt", the garage door's BTHome contact "Torsensor" (device class `garage_door`, no aliases). The Vaillant devices in `utility_room` are "Heizungsanlage" (Außentemperatur, Abwesenheitsmodus), "Heizkreis" (Solltemperatur, Lüftung Boost) and "Warmwasser" (Solltemperatur, Speichertemperatur, Boost); entity_ids stay `*.home_*`. The AC's Tasmota plug "Steckdose Klimaanlage" has the ids `switch.bedroom_air_conditioner_plug` and `sensor.bedroom_air_conditioner_plug_*`; the energy dashboard uses `…_energy_total` and `…_energy_power`, and renaming in the entity registry kept their statistics.

### Stair light

Two Shelly 1PM Mini Gen3 in area `stairwell`: "Treppenlicht" (hostname `switch-1st-stairs-down`, upper floor) carries the light (~96 W); the automation "Stairs light (1st stairs down): auto-off after 2 min" (`automation.auto_off`) switches it off 2 minutes after it turns on (the Shellys have no auto-off of their own). "Treppentaster unten" (hostname `switch-gf-stairs-up`, ground floor) carries no load and only reports its wall button. The automation "Stairs switch: 'up' toggles 1st-stairs-down light" (`automation.trigger_switch_1st_stairs_down`) toggles the upper relay whenever the lower one changes, so the lower relay's state says nothing about the light. `light.stairwell` "Treppenlicht" wraps the upper relay; both relays are hidden and not exposed.

## Google Calendar

Core Google Calendar integration, read/write (`google.create_event` works). The OAuth client lives in the calendar owner's Google Cloud project: Web application, redirect `https://my.home-assistant.io/redirect/oauth`, app **published** (in *Testing* the token expires after 7 days). Client ID and secret are in Deadbolt (item `5053`, Google Calendar OAuth: username and password) and HA's application credential "Google Calendar".

Shared household calendar: `calendar.familie_partner`. `calendar.home_*` comes from the heating integration.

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

- Senders: only [`waschmaschine-fertig.yaml`](../../kubernetes/apps/homeassistant/config/automations/waschmaschine-fertig.yaml) (all persons). The doorbell is announced on the Echo Dot; Ring's own app pushes the ring itself.
- A device belongs to the person whose HA account the app logged in with, not to the person's `device_trackers`. A tablet logged in with a shared account goes to that account's person.
- Install: copy the file to `/config/pyscript/` (pyscript reloads on change); needs `allow_all_imports` and `hass_is_global`. Check with `pyscript.notify_persons` `dry_run: true` (Developer tools → Actions, "Antwort zurückgeben"). On 2026-12-20 it listed Henry, Henry’s iPad and iPhone duo for Henry; SM-S911B and SM-S948B for Angelina.

## Samsung washer (LocalThings)

The washer (`10.8.30.34`, vlan3-iot, fixed IP in UniFi, model `DA_WM_TP1_21_COMMON`) runs over the custom integration [LocalThings](https://github.com/mbillow/localthings) (OCF/CoAP over DTLS on the LAN, no Samsung account, no cloud quota). There is no HACS: the release zip is unpacked by hand into `/config/custom_components/localthings` (v0.42.0, 2026-12-18), then HA restarts. To update, replace the folder with the new release's `localthings.zip` and restart.

The LocalThings entities carry the entity IDs of the old SmartThings device, so automations, both dashboards and `nest-display` work unchanged:

| Entity | Source |
|---|---|
| `sensor.waschraum_waschmaschine_vorgangsstatus` | LocalThings "Fortschritt" (`wash`, `rinse`, `spin`, `finish`, `idle`, …) |
| `sensor.waschraum_waschmaschine_fortschritt` | "Fortschritt in Prozent" |
| `sensor.waschraum_waschmaschine_fertigstellungszeit` | "Voraussichtliches Ende" (timestamp); `…_restzeit` is the remaining time in minutes |
| `binary_sensor.waschraum_waschmaschine_stromversorgung` | "Betrieb"; goes `off` when the washer powers itself off |
| `sensor.waschraum_waschmaschine_maschinenzustand` | UI template helper "Waschmaschine Maschinenzustand": maps `…_maschinenzustand_lokal` (`active`/`idle`/`pause`) to the old SmartThings values `run`/`stop`/`pause` that the dashboards and `app.js` check |

Also renamed to the old IDs: `…_fernsteuerung` (LocalThings "Intelligente Steuerung", remote control), `select.…_schleuderstufe`, `select.…_wassertemperatur`. LocalThings has no power sensor (W): the `modern-home` Waschraum pop-up shows `…_restzeit` instead of "Leistung", and "Spülgänge" is now `select.…_spulgange` (was a number).

The SmartThings entry "Mein Zuhause" is disabled, its entities renamed to `*_smartthings`. Since 2026-12-15 the SmartThings API needs a paid Developer Plan; without it every call returns `402 PaymentRequiredError` ("exceeded its API quota and is temporarily blocked"), which pysmartthings does not map, so HA 2026.11 only logged `Field "subscription_id" … is missing`. HA 2026.12 needs a Personal Access Token and the plan: without it, setup ends in `entitlement_required` (`GET /v1/apps` answers 403).
