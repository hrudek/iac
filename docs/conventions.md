# Conventions

## Names

| Layer | Pattern | Examples |
|-------|---------|----------|
| Hardware | model/platform | `hp-elitebook`, `mac-mini-2018`, `rpi5` |
| VMs and cloud instances | function | `devbox`, `lab`, `unifi` |
| Kubernetes clusters | environment | `prod`, `lab` |
| Network gear | type + place | `gw`, `sw-rack`, `ap-flur` |
| Services | `<service>.rudek.dev` | `home`, `mqtt`, `zigbee`, `nas` |

1. Lowercase `a-z0-9-`, ≈12 chars max.
2. No environment, site or role in hostnames; use Tailscale tags, Proxmox tags or Kubernetes labels.
3. Numeric suffix only when there are several (`lab-1`, `lab-2`).
4. Devices and configs point to service names (`mqtt.rudek.dev`), never to hostnames.
5. `*.prod.rudek.dev` / `*.lab.rudek.dev` are for internal routing and testing only.
6. Kubernetes node name = hostname.
7. Reach hosts via Tailscale MagicDNS short names (`ssh homebase`), never `.local`.
8. Grandfathered: `homebase`, `pve`, `fluiddpi`. Do not rename running systems in place; rename on rebuild.

Still to rename on rebuild: the switches (`.2`, `.3` → `sw-<place>`), APs (`.4`–`.6` → `ap-<place>`) and the USG 3P (→ `gw`).

### Domains

`rudek.dev` for every new name. `beary.cloud` is legacy: existing records keep working, add none. Move a service to `rudek.dev` when it is rebuilt and keep the old name as an alias until nothing references it. Both zones are on Cloudflare.

## IP plan

Same layout in every VLAN; current pools and reservations are in [`inventory/network.yaml`](../inventory/network.yaml).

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

- Every fixed address gets a UniFi reservation, even when configured statically.
- Existing reservations outside the plan stay (IoT `10.8.30.6–.35`, Zigbee dongle `10.8.10.230`). Do not renumber devices Home Assistant references by IP.

## Secrets

- Kubernetes: Secrets are made by hand from Deadbolt with `deadbolt run … kubectl apply`, one line each in [k3s-prod.md](runbooks/k3s-prod.md#4-argo-cd-and-the-app-secrets); no Secret manifests in Git and no secrets operator.
- Terraform, Ansible, host config: Deadbolt, vault `personal`, tags "Dev Keys" and "Infra". Environment variables hold `deadbolt://item/field` references that `deadbolt run` resolves; files come from `deadbolt inject`.
- No plaintext secrets on the NAS, except the `0600` app backup archives.

## Code

- One directory under `terraform/stacks/` is one state; backend in `versions.tf`.
- One directory per app under `kubernetes/apps/<app>/`; platform under `kubernetes/platform/`; entry point `kubernetes/clusters/prod/kustomization.yaml`. Images must be multi-arch (homebase is arm64).
- App data PVCs live in the app's `pvc.yaml`, synced only by the `app-volumes` Application (wave 4, `Prune=false,Delete=false`) so they outlive the app and can be restored before it starts; apps use a wave above 4 ([new-app.md](runbooks/new-app.md#3-storage-optional)).
- Conventional Commits (`feat(prod): ...`, `fix(ansible): ...`).
