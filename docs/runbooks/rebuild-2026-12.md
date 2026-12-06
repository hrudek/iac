# Infrastructure rebuild, December 2026

Status: **plan, not started.** Written 2026-12-06 for review and for execution by an agent in a fresh session. Everything under "Verified facts" was checked live on 2026-12-06; re-verify before acting on it.

The owner has approved every step in this plan, including deleting the stale Terraform lock, IAM changes and UniFi changes. The only steps that need the owner present are marked **[owner]**.

## 1. Goals

1. **Stable Home Assistant stack** (Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared) on dedicated hardware that is not disturbed by development work.
2. **One devbox** for development and automation (Rakazo, bots, coding agents) with most of the compute.
3. **UniFi controller** stays reachable from the internet at all times (OCI, unchanged by this plan).
4. Keep **Kubernetes** (single-node k3s) for practice and GitOps.
5. A **clean, agent-friendly repository** that describes the whole infrastructure (see section 7).
6. No host needs to be reflashed. VMs may be rebuilt freely.

Non-goals for now: OCI changes (`outpost` instance, renaming `fra-prod-unifi-2`), a `lab` k3s VM, moving the Vaillant gateway to the IoT VLAN, off-site backups.

## 2. Verified facts (2026-12-06)

### Hardware

| Device | Name | Facts |
|---|---|---|
| Mac Mini 2018 (`Macmini8,1`) | `pve` | i5-8500B 6 cores, 16 GB RAM (host shows 15.5 GiB, ~12.9 GiB used), Proxmox VE 9.1.9 bare metal, `10.8.10.19`. Storage `local-lvm` 138 GB thin, 58 % used. RAM upgradable to 64 GB (owner decided: no upgrade for now). |
| Raspberry Pi 5 8 GB | `homebase` | Debian 13 trixie aarch64, USB SSD 224 GB (SanDisk SSD Plus, check SMART), `10.8.10.218` (reserved, inside DHCP pool). Overloaded: throttling flags `0xe0000`, ~113 MB free RAM, 2 GB swap used. cgroup v2 with memory controller enabled (k3s-ready). Runs Rakazo prod+test (Docker, 2× Postgres, Chromium), `openbot`, `openmausbot`, `t3code`, coding agents. |
| HP ProDesk 600 G3 DM | `dc1-nas-01` → `hp-prodesk-600` | TrueNAS SCALE 25.10, Pentium G4400, 8 GB, `10.8.10.40`, pool `nas-01` on a **single disk**, no snapshot or replication tasks. |
| HP EliteBook | `hp-elitebook` | Omarchy, owner's laptop, `10.8.20.77` (WLAN, vlan2-trusted). Has kubectl, terraform, ansible, aws, gh, pi, docker, mise, op, 1Password desktop app. Not affected by the rebuild: **use it as the control host while homebase is rebuilt.** Lid close on AC suspends the laptop: keep the lid open. |
| OCI A1 instance | `fra-prod-unifi-2` | UniFi OS Server 5.1.19 / Network 10.6.109, 2 OCPU / 4 GB. Self-signed cert. Devices use `unifi.beary.cloud` (unproxied A record). |

### Current Kubernetes cluster `dus-prod` (on `pve`)

- VMs: 200 `dus-cp-01` (.70), 201 `dus-worker-01` (.71), 202 `dus-worker-02` (.72), 4 GB / 2 vCPU / 32 GB disk each, Ubuntu 22.04, k3s v1.35.4. Template VM 9000 (stopped). All `onboot: 1`.
- `dus-cp-01`: no taints, `nfs-common` installed, root FS 31 GB with 21 GB free.
- Workloads: Home Assistant 2026.11.2 (~920 MiB used, **limit 1 Gi, raise to 2 Gi**), Mosquitto 2.1.2, Zigbee2MQTT 2.14.3, cloudflared, nginx-test. Platform: ArgoCD (app-of-apps), MetalLB, Traefik, cert-manager (Cloudflare DNS-01), democratic-csi (TrueNAS NFS), Sealed Secrets, CoreDNS (LAN DNS).
- MetalLB IPs: `.90` Traefik, `.91` Mosquitto (1883, 9001), `.92` CoreDNS (LAN DNS for vlan1 and vlan2, UDP+TCP), `.93` HA Shelly CoIoT (5683/udp).
- PVCs on `truenas-nfs` with **reclaim policy `Delete`**: `homeassistant-config`, `mosquitto-data`, `mosquitto-log`, plus Zigbee2MQTT data. Never delete PVCs, PVs, Applications or run `terraform destroy` on this cluster until its data is migrated and verified.
- Zigbee2MQTT reaches the SONOFF Dongle Max over TCP: `tcp://10.8.10.230:6638`. No USB dependency.
- ArgoCD Applications reference `https://github.com/bearylabs/operations.git`; the repo lives at `https://github.com/hrudek/operations` (redirect). Leave the old cluster as is; use `hrudek/operations` for everything new.
- Runbook `docs/runbook-onprem-shutdown.md` documents a safe scale-down/restart procedure for this cluster; reuse its ordering (stop ArgoCD controllers before scaling apps, stop HA before Mosquitto).

### Network (UniFi site "Drosselstr. 17a", ID `0ed0e32b-8b12-3617-b01c-0eefc26a3af2`)

The controller also manages "Dachsberg" (another location, do not touch) and an empty "Default" site. See `AGENTS.md`.

| VLAN | Subnet | DHCP pool | DHCP DNS |
|---|---|---|---|
| vlan1-infra | 10.8.10.0/24 | .200–.240 | 10.8.10.92 |
| vlan2-trusted (VLAN 2) | 10.8.20.0/24 | .10–.99 | 10.8.10.92 |
| vlan3-iot (VLAN 3) | 10.8.30.0/24 | .6–.254 | 1.1.1.1 |

- Network gear: USG 3P gateway `.1`, USW Lite 16 PoE `.2`, USW Flex `.3`, AC LR `.4`, AC Mesh `.5` (currently offline), U7 Lite `.231` via DHCP (config holds `.6`).
- **Zigbee dongle `10.8.10.230` has no reservation and sits in the DHCP pool.**
- 32 fixed-IP reservations; stale ones: `dc1-swm-01` to `04` (Docker Swarm, retired; two are attached to the wrong network).
- IoT reservations `.6`–`.35` lie inside the IoT DHCP pool. Shelly/Tasmota devices are probably configured in HA by IP: do not renumber them.
- Vaillant VR940 heating gateway on vlan1 `.224` (dynamic). Leave it.
- k3s VMs use static IPs from cloud-init, not UniFi reservations.

### Domains and DNS

- `rudek.dev` is the primary domain for **new** names; `beary.cloud` is legacy and keeps working (README "Domains"). Both on Cloudflare.
- Created 2026-12-06 via the Cloudflare API (through Executor), matching `terraform/live/global/rudek-dev-zone` but **not yet in Terraform state**: A record `unifi-api.rudek.dev` (proxied, id `f65a7b6908e9d99da1e6ccee0dbc19ec`) and the zone ruleset `http_config_settings` (id `f56aedcff6d34519a6bca0c0f5ad7273`, SSL "full" for that host). Zone id `526f8c54c36ca2c0fcf246773637d186`. Import them.

### Terraform state (S3 `bearylabs-platform-tfstate-euc1`, eu-central-1, account `872096535821`)

Objects: `dus-prod/proxmox-k3s`, `dus-prod/proxmox-macos` (no code, orphaned), `dus-prod/proxmox-netboot` (no code, orphaned), `fra-prod/oci-k3s`, `fra-prod/oci-networking` (+ **stale lock `terraform.tfstate.tflock` from 2026-06-21**), `fra-prod/oci-unifi`.

### Access available to the executing agent (no secret values here)

| System | Access |
|---|---|
| `pve` | root SSH (key "k3s on-prem" via 1Password agent) |
| Old cluster | `~/.kube/config-dus-prod` on homebase and the EliteBook |
| NAS | `ssh nas` (user `truenas_admin`, sudo needs password); TrueNAS REST API key in the democratic-csi Secret |
| homebase | local; sudo needs password |
| EliteBook | `ssh hp-elitebook` from homebase (login shell is fish: run `bash -s` for scripts) |
| AWS | `aws login` profile `tfstate` (root session, ≤12 h). Export for Terraform with `eval "$(aws configure export-credentials --profile tfstate --format env)"`. |
| 1Password | Temporary service account "agent: rebuild 2026-12", vault "Dev Keys" read+write, expires ≤14 days: `~/.config/op/rebuild-sa.env` on homebase. Use the real binary `/usr/bin/op` with that env (the `~/.local/bin/op` wrapper picks accounts itself). homebase's own read-only service account: `~/.config/op/service-account.env`. |
| Executor (MCP) | Apps: `unifi-network` (own app, see `executor-apps/`), Cloudflare, Home Assistant (`ha_manage_backup` etc.), GitHub, Tailscale. Writes to UniFi need approval in Executor. |
| GitHub | `gh` logged in as `hrudek` |
| OCI | none (out of scope) |

The sudo password is not stored. Ask the owner through a secure input when needed.

## 3. Target state

| Device | Role | Runs |
|---|---|---|
| `homebase` (Pi 5, Debian 13 stays, IP **10.8.10.71**) | `prod` cluster, single-node k3s | Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared, CoreDNS (LAN DNS), Traefik, MetalLB (same IPs `.90`–`.93`), cert-manager, External Secrets Operator, ArgoCD. Storage `local-path` on the SSD. Nothing else. |
| `pve` (Mac Mini, Proxmox stays) | VM host | `devbox` VM (Ubuntu 26.04 LTS, **10.8.10.20**), later optional `lab` VM. Nightly vzdump to the NAS. |
| `devbox` | development and automation | Docker, mise, gh, Tailscale, dotctl (headless 1Password service account), Rakazo prod+test, openbot, openmausbot, t3code, coding agents. |
| NAS | storage and backup target | Daily ZFS snapshots, Proxmox backup target, Home Assistant backup target. |
| OCI | UniFi | unchanged |

Sizing on `pve` (16 GB): during the transition `dus-cp-01` 6 GB + `devbox` 7–8 GB + Proxmox ~1.5 GB. After `dus-cp-01` is deleted, grow `devbox` to ~13 GB and 5–6 vCPU.

### Decisions (record as ADRs in `docs/decisions/`)

1. **HA stays on Home Assistant Container in k3s on homebase**, not Home Assistant OS: no reflashing, and the owner wants to evaluate Anomaly's `totem` (github.com/anomalyco/totem) later side by side. Mosquitto + Zigbee2MQTT stay platform-neutral.
2. **Proxmox stays** on the Mac Mini (snapshots, VM isolation, cheap rebuilds).
3. **Ubuntu 26.04 LTS for the devbox**, not Omarchy: no official headless edition, rolling release on a 24/7 box, no cloud image. The owner's CLI tools come from dotfiles anyway.
4. **Single-node k3s** instead of three VMs on one host.
5. **Secrets live in 1Password**, not in Git (not even encrypted): External Secrets Operator in Kubernetes, `op run`/`op inject` for Terraform and Ansible. Sealed Secrets is dropped in the new cluster.
6. **Naming convention** as in the README: hardware by model, VMs by function, services `<service>.rudek.dev`, no env/site/role in hostnames.
7. **IP plan** (all VLANs): `.1` gateway, `.2–.19` network gear (static on device), `.20–.39` servers and VMs, `.40–.49` storage, `.50–.69` virtual IPs, `.70–.89` k3s nodes, `.90–.99` MetalLB, `.100–.199` fixed-IP appliances, `.200–.254` DHCP. Existing IoT reservations stay where they are.

## 4. Guardrails for the executing agent

- Work from the **EliteBook** for every step that touches homebase networking, k3s or a homebase reboot. The agent's own session may run on homebase; do not cut the branch you sit on.
- **Never run two Zigbee2MQTT instances against the dongle at the same time.** Scale the old one to 0 and confirm the pod is gone before starting the new one.
- **Never let two MetalLB instances announce the same IP.** Release `.90`–`.93` on the old cluster (delete the LoadBalancer Services or stop the VM) before the new cluster claims them.
- Old cluster: do not delete PVCs/PVs/Applications or change `kubernetes/*/dus-prod/` while it still serves HA; ArgoCD would prune live workloads. Pause ArgoCD controllers before manual scaling (see the shutdown runbook).
- Every UniFi change: save the previous object JSON under `inventory/unifi-backup/<date>/` first, then change via the API, then verify.
- Terraform: always `plan` before `apply`, never `destroy` on stateful stacks. Import resources created outside Terraform.
- Before a maintenance window that interrupts HA (lights, Zigbee, automations), tell the owner the start time; the owner has pre-approved the window itself.
- Verify after every phase; stop and report instead of improvising when a verification fails.

## 5. Phases

### Phase 0a: safety net and quick fixes (no downtime)

1. Back up: HA backup via Executor (`ha_manage_backup`), copy the backup off the NAS PVC too; Zigbee2MQTT data dir including `coordinator_backup.json`; Mosquitto data; the Sealed Secrets key (`kubectl -n <ns> get secret -l sealedsecrets.bitnami.com/sealed-secrets-key`, find the namespace first); `k3s` datastore; homebase: Rakazo Postgres dumps, Docker volumes, bot configs and data, `~/.config`, systemd units, crontabs. Target: NAS dataset `nas-01/backup/rebuild-2026-12` (create), plus a TrueNAS snapshot of `nas-01/nfs/k8s/dus-prod`.
2. UniFi: reserve the Zigbee dongle (`20:50:0d:b5:83:bf`) at its current IP `10.8.10.230`.
3. UniFi: delete the stale reservations `dc1-swm-01` to `04` (verify the hosts are gone first).
4. UniFi: set the U7 Lite to static `10.8.10.6` (gateway `.1`, DNS `.92`, like the other APs).
5. UniFi: shrink the IoT DHCP pool to `.100–.254`. Before that, give every currently active IoT client without a reservation below `.100` that HA references by IP a reservation at its current address (check HA config entries via Executor; candidates: tado `.24`, Gasreader `.27`, roborock `.28`, `lwip0` `.32`, Samsung washer `.34`).
6. TrueNAS: daily snapshot task (keep 14) for `nas-01/nfs/k8s` and `nas-01/backup`.
7. Proxmox: add the NAS as backup storage (NFS export `nas-01/backup/proxmox`) and a nightly vzdump job (snapshot mode, keep 7) for all VMs.

Verify: backups readable (open the HA backup tarball listing, `PRAGMA integrity_check` on SQLite files), UniFi changes visible in the API, dongle still reachable on `.230:6638`, Z2M logs clean, snapshot and backup jobs listed.

### Phase 0b: repository skeleton and state hygiene

1. AWS (profile `tfstate`): create IAM user `terraform-state` with a policy limited to `s3:ListBucket` on the bucket and `s3:GetObject`/`PutObject`/`DeleteObject` on its objects (including `*.tflock`). Create an access key, store it as item "AWS terraform-state" in 1Password "Dev Keys" and in `~/.aws/credentials` profile `terraform-state` on homebase, the EliteBook and later the devbox. Manage this IAM user in `terraform/stacks/aws-bootstrap` (import).
2. Inspect `fra-prod/oci-networking` state, then delete the stale `.tflock` (approved). Delete the orphaned state objects `dus-prod/proxmox-macos` and `dus-prod/proxmox-netboot` after downloading copies to the backup dataset.
3. Restructure the repository to section 7. Keep `kubernetes/*/dus-prod/` and `terraform/live/dus-prod/proxmox-k3s` untouched until phase 5.
4. Import the two `rudek.dev` Cloudflare resources into the new `cloudflare-rudek-dev` stack. For a Cloudflare API token: try creating a scoped token through Executor's Cloudflare API; otherwise ask the owner.
5. Upload `~/.ssh/config.d/hosts.conf` (contains the new `nas` entry) to 1Password: `op document edit "SSH - hosts.conf" --vault "Dev Keys" ~/.ssh/config.d/hosts.conf` with the rebuild service account (first real write test of that account).

Verify: `mise run check` passes, CI green on the PR, `terraform plan` shows no changes for imported stacks.

### Phase 1: shrink the old cluster to `dus-cp-01`

1. Raise VM 200 to 6 GB RAM (`qm set 200 --memory 6144`, reboot during a short window, HA restarts). Raise the HA memory limit to 2 Gi in `kubernetes/apps/dus-prod/homeassistant/values.yaml` (this is a safe change to the old path).
2. Cordon and drain `dus-worker-02`, then `dus-worker-01` (`--ignore-daemonsets --delete-emptydir-data`). Pods move to `dus-cp-01`; NFS volumes re-attach there. Watch HA, Mosquitto, Z2M, CoreDNS, MetalLB speaker on `dus-cp-01`.
3. `kubectl delete node`, then shut down VMs 201/202, keep them stopped for a few days, then delete them (`qm destroy`), and remove them from `terraform/live/dus-prod/proxmox-k3s` state (`terraform state rm`) or via code change and apply.

Verify: all Applications Synced/Healthy, HA UI on `home.beary.cloud` and `home.prod.beary.cloud`, MQTT connect on `.91`, DNS on `.92` (UDP and TCP), Z2M shows devices, CoIoT on `.93`.

### Phase 2: devbox

1. Terraform stack `proxmox-vms`: Ubuntu 26.04 cloud image template, VM `devbox` (VM id 210, 4 vCPU, 8 GB, 120 GB disk on `local-lvm`, cloud-init static IP `10.8.10.20/24`, gateway `.1`, DNS `.92`, passwordless sudo for the admin user, Proxmox tag `devbox`). Create a Proxmox API token for Terraform (`pveum`), store it in 1Password.
2. UniFi reservation for the devbox MAC at `.20` (documentation and conflict protection).
3. Ansible `devbox.yml`: base packages, Docker (official repo, `resolute`), mise, gh, Tailscale (hostname `devbox`), fish, user lingering, dotfiles via dotctl in headless mode.
4. 1Password for dotctl on the devbox **[owner, one fingerprint on the EliteBook]**: on the EliteBook run `op service-account create "dotctl: devbox" --vault "Dev Keys:read_items"` and write the token straight into `~/.config/op/service-account.env` on the devbox (mode 600), never through chat.
5. Move workloads from homebase: Rakazo prod+test (restore Postgres dumps, compare row counts), `openbot`, `openmausbot`, `t3code`, agent tooling. Run in parallel where safe; bots that must not run twice (same chat tokens) are stopped on homebase first.
6. **[owner]** switch the owner's clients (t3code, editors) to the devbox.
7. Stop and disable the moved services on homebase. Remove their containers, keep data until phase 5.

Verify: every service healthy on the devbox for at least 24 h, homebase idle (load, temperature, no swap growth).

### Phase 3: k3s on homebase (run from the EliteBook)

1. Change homebase's IP to `10.8.10.71` (UniFi reservation, then renew DHCP or reboot). `.71` is free after phase 1. Update SSH config, inventory, docs.
2. Ansible `k3s.yml` for homebase: NetworkManager-aware DNS configuration (the old `node_dns` role assumes netplan), k3s server with `--disable traefik,servicelb`, `--node-ip 10.8.10.71`, `--tls-san homebase`, data on the SSD.
3. Bootstrap ArgoCD from `kubernetes/bootstrap/`, app-of-apps `kubernetes/clusters/prod/`.
4. Platform: External Secrets Operator with the 1Password SDK provider. **[owner, one fingerprint]**: create vault "Infra" and service account "k8s: prod" with read access to "Infra"; store its token as the only bootstrap Secret. Move the needed secrets (Cloudflare API token for cert-manager, cloudflared tunnel credentials) from the old cluster into "Infra".
5. Platform apps without IP conflicts first: cert-manager, Traefik and MetalLB **without** `.90`–`.93` (use a temporary pool `.94`–`.99` for testing), ESO.

Verify: node Ready, ArgoCD apps Healthy, test ingress with a valid certificate on a temporary `*.rudek.dev` name.

### Phase 4: move Home Assistant, Mosquitto, Zigbee2MQTT, CoreDNS, cloudflared (maintenance window)

1. Announce the window to the owner. Fresh HA backup.
2. Old cluster: pause ArgoCD controllers; scale HA, then Z2M, then Mosquitto, then cloudflared to 0; confirm pods gone and NFS unmounted.
3. Copy data from the TrueNAS datasets to the new `local-path` volumes on homebase (rsync over SSH from the NAS; preserve ownership).
4. Release `.90`–`.93` on the old cluster: delete those LoadBalancer Services there (ArgoCD paused, so they stay deleted) or shut down VM 200.
5. New cluster: switch MetalLB to the final pool `.90`–`.99`, deploy CoreDNS (`.92`), Mosquitto (`.91`), HA (`.93` CoIoT, ingress on `.90`), cloudflared, Z2M last.
6. Zigbee dongle: reservation `10.8.10.100`, DNS name `zigbee-dongle.rudek.dev` (in CoreDNS), Z2M uses the name. Power-cycle the dongle or renew its lease. Confirm the old Z2M is still at 0 replicas.

Verify: HA UI local and via Cloudflare (`home.beary.cloud`), automations run, Zigbee devices report, Shelly CoIoT updates, MQTT clients reconnect, LAN DNS answers on `.92`, `unifi-api.rudek.dev` unaffected. Rollback: stop the new workloads, recreate the old Services, scale the old cluster back up (data on NFS is unchanged).

### Phase 5: cleanup

1. After 7 quiet days: shut down and delete VM 200 and template 9000 if unused; remove `kubernetes/*/dus-prod/`, `terraform/live/dus-prod/proxmox-k3s` (state rm, then delete the state object after a backup copy), democratic-csi; delete the old NFS datasets after a final snapshot.
2. Grow the devbox to ~13 GB / 6 vCPU.
3. Revoke the service account "agent: rebuild 2026-12" and delete `~/.config/op/rebuild-sa.env`. End the AWS root session; use only `terraform-state` from now on.
4. Update `inventory/`, `docs/architecture.md`, README and ADRs to the final state.

## 6. Risks

| Risk | Mitigation |
|---|---|
| homebase is a single point of failure for HA | GitOps + daily HA backups to the NAS; restore runbook; devbox can host an emergency k3s |
| homebase SSD is an older SanDisk SSD Plus | check `smartctl -a /dev/sda` in phase 0a; replace if worn |
| Agent cuts off its own session | control host is the EliteBook for homebase work |
| No remote console for `pve`/homebase | avoid network changes without a fallback path; owner can power-cycle |
| ARM (homebase) vs. x86 (devbox) | use multi-arch images only in `prod` |
| `pve` RAM tight during transition | `dus-cp-01` 6 GB, devbox 8 GB until phase 5 |
| Single-disk NAS, no off-site copy | accepted for now; off-site backup is a follow-up |

## 7. Repository target structure

```
operations/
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
- `templates/app` stays. Remove `hooks/post_gen_project.py`: the new layout keeps `application.yaml` inside the app directory, which cookiecutter produces without the hook. Update the values path to `kubernetes/apps/{{app}}/values.yaml`, the repo URL to `hrudek/operations` and the domain to `rudek.dev`.
- Drop: `terraform/live/fra-prod/oci-k3s`, `nginx-test`, `dus-`/`fra-` prefixes in new paths.
- Replace `docs/runbook-new-service.md` with `docs/runbooks/new-app.md`.

## 8. Open questions for review

1. Is ESO with the 1Password SDK provider the right secret path for a single-node homelab, or is SOPS + age simpler?
2. Should CoreDNS (LAN DNS) live in the `prod` cluster on homebase, or move to the USG/UniFi so DNS survives a k3s outage?
3. Is it acceptable to keep HA data on `local-path` (SSD of the Pi) with daily backups instead of NFS?
4. Order of phases 2 and 3: is there a reason to build k3s on homebase before the devbox takes over?
