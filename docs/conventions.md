# Conventions

Rules for names, addresses, domains, secrets and code in this repo. The decisions behind them are in [decisions/](decisions/).

## Names

A handful of known machines, not a fleet. Names stay short and boring; context lives in metadata, not in the name. Inspired by Mitchell Hashimoto's [nixos-config](https://github.com/mitchellh/nixos-config) (`macbook-pro-m1`, `vm-aarch64`).

### Layers

| Layer | Pattern | Examples |
|-------|---------|----------|
| Hardware (physical devices) | what the device **is**: model/platform | `hp-elitebook`, `iphone-16`, `mac-mini-2018`, `rpi5` |
| VMs and cloud instances | what it **does**: function | `devbox`, `lab`, `unifi` |
| Kubernetes clusters | environment | `prod`, `lab` |
| Network gear | type + place in the house | `gw`, `sw-rack`, `ap-flur` |
| Services (what people and devices use) | `<service>.rudek.dev` | `home`, `mqtt`, `zigbee`, `unifi`, `nas`, `argocd` |

### Rules

1. Lowercase `a-z0-9-`, short (≈12 chars max), easy to type.
2. No environment, site or role in hostnames. Those go into metadata: Tailscale tags (`tag:prod`, `tag:lab`, `tag:cloud`), Proxmox tags, Kubernetes labels.
3. Numeric suffix only when there really are several: `lab-1`, `lab-2`. Duplicate hardware gets `-2`.
4. Devices and configs point to service names (`mqtt.rudek.dev`), never to hostnames or cluster-internal names.
5. Cluster ingress domains `*.prod.rudek.dev` / `*.lab.rudek.dev` are for internal routing and testing only.
6. Kubernetes node name = hostname of the machine/VM it runs on.
7. Hosts are reached via Tailscale MagicDNS short names (`ssh homebase`). Never use `.local` (reserved for mDNS).

### Domains

| Domain | Status | Use |
|--------|--------|-----|
| `rudek.dev` | primary | all **new** service names and records |
| `beary.cloud` | legacy | existing records keep working; do not add new ones |

Both zones are hosted on Cloudflare (same nameserver pair). Existing `beary.cloud` names are not migrated proactively: move a service to `rudek.dev` when it is rebuilt, and keep the old name as an alias (CNAME, extra ingress host) until nothing references it. Device-facing names (e.g. `unifi.beary.cloud` inform URL, `mqtt.beary.cloud`) stay until the devices are re-pointed.

### Grandfathered names

Kept on purpose; renaming is not worth the effort:

| Name | Device | Reason |
|------|--------|--------|
| `homebase` | Raspberry Pi 5 | established name; fits its role as home server |
| `pve` | Mac Mini 2018 (Proxmox host) | renaming a Proxmox node with guests is fiddly; host is rarely seen |
| `fluiddpi` | 3D printer controller | appliance image default |

### Migration map

Legacy names stay until the corresponding system is rebuilt as part of the infrastructure rework. Do not rename running systems in place.

| Old | New | Kind | Status |
|---------|---------|------|-------|
| `dus-prod` (3 VMs on `pve`) | `prod` | cluster | done 2026-12-07: single-node k3s on `homebase`; old VMs destroyed |
| — | `lab` | cluster | not built; single-node k3s on the `lab` VM |
| `fra-prod` | — | cluster | dropped; its `oci-k3s` code removed 2026-12-07; its UniFi stacks replaced by `terraform/stacks/oci-*` and destroyed 2026-12-07 |
| `dus-cp-01`, `dus-worker-01/02` | — | VMs | destroyed 2026-12-07 |
| — | `devbox` | VM on `pve` | done 2026-12-06 (VM 210, `10.8.10.20`) |
| — | `lab` | VM on `pve` | not built; hosts the `lab` cluster |
| `fra-prod-unifi-2` | `unifi` | OCI instance | done 2026-12-07: new instance restored from the old one ([runbook](runbooks/unifi.md)); old instance destroyed |
| `dc1-nas-01` | `hp-prodesk-600` | TrueNAS (bare metal, HP ProDesk 600 G3 DM) | done 2026-12-07 (hardware rule); service name stays `nas.beary.cloud` |
| USW Lite 16 PoE (`10.8.10.2`) | `sw-<place>` | switch | open; name after its location |
| USW Flex (`10.8.10.3`) | `sw-<place>` | switch | open |
| AC LR (`10.8.10.4`) | `ap-<place>` | access point | open |
| AC Mesh (`10.8.10.5`) | `ap-<place>` | access point | open |
| U7 Lite (`10.8.10.6`) | `ap-<place>` | access point | open |
| USG 3P (gateway `10.8.10.1`) | `gw` | gateway | open |

## IP plan

Same layout in every VLAN ([ADR 0007](decisions/0007-ip-plan.md)). Current VLANs, pools and reservations: [`inventory/network.yaml`](../inventory/network.yaml).

| Range | Use |
|---|---|
| `.1` | gateway |
| `.2–.19` | network gear, static on the device |
| `.20–.39` | servers and VMs |
| `.40–.49` | storage |
| `.50–.69` | virtual IPs |
| `.70–.89` | k3s nodes |
| `.90–.99` | MetalLB |
| `.100–.199` | fixed-IP appliances |
| `.200–.254` | DHCP |

- Every fixed address gets a UniFi reservation, even when the host is configured statically.
- Existing reservations outside the plan stay (IoT devices `10.8.30.6–.35`, Zigbee dongle `10.8.10.230`). Do not renumber devices that Home Assistant references by IP.
- Only the UniFi site **Drosselstr. 17a** is this network; see [AGENTS.md](../AGENTS.md).

## Secrets

- 1Password is the only secret store ([ADR 0005](decisions/0005-secrets-in-1password-eso.md)). Nothing secret goes into Git, not even encrypted. The repo is public.
- Kubernetes: an `ExternalSecret` against `ClusterSecretStore/onepassword` (vault "Infra"), `refreshInterval: 1h`. Example: `kubernetes/apps/cloudflared/manifests/externalsecret.yaml`.
- Terraform and Ansible: environment variables filled by `op run` or `op inject`.
- Never copy plaintext secrets to the NAS. `mise run check` runs gitleaks over the whole history.

## Code

- One Terraform directory under `terraform/stacks/` is one state. The S3 backend is written into `versions.tf` (bucket `bearylabs-platform-tfstate-euc1`, key `<stack>/terraform.tfstate`, profile `terraform-state`). Resources created outside Terraform are adopted with `import` blocks. Always `plan` before `apply`; never `destroy` stateful stacks.
- Kubernetes: one directory per app under `kubernetes/apps/<app>/` with `application.yaml`, `values.yaml` and a `kustomization.yaml`; platform components under `kubernetes/platform/`. The cluster entry point is `kubernetes/clusters/prod/kustomization.yaml`. Images must be multi-arch (homebase is arm64).
- Inventory data (`inventory/`) is the single source of truth for hosts, addresses and services. Change it in the same PR as the code it describes.
- Commits: Conventional Commits (`feat(prod): ...`, `fix(ansible): ...`).
- `mise run check` must pass before merge; CI runs the same task.
