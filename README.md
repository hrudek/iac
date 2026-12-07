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

Hosts, network, IPs and backups: [docs/architecture.md](docs/architecture.md). Machine-readable: [inventory/](inventory/). Names, IP plan and domains: [docs/conventions.md](docs/conventions.md).

## Stack

| Layer | Tool |
|---|---|
| VMs | Terraform (bpg/proxmox), `terraform/stacks/proxmox-vms` |
| Terraform state | S3 `bearylabs-platform-tfstate-euc1`, IAM user `terraform-state` |
| Host config, k3s install | Ansible |
| GitOps | Argo CD (app-of-apps `kubernetes/clusters/prod`) |
| Secrets | 1Password + External Secrets Operator |
| Load balancer, ingress, TLS | MetalLB, Traefik, cert-manager (Let's Encrypt, Cloudflare DNS-01) |
| Storage | k3s `local-path`, nightly backup ([Backups](docs/architecture.md#backups)) |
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
- Runbooks: [prod cluster](docs/runbooks/k3s-prod.md), [add an app](docs/runbooks/new-app.md), [UniFi controller](docs/runbooks/unifi.md), [AWS](docs/runbooks/aws.md)
- [DNS](docs/dns.md)
