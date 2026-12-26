# Music Assistant

Music server for Home Assistant (MA 2.11, `kubernetes/apps/music-assistant`). It gets the music from Apple Music or Spotify and sends it to the players.

| What | Address | Reachable from |
|---|---|---|
| Web UI and API | `https://music.rudek.dev` (Traefik, pod port 8095) | LAN, login required |
| API from HA | `http://music-assistant.music-assistant.svc.cluster.local:8095` | cluster |
| Audio stream | `http://10.8.10.94:8097` (MetalLB) | LAN, including vlan3; not used by the Echo Dot |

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

### Spotify

- Needs Premium (Duo and Family count); free accounts do not work.
- The account sign-in goes through `https://music-assistant.io/callback`, which sends the browser back to `music.rudek.dev`. No own developer app needed.
- Playback needs a second step, depending on the engine:

| Engine | Needs | In this deployment |
|---|---|---|
| Spotify Soloist (default) | consent to the download, a personal key from `developer.spotify.com/dashboard/soloist`, one pairing from the Spotify app | **pairing is blocked**: MA announces "Music Assistant Pairing" by mDNS, which does not leave the pod network |
| librespot (deprecated, removed in MA 2.12) | an account that already used librespot in the past year | works without mDNS with "Use a web browser instead": copy the URL of the error page back into MA |

Two untested ways to pair Soloist once, both with the phone on vlan1 or mDNS forwarded between the VLANs: run MA with `hostNetwork: true` for the pairing (through a PR), or, without a deployment change, forward the pairing port from a LAN host such as devbox and advertise `_spotify-connect._tcp` there by mDNS during the 300 s pairing window. Start with Apple Music if both are available.

## Echo Dot

The Echo Dot is a **Sendspin** player: MA opens a connection to `10.8.30.103:28928` and sends the audio over it. Do not also add it under "Home Assistant players". That way plays through the ESPHome media player, which has no pause or next, stops at the wake word and drops spoken answers and the doorbell while music plays.

- **Address**: mDNS does not reach the pod, so the address is entered by hand: Settings → Sendspin → advanced → "Manual IP addresses for discovery" = `10.8.30.103:28928`. The port is required; MA's default is 8928.
- **Pairing**: automatic once MA is connected to HA (Settings → System → Home Assistant → Connect: URL `https://home.rudek.dev`, sign in as an HA **administrator**). MA then reads the pairing token from the Dot through HA. By hand: enable the diagnostic sensor `sensor.echo_dot_3_9c7387_sendspin_pairing_token`; its value is a secret.
- **While music plays**: the wake word lowers the music by 16 dB ("Music ducking" on the Dot's settings page) until the answer ends. Tones, answers and the doorbell play over it. The action button pauses and resumes.
- **Volume**: music and speech share one volume.

## Voice control

"Alexa, spiele Rock auf Spotify" calls `script.play_music` in HA, which searches MA and starts the music on the Dot. How it behaves and the prompts: [Home Assistant → Music](homeassistant.md#music).

HA cannot tell MA which service to use, but it can act as an MA user. So each service has its own MA user, who may use only that service:

| MA user (role User) | May use |
|---|---|
| `apple_music` | Apple Music |
| `spotify` | Spotify |

Share each music source only with its user, never with everyone, or the choice of service is lost. Nobody signs in as these users; give them random passwords.

### Set it up

Do the steps in order; each one can stay in place if a later one fails. **User** marks steps that need a personal login.

| # | Step | Check | Undo |
|---|---|---|---|
| 1 | **User**: create the MA admin ([First login](#first-login)) | `/auth/me` without login gives 401, login works | – |
| 2 | **User**: connect MA to HA as an HA administrator ([Echo Dot](#echo-dot)) | MA shows Home Assistant as connected | remove the Home Assistant plugin in MA |
| 3 | Enter the Dot's address in the Sendspin settings | the Dot is an available player in MA; a radio station plays on it | clear the address |
| 4 | Create the MA users `apple_music` and `spotify` | both are listed under Settings → Users | delete them |
| 5 | **User**: sign in to [Apple Music](#apple-music), then share the source only with `apple_music`. The same for [Spotify](#spotify) and `spotify`, now or later | a song plays on the Dot from the MA UI | remove the music source |
| 6 | HA: add the integration "Music Assistant" with `http://music-assistant.music-assistant.svc.cluster.local:8095` and sign in as the MA admin (**User**, unless the login is in Deadbolt). Rename the Dot's new player to `media_player.echo_dot_music`, area Wohnzimmer | the entity is `idle`; pause and volume work from HA | delete the integration |
| 7 | HA: back up `configuration.yaml`, copy [`media_players/`](../../kubernetes/apps/homeassistant/config/media_players) to `/config/media_players/`, add `media_player: !include_dir_merge_list media_players`, check the configuration, restart HA. Rename `media_player.musik` to `media_player.living_room_music`, area Wohnzimmer | the entity follows the Dot's state and volume | restore the backup, restart |
| 8 | HA: back up `scripts.yaml`, add [`play_music.yaml`](../../kubernetes/apps/homeassistant/config/scripts/play_music.yaml), reload scripts | Developer tools → Actions → `script.play_music` with genre "Rock" plays and returns `status: Läuft`; with a nonsense artist it returns `error` | restore the backup, reload |
| 9 | HA: expose `media_player.living_room_music` and `script.play_music` to Assist; stop exposing `media_player.echo_dot_3_9c7387_media_player`; do not expose `media_player.echo_dot_music` | no other player of the Dot is exposed | reverse the three settings |
| 10 | HA: save both old prompts, then add the [Music paragraph](homeassistant.md#music) to each | "Alexa, spiele Musik", "Alexa, lauter", "Alexa, Musik aus", "Alexa, weiter" | restore the prompts |

Step 7 restarts HA: heating, lights and voice are gone for about a minute.

### Test on the device

These could not be tested without the logins and the Dot:

- "Spiele Musik", a genre, an artist, a song with its artist, a playlist, each once with "auf Spotify": right music, and how long until it starts. Above 15 s Gemini gives up although the music may still start.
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
