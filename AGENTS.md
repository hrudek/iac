# Agent notes for this repo

Infrastructure for the home network (UniFi site **Drosselstr. 17a**): k3s `prod` on `homebase`, VMs on `pve`, NAS, Cloudflare DNS, UniFi on OCI. Public repo `hrudek/iac`: never commit secrets.

**Status:** the December 2026 rebuild is done except phase 5 (cleanup), which starts **on or after 2026-12-14**: see [docs/runbooks/rebuild-2026-12.md](docs/runbooks/rebuild-2026-12.md). Until then the old cluster (VMs 200–202, stopped) is the rollback: do not start, change or delete it.

Start with [docs/architecture.md](docs/architecture.md), [docs/conventions.md](docs/conventions.md) and [inventory/](inventory/).

## Map

| Path | What |
|---|---|
| `inventory/` | hosts, network (VLANs, IPs, reservations), services; JSON Schemas in `inventory/schema/` |
| `docs/architecture.md`, `docs/conventions.md` | how it fits together; names, IP plan, secrets, code rules |
| `docs/decisions/` | ADRs |
| `docs/runbooks/` | procedures: `k3s-prod.md` (build/restore prod), `new-app.md`, `aws.md` (AWS access), `rebuild-2026-12.md` |
| `terraform/stacks/<stack>/` | one directory = one state: `aws-bootstrap`, `cloudflare-rudek-dev`, `proxmox-vms` |
| `terraform/modules/` | shared modules (OCI) |
| `ansible/` | `playbooks/k3s.yml` (homebase), `playbooks/devbox.yml`; inventories in `ansible/inventory/` |
| `kubernetes/bootstrap/` | Argo CD install and the root Application |
| `kubernetes/clusters/prod/` | app-of-apps for `prod` |
| `kubernetes/platform/` | MetalLB, Traefik, cert-manager, ESO, CoreDNS, local-path backup |
| `kubernetes/apps/<app>/` | Home Assistant, Mosquitto, Zigbee2MQTT, cloudflared |
| `templates/app/` | cookiecutter template for a new app |
| `executor-apps/` | Executor apps: `unifi-network` (Integration + classic UniFi API, writes only to Drosselstr. 17a); tests in `executor-apps/tests/` |

### Legacy (do not touch until phase 5)

| Path | What |
|---|---|
| `kubernetes/apps/dus-prod/`, `kubernetes/clusters/dus-prod/`, `kubernetes/infrastructure/dus-prod/` | old 3-VM cluster, ArgoCD paused |
| `terraform/live/dus-prod/proxmox-k3s` | VMs 200–202 (stopped) |
| `terraform/live/fra-prod/oci-networking`, `oci-unifi` | live UniFi on OCI; move to `terraform/stacks/oci-*` later (needs a state move) |
| `terraform/live/fra-prod/oci-k3s` | on hold, to be dropped |
| `ansible/inventories/dus-prod/`, `ansible/playbooks/site.yml` | old cluster bootstrap |
| `docs/argocd-bootstrap.md`, `docs/sealed-secrets.md`, `docs/storage.md`, `docs/cert-manager.md`, `docs/runbook-onprem-shutdown.md` | describe the old cluster |

## Commands

```sh
mise install            # pinned tools from mise.toml
mise run check          # everything CI runs: yamllint, inventory schemas, terraform fmt/validate/tflint,
                        # kustomize/helm + kubeconform, app template, ansible syntax + lint, actionlint, gitleaks
mise run check:<name>   # one part, e.g. check:kubernetes
mise run tf:plan <stack>   # terraform init + plan in terraform/stacks/<stack>
```

Terraform state: S3 `bearylabs-platform-tfstate-euc1`, AWS profile `terraform-state` (only S3 rights; `aws-bootstrap` needs an admin profile). Kubernetes: `KUBECONFIG=~/.kube/config-prod`.

AWS (account `872096535821`, [ADR 0012](docs/decisions/0012-aws-agent-admin-role.md), [runbook](docs/runbooks/aws.md)): build only through Terraform stacks under `terraform/stacks/`, run as `AWS_PROFILE=agent-admin` (admin role, 1 h sessions, logged in CloudTrail). The backend in `versions.tf` keeps `profile = "terraform-state"`. Do not touch `aws-bootstrap`, the CloudTrail trail or the IAM users `agent`/`terraform-state`; those are owner-only and denied to `agent-admin`. Every IAM role or user you create **must** set `path = "/agent/"` and `permissions_boundary = "arn:aws:iam::872096535821:policy/agent-boundary"` (creation fails otherwise; example in the runbook); roles and users outside `/agent/` without the boundary are off limits; IAM groups are not available.

## Rules

- Always `terraform plan` before `apply`; never `destroy` stateful stacks; adopt hand-made resources with `import` blocks.
- Secrets live in 1Password only ([ADR 0005](docs/decisions/0005-secrets-in-1password-eso.md)).
- Never run two Zigbee2MQTT instances against the dongle (`tcp://10.8.10.230:6638`); never let two MetalLB instances announce `.90`–`.93`.
- Update `inventory/` in the same PR as the change it describes. `mise run check` must pass.

## UniFi sites

The self-hosted UniFi controller (`unifi.beary.cloud`, API `unifi-api.rudek.dev`, Executor app `unifi-network`) manages several sites. **Only one is this home network:**

| Site | Site ID | internalReference | Network | Scope |
|------|---------|-------------------|---------|-------|
| **Drosselstr. 17a** | `0ed0e32b-8b12-3617-b01c-0eefc26a3af2` | `s9humrm0` | `10.8.10.0/24`, gateway `10.8.10.1` | **home network: homebase, pve, NAS, k3s, everything in this repo** |
| Dachsberg | `d5538e3d-46f2-3fbc-9146-5d386a13984b` | `4z1flmdf` | `192.168.1.0/24` | other location; read-only unless the user explicitly asks |
| Default | `88f7af54-98f8-306a-a1c7-c9349722b1f6` | `default` | — | empty |

When the user says "my network", "here" or "at home", use **Drosselstr. 17a**. Never change devices, clients or settings on another site without an explicit request naming it. The `unifi-network` app enforces this in code: writes to any other site are refused (`WRITABLE_SITES` in `executor-apps/unifi-network/sites.ts`).
