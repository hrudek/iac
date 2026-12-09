# Architecture

Machine-readable version: [`inventory/`](../inventory/).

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
      devbox[devbox .20<br/>Rakazo, t3code, agents<br/>CoreDNS :53]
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
| `devbox` | VM 210 on `pve`, Ubuntu 26.04, 6 vCPU / 13 GB | `10.8.10.20` | development, Rakazo, t3code, LAN DNS secondary |
| `hp-prodesk-600` | HP ProDesk 600 G3, TrueNAS SCALE 25.10 | `10.8.10.40` | storage and backup target (`tank`) |
| `unifi` | OCI A1 2 OCPU / 4 GB, Ubuntu 24.04 | `130.61.226.121` | UniFi controller (`unifi.beary.cloud`), [runbook](runbooks/unifi.md) |

Not part of this home network: the external device `rpi5` (Tristan, site Schneckull, tailnet tags `tag:tristan` + `tag:site-schneckull`) and other devices managed for friends live in the private repo [`hrudek/iac-managed`](https://github.com/hrudek/iac-managed).

## prod cluster

k3s v1.35.4 on homebase, `--disable traefik,servicelb`, storage `local-path` on the SSD.

- **GitOps:** Argo CD v3.4.1 from `kubernetes/bootstrap/`; the root Application syncs `kubernetes/clusters/prod` (app-of-apps, sync waves).
- **Platform** (`kubernetes/platform/`): MetalLB (L2, `.90–.93` fixed, `.94–.99` auto), Traefik, cert-manager (Let's Encrypt, Cloudflare DNS-01), External Secrets Operator (1Password, vault "Infra"), CoreDNS for the LAN, nightly `local-path` backup to `/var/backups/k3s-prod` on homebase (second copy to NAS `tank` at 06:15).
- **Apps** (`kubernetes/apps/`): Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared.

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

LAN DNS (CoreDNS on `.92` and the devbox, k3s independent of it), public zones and TLS: [dns.md](dns.md).

## Secrets

1Password only ([ADR 0005](decisions/0005-secrets-in-1password-eso.md)). In the cluster, ESO reads vault "Infra" with the read-only service account "k8s: prod"; its token is the only hand-made Secret. The devbox (`~/.config/op/service-account.env`, used by dotctl and coding agents) has a service account with read/write on "Dev Keys" and "Infra"; that scope is the owner's decision (2026-12-07), so agents on the devbox can maintain infrastructure secrets.

## Backups

| What | Where | How often |
|---|---|---|
| `local-path` volumes (HA, Mosquitto, Z2M) | homebase `/var/backups/k3s-prod`, 7 archives; second copy NAS `tank/backup/k3s-prod` (NFS), 7 archives | nightly 03:30 (CronJob `local-path-backup`), NAS copy 06:15 (CronJob `local-path-backup-nas`); the NAS copies are mode 0600 (plaintext app secrets): `hrudek` sees them over SMB but cannot read them; HA's own backups there are 0640 |
| Home Assistant backups | HA "local" agent in `/config/backups` (in the `local-path` archive); mirrored to NAS `tank/backup/home-assistant` (NFS) | HA automatic backup ~05:35, NAS mirror 06:15 (CronJob `local-path-backup-nas`) |
| NAS datasets | ZFS snapshots (`tank` recursive) | daily 03:15, keep 14 |
| VMs on `pve` (devbox, VM 210) | NAS `tank/backup/proxmox`, Proxmox storage `tank-backup` (vzdump, snapshot, zstd) | nightly 05:30, keep-daily 7, keep-weekly 4 |
| UniFi Network (controller on `unifi`) | Network autobackups (`.unf`) inside the controller volume only; cold copies of the old controller in NAS `tank/backup/unifi-rebuild-2026-12` ([unifi.md](runbooks/unifi.md#backups)) | autobackup monthly; cold copies one-off (2026-12-07) |
| Terraform state | S3 `bearylabs-platform-tfstate-euc1` (versioned) | on every apply |

**NAS pool.** `tank` (single USB WD Elements 1 TB, lz4, atime off, weekly scrub) holds `tank/backup/{k3s-prod,home-assistant,proxmox}`, the archive `tank/archive/wd-elements` (recordsize 1M) and `tank/files` (SMB share `files`). No off-site copy yet. The owner reads `tank/archive` (read/write) and `tank/backup` (read-only) over SMB as user `hrudek`, on the LAN and over Tailscale (`hp-prodesk-600`).

## Terraform state

Bucket `bearylabs-platform-tfstate-euc1` (eu-central-1), IAM user `terraform-state` (`terraform/stacks/aws-bootstrap`). Agents create AWS resources as role `agent-admin`, audited by CloudTrail ([ADR 0012](decisions/0012-aws-agent-admin-role.md), [runbooks/aws.md](runbooks/aws.md)). Keys:

| Key | Stack |
|---|---|
| `aws-bootstrap/terraform.tfstate` | `terraform/stacks/aws-bootstrap` |
| `cloudflare-rudek-dev/terraform.tfstate` | `terraform/stacks/cloudflare-rudek-dev` |
| `proxmox-vms/terraform.tfstate` | `terraform/stacks/proxmox-vms` |
| `oci-network/terraform.tfstate` | `terraform/stacks/oci-network` (VCN `cloud-vcn`) |
| `oci-unifi/terraform.tfstate` | `terraform/stacks/oci-unifi` (instance `unifi`, NSG, DNS `unifi.beary.cloud`) |

## Open items

1. **Owner only:** delete the stale `terraform-state` access key created 2026-05-12 (not in 1Password); the guardrails deny agents ([aws.md](runbooks/aws.md#rotating-the-terraform-state-key)).
2. **Owner only:** erase or dispose of the removed NAS SSD (Crucial MX100, old pool `nas-01`). Its `vzdump-qemu-200` archive holds the old k3s datastore and the Sealed Secrets keys in plaintext and is still recoverable from the disk.
3. Off-site backup: nothing leaves the house. The app data has two copies besides the live volumes: the nightly archive on homebase (same disk as the data) and its copy on `tank`.
4. **Owner only:** revoke the temporary 1Password service accounts "agent: rebuild 2026-12" and "agent: rebuild infra 2026-12" and delete any env file still holding their tokens; end the AWS root session.
5. No scheduled full (cold) backup of the `unifi` instance; only the Network app's monthly `.unf` autobackups on the instance itself ([unifi.md](runbooks/unifi.md#backups)).
6. Nest Hub Wohnzimmer (`10.8.20.94`) is a DHCP lease, but Home Assistant's Cast integration reaches it by that IP: add a UniFi reservation and list it in `inventory/network.yaml`. Until the hub is restarted it does not accept Cast connections on 8009 ([homeassistant-nest-hub.md](runbooks/homeassistant-nest-hub.md#hub-not-reachable-on-8009)).
