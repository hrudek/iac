# Architecture

State after the rebuild of 2026-12-06/07 and its cleanup (phase 5, 2026-12-07) ([runbook](runbooks/rebuild-2026-12.md)). Machine-readable version: [`inventory/`](../inventory/).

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
| `hp-prodesk-600` | HP ProDesk 600 G3, TrueNAS SCALE 25.10 | `10.8.10.40` | storage and backup target (`tank`); failed pool `nas-01` removed |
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

## DNS

- LAN clients on vlan1 and vlan2 get `10.8.10.92, 10.8.10.20` from DHCP. Both CoreDNS instances serve the same records ([ADR 0008](decisions/0008-lan-dns-coredns.md)); see [dns.md](dns.md) for the record list.
- vlan3 (IoT) uses `1.1.1.1`.
- k3s and the pods do not depend on LAN DNS: netplan and k3s use `1.1.1.1, 9.9.9.9`; homebase's `/etc/resolv.conf` is Tailscale MagicDNS.
- Public zones on Cloudflare: `rudek.dev` (new names, `terraform/stacks/cloudflare-rudek-dev`), `beary.cloud` (legacy). LAN-only names such as `home.rudek.dev` exist only in CoreDNS; certificates for them still use DNS-01 in the public zone.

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

**NAS pools.** `tank` (since 2026-12-07, single USB WD Elements 1 TB, lz4, atime off, weekly scrub) is the default backup target: `tank/backup/{k3s-prod,home-assistant,proxmox}`, the archive `tank/archive/wd-elements` (recordsize 1M) and `tank/files` (SMB share `files`, created 2026-12-07, empty). The failed Crucial MX100 (`nas-01`) was physically removed on 2026-12-07; its offline pool entry and empty mount directory were removed through TrueNAS middleware. No old shares, snapshot/scrub tasks or Proxmox storage references remain. Data on the removed disk was not erased. No off-site copy yet; the app data has two copies besides the live volumes: the nightly archive on homebase itself (same disk as the data) and its copy on `tank`. The owner reads `tank/archive` (read/write) and `tank/backup` (read-only) over SMB as user `hrudek`, on the LAN and over Tailscale (`hp-prodesk-600`).

## Terraform state

Bucket `bearylabs-platform-tfstate-euc1` (eu-central-1), IAM user `terraform-state` (`terraform/stacks/aws-bootstrap`). Agents create AWS resources as role `agent-admin`, audited by CloudTrail ([ADR 0012](decisions/0012-aws-agent-admin-role.md), [runbooks/aws.md](runbooks/aws.md)). Keys:

| Key | Stack |
|---|---|
| `aws-bootstrap/terraform.tfstate` | `terraform/stacks/aws-bootstrap` |
| `cloudflare-rudek-dev/terraform.tfstate` | `terraform/stacks/cloudflare-rudek-dev` |
| `proxmox-vms/terraform.tfstate` | `terraform/stacks/proxmox-vms` |
| `oci-network/terraform.tfstate` | `terraform/stacks/oci-network` (VCN `cloud-vcn`) |
| `oci-unifi/terraform.tfstate` | `terraform/stacks/oci-unifi` (instance `unifi`, NSG, DNS `unifi.beary.cloud`) |
