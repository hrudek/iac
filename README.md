# operations

Infrastructure mono-repo for homelab k3s clusters. Managed with Terraform, Ansible, and ArgoCD.

## Stack

| Layer | Tool |
|-------|------|
| VM provisioning | Terraform (bpg/proxmox) |
| Terraform state | AWS S3 backend |
| k3s install | Ansible |
| GitOps | ArgoCD |
| Secrets | Sealed Secrets |
| Load balancer | MetalLB |
| Ingress | Traefik |
| TLS | cert-manager + Let's Encrypt |
| Storage | democratic-csi + TrueNAS SCALE |

## Infrastructure

Proxmox on Intel Mac Mini (16GB RAM). Storage on TrueNAS SCALE (`10.8.10.40`, 225GB pool `nas-01`).

### Network — 10.8.10.0/24

| Range | Purpose |
|-------|---------|
| 10.8.10.0–19 | Network infrastructure |
| 10.8.10.20–39 | Docker Swarm nodes |
| 10.8.10.40–49 | Storage |
| 10.8.10.50–69 | Virtual IPs |
| 10.8.10.70–89 | k3s nodes |
| 10.8.10.90–99 | MetalLB pool (k3s LoadBalancer IPs) |

| MetalLB IP | Service |
|------------|---------|
| 10.8.10.90 | Traefik (HTTP/HTTPS) |
| 10.8.10.91 | Mosquitto (MQTT 1883, WebSocket 9001) |
| 10.8.10.92 | CoreDNS (DNS 53 UDP/TCP) |
| 10.8.10.93 | Home Assistant Shelly CoIoT (5683 UDP) |

UniFi site: **Drosselstr. 17a** (`0ed0e32b-8b12-3617-b01c-0eefc26a3af2`). The controller also manages other sites (Dachsberg); see [AGENTS.md](AGENTS.md).

Gateway: `10.8.10.1` — LAN DNS: `10.8.10.92` (CoreDNS, UDP/TCP). Node bootstrap uses independent upstream DNS; see [DNS setup](docs/dns.md).

### Clusters

| Cluster | Nodes | Domain | Status |
|---------|-------|--------|--------|
| dus-prod | 3 (Mac Mini / Proxmox) | `*.prod.beary.cloud` | active |
| dus-dev | — | `*.dev.beary.cloud` | planned (Raspberry Pi) |
| fra-prod | — | `*.oci.beary.cloud` | on hold (capacity issues) |

### dus-prod nodes

| Node | IP | Role | vCPU | RAM | k3s |
|------|----|------|------|-----|-----|
| dus-cp-01 | 10.8.10.70 | control plane | 2 | 4GB | v1.32.4 |
| dus-worker-01 | 10.8.10.71 | worker | 2 | 4GB | v1.32.4 |
| dus-worker-02 | 10.8.10.72 | worker | 2 | 4GB | v1.32.4 |

## Naming Scheme

A handful of known machines, not a fleet. Names stay short and boring; context lives in metadata, not in the name. Inspired by Mitchell Hashimoto's [nixos-config](https://github.com/mitchellh/nixos-config) (`macbook-pro-m1`, `vm-aarch64`).

### Layers

| Layer | Pattern | Examples |
|-------|---------|----------|
| Hardware (physical devices) | what the device **is**: model/platform | `hp-elitebook`, `iphone-16`, `mac-mini-2018`, `rpi5` |
| VMs and cloud instances | what it **does**: function | `devbox`, `lab`, `unifi`, `outpost` |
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

| Current | Planned | Kind | Notes |
|---------|---------|------|-------|
| `dus-prod` (3 VMs on `pve`) | `prod` | cluster | single-node k3s on `homebase` |
| `dus-dev` (planned) | `lab` | cluster | single-node k3s VM on `pve` |
| `fra-prod` (on hold) | — | cluster | dropped |
| `dus-cp-01`, `dus-worker-01/02` | — | VMs | removed after migration |
| — | `devbox` | VM on `pve` | development and automation |
| — | `lab` | VM on `pve` | hosts the `lab` cluster |
| `fra-prod-unifi-2` | `unifi` | OCI instance | UniFi OS Server |
| — | `outpost` | OCI instance | off-site monitoring and backup target |
| `dc1-nas-01` | `hp-prodesk-600` | TrueNAS (bare metal, HP ProDesk 600 G3 DM) | hardware rule; service name stays `nas.beary.cloud` |
| USW Lite 16 PoE (`10.8.10.2`) | `sw-<place>` | switch | identified via UniFi API; name after its location |
| USW Flex (`10.8.10.3`) | `sw-<place>` | switch | identified via UniFi API |
| AC LR (`10.8.10.4`) | `ap-<place>` | access point | identified via UniFi API |
| U7 Lite (`10.8.10.231`) | `ap-<place>` | access point | identified via UniFi API |
| USG 3P (gateway `10.8.10.1`) | `gw` | gateway | |

## Repository Structure

```
terraform/live/dus-prod/proxmox-k3s/  # Proxmox k3s stack
terraform/live/fra-prod/oci-k3s/      # OCI k3s stack (on hold)
ansible/playbooks/site.yml       # k3s bootstrap playbook
kubernetes/clusters/             # ArgoCD App of Apps entry points per cluster
kubernetes/infrastructure/       # Infrastructure Applications (MetalLB, Traefik, cert-manager, etc.)
kubernetes/apps/                 # Workload Applications
docs/                            # Runbooks and guides
```

## Terraform Remote State

Terraform state is stored in AWS S3 bucket `bearylabs-platform-tfstate-euc1`.

State keys:

```text
dus-prod/proxmox-k3s/terraform.tfstate
fra-prod/oci-k3s/terraform.tfstate
```

Each Terraform root uses a local, gitignored `backend.hcl` file. Current backend files exist in:

```text
terraform/live/dus-prod/proxmox-k3s/backend.hcl
terraform/live/fra-prod/oci-k3s/backend.hcl
```

### Bootstrap On New Machine

1. Configure AWS CLI credentials with access to bucket `bearylabs-platform-tfstate-euc1`.
2. Clone this repo.
3. Run `terraform init -backend-config=backend.hcl` in desired stack directory.
4. Run `terraform plan` before any `apply`.

Example:

```bash
cd terraform/live/dus-prod/proxmox-k3s
terraform init -backend-config=backend.hcl
terraform plan
```

## Docs

- [ArgoCD Bootstrap](docs/argocd-bootstrap.md)
- [Sealed Secrets](docs/sealed-secrets.md)
- [cert-manager & TLS](docs/cert-manager.md)
- [DNS Setup](docs/dns.md)
- [Runbook: Add New Service](docs/runbook-new-service.md)
- [Storage](docs/storage.md)
