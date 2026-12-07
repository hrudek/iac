# iac

Infrastructure as code for the home network: a single-node k3s cluster for Home Assistant, a Proxmox host with a devbox, a TrueNAS box, Cloudflare DNS and a UniFi controller on OCI. Managed with Terraform, Ansible and Argo CD.

Agents: start with [AGENTS.md](AGENTS.md).

```mermaid
flowchart LR
  cf[Cloudflare] -- tunnel --> homebase
  oci[OCI: UniFi controller] -. manages .-> gw[USG 3P .1]
  subgraph lan[10.8.10.0/24]
    homebase[homebase .71<br/>k3s prod: HA, Mosquitto, Z2M,<br/>CoreDNS, Traefik, cloudflared]
    pve[pve .19<br/>Proxmox] --> devbox[devbox .20<br/>Rakazo, t3code, agents,<br/>LAN DNS secondary]
    nas[hp-prodesk-600 .40<br/>TrueNAS]
  end
  gw --- lan
```

Details: [docs/architecture.md](docs/architecture.md). Machine-readable: [inventory/](inventory/).

## Hosts

| Host | What | IP | Runs |
|---|---|---|---|
| `homebase` | Raspberry Pi 5, Debian 13 | `10.8.10.71` | `prod` k3s v1.35.4: Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared, CoreDNS, Traefik, MetalLB, cert-manager, ESO, Argo CD |
| `pve` | Mac Mini 2018, Proxmox VE 9.1 | `10.8.10.19` | `devbox` VM (old cluster VMs 200–202 destroyed 2026-12-07) |
| `devbox` | VM, Ubuntu 26.04 | `10.8.10.20` | Rakazo prod+test ([rakazo-ops](https://github.com/hrudek/rakazo-ops), private), t3code, coding agents, LAN DNS secondary |
| `hp-prodesk-600` | TrueNAS SCALE 25.10 | `10.8.10.40` | backups (pool `tank`), SMB shares `archive`/`backup`/`files` over Tailscale, ZFS snapshots (`nas.beary.cloud`); failed pool `nas-01` removed |
| `unifi` | OCI A1, Ubuntu 24.04 | `130.61.226.121` | UniFi OS Server (`unifi.beary.cloud`), [runbook](docs/runbooks/unifi.md) |

## Network

UniFi site **Drosselstr. 17a** (the controller also manages other sites, see [AGENTS.md](AGENTS.md)).

| VLAN | Subnet | DHCP pool | DHCP DNS |
|---|---|---|---|
| vlan1-infra | `10.8.10.0/24` | `.200–.240` | `10.8.10.92`, `10.8.10.20` |
| vlan2-trusted | `10.8.20.0/24` | `.10–.99` | `10.8.10.92`, `10.8.10.20` |
| vlan3-iot | `10.8.30.0/24` | `.100–.254` | `1.1.1.1` |

| MetalLB IP | Service |
|---|---|
| `10.8.10.90` | Traefik (HTTP/HTTPS) |
| `10.8.10.91` | Mosquitto (MQTT 1883, WebSocket 9001) |
| `10.8.10.92` | CoreDNS LAN DNS (53 UDP/TCP) |
| `10.8.10.93` | Home Assistant Shelly CoIoT (5683/udp) |

IP plan, names and domains (`rudek.dev` for new names, `beary.cloud` legacy): [docs/conventions.md](docs/conventions.md).

## Stack

| Layer | Tool |
|---|---|
| VMs | Terraform (bpg/proxmox), `terraform/stacks/proxmox-vms` |
| Terraform state | S3 `bearylabs-platform-tfstate-euc1`, IAM user `terraform-state` |
| Host config, k3s install | Ansible |
| GitOps | Argo CD (app-of-apps `kubernetes/clusters/prod`) |
| Secrets | 1Password + External Secrets Operator |
| Load balancer, ingress, TLS | MetalLB, Traefik, cert-manager (Let's Encrypt, Cloudflare DNS-01) |
| Storage | k3s `local-path`, nightly backup to `/var/backups/k3s-prod` on homebase plus a copy on NAS pool `tank`, see [Backups](docs/architecture.md#backups)) |
| DNS | CoreDNS (LAN), Cloudflare (public) |

## Quickstart

```sh
git clone https://github.com/hrudek/iac.git && cd iac
mise install
mise run check                  # same as CI
mise run tf:plan proxmox-vms    # needs AWS profile terraform-state and PROXMOX_VE_API_TOKEN (terraform/stacks/proxmox-vms/README.md)
```

## Docs

- [Architecture](docs/architecture.md), [Conventions](docs/conventions.md), [Decisions](docs/decisions/README.md)
- Runbooks: [prod cluster](docs/runbooks/k3s-prod.md), [add an app](docs/runbooks/new-app.md), [rebuild 2026-12](docs/runbooks/rebuild-2026-12.md)
- [DNS](docs/dns.md)
