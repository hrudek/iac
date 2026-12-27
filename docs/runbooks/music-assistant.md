# Music Assistant

Music server for Home Assistant (MA 2.11, `kubernetes/apps/music-assistant`). It plays Apple Music on the Echo Dot by voice, and it can make the Dot a playback device in the Spotify app ([Spotify Connect](#spotify-connect)).

| What | Address | Reachable from |
|---|---|---|
| Web UI and API | `https://music.rudek.dev` (Traefik, pod port 8095) | LAN, login required |
| API in the cluster | `http://music-assistant.music-assistant.svc.cluster.local:8095` | cluster; the HA integration uses `https://music.rudek.dev` |
| Audio stream | `http://10.8.10.94:8097` (MetalLB) | LAN, including vlan3; not used by the Echo Dot |
| Spotify Connect | `10.8.10.71:8099` (`kubernetes/apps/spotify-connect-bridge`) | LAN, no login; answers only while MA runs a Connect device |

- The init container `set-addresses` writes the internal URL and the published stream IP to `/data/settings.json` on every start; changes to these two in the UI are lost. If the stream IP changes, change `STREAM_IP` and the Service annotation together.
- `10.8.10.94` is in the MetalLB `auto` pool and pinned by annotation.
- The stream port has no login: stream URLs contain a session ID. It serves no UI or API.
- The pod is not on the LAN segment, so players that need mDNS or UPnP discovery (AirPlay, Cast, DLNA, Sonos) are not found. The MA team does not support Kubernetes or players in another VLAN.
- Stay on stable releases; the MA docs forbid switching a database between stable and beta.

## First login

Until an admin exists, `/setup` is open for 15 minutes after each start, and anyone on the LAN can create the admin. Do it right after the first deployment. To open it again:

```sh
export KUBECONFIG=~/.kube/config-prod
kubectl -n music-assistant rollout restart deploy/music-assistant
kubectl -n music-assistant rollout status deploy/music-assistant
```

Open `https://music.rudek.dev/setup` and store the login in Deadbolt. After that, every API command needs a login or token.

## Music services

Do every sign-in in a desktop browser at `https://music.rudek.dev`, because the callbacks return to that address. The browser must resolve the name through the LAN DNS; nothing has to be reachable from the internet.

### Apple Music

- Needs a paid subscription. No developer account.
- Settings → Music → Add a music source → Apple Music → sign in with the Apple ID in the pop-up. The page is served by MA itself and returns to `music.rudek.dev`.
- The token expires after 180 days; then sign in again.
- If the pop-up fails, enter the `media-user-token` cookie of `music.apple.com` under the advanced settings.
- AAC 256 kbit/s. Apple does not officially support this playback.

## Spotify Connect

Anyone in the home WiFi opens the Spotify app and picks the Echo Dot as the playback device, with their own account. Spotify is not a voice service and not a music source in MA: "Alexa, spiele Rock auf Spotify" only answers that the Dot has to be picked in the Spotify app.

The MA plugin "Spotify Connect" runs one device per connected player, here only the Dot. Its engine is Spotify Soloist, Spotify's own headless client.

### How phones find the Dot

Assumed until the live test, because Spotify does not document it for Soloist: the device is announced by mDNS as `_spotify-connect._tcp` with a random port and a `CPath` in the TXT record, and answers `getInfo`, as in Spotify's [ZeroConf API](https://developer.spotify.com/documentation/commercial-hardware/implementation/guides/zeroconf). None of this leaves the pod network. The pod `spotify-connect-bridge` runs in the host network of homebase and closes this gap:

- It listens only on the pod interface `cni0`, for announcements with the address of the MA pod, and announces the device on vlan1 as `music-assistant-connect` with the address `10.8.10.71:8099`. UniFi repeats mDNS into the other VLANs. The app shows the name the device itself reports, not this one.
- It forwards port 8099 to the device's port. Only the sign-in handover of the app uses it; the audio comes from the internet.
- It forwards only while the port answers a valid `getInfo`, and never to MA's fixed ports (8094, 8095, 8097, 8927). MA's AirPlay remote port changes and is not on that list; only the `getInfo` check keeps it closed. It checks every 5 s and drops a wrong target by itself.
- A device on the LAN cannot forge an announcement. A pod in the cluster that may send raw packets still can, because all pods share `cni0`. It could make the Dot disappear. A pod that takes over the MA pod's address (ARP) could probably also answer `getInfo` itself and receive the Spotify sign-in; this is reasoned, not tested. Run no untrusted pods in this cluster.
- A new port or a new MA pod is picked up by itself. When the device is gone, the bridge says goodbye on the LAN. After a hard kill of the bridge, phones may show the device until its records expire after 120 s.
- It shows one device. With a second connected player, one of the two stays invisible.
- MA is unchanged: its UI is still reachable only through Traefik. The host network was not used for MA itself, because that would open port 8095 without TLS on the LAN.

### Set it up

Not done yet. The **user** creates the key, everything else is for the agent. Merging the bridge alone changes nothing visible: without a device it announces nothing.

| # | Who | Step | Check | Undo |
|---|---|---|---|---|
| 1 | agent | Merge the bridge and let Argo CD sync it | the log ends with `Watching pod …`; the MA pod was not restarted | [Remove an app](new-app.md#remove-an-app) |
| 2 | **user** | With one Premium account, create a key at `developer.spotify.com/dashboard/soloist` and store it in Deadbolt as "Spotify Soloist" | the item exists | delete the key there |
| 3 | agent | In MA, check that the Dot's player is called "Echo Dot"; the voice hint uses this name | Settings → Players | rename it back |
| 4 | **user** or agent with the user's OK | MA → Settings → Plugins → add "Spotify Connect". Engine: Spotify Soloist. Agree to the download from Spotify, enter the key, choose **only** the Echo Dot | the plugin loads without an error | remove the plugin |
| 5 | agent | In the plugin's options set "Advertised device name" to "Player name only". Leave the volume behavior on "Player volume only" | the [checks](#checks) find "Echo Dot" | "Player name \| Music Assistant" |
| 6 | **user** | Phone on SSID "Susi": Spotify app → devices → Echo Dot, play a song. Repeat with a Free account | it plays on the Dot | – |
| 7 | agent | Update the [voice control](#remove-spotify-from-voice-control) | "Alexa, spiele Rock auf Spotify" gives the hint | restore the script |

- **Key**: MA stores it encrypted in `/data`. Spotify says ["The key is for the person who generated it"](https://developer.spotify.com/documentation/soloist/concepts/authentication), it must not be shared with other users and each Soloist user must generate their own. It does not say whether others may play through the device; MA's documentation says Free and Premium accounts can.
- **Voice**: Spotify's [Developer Policy](https://developer.spotify.com/policy), effective 7 January 2027, says "Do not create an agent or assistant (including any AI agent or AI assistant) or any SDA that enables a user to control Spotify with their voice, eyes, haptics, or any other gesture or biological output". It names neither Soloist nor an exception for private setups. "Alexa, Pause", "weiter" and "nächstes Lied" while Spotify plays are such voice control; the user decides whether to keep them.
- **Expiry**: a Soloist build stops working 90 days after its build date. MA replaces it in time, which needs internet access.
- **Rollback**: remove the plugin in MA; the device disappears from the apps within seconds. If the bridge is no longer wanted either, follow [Remove an app](new-app.md#remove-an-app) with `spotify-connect-bridge`: reverting the PR alone leaves its pod and port 8099 running. Skip its last step, because the namespace `music-assistant` belongs to MA.

### Several accounts

Spotify does not document this. From the source of the MA plugin:

- **The Dot is idle, somebody else used it last**: any account can take it over in its app. The last account stays signed in on the Dot until then, also across restarts.
- **Somebody else is playing**: the takeover signs the first account out, which stops the music in MA. The new account then plays. Nobody is asked first.

Test live: that the takeover works while music plays, how long the gap is, whether the first person sees a message, and whether the last account also sees the Dot away from home.

### While Spotify plays

From the source of MA and the plugin; test each once on the Dot:

| Request | What happens |
|---|---|
| "Alexa, Pause", "weiter", "nächstes Lied" | goes to Spotify; the app shows it too |
| "Alexa, lauter" | changes the Dot's volume. The slider in the app has no effect and stays at 100 %. "Sync Spotify app volume" connects the two, but the Dot's speech and doorbell share this volume, so a slider at 0 mutes them |
| "Alexa, spiele Rock" | Apple Music replaces Spotify, and the app drops the Dot. To return, pick the Dot in the app again |
| "Weiter" after Spotify moved to another device or was replaced | open: it may start the last Apple Music queue or nothing |
| Doorbell, answers, tones | play over the music, which goes on, as with Apple Music: they reach the Dot from HA, not through MA |

### Remove Spotify from voice control

Live steps, in this order. Voice keeps working in between.

1. HA: back up `scripts.yaml`, replace `play_music` with the new [`play_music.yaml`](../../kubernetes/apps/homeassistant/config/scripts/play_music.yaml), reload scripts. Check: `script.play_music` with service "spotify" returns the hint as `error` and leaves the music alone; genre "Rock" still plays.
2. The prompts stay as they are: they already pass "Spotify" as `service` and speak the `error`.
3. MA: check that no music source "Spotify" exists and none is shared with the MA user `spotify`, then delete that user. Keep `apple_music`.

## Echo Dot

The Echo Dot is a **Sendspin** player: MA opens a connection to `10.8.30.103:28928` and sends the audio over it. Do not also add it under "Home Assistant players". That way plays through the ESPHome media player, which has no pause or next, stops at the wake word and drops spoken answers and the doorbell while music plays.

- **Address**: mDNS does not reach the pod, so the address is entered by hand: Settings → Sendspin → advanced → "Manual IP addresses for discovery" = `10.8.30.103:28928`. The port is required; MA's default is 8928.
- **Pairing**: automatic once MA is connected to HA (Settings → System → Home Assistant → Connect: URL `https://home.rudek.dev`, sign in as an HA **administrator**, or paste a long-lived token of one into the advanced field `token`). MA then reads the pairing token from the Dot through HA. By hand: enable the diagnostic sensor `sensor.echo_dot_3_9c7387_sendspin_pairing_token`; its value is a secret.
- **Unpair**: first remove the Home Assistant connection in MA, or MA pairs again by itself. Then, while the Dot is connected, choose Unpair in its player settings in MA (advanced), and last clear the manual address. Both sides forget the pairing.
- **While music plays**: the wake word lowers the music by 16 dB ("Music ducking" on the Dot's settings page) until the answer ends. Tones, answers and the doorbell play over it. The action button pauses and resumes.
- **Volume**: music and speech share one volume.

## Voice control

"Alexa, spiele Rock" calls `script.play_music` in HA, which searches MA and starts the music on the Dot. How it behaves and the prompts: [Home Assistant → Music](homeassistant.md#music).

HA cannot tell MA which service to use, but it can act as an MA user. The MA user `apple_music` (role User) may use only Apple Music, so voice requests never reach another source. Share Apple Music only with this user. Nobody signs in as it; give it a random password.

### Set it up

Done on 26 December 2026.

Do the steps in order. You can stop after any finished step: the voice assistants see nothing new until step 9, as long as steps 6 and 7 hide their players.

**Agent** steps need the login from Deadbolt ("Music Assistant") and, for HA, a long-lived token of an HA administrator. Only the Apple sign-in needs the **user**. **Dot** marks the steps that change the Echo Dot: together they pair it with MA.

| # | Who | Step | Check | Undo |
|---|---|---|---|---|
| 1 | agent | Create the MA admin ([First login](#first-login)) | `/auth/me` without login gives 401, login works | – |
| 2 | agent, **Dot** | Connect MA to HA with the administrator's token ([Echo Dot](#echo-dot)), named "Music Assistant" in HA | MA shows Home Assistant as connected | remove the connection in MA, revoke the token in HA |
| 3 | agent, **Dot** | Enter the Dot's address in the Sendspin settings; MA then pairs the Dot | the Dot is available and "paired" in MA; "White noise" from the built-in source Ambient Sounds plays on it (no account needed) | [unpair](#echo-dot): remove the HA connection (step 2), Unpair, clear the address |
| 4 | agent | Create the MA user `apple_music` | it is listed under Settings → Users | delete it |
| 5 | **user**, then agent | User: sign in to [Apple Music](#apple-music). Agent: **at once** share the source only with `apple_music`; until then a new source is open to every MA user | a song plays on the Dot from the MA UI | remove the music source |
| 6 | agent | HA: add the integration "Music Assistant" with `https://music.rudek.dev` and sign in as the MA admin. The Home Assistant app in Executor stops at this sign-in; use the browser or a script with an HA admin login. The cluster address does not work here, because the browser opens the login at this URL. **At once** stop exposing the Dot's new player to Assist: HA exposes new media players by itself, and until then "Spiele Rock" and "Lauter" go wrong. Then rename it to `media_player.echo_dot_music` and set the area Wohnzimmer on its **device**; HA refuses an area on the entity | the player is not exposed; pause and volume work from HA | delete the integration |
| 7 | agent | HA: back up `configuration.yaml`, copy [`media_players/`](../../kubernetes/apps/homeassistant/config/media_players) to `/config/media_players/`, add `media_player: !include_dir_merge_list media_players`, check the configuration, restart HA. **At once** stop exposing the new `media_player.musik` until step 9. Rename it to `media_player.living_room_music`, area Wohnzimmer (on the entity, it has no device) | the entity follows the Dot's state and volume and is not exposed | restore the backup, restart |
| 8 | agent | HA: back up `scripts.yaml`, add [`play_music.yaml`](../../kubernetes/apps/homeassistant/config/scripts/play_music.yaml), reload scripts | Developer tools → Actions → `script.play_music` with genre "Rock" returns `status: Läuft` and plays, with a nonsense artist `error`; before step 5 it returns the error "Apple Music ist in Music Assistant nicht angemeldet …" | restore the backup, reload |
| 9 | agent | HA: expose `media_player.living_room_music` and `script.play_music` to Assist; stop exposing `media_player.echo_dot_3_9c7387_media_player` | "Musik" is the only exposed player of the Dot | reverse the three settings |
| 10 | agent | HA: save both old prompts, then add the [Music paragraph](homeassistant.md#music) to each. The Gemini Live options form returns the API key in clear text, so do not print it | someone at the Dot says "Alexa, spiele Musik", "Alexa, lauter", "Alexa, Musik aus", "Alexa, weiter" | restore the prompts |

Step 7 restarts HA: heating, lights and voice are gone for about a minute.

### Test on the device

These could not be tested without the logins and the Dot:

- "Spiele Musik", a genre, an artist, a song with its artist, a playlist: right music, and how long until it starts. Above 15 s Gemini gives up although the music may still start. If Apple Music does not answer, the error comes after 8 s.
- Wake word while music plays at 70 %, and "Alexa" followed at once by "stopp".
- After a spoken answer the microphone stays open and the music stays low for 12 s: is the music taken for speech?
- Doorbell during music: the announcement is audible, the music gets louder with the volume for a moment, and the old volume returns.
- "Weiter" after a long pause, and playing after a restart of the MA pod.

## Checks

```sh
export KUBECONFIG=~/.kube/config-prod
kubectl -n argocd get application music-assistant app-volumes coredns
kubectl -n music-assistant get pod,pvc,ingress,certificate
kubectl -n music-assistant get svc music-assistant-stream    # EXTERNAL-IP 10.8.10.94
kubectl -n music-assistant logs deploy/music-assistant -c app | grep 'Started streamserver'
dig +short @10.8.10.92 music.rudek.dev                       # 10.8.10.90
dig +short @10.8.10.20 music.rudek.dev                       # 10.8.10.90, after the devbox playbook
curl -s https://music.rudek.dev/info                         # base_url https://music.rudek.dev
curl -s http://10.8.10.94:8097/info                          # same server_id
curl -s -o /dev/null -w '%{http_code}\n' https://music.rudek.dev/auth/me    # 401
```

Spotify Connect, from devbox:

```sh
kubectl -n argocd get application spotify-connect-bridge
kubectl -n music-assistant logs deploy/spotify-connect-bridge | tail -n 3
uv run --no-project --with zeroconf python - <<'EOF'    # 10.8.10.71, port 8099, CPath; None if not announced
from zeroconf import Zeroconf
service = "_spotify-connect._tcp.local."
info = Zeroconf().get_service_info(service, f"music-assistant-connect.{service}", 5000)
print(info and (info.parsed_addresses(), info.port, info.properties))
EOF
curl -s 'http://10.8.10.71:8099<CPath>?action=getInfo'    # remoteName "Echo Dot"
```

| Log line of the bridge | Meaning |
|---|---|
| only `Listening` | no MA pod found |
| `Watching pod` and nothing after it | the pod announces no device: plugin missing, failed, or the Dot not connected to MA |
| `Dropped …` again and again | the announced port gives no valid `getInfo`: Soloist differs from the assumption above |
| `Announced on the LAN`, but the phone does not show the Dot | mDNS between the VLANs, or the phone is not in the home WiFi |
