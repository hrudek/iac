# Architecture

```mermaid
flowchart LR
  internet((Internet))
  cf[Cloudflare<br/>rudek.dev, beary.cloud]
  oci[OCI unifi<br/>UniFi OS Server]
  gw[USG 3P 10.8.10.1]

  subgraph vlan1[vlan1-infra 10.8.10.0/24]
    subgraph homebase[homebase .71 · Pi 5 · k3s prod]
      traefik[Traefik .90]
      mqtt[Mosquitto .91]
      dns1[CoreDNS .92]
      ha[Home Assistant<br/>CoIoT .93]
      z2m[Zigbee2MQTT]
      cfd[cloudflared]
    end
    subgraph pve[pve .19 · Mac Mini · Proxmox]
      devbox[devbox .20<br/>Rakazo, t3code, agents<br/>CoreDNS :53, Parakeet STT :10300]
    end
    nas[hp-prodesk-600 .40<br/>TrueNAS]
    dongle[Zigbee dongle .230]
  end

  iot[vlan3-iot 10.8.30.0/24<br/>Shelly, Tasmota, ...]

  internet --- cf
  cf -- tunnel --> cfd --> ha
  internet --- gw
  oci -. manages .-> gw
  traefik --> ha
  traefik --> z2m
  ha --> mqtt
  z2m --> mqtt
  z2m -- tcp 6638 --> dongle
  iot -- MQTT, CoIoT --> mqtt
  iot --> ha
  pve -- vzdump --> nas
```

## Hosts

| Host | Hardware / OS | IP | Role |
|---|---|---|---|
| `homebase` | Raspberry Pi 5 8 GB, Debian 13 | `10.8.10.71` | `prod` k3s (single node); user services `rex` (Rex personal server) and `firetv-auto-update` outside k3s |
| `pve` | Mac Mini 2018 16 GB, Proxmox VE 9.1 | `10.8.10.19` | VM host |
| `devbox` | VM 210 on `pve`, Ubuntu 26.04, 6 vCPU / 13 GB | `10.8.10.20` | development, Rakazo, t3code, LAN DNS secondary, Parakeet speech-to-text for HA Assist (Wyoming `:10300`, [runbook](runbooks/homeassistant.md#voice)) |
| `hp-prodesk-600` | HP ProDesk 600 G3, TrueNAS SCALE 25.10 | `10.8.10.40` | storage and backup target (`tank`) |
| `unifi` | OCI A1 2 OCPU / 4 GB, Ubuntu 24.04 | `130.61.226.121` | UniFi controller (`unifi.beary.cloud`), [runbook](runbooks/unifi.md) |

Not part of this home network: the external device `rpi5` (Tristan, site Schneckull, tailnet tags `tag:tristan` + `tag:site-schneckull`) and other devices managed for friends live in the private repo [`hrudek/iac-managed`](https://github.com/hrudek/iac-managed).

## prod cluster

k3s v1.35.4 on homebase, `--disable traefik,servicelb`, storage `local-path` on the SSD.

- **GitOps:** Argo CD v3.4.1 from `kubernetes/bootstrap/`; the root Application syncs `kubernetes/clusters/prod` (app-of-apps, sync waves).
- **Platform** (`kubernetes/platform/`): MetalLB (L2, `.90–.93` fixed, `.94–.99` auto), Traefik, cert-manager (Let's Encrypt, Cloudflare DNS-01), CoreDNS for the LAN, nightly `local-path` backup to `/var/backups/k3s-prod` on homebase (second copy to NAS `tank` at 06:15).
- **Apps** (`kubernetes/apps/`): Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared, nest-display (Nest Hub V2 page), Wyoming Whisper and Piper (speech for HA Assist; Whisper is the fallback STT behind Parakeet on devbox).

| IP | Service |
|---|---|
| `10.8.10.90` | Traefik (HTTP/HTTPS) |
| `10.8.10.91` | Mosquitto (1883, WebSocket 9001) |
| `10.8.10.92` | CoreDNS LAN DNS (53 UDP/TCP) |
| `10.8.10.93` | Home Assistant Shelly CoIoT (5683/udp) |

## Network

UniFi site **Drosselstr. 17a** (the controller also manages other sites, see [AGENTS.md](../AGENTS.md#unifi-sites)). Reservations: [`inventory/network.yaml`](../inventory/network.yaml).

| VLAN | Subnet | DHCP pool | DHCP DNS |
|---|---|---|---|
| vlan1-infra | `10.8.10.0/24` | `.200–.240` | `10.8.10.92`, `10.8.10.20` |
| vlan2-trusted | `10.8.20.0/24` | `.10–.99` | `10.8.10.92`, `10.8.10.20` |
| vlan3-iot | `10.8.30.0/24` | `.100–.254` | `1.1.1.1` |

DNS and TLS: [dns.md](dns.md).

## Secrets

Deadbolt only: one vault `personal`, items tagged "Dev Keys" (Terraform, AWS, OCI, Tailscale) or "Infra" (cluster and NAS secrets). Hosts reach it after `deadbolt join` and `deadbolt unlock`; the docs use `deadbolt://item/field` references with `deadbolt run` and `deadbolt inject`. The prod cluster has no secrets operator: its three Secrets are made by hand from Deadbolt ([k3s-prod.md](runbooks/k3s-prod.md#4-argo-cd-and-the-app-secrets)).

## Backups

| What | Where | How often |
|---|---|---|
| `local-path` volumes (HA, Mosquitto, Z2M, Whisper/Piper model caches) | homebase `/var/backups/k3s-prod`, 7 archives; second copy NAS `tank/backup/k3s-prod` (NFS), 7 archives | nightly 03:30 (`local-path-backup`), NAS copy 06:15 (`local-path-backup-nas`); NAS copies are 0600 (plaintext app secrets) |
| Home Assistant backups | HA "local" agent in `/config/backups` (in the `local-path` archive); mirrored to NAS `tank/backup/home-assistant` (NFS) | ~05:35, NAS mirror 06:15 |
| NAS datasets | ZFS snapshots (`tank` recursive) | daily 03:15, keep 14 |
| VMs on `pve` (devbox, VM 210; scsi1 with the iOS simulator data is excluded) | NAS `tank/backup/proxmox`, Proxmox storage `tank-backup` (vzdump, snapshot, zstd) | nightly 05:30, keep-daily 7, keep-weekly 4 |
| UniFi Network (controller on `unifi`) | `.unf` autobackups inside the controller volume ([unifi.md](runbooks/unifi.md#backups)) | monthly |
| Terraform state | S3 `bearylabs-platform-tfstate-euc1` (versioned) | on every apply |

**NAS pool.** `tank` (single USB WD Elements 1 TB, lz4, atime off, weekly scrub) holds `tank/backup/{k3s-prod,home-assistant,proxmox}`, the archive `tank/archive/wd-elements` (recordsize 1M) and `tank/files` (SMB share `files`). The owner reads `tank/archive` (read/write) and `tank/backup` (read-only) over SMB as user `hrudek`, on the LAN and over Tailscale (`hp-prodesk-600`).

## Terraform state

S3 `bearylabs-platform-tfstate-euc1` (eu-central-1), key `<stack>/terraform.tfstate`, IAM user `terraform-state`. AWS: [runbooks/aws.md](runbooks/aws.md).

## Open items

1. **Owner only:** delete the stale `terraform-state` access key created 2026-05-12 (not in Deadbolt); the guardrails deny agents ([aws.md](runbooks/aws.md#rotating-the-terraform-state-key)).
2. **Owner only:** erase or dispose of the removed NAS SSD (Crucial MX100, old pool `nas-01`). Its `vzdump-qemu-200` archive holds the old k3s datastore and the Sealed Secrets keys in plaintext and is still recoverable from the disk.
3. No off-site backup.
4. **Owner only:** revoke the 1Password service accounts "agent: rebuild 2026-12", "agent: rebuild infra 2026-12", "dotctl homebase" (dotctl uses Deadbolt now) and "k8s: prod" (the cluster no longer reads 1Password) and delete any env file still holding their tokens (`~/.config/op/service-account.env`); end the AWS root session.
5. No scheduled cold backup of the `unifi` instance.
6. **Owner only:** the Deadbolt item `nest-display-ha-token` held a different token than the Secret `nest-display/nest-display` on 2026-12-18. Copy the live value into it (from the 1Password item of the same name) before item 4, or rotate the token; check with the command in [k3s-prod.md](runbooks/k3s-prod.md#4-argo-cd-and-the-app-secrets).
