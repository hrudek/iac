# Infrastructure rebuild, December 2026

Status: **complete.** Phases 0–5 done 2026-12-07, the UniFi controller moved to a new OCI instance the same day (phase 6); remaining items in [Open items](#open-items). What actually happened: [Execution log](#9-execution-log-2026-12-0607). Written 2026-12-06, reviewed the same day (see section 8); the review decisions are folded into the phases below. "Verified facts" describe the state **before** the rebuild.

The owner has approved every step in this plan, including deleting the stale Terraform lock, IAM changes and UniFi changes. The only steps that need the owner present are marked **[owner]**.

## 1. Goals

1. **Stable Home Assistant stack** (Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared) on dedicated hardware that is not disturbed by development work.
2. **One devbox** for development and automation (Rakazo, bots, coding agents) with most of the compute.
3. **UniFi controller** stays reachable from the internet at all times (OCI; unchanged by phases 0–5, moved to the instance `unifi` in phase 6).
4. Keep **Kubernetes** (single-node k3s) for practice and GitOps.
5. A **clean, agent-friendly repository** that describes the whole infrastructure (see section 7).
6. No host needs to be reflashed. VMs may be rebuilt freely.

Non-goals for now: a `lab` k3s VM, moving the Vaillant gateway to the IoT VLAN, off-site backups.

## 2. Verified facts (2026-12-06)

### Hardware

| Device | Name | Facts |
|---|---|---|
| Mac Mini 2018 (`Macmini8,1`) | `pve` | i5-8500B 6 cores, 16 GB RAM (host shows 15.5 GiB, ~12.9 GiB used, ~3 GB free), Proxmox VE 9.1.9 bare metal, `10.8.10.19`. Storage `local-lvm` 138 GB thin, 58 % used. RAM upgradable to 64 GB (owner decided: no upgrade for now). |
| Raspberry Pi 5 8 GB | `homebase` | Debian 13 trixie aarch64, USB SSD 224 GB (SanDisk SSD Plus, check SMART), `10.8.10.218` (reserved, inside DHCP pool). Network config is **netplan with the NetworkManager renderer**. Overloaded: throttling flags `0xe0000` (soft temperature limit, no undervoltage), ~113 MB free RAM (~3.5 GB available), 2 GB swap used. cgroup v2 with memory controller enabled (k3s-ready). Runs Rakazo prod+test (Docker, 2× Postgres, Chromium), `openbot`, `openmausbot`, `t3code`, coding agents. |
| HP ProDesk 600 G3 DM | `dc1-nas-01` → `hp-prodesk-600` | TrueNAS SCALE 25.10, Pentium G4400, 8 GB, `10.8.10.40`, pool `nas-01` on a **single disk**, no snapshot or replication tasks. |
| HP EliteBook | `hp-elitebook` | Omarchy, owner's laptop, `10.8.20.77` (WLAN, vlan2-trusted). Has kubectl, terraform, ansible, aws, gh, pi, docker, mise, op, 1Password desktop app. Not affected by the rebuild: **it is the control host for the whole rebuild.** Lid close on AC suspends the laptop: keep the lid open and do not suspend it. |
| OCI A1 instance | `fra-prod-unifi-2` | UniFi OS Server 5.1.19 / Network 10.6.109, 2 OCPU / 4 GB. Self-signed cert. Devices use `unifi.beary.cloud` (unproxied A record). |

### Current Kubernetes cluster `dus-prod` (on `pve`)

- VMs: 200 `dus-cp-01` (.70), 201 `dus-worker-01` (.71), 202 `dus-worker-02` (.72), 4 GB / 2 vCPU / 32 GB disk each, Ubuntu 22.04, k3s v1.35.4. Template VM 9000 (stopped). All `onboot: 1`.
- `dus-cp-01`: no taints, `nfs-common` installed, root FS 31 GB with 21 GB free.
- Workloads: Home Assistant 2026.11.2 (~920 MiB used, **limit 1 Gi, raise to 2 Gi**), Mosquitto 2.1.2, Zigbee2MQTT 2.14.3, cloudflared, nginx-test. Platform: ArgoCD (app-of-apps), MetalLB, Traefik, cert-manager (Cloudflare DNS-01), democratic-csi (TrueNAS NFS), Sealed Secrets, CoreDNS (LAN DNS).
- MetalLB IPs: `.90` Traefik, `.91` Mosquitto (1883, 9001), `.92` CoreDNS (LAN DNS for vlan1 and vlan2, UDP+TCP), `.93` HA Shelly CoIoT (5683/udp).
- PVCs on `truenas-nfs` with **reclaim policy `Delete`**: `homeassistant-config`, `mosquitto-data`, `mosquitto-log`, plus Zigbee2MQTT data. Never delete PVCs, PVs, Applications or run `terraform destroy` on this cluster until its data is migrated and verified.
- Zigbee2MQTT reaches the SONOFF Dongle Max over TCP: `tcp://10.8.10.230:6638`. No USB dependency.
- ArgoCD Applications reference `https://github.com/bearylabs/operations.git`; the repo lives at `https://github.com/hrudek/operations` (redirect). Leave the old cluster as is; use `hrudek/operations` for everything new.
- Runbook `docs/runbook-onprem-shutdown.md` (removed in phase 5) documented a safe scale-down/restart procedure for this cluster; reuse its ordering (stop ArgoCD controllers before scaling apps, stop HA before Mosquitto).

### Network (UniFi site "Drosselstr. 17a", ID `0ed0e32b-8b12-3617-b01c-0eefc26a3af2`)

The controller also manages "Dachsberg" (another location, do not touch) and an empty "Default" site. See `AGENTS.md`.

| VLAN | Subnet | DHCP pool | DHCP DNS |
|---|---|---|---|
| vlan1-infra | 10.8.10.0/24 | .200–.240 | 10.8.10.92 |
| vlan2-trusted (VLAN 2) | 10.8.20.0/24 | .10–.99 | 10.8.10.92 |
| vlan3-iot (VLAN 3) | 10.8.30.0/24 | .6–.254 | 1.1.1.1 |

- Network gear: USG 3P gateway `.1`, USW Lite 16 PoE `.2`, USW Flex `.3`, AC LR `.4`, AC Mesh `.5` (currently offline), U7 Lite `.231` via DHCP (config holds `.6`).
- **Zigbee dongle `10.8.10.230` has no reservation and sits in the DHCP pool.** It stays at `.230` (see phase 0a).
- 32 fixed-IP reservations; stale ones: `dc1-swm-01` to `04` (Docker Swarm, retired; two are attached to the wrong network).
- IoT reservations `.6`–`.35` lie inside the IoT DHCP pool. Shelly/Tasmota devices are probably configured in HA by IP: do not renumber them.
- Vaillant VR940 heating gateway on vlan1 `.224` (dynamic). Leave it.
- k3s VMs use static IPs from cloud-init, not UniFi reservations.
- The USG 3P cannot hold local DNS records through the controller UI. If CoreDNS on `.92` is down, vlan1 and vlan2 lose name resolution for everything, including the internet.

### Domains and DNS

- `rudek.dev` is the primary domain for **new** names; `beary.cloud` is legacy and keeps working (README "Domains"). Both on Cloudflare.
- Created 2026-12-06 via the Cloudflare API (through Executor), matching `terraform/live/global/rudek-dev-zone` but **not yet in Terraform state**: A record `unifi-api.rudek.dev` (proxied, id `f65a7b6908e9d99da1e6ccee0dbc19ec`) and the zone ruleset `http_config_settings` (id `f56aedcff6d34519a6bca0c0f5ad7273`, SSL "full" for that host). Zone id `526f8c54c36ca2c0fcf246773637d186`. Import them.
- The cert-manager Cloudflare token is probably scoped to `beary.cloud` only. A `rudek.dev` certificate needs that zone added to the token (or a second token).

### Terraform state (S3 `bearylabs-platform-tfstate-euc1`, eu-central-1, account `872096535821`)

Objects: `dus-prod/proxmox-k3s`, `dus-prod/proxmox-macos` (no code, orphaned), `dus-prod/proxmox-netboot` (no code, orphaned), `fra-prod/oci-k3s`, `fra-prod/oci-networking` (+ **stale lock `terraform.tfstate.tflock` from 2026-06-21**), `fra-prod/oci-unifi`. Bucket versioning is enabled.

### Repository

- No `mise.toml` and no `.github/` yet: phase 0b creates `mise run check` and CI.

### Access available to the executing agent (no secret values here)

The agent runs on the EliteBook. Hostnames `pve` and `nas` do not resolve there: use IPs.

| System | Access |
|---|---|
| Control host | EliteBook (`hp-elitebook`, `10.8.20.77`). All SSH goes through the 1Password SSH agent. |
| `pve` | `ssh root@10.8.10.19` (key "k3s on-prem") |
| Old cluster | `KUBECONFIG=~/.kube/config-dus-prod` on the EliteBook (removed from homebase in phase 5); `ssh ubuntu@10.8.10.70` for `dus-cp-01` |
| NAS | `ssh truenas_admin@10.8.10.40`, sudo needs password. Prefer `midclt call ...` (as root) for datasets, snapshot tasks and NFS shares so the middleware knows about them. |
| homebase | `ssh homebase` (`10.8.10.218`, user `hrudek`). Login shell is fish: run scripts with `bash -s`. sudo needs password. |
| AWS | Bootstrap only, on homebase: `aws login` profile `tfstate` (root session, ≤12 h), used once to create the IAM user `terraform-state`. From phase 0b on, Terraform uses profile **`terraform-state`** only: `eval "$(aws configure export-credentials --profile terraform-state --format env)"`. |
| 1Password "Infra" | Temporary service account "agent: rebuild infra 2026-12", vault "Infra" read+write, expires 7 days: `~/.config/op/rebuild-infra-sa.env` on the EliteBook. Holds `cloudflare-api-token (cert-manager)`, `cloudflared-token`, `dus-prod sealed-secrets keys`, `SA token k8s: prod`. |
| 1Password "Dev Keys" | Temporary service account "agent: rebuild 2026-12", vault "Dev Keys" read+write, ≤14 days: `~/.config/op/rebuild-sa.env` on homebase. Holds `SA token dotctl: devbox`. homebase's own read-only service account: `~/.config/op/service-account.env`. |
| Executor (MCP) | Apps: `unifi-network` (own app, see `executor-apps/`), Cloudflare, Home Assistant (`ha_manage_backup` etc.), GitHub, Tailscale. Writes to UniFi need approval in Executor. |
| GitHub | `gh` logged in as `hrudek` |
| OCI | none (out of scope) |

Use the real binary `/usr/bin/op` with a service-account env file (the `~/.local/bin/op` wrapper picks accounts itself). Never print secret values: pipe them, or use `/dev/shm` temp files with `umask 077` and delete them. sudo passwords are handed to the agent through secure input and are never stored in the repo.

## 3. Target state

| Device | Role | Runs |
|---|---|---|
| `homebase` (Pi 5, Debian 13 stays, IP **10.8.10.71**) | `prod` cluster, single-node k3s | Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared, CoreDNS (LAN DNS), Traefik, MetalLB (same IPs `.90`–`.93`), cert-manager, External Secrets Operator, ArgoCD. Storage `local-path` on the SSD, backed up nightly to the NAS. Nothing else. |
| `pve` (Mac Mini, Proxmox stays) | VM host | `devbox` VM (Ubuntu 26.04 LTS, **10.8.10.20**), later optional `lab` VM. Nightly vzdump to the NAS. |
| `devbox` | development and automation | Docker, mise, gh, Tailscale, dotctl (headless 1Password service account), Rakazo prod+test, t3code, coding agents, second LAN DNS (CoreDNS on `10.8.10.20:53`). |
| NAS | storage and backup target | Daily ZFS snapshots, Proxmox backup target, Home Assistant backup target, nightly `local-path` backups. No plaintext secrets. |
| OCI | UniFi | instance `unifi` from `terraform/stacks/oci-network` + `oci-unifi` (added later as phase 6; [unifi.md](unifi.md)) |

Sizing on `pve` (16 GB): during the transition `dus-cp-01` 6 GB + `devbox` 7–8 GB + Proxmox ~1.5 GB; workers 201/202 are stopped. Once VM 200 is stopped after phase 4, grow `devbox` to ~13 GB and 5–6 vCPU. Stopped VMs are deleted only in the deferred part of phase 5.

### Decisions (record as ADRs in `docs/decisions/`)

1. **HA stays on Home Assistant Container in k3s on homebase**, not Home Assistant OS: no reflashing, and the owner wants to evaluate Anomaly's `totem` (github.com/anomalyco/totem) later side by side. Mosquitto + Zigbee2MQTT stay platform-neutral.
2. **Proxmox stays** on the Mac Mini (snapshots, VM isolation, cheap rebuilds).
3. **Ubuntu 26.04 LTS for the devbox**, not Omarchy: no official headless edition, rolling release on a 24/7 box, no cloud image. The owner's CLI tools come from dotfiles anyway.
4. **Single-node k3s** instead of three VMs on one host.
5. **Secrets live in 1Password**, not in Git (not even encrypted): External Secrets Operator with the 1Password SDK provider in Kubernetes, `op run`/`op inject` for Terraform and Ansible. Sealed Secrets is dropped in the new cluster. Secrets never go to the NAS in plaintext.
6. **Naming convention** as in the README: hardware by model, VMs by function, services `<service>.rudek.dev`, no env/site/role in hostnames.
7. **IP plan** (all VLANs): `.1` gateway, `.2–.19` network gear (static on device), `.20–.39` servers and VMs, `.40–.49` storage, `.50–.69` virtual IPs, `.70–.89` k3s nodes, `.90–.99` MetalLB, `.100–.199` fixed-IP appliances, `.200–.254` DHCP. Existing reservations stay where they are (IoT devices, Zigbee dongle `.230`).
8. **LAN DNS**: CoreDNS stays in `prod` on `.92`, plus an identical CoreDNS on the devbox (`.20`) generated from the same Corefile. DHCP hands out both.
9. **HA data on `local-path`** (SSD of the Pi), not NFS: SQLite over NFS is risky. Conditions: SMART ok, nightly backup of all `local-path` volumes to the NAS, HA backups to the NAS, tested restore.
10. **sudo on the devbox needs a password**: admin user `hrudek` has a password and sudo asks for it, so coding agents running as `hrudek` are not root by default (owner decision 2026-12-06).

## 4. Guardrails for the executing agent

- Work from the **EliteBook** for every step. Do not suspend it, keep the lid open.
- **Never run two Zigbee2MQTT instances against the dongle at the same time.** Scale the old one to 0 and confirm the pod is gone before starting the new one.
- **Never let two MetalLB instances announce the same IP.** Release `.90`–`.93` on the old cluster (delete the LoadBalancer Services or stop the VM) before the new cluster claims them.
- Old cluster: do not delete PVCs/PVs/Applications or change `kubernetes/*/dus-prod/` while it still serves HA; ArgoCD would prune live workloads. Pause ArgoCD (scale `argocd-application-controller` and `argocd-applicationset-controller` to 0) before manual scaling (see the shutdown runbook).
- Every UniFi change: save the previous object JSON under `~/.cache/rebuild-2026-12/unifi-backup/<date>/` on the control host first (outside the repo, which is public), then change via the API, then verify.
- Terraform: always `plan` before `apply`, never `destroy` on stateful stacks. Import resources created outside Terraform.
- Secrets: never print, commit or copy them to the NAS. Sealed Secrets keys and the k3s datastore contain plaintext secrets and live only in 1Password.
- Before a maintenance window that interrupts HA (lights, Zigbee, automations), tell the owner the start time; the owner has pre-approved the window itself.
- Verify after every phase; stop and report instead of improvising when a verification fails. Report evidence (command and trimmed output).

## 5. Phases

### Phase 0a: safety net and quick fixes (no downtime)

1. Back up to the NAS dataset `nas-01/backup/rebuild-2026-12` (create): HA backup via Executor (`ha_manage_backup`), copy the backup off the NAS PVC too; Zigbee2MQTT data dir including the network key and `coordinator_backup.json`; Mosquitto data; homebase: Rakazo Postgres dumps, Docker volumes, bot configs and data, `~/.config` without secrets, systemd units, crontabs. Plus a TrueNAS snapshot of `nas-01/nfs/k8s/dus-prod`. The Sealed Secrets key and the k3s datastore are already in 1Password "Infra" (done 2026-12-06); they do **not** go to the NAS.
2. homebase: `smartctl -a /dev/sda`. Stop and report if the SSD shows wear or errors (decision 9 depends on it).
3. UniFi: reserve the Zigbee dongle (`20:50:0d:b5:83:bf`) at its current IP `10.8.10.230`. It stays there for good; Z2M keeps `tcp://10.8.10.230:6638`.
4. UniFi: delete the stale reservations `dc1-swm-01` to `04` (verify the hosts are gone first).
5. UniFi: set the U7 Lite to static `10.8.10.6` (gateway `.1`, DNS `.92`, like the other APs).
6. UniFi: shrink the IoT DHCP pool to `.100–.254`. First give **every** currently active IoT client below `.100` without a reservation a reservation at its current IP (not only the ones HA references; known: tado `.24`, Gasreader `.27`, roborock `.28`, `lwip0` `.32`, Samsung washer `.34`). Shrink only after the client list shows no unreserved client below `.100`.
7. TrueNAS: daily snapshot task (keep 14) for `nas-01/nfs/k8s` and `nas-01/backup`.
8. Proxmox: add the NAS as backup storage (NFS export `nas-01/backup/proxmox`) and a nightly vzdump job (snapshot mode, keep 7) for all VMs.

Verify: backups readable (open the HA backup tarball listing, `PRAGMA integrity_check` on SQLite files), no secrets in the backup dataset, UniFi changes visible in the API, dongle still reachable on `.230:6638`, Z2M logs clean, snapshot and backup jobs listed.

### Phase 0b: repository skeleton and state hygiene

1. AWS, on homebase with the root profile `tfstate`: create IAM user `terraform-state` with a policy limited to `s3:ListBucket` on the bucket and `s3:GetObject`/`PutObject`/`DeleteObject` on its objects (including `*.tflock`). Create an access key, store it as item "AWS terraform-state" in 1Password "Dev Keys" and in `~/.aws/credentials` profile `terraform-state` on homebase, the EliteBook and later the devbox. Manage this IAM user in `terraform/stacks/aws-bootstrap` (import). All later Terraform runs use `terraform-state`.
2. Inspect `fra-prod/oci-networking` state, then delete the stale `.tflock` (approved). Download copies of the orphaned state objects `dus-prod/proxmox-macos` and `dus-prod/proxmox-netboot`, then delete them (bucket versioning keeps prior versions).
3. Restructure the repository to section 7, including `mise.toml` with a `check` task and `.github/workflows/` CI (neither exists yet). Keep `kubernetes/*/dus-prod/` and `terraform/live/dus-prod/proxmox-k3s` untouched until phase 5.
4. Import the two `rudek.dev` Cloudflare resources into the new `cloudflare-rudek-dev` stack. For a Cloudflare API token: try creating a scoped token through Executor's Cloudflare API; otherwise ask the owner.
5. Upload `~/.ssh/config.d/hosts.conf` (contains the new `nas` entry) to 1Password: `op document edit "SSH - hosts.conf" --vault "Dev Keys" ~/.ssh/config.d/hosts.conf` with the rebuild service account (first real write test of that account).

Verify: `mise run check` passes, CI green on the PR, `terraform plan` shows no changes for imported stacks.

### Phase 1: shrink the old cluster to `dus-cp-01`

`pve` has only ~3 GB free, so a worker has to stop before VM 200 can grow. A guest reboot does not apply new RAM; the VM needs a full stop and start.

1. Cordon and drain `dus-worker-02` (`--ignore-daemonsets --delete-emptydir-data`), `kubectl delete node dus-worker-02`, then `qm shutdown 202` and `qm set 202 --onboot 0`.
2. Short window (HA restarts): `qm set 200 --memory 6144`, then `qm shutdown 200 && qm start 200`. Check `free -h` on `dus-cp-01` shows ~6 GB. Raise the HA memory limit to 2 Gi in `kubernetes/apps/dus-prod/homeassistant/values.yaml` (a safe change to the old path).
3. Cordon and drain `dus-worker-01`, `kubectl delete node dus-worker-01`, then `qm shutdown 201` and `qm set 201 --onboot 0`. Pods move to `dus-cp-01`; NFS volumes re-attach there. Watch HA, Mosquitto, Z2M, CoreDNS, MetalLB speaker on `dus-cp-01`.
4. VMs 201 and 202 stay **stopped, not destroyed** (7-day rollback). No `qm destroy`, no Terraform state change in this phase.

Verify: all Applications Synced/Healthy, HA UI on `home.beary.cloud` and `home.prod.beary.cloud`, MQTT connect on `.91`, DNS on `.92` (UDP and TCP), Z2M shows devices, CoIoT on `.93`.

### Phase 2: devbox

1. Terraform stack `proxmox-vms`: Ubuntu 26.04 cloud image template, VM `devbox` (VM id 210, 4 vCPU, 8 GB, 120 GB disk on `local-lvm`, cloud-init static IP `10.8.10.20/24`, gateway `.1`, DNS `.92`, admin user `hrudek` with a password, sudo requires it (decision 10), Proxmox tag `devbox`). Create a Proxmox API token for Terraform (`pveum`), store it in 1Password.
2. UniFi reservation for the devbox MAC at `.20` (documentation and conflict protection).
3. Ansible `devbox.yml`: base packages, Docker (official repo, `resolute`), mise, gh, Tailscale (hostname `devbox`), fish, user lingering, dotfiles via dotctl in headless mode.
4. 1Password for dotctl on the devbox: the service account "dotctl: devbox" (vault "Dev Keys", read-only) exists, its token is the item `SA token dotctl: devbox` in "Dev Keys". Pipe it from homebase (rebuild SA) into `~/.config/op/service-account.env` on the devbox (mode 600), never through chat. Exposure: read on all of "Dev Keys" gives the devbox the same infrastructure credentials homebase has today. Follow-up: make dotctl's vault configurable and use a separate "devbox" vault.
5. Second LAN DNS: run a CoreDNS container on the devbox, bound to `10.8.10.20:53` UDP+TCP, generated from the same Corefile as the cluster CoreDNS. Compare answers from `.92` and `.20` for the LAN names and an external name. Only when both answer identically, set DHCP DNS for vlan1 and vlan2 to `10.8.10.92, 10.8.10.20` (UniFi backup first).
6. Move Rakazo prod+test and `t3code` from homebase to the devbox (owner decision 2026-12-06). The deployment is defined in the private repo `hrudek/rakazo-ops`, which stays separate and is the migration tool (its `install.sh`, `docs/setup.md`, `docs/backup-restore.md`; homebase is arm64, the devbox amd64). This repo only references it. Move the nightly root backup timer and the egress unit too; the bots' host CLIs must exist on the devbox. Cutover per service: stop on homebase, final dump/sync, start on the devbox, verify, only then disable on homebase. Never two instances of the same bot or worker at once.
   `openbot` and `openmausbot` are **deleted**, not moved, after their phase 0a backup is verified.
7. **[owner]** switch the owner's clients (t3code, editors) to the devbox.
8. Delete Rakazo and `t3code` from homebase only after the migration is proven complete: `pg_dump` restored on the devbox with identical per-table row counts (prod and test), Docker volumes and files checksummed, configs, env files, units and crontabs carried over, services healthy on the devbox, Rakazo reachable the same way (Tailscale ingress), `t3code` state copied and working. Keep the homebase data tarball and dumps on the NAS backup dataset and a copy on the EliteBook before deleting.

Verify: every service healthy on the devbox, both DNS servers answer identically, homebase idle (load, temperature, no swap growth). Phase 3 code (Ansible, manifests) can be written in parallel with this phase.

### Phase 3: k3s on homebase (run from the EliteBook)

1. Change homebase's IP to `10.8.10.71` (`.71` is free after phase 1): UniFi reservation at `.71`, then a static address in netplan (NM renderer, gateway `.1`, DNS `1.1.1.1, 9.9.9.9` so the node never depends on the in-cluster LAN DNS), applied with `netplan try` inside tmux on homebase so it reverts if nobody confirms. Confirm from the EliteBook over the new address: `ssh -t hrudek@10.8.10.71` and signal only netplan with `sudo pkill -USR1 -xf "/usr/bin/python3 /usr/sbin/netplan try --config-file .*"` (details in `k3s-prod.md`). Update SSH config, inventory, docs.
2. Ansible `k3s.yml` for homebase: netplan/NetworkManager-aware DNS configuration (the old `node_dns` role assumes plain netplan on Ubuntu), k3s server with `--disable traefik,servicelb`, `--node-ip 10.8.10.71`, `--tls-san homebase`, data on the SSD.
3. Bootstrap ArgoCD from `kubernetes/bootstrap/`, app-of-apps `kubernetes/clusters/prod/`.
4. Platform: External Secrets Operator with the 1Password SDK provider, `refreshInterval: 1h`; the store reads vault "Infra" with the token of service account "k8s: prod" (item `SA token k8s: prod`), the only bootstrap Secret. Vault, service account and the needed items (`cloudflare-api-token (cert-manager)`, `cloudflared-token`) already exist (done 2026-12-06). Document re-bootstrap of that Secret.
5. Platform apps without IP conflicts first: cert-manager, Traefik and MetalLB **without** `.90`–`.93` (use a temporary pool `.94`–`.99` for testing), ESO.
6. Storage: for each app volume (HA config, Mosquitto data and log, Z2M data) create the `local-path` PVC now, plus a helper pod that mounts them all (local-path only creates the directory once a pod binds the PVC). The helper pod is the rsync target in phase 4.
7. Nightly backup CronJob: copy every `local-path` volume to the NAS (`nas-01/backup/k3s-prod`, 14 nightly archives, daily snapshots cover older history). Run it once by hand and check the files on the NAS.
8. cloudflared: commit the Application, but keep it at 0 replicas (or out of the app-of-apps) until the maintenance window. Two connectors on one tunnel share traffic.

Verify: node Ready, ArgoCD apps Healthy, test ingress with a valid certificate on a temporary `*.rudek.dev` name (needs the token scope from section 2), PVCs Bound, first backup run on the NAS.

### Phase 4: move Home Assistant, Mosquitto, Zigbee2MQTT, CoreDNS, cloudflared (maintenance window)

1. Announce the window to the owner. Fresh HA backup.
2. Old cluster: pause ArgoCD controllers; scale HA, then Z2M, then Mosquitto, then cloudflared to 0; confirm pods gone and NFS unmounted.
3. Copy data from the TrueNAS datasets into the pre-created `local-path` volumes through the helper pod (rsync over SSH from the NAS; preserve ownership). Delete the helper pod afterwards; the PVCs stay.
4. Release `.90`–`.93` on the old cluster: delete those LoadBalancer Services there (ArgoCD paused, so they stay deleted) or shut down VM 200.
5. New cluster: switch MetalLB to the final pool `.90`–`.99`, deploy CoreDNS (`.92`), Mosquitto (`.91`), HA (`.93` CoIoT, ingress on `.90`), cloudflared (start it now), Z2M last.
6. Zigbee2MQTT keeps `tcp://10.8.10.230:6638` (dongle reserved at `.230` in phase 0a, no DNS name; pods resolve through cluster DNS, not LAN CoreDNS). Confirm the old Z2M is still at 0 replicas before starting the new one.
7. Old cluster ends **stopped**: `qm shutdown 200` and `qm set 200 --onboot 0`. VMs 200, 201 and 202 stay stopped, not destroyed.

Verify: HA UI local and via Cloudflare (`home.beary.cloud`), automations run, Zigbee devices report, Shelly CoIoT updates, MQTT clients reconnect, LAN DNS answers on `.92` and `.20`, `unifi-api.rudek.dev` unaffected.

### Rollback per phase

| Phase | Rollback |
|---|---|
| 1 | `qm start 201`/`202` (and `qm set --onboot 1`), wait for the nodes to rejoin, uncordon. VM 200 can go back to 4 GB with `qm set 200 --memory 4096` and a stop/start. |
| 2 | Start the stopped services on homebase again (data kept until phase 5). Set DHCP DNS back to `.92` only from the UniFi backup. The devbox VM can be stopped without affecting HA. |
| 3 | During `netplan try`: let it time out. Afterwards: restore the previous netplan file and the old UniFi reservation (`.218`). k3s on homebase: `k3s-uninstall.sh`; nothing on the old cluster changed. |
| 4 | Stop the new workloads (scale to 0, remove MetalLB pool `.90`–`.93` from the new cluster), `qm start 200` if stopped, recreate the old Services (unpause ArgoCD, it re-syncs them), scale the old workloads back up. Data on NFS is unchanged. |

### Phase 5: cleanup

Nothing irreversible happens during the rebuild window. Destructive steps wait at least **7 days** after phase 4 with stable HA; until then VMs 200, 201 and 202 stay stopped.

Now:

1. Grow the devbox to ~13 GB / 6 vCPU (RAM freed by the stopped VMs).
2. Update `inventory/`, `docs/architecture.md`, README and ADRs to the final state.

Deferred (≥7 days, each step re-confirmed, after a final backup):

3. `qm destroy` VMs 200, 201, 202 and template 9000 if unused; remove them from `terraform/live/dus-prod/proxmox-k3s` (`terraform state rm`), then delete that state object after a backup copy.
4. Remove `kubernetes/*/dus-prod/` and democratic-csi; delete the old NFS datasets after a final snapshot.
5. Revoke the service accounts "agent: rebuild 2026-12" and "agent: rebuild infra 2026-12" (the latter expires on its own after 7 days) and delete their env files. End the AWS root session; use only `terraform-state` from now on.

## 6. Risks

| Risk | Mitigation |
|---|---|
| homebase is a single point of failure for HA | GitOps + daily HA backups and nightly `local-path` backups to the NAS; restore runbook; devbox can host an emergency k3s |
| CoreDNS on `.92` down cuts internet name resolution on vlan1/vlan2 | second identical CoreDNS on the devbox `.20`, DHCP hands out both |
| homebase SSD is an older SanDisk SSD Plus | `smartctl -a /dev/sda` in phase 0a; replace if worn |
| Agent cuts off its own session | control host is the EliteBook; `netplan try` for the IP change |
| Control host suspends | keep the EliteBook lid open on AC, no suspend |
| No remote console for `pve`/homebase | avoid network changes without a fallback path; owner can power-cycle |
| ARM (homebase) vs. x86 (devbox) | use multi-arch images only in `prod` |
| `pve` RAM tight during transition | workers stopped before VM 200 grows; `dus-cp-01` 6 GB, devbox 8 GB until VM 200 stops |
| Devbox agents read all of "Dev Keys" | sudo needs a password (decision 10); separate "devbox" vault as a follow-up |
| Single-disk NAS, no off-site copy | accepted for now; off-site backup is a follow-up |

## 7. Repository target structure

```
iac/
├── AGENTS.md              # agent entry point: rules, map, commands (CLAUDE.md symlink)
├── README.md              # humans: overview, diagram, quickstart
├── mise.toml              # pinned tool versions + tasks (check, tf:plan, k3s:install, …)
├── inventory/             # single source of truth, YAML + JSON Schema
│   ├── hosts.yaml         #   hardware, VMs, IPs, roles, tags
│   ├── network.yaml       #   sites, VLANs, ranges, reservations, DNS names
│   └── services.yaml      #   service → where it runs → URL
├── docs/
│   ├── architecture.md
│   ├── conventions.md     #   names, IP plan, domains, secrets
│   ├── decisions/         #   ADRs
│   └── runbooks/          #   step-by-step procedures (this file, new-app.md, …)
├── terraform/
│   ├── modules/
│   └── stacks/            # one directory = one state
│       ├── aws-bootstrap/
│       ├── cloudflare-rudek-dev/
│       ├── oci-network/  oci-unifi/
│       ├── proxmox-vms/
│       └── unifi/         # later: networks + reservations
├── ansible/
│   ├── inventory/         # reads inventory/hosts.yaml
│   ├── playbooks/         # base.yml, devbox.yml, k3s.yml
│   └── roles/
├── kubernetes/
│   ├── bootstrap/         # ArgoCD install
│   ├── clusters/prod/     # app-of-apps
│   ├── platform/          # MetalLB, Traefik, cert-manager, ESO, CoreDNS
│   └── apps/<app>/        # application.yaml + values.yaml per app
├── templates/app/         # cookiecutter template (kept; hook removed, see below)
├── executor-apps/
└── .github/workflows/     # fmt, validate, tflint, kubeconform, ansible-lint, yamllint, gitleaks; Renovate
```

- Nested `AGENTS.md` only where a directory has its own rules (Terraform, Kubernetes).
- `templates/app` stays. Remove `hooks/post_gen_project.py`: the new layout keeps `application.yaml` inside the app directory, which cookiecutter produces without the hook. Update the values path to `kubernetes/apps/{{app}}/values.yaml`, the repo URL to `hrudek/iac` and the domain to `rudek.dev`.
- Drop: `terraform/live/fra-prod/oci-k3s`, `nginx-test`, `dus-`/`fra-` prefixes in new paths.
- Replace `docs/runbook-new-service.md` with `docs/runbooks/new-app.md`.

## 8. Review answers (2026-12-06)

1. **Secrets: ESO with the 1Password SDK provider, not SOPS + age.** 1Password is already the secret hub, nothing (not even encrypted) lands in the public repo, and there is no extra key to back up. `refreshInterval: 1h`; existing Secrets survive a 1Password outage. The bootstrap token is stored in 1Password "Infra"; re-bootstrap is documented.
2. **LAN DNS: CoreDNS stays in `prod`**, plus a second identical CoreDNS on the devbox (`10.8.10.20:53`) generated from the same Corefile; DHCP DNS becomes `.92, .20`. The USG 3P has no local DNS records through the controller UI, and `config.gateway.json` lives on OCI, which is out of scope.
3. **HA data on `local-path`: yes**, better than NFS for HA (SQLite over NFS is risky). Conditions: SMART ok, nightly backup CronJob of all `local-path` volumes to the NAS, HA backups to the NAS via HA network storage, tested restore.
4. **Devbox first is right and required.** homebase has ~3.5 GB available and already throttles at the soft temperature limit (`0xe0000`, no undervoltage); `pve` only has RAM for the devbox after phase 1. Phase 3 code can be built in parallel with phase 2.

## 9. Execution log (2026-12-06/07)

Run by agents from the EliteBook, owner approvals as in section 2. Private evidence (UniFi object backups, Service YAML, state versions) stays on the control host under `~/.cache/rebuild-2026-12/`, not in this public repo.

| Phase | Done | Result |
|---|---|---|
| 0a | 2026-12-06 ~23:25 | HA backup, ZFS snapshot `nas-01/nfs/k8s/dus-prod@pre-rebuild-2026-12`, file copies in `nas-01/backup/rebuild-2026-12`, homebase bundle and Z2M coordinator backup on the EliteBook. homebase SSD SMART passed, low wear. Daily ZFS snapshot task. UniFi: dongle reserved at `.230`, stale `dc1-swm-*` reservations deleted, U7 Lite static `.6`, every active IoT client below `.100` reserved, IoT pool `.100–.254`. |
| 0b | 2026-12-06 | IAM user `terraform-state` already existed (since 2026-05-12) with inline policy `s3-bucket-config`, which already covered the needed rights; a new access key went to 1Password "Dev Keys" and the `terraform-state` profiles. Stale lock on `fra-prod/oci-networking` and the orphaned `proxmox-macos`/`proxmox-netboot` states deleted (versioning keeps them). Repo renamed `hrudek/operations` → `hrudek/iac`. Repository skeleton (mise, CI, inventory, ADRs) landed after phase 4. |
| 1 | 2026-12-06 | `dus-worker-02` and `dus-worker-01` drained and stopped (`onboot 0`), VM 200 at 6 GB. |
| 2 | 2026-12-06/07 | `devbox` (VM 210, `10.8.10.20`) from `terraform/stacks/proxmox-vms` + `ansible/playbooks/devbox.yml`; sudo needs a password. CoreDNS secondary on `.20`; DHCP DNS for vlan1/vlan2 is `.92, .20`. Rakazo prod+test and t3code run on the devbox (migrated with `hrudek/rakazo-ops`); `openbot`/`openmausbot` deleted after backup. |
| 3 | 2026-12-07 ~01:15 | homebase on `10.8.10.71` (netplan static, UniFi reservation). k3s v1.35.4, Argo CD v3.4.1 on `main`, MetalLB temp pool `.94–.99`, ESO store valid, cert-manager issuing for `beary.cloud`. local-path PVCs pre-created, first backup on the NAS. |
| 4 | 2026-12-07 ~01:41 | Fresh HA backup, ZFS snapshot `@pre-phase4`, local-path archive. Old cluster: Argo CD paused, HA/Z2M/Mosquitto/cloudflared at 0, its four LoadBalancer Services deleted. Data copied into the local-path volumes. New cluster serves `.90` Traefik, `.91` Mosquitto, `.92` CoreDNS, `.93` HA CoIoT; HA, Z2M, Mosquitto, cloudflared and CoreDNS run on homebase. One commit per switch-on step on `main`. VM 200 stopped afterwards; VMs 200–202 stopped, not destroyed. |
| 5 | 2026-12-07 | Brought forward from 2026-12-14: the `local-lvm` thin pool reached 93 % and paused the devbox, so VMs 200, 201, 202 and template 9000 were destroyed at ~08:35 UTC (pool at ~40 % since). A final vzdump of VM 200 and a ZFS copy of the app data were started on the NAS before, but pool `nas-01` turned out **degraded** (read/checksum errors, reads hang ~100 s), so `dus-prod-final` is partial and step D (delete the old NFS datasets/shares) is postponed. State `dus-prod/proxmox-k3s` (only VMs 200–202 + the generated inventory) copied to the control host, then deleted from S3 (versioning keeps it). Proxmox token `root@pam!terraform` deleted; `root@pam!terraform-rebuild` stays for `proxmox-vms`. Repo: legacy `dus-prod` code, democratic-csi, `kubernetes/tools/pvc-migrate`, `terraform/live/dus-prod`, the old Ansible inventory/playbook and old-cluster docs removed. The nightly local-path backup writes to `/var/backups/k3s-prod` on homebase instead of the NAS. |
| 6 (OCI) | 2026-12-07 | UniFi controller rebuilt under the new naming ([unifi.md](unifi.md)). ~15:00 UTC cold backup of the old instance `fra-prod-unifi-2` (UniFi OS Server 5.1.42, Network 10.6.109) to NAS `tank/backup/unifi-rebuild-2026-12` (`@pre-oci-rebuild`). PR #25 added `terraform/stacks/oci-network` and `oci-unifi`; the instance `unifi` was built with the 5.1.42 installer (same version as the data) and restored from the full-host tar. PR #26 moved `unifi.beary.cloud` to it (~16:45); all 6 Drosselstr. 17a devices and 6 of 7 Dachsberg devices (one offline since 2026-07) reconnected, and the old controller was stopped (~16:49). PR #27 (~17:30–17:45): final cold backup of the old host to `final-old-host/` (`@post-cutover`), its Tailscale node logged out and removed, `terraform/live/fra-prod/oci-unifi` and `oci-networking` destroyed (instance, NSG, VCN), their S3 state objects deleted (versions kept) and `terraform/live/` removed from the repo. |

### Deviations from the plan

- **NAS disk.** The NAS SSD (Crucial MX100) collapses to ~1 MB/s under bulk writes. It stalled NFS and hung Zigbee2MQTT from 23:03 to 23:20 on 2026-12-06. From then on: no bulk NAS writes while HA ran on NFS, and the nightly vzdump job (phase 0a step 8) exists but stays **disabled**. The HA dashboard "Configuration error" seen that night had the same cause and cleared without a fix.
- **UniFi.** Executor's `unifi-network` app only has the Integration API (no reservations, no device IP). The UniFi steps ran through the classic controller API instead, with each object backed up first.
- **Rakazo and t3code.** The owner briefly decided to keep them on homebase (~23:00), then reverted to the original plan (~23:10). They moved to the devbox; `hrudek/rakazo-ops` stays a separate private repo ([ADR 0011](../decisions/0011-rakazo-ops-separate.md)).
- **No `rudek.dev` Cloudflare token.** cert-manager's token covers `beary.cloud` only, so `home.rudek.dev` has no certificate, and the two `rudek.dev` resources (phase 0b step 4) are not imported yet: `terraform/stacks/cloudflare-rudek-dev` has the import blocks.
- **aws-bootstrap.** `terraform/stacks/aws-bootstrap` has import blocks for the user and its inline policy; a read-only plan with the root profile showed `2 to import, 0 to change`. The `terraform-state` user has no IAM read rights, so the import apply needs an admin profile.
- **Repository skeleton** (phase 0b step 3) was built after phase 4 instead of before it.

### Follow-ups done after phase 5 (2026-12-07)

1. Devbox grown to 6 vCPU / 13 GB RAM (`proxmox-vms` apply, VM restarted). The disk stays at 120 GB because the thin pool filled on 2026-12-07; nothing new on `local-lvm`.
2. `aws-bootstrap` imports applied (PR #12, [aws.md](aws.md)); the import blocks are removed.
3. The cert-manager Cloudflare token ("Edit zone DNS") covers `beary.cloud` and `rudek.dev` (DNS Edit, Config Rules Edit); `home.rudek.dev` has its Let's Encrypt certificate and LAN DNS on `.92`/`.20`; the `cloudflare-rudek-dev` imports are applied (2 imported, plan clean).
4. Rakazo and t3code removed from homebase.
5. NAS: new pool `tank` on the USB WD Elements 1 TB (the owner's data from that disk was staged on a USB SSD, checksum-verified, and restored to `tank/archive/wd-elements`; the staging SSD stays unplugged as a spare copy until the owner deletes it). `tank`: lz4, atime off, daily recursive snapshots keep 14, weekly scrub; `tank/backup/{k3s-prod,home-assistant,proxmox}`. NFS export `tank/backup/proxmox` (pve only), Proxmox storage `tank-backup`, vzdump job `nightly-nas-backup` enabled (VM 210 only, 05:30, keep-daily 7, keep-weekly 4; manual test OK, 19.3 GB). NFS exports `tank/backup/k3s-prod` and `tank/backup/home-assistant` (homebase only, maproot root) with the CronJob `local-path-backup-nas` (second copy of the prod volumes off homebase, 06:15). SMB user `hrudek` owns `tank/archive` (HFS+ `.journal` files removed), shares `archive` (read/write) and `backup` (read-only) with shadow copies, later share `files` (`tank/files`, empty); hostname `hp-prodesk-600`, TrueNAS app `tailscale` (`tag:server`).
6. Old pool `nas-01` removed: the owner physically removed the failed Crucial MX100; the offline pool was disconnected through `pool.export` (cascade true, destroy false), its database entry and the empty `/mnt/nas-01` directory removed. Old NFS shares, snapshot/scrub tasks and Proxmox `nas-backup` were already absent. Dataset and snapshot contents on the disconnected disk could not be erased (see open item 2).
7. Home Assistant backups: HA runs as a container without Supervisor, so it has no network storage and only the "local" backup agent (`/config/backups` on the `local-path` volume, automatic backup ~05:35). The CronJob `local-path-backup-nas` mirrors `/config/backups/*.tar` to `tank/backup/home-assistant` at 06:15.
8. Kubeconfigs: `~/.kube/config` and `~/.kube/config-prod` on homebase and `~/.kube/config-prod` on the devbox point at prod (`10.8.10.71`); `config-dus-prod` removed.
9. Live leftovers: Proxmox token `root@pam!terraform-rebuild` (no privilege separation) replaced by `root@pam!terraform` with privilege separation and the role `TerraformProv` ([proxmox-vms README](../../terraform/stacks/proxmox-vms/README.md)); `/root/jammy-server-cloudimg-amd64.img` and the `resolv.conf.pre-rebuild` backup on `pve` removed. NAS: API key `k8s-democratic-csi` (used only by `dus-cp-01`) deleted, no API keys left; nameservers `10.8.10.92`, `10.8.10.20`. prod: manual Jobs `phase4-manual-1`, `lpb-manual-1149`, `nas-copy-manual-1151` deleted. homebase: `docker.service`, `docker.socket` and `containerd.service` stopped and disabled, Docker images pruned (832 MB; packages stay because dotctl installs Docker on Debian hosts), `~/.config/op/rebuild-sa.env` deleted.

### Open items

1. **Owner only:** delete the stale `terraform-state` access key created 2026-05-12 (not in 1Password); the guardrails deny agents ([aws.md](aws.md#rotating-the-terraform-state-key)).
2. **Owner only:** erase or dispose of the removed Crucial MX100. Its `vzdump-qemu-200` archive holds the old k3s datastore and the Sealed Secrets keys in plaintext ([ADR 0005](../decisions/0005-secrets-in-1password-eso.md) says those never live on the NAS) and remains recoverable from the disk.
3. Off-site backup: nothing leaves the house yet. The app data has two copies besides the live volumes, the nightly archive on homebase (same disk as the data) and its copy on NAS `tank`.
4. **Owner only:** revoke the temporary 1Password service accounts "agent: rebuild 2026-12" and "agent: rebuild infra 2026-12" (the latter expires on its own) and delete any env file still holding their tokens; end the AWS root session.
5. No scheduled full (cold) backup of the `unifi` instance; only the Network app's monthly `.unf` autobackups on the instance itself ([unifi.md](unifi.md#backups)).
