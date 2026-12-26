# Music Assistant

Music server for Home Assistant (MA 2.11, `kubernetes/apps/music-assistant`). It gets the music from Apple Music or Spotify and serves it to players as an HTTP stream.

| What | Address | Reachable from |
|---|---|---|
| Web UI and API | `https://music.rudek.dev` (Traefik, pod port 8095) | LAN, login required |
| API from HA | `http://music-assistant.music-assistant.svc.cluster.local:8095` | cluster |
| Audio stream | `http://10.8.10.94:8097` (MetalLB) | LAN, including vlan3 |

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

## Home Assistant players

A `media_player` that exists only in HA, such as the Echo Dot (ESPHome), needs two parts in MA:

1. Settings → System → Home Assistant → Connect: URL `https://home.rudek.dev`, sign in as an HA **administrator**. MA reads the supported audio formats of an ESPHome player from the HA diagnostics, which only administrators can read.
2. On the same page, "Home Assistant players" → Add, then choose the player.

MA then calls `media_player.play_media` in HA with a URL on `10.8.10.94:8097` and `bypass_proxy`, so HA passes the URL on and the player fetches the audio **directly from MA**. The Echo Dot (vlan3) must therefore reach `10.8.10.94:8097`; no UniFi rule blocks vlan3 → vlan1.

The HA integration "Music Assistant" is the opposite direction (MA players and `music_assistant.play_media` in HA). Voice control needs both.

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
