# UniFi controller

UniFi OS Server with the Network application on the OCI instance `unifi` (Always Free A1, 2 OCPU / 4 GB, Ubuntu 24.04 aarch64, `eu-frankfurt-1`). It manages the sites Drosselstr. 17a (this home network), Dachsberg and Default; see [AGENTS.md](../../AGENTS.md#unifi-sites).

| Name | Points to | Use |
|---|---|---|
| `unifi.beary.cloud` | public IP, **unproxied** | device inform (`:8080`), STUN (`:3478/udp`), web UI (`:443`, self-signed) |
| `unifi-api.rudek.dev` | public IP, proxied by Cloudflare | API clients, the Executor app `unifi-network` |
| `unifi.tail22a17.ts.net` | Tailscale (`tag:server`) | SSH as `ubuntu` |

## Build

Two stacks, applied in this order:

- [`terraform/stacks/oci-network`](../../terraform/stacks/oci-network/README.md): VCN `cloud-vcn`, internet gateway, public subnet.
- [`terraform/stacks/oci-unifi`](../../terraform/stacks/oci-unifi/README.md): NSG `unifi-nsg`, instance `unifi`, DNS record `unifi.beary.cloud`. `terraform/stacks/cloudflare-rudek-dev` reads its `public_ip` for `unifi-api.rudek.dev`.

Credentials come from 1Password through `op run` (references in the stack READMEs): "Dev Keys/OCI API key terraform", "Dev Keys/Tailscale auth key unifi" and the cert-manager Cloudflare token. The Tailscale key must be a one-time key tagged `tag:server`; it ends up in the instance metadata and the S3 state.

cloud-init ([template](../../terraform/stacks/oci-unifi/templates/cloud-init.tftpl)) installs podman and Tailscale, runs the UniFi OS Server installer from `unifi_deb_url` in `main.tf` and opens the host firewall:

- iptables INPUT accept TCP 443, 8080, 11443 and UDP 3478 (STUN), 10001 (discovery); NAT 443 → 11443; saved with `netfilter-persistent`.
- The NSG allows the same ports plus Tailscale (UDP 41641). OCI images drop everything not listed in iptables, so a port needs both.

The compute module ignores later changes to `metadata` and the image and has `prevent_destroy`: editing the template or rotating the auth key never touches the running instance.

## Inform URL

Every device must inform to **`http://unifi.beary.cloud:8080/inform`**: by name, never by IP, so a new controller only needs a DNS change. A device that points elsewhere (stays "disconnected" after a move) is fixed over SSH with the site's device credentials:

```sh
ssh <device-user>@<device-ip> 'set-inform http://unifi.beary.cloud:8080/inform'
```

To move the controller, change the DNS record content through a PR to `oci-unifi` (or rebuild the instance, which changes `public_ip`). Never revert a merged cutover PR to roll back; open a new PR that sets the record to the wanted address.

## Backups

| What | Where |
|---|---|
| Network autobackups (`.unf`, monthly on the 1st, settings only) | on the instance: volume `uosserver_var_lib_unifi`, `backup/autobackup/` |
| Cold copies of the old controller (2026-12-07): full host tar, volume tar, image, all `.unf`, installer | NAS `tank/backup/unifi-rebuild-2026-12` (snapshots `@pre-oci-rebuild`, `@post-cutover`); `final-old-host/` holds the last copy after the cutover |

There is no scheduled full backup of the new instance yet. Before risky work, take a cold copy as in step 1 below.

## Layout on the host

- systemd units `uosserver.service` (runs as user `uosserver`, uid/gid 1002) and `uosserver-updater.service` (root; auto-updates UniFi OS Server).
- Rootless podman, storage in `/home/uosserver/.local/share/containers/storage`; subuid/subgid `uosserver:231072:65536`. Container uid 0 is host 1002, container uid N is host 231072+N−1 (files owned by 232068 are container uid 997).
- Seven named volumes under `storage/volumes/`: `uosserver_persistent`, `uosserver_var_log`, `uosserver_data` (unifi-core, PostgreSQL), `uosserver_srv`, `uosserver_etc_rabbitmq_ssl`, `uosserver_var_lib_mongodb`, `uosserver_var_lib_unifi` (Network app, MongoDB on 127.0.0.1:27117, autobackups).
- `/var/lib/uosserver/server.conf` holds the installed version and the console UUID; a restore keeps the old UUID so devices and the UniFi account stay paired.

## Restore onto a new host

### Version rule

The installer version must equal the version of the data. `uosserver-updater` auto-updates UniFi OS Server on the host, so the running version can be newer than `unifi_deb_url` in `oci-unifi/main.tf` and the inventory. The old host was installed as 5.1.19 and auto-updated to 5.1.42; installing 5.1.19 and restoring 5.1.42 data is a downgrade and does not start. Read `APP_VERSION` from the backup's `var/lib/uosserver/server.conf` (or the backup notes), download that installer from ui.com, verify its sha256, and set `unifi_deb_url` in the repo to it (PR) before building the new instance.

Keep the old controller running until step 6 succeeds. Devices follow `unifi.beary.cloud`, so the DNS change is the switch.

### 1. Cold backup of the source

On the source host, stop the controller so the databases are consistent:

```sh
mkdir -p /tmp/unifi-backup && cd /tmp/unifi-backup
sudo systemctl stop uosserver.service uosserver-updater.service
sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman ps -a     # uosserver must be Exited
# if not: sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman stop -t 120 uosserver
sudo tar --numeric-owner --xattrs --xattrs-include='*' --acls -I 'zstd -T0 -6' \
  -C /home/uosserver/.local/share/containers/storage -cpf uosserver-volumes.tar.zst volumes
sudo tar --numeric-owner --xattrs --xattrs-include='*' --acls -I 'zstd -T0 -6' \
  -C / -cpf uosserver-full-host.tar.zst home/uosserver var/lib/uosserver
sha256sum *.tar.zst > SHA256SUMS
sudo systemctl start uosserver-updater.service uosserver.service   # keeps serving devices until the DNS switch
```

Copy the files to the NAS, run `sha256sum -c` there and snapshot the dataset. Changes made on the old controller after this point are not in the backup, so avoid configuration changes until the cutover.

### 2. Install the same version on the new host and check the IDs

cloud-init runs the installer from `unifi_deb_url`. To install by hand instead:

```sh
wget -O /tmp/uos '<installer URL for APP_VERSION>'
echo '<vendor sha256>  /tmp/uos' | sha256sum -c
chmod +x /tmp/uos && echo y | sudo /tmp/uos
```

Then check:

```sh
id uosserver                               # uid=1002 gid=1002
grep uosserver /etc/subuid /etc/subgid     # uosserver:231072:65536 in both
sudo grep -E 'APP_VERSION|CONTAINER_VERSION' /var/lib/uosserver/server.conf   # as in the backup
```

If the IDs differ, fix them before restoring (create `uosserver` with uid/gid 1002 and the same subuid/subgid range before the installer runs, or `usermod`/`groupmod` and edit `/etc/subuid`/`/etc/subgid`), otherwise every restored file has the wrong owner.

### 3. Copy the backup to the new host

The NAS dataset `tank/backup/unifi-rebuild-2026-12` holds two layouts:

| Layout | Folder | Files | Restore path |
|---|---|---|---|
| (a) full host | `unifi-backup-20261207/` (before the cutover; top-level `MANIFEST.sha256` covers this folder, `installer/`, `notes/` and `tfstate/`; `final-old-host/` has its own `SHA256SUMS`) | `uosserver-full-host.tar.zst` (container storage, image, volumes and `/var/lib/uosserver`), `uosserver-volumes.tar.zst`, `SHA256SUMS` | 5a |
| (b) volumes only | `final-old-host/` (newest, after the cutover) | `uosserver-volumes.tar.zst`, `var-lib-uosserver.tar.zst`, `SHA256SUMS` | 5b |

Use the newest backup. From a machine that can read the dataset (SMB share `backup`, or the NAS shell), with `D=<dataset mount>`:

```sh
ssh ubuntu@unifi mkdir -p /tmp/restore
# (a) full host
scp $D/unifi-backup-20261207/{uosserver-full-host.tar.zst,uosserver-volumes.tar.zst,SHA256SUMS} ubuntu@unifi:/tmp/restore/
# (b) volumes only
scp $D/final-old-host/{uosserver-volumes.tar.zst,var-lib-uosserver.tar.zst,SHA256SUMS} ubuntu@unifi:/tmp/restore/
```

On the new host, verify the copy, install zstd and read the version and console UUID from the backup itself. Note the UUID for step 5; never paste it into the repo or a ticket.

```sh
cd /tmp/restore
sha256sum -c --ignore-missing SHA256SUMS     # (a): the two copied tars OK; (b): all files OK
sudo apt-get install -y zstd
# (a)
tar -I zstd -xOf uosserver-full-host.tar.zst var/lib/uosserver/server.conf | grep -E '^(UOS_UUID|APP_VERSION|CONTAINER_VERSION)='
# (b)
tar -I zstd -xOf var-lib-uosserver.tar.zst var/lib/uosserver/server.conf | grep -E '^(UOS_UUID|APP_VERSION|CONTAINER_VERSION)='
```

`APP_VERSION` and `CONTAINER_VERSION` must match the fresh install from step 2 (version rule). Reading the full-host tar takes a few minutes because tar scans the whole archive.

### 4. Stop the fresh install and move it aside

```sh
sudo systemctl stop uosserver.service uosserver-updater.service
sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman ps -a     # uosserver must be Exited
# if not: sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman stop -t 120 uosserver
sudo loginctl terminate-user uosserver || true      # then: pgrep -u uosserver shows nothing
sudo mv /home/uosserver/.local/share/containers /home/uosserver/.local/share/containers.fresh
sudo cp -a /var/lib/uosserver /var/lib/uosserver.fresh
```

### 5. Restore

Do not restore `/etc/passwd`, `/etc/group`, `/etc/subuid` or `/etc/subgid` from a backup; the IDs were matched in step 2.

**5a. Full host** (layout a): replaces container storage (image, libpod database, volumes) and `/var/lib/uosserver`, 1:1.

```sh
cd / && sudo tar --numeric-owner --xattrs --xattrs-include='*' --acls -I zstd -xpf /tmp/restore/uosserver-full-host.tar.zst \
  home/uosserver var/lib/uosserver
```

**5b. Volumes only** (layout b, or when 5a does not start): keep the fresh container storage and image, swap in the data and the old `/var/lib/uosserver` (same version, so its binaries and `server.conf` fit), then remove the container so the service recreates it with the old UUID.

```sh
sudo rm -rf /home/uosserver/.local/share/containers
sudo cp -a /home/uosserver/.local/share/containers.fresh /home/uosserver/.local/share/containers
sudo tar --numeric-owner --xattrs --xattrs-include='*' --acls -I zstd -xpf /tmp/restore/uosserver-volumes.tar.zst \
  -C /home/uosserver/.local/share/containers/storage          # overwrites volumes/*/_data
cd / && sudo tar --numeric-owner --xattrs --xattrs-include='*' --acls -I zstd -xpf /tmp/restore/var-lib-uosserver.tar.zst \
  var/lib/uosserver
sudo systemctl start user@1002.service
sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman rm uosserver
```

Check either way:

```sh
sudo ls -ln /home/uosserver/.local/share/containers/storage/volumes/uosserver_var_lib_unifi/_data   # owner 232068
sudo grep -E '^(UOS_UUID|APP_VERSION)=' /var/lib/uosserver/server.conf   # same values as read from the backup in step 3
```

### 6. Start and check

`loginctl terminate-user` also stopped the user's systemd instance, which rootless podman needs. Start it first, or `uosserver.service` fails:

```sh
sudo systemctl start user@1002.service
sudo systemctl start uosserver-updater.service uosserver.service
sudo -u uosserver XDG_RUNTIME_DIR=/run/user/1002 podman ps      # (healthy) after 5–10 min
curl -sk https://127.0.0.1:11443/api/system | jq '.name, .deviceState'
sudo iptables -S INPUT | grep -E 'dport (443|8080|11443|3478|10001)'   # see Build; NSG must match
```

Then log in at `https://<new public IP>:11443` with the owner account, check the sites (Default, Drosselstr. 17a, Dachsberg) and the Network version, point `unifi.beary.cloud` at the new IP (PR to `oci-unifi`) and watch the devices reconnect: Drosselstr. 17a has 6 devices; Dachsberg has 7, of which the U7LT has been offline since 2026-07. The Executor app `unifi-network` (`/api/s/s9humrm0/stat/device`) should list all of them with `state` 1 and `last_seen` under 2 minutes. Afterwards remove the leftovers:

```sh
sudo rm -rf /home/uosserver/.local/share/containers.fresh /var/lib/uosserver.fresh /tmp/restore
```

### Fallback: Network settings only

On a fresh install of the same Network version: Network → Settings → System → Backups → Restore, upload the newest `.unf`. This loses UniFi OS users and changes since that autobackup; devices re-adopt through the restored site keys.
