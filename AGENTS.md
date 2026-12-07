# Agent notes for this repo

Infrastructure for the home network: k3s `prod` on `homebase`, VMs on `pve`, NAS, Cloudflare DNS, UniFi on OCI. Public repo: never commit secrets. Start with [docs/architecture.md](docs/architecture.md) (open items at its end), [docs/conventions.md](docs/conventions.md) and [inventory/](inventory/); `mise run check` runs what CI runs.

## Rules

- Always `terraform plan` before `apply`; never `destroy` stateful stacks; adopt hand-made resources with `import` blocks.
- Secrets live in 1Password only ([ADR 0005](docs/decisions/0005-secrets-in-1password-eso.md)).
- Never run two Zigbee2MQTT instances against the dongle (`tcp://10.8.10.230:6638`); never let two MetalLB instances announce `.90`–`.93`.
- Update `inventory/` in the same PR as the change it describes. `mise run check` must pass.
- Terraform state: S3 `bearylabs-platform-tfstate-euc1`, backend profile `terraform-state` (S3 rights only). Kubernetes: `KUBECONFIG=~/.kube/config-prod`.

## AWS

Account `872096535821` ([ADR 0012](docs/decisions/0012-aws-agent-admin-role.md), [runbook](docs/runbooks/aws.md)). Build only through stacks under `terraform/stacks/`, run as `AWS_PROFILE=agent-admin`; the backend keeps `profile = "terraform-state"`. Do not touch `aws-bootstrap`, the CloudTrail trail or the IAM users `agent`/`terraform-state` (owner only). Every IAM role or user you create **must** set `path = "/agent/"` and `permissions_boundary = "arn:aws:iam::872096535821:policy/agent-boundary"`; identities outside `/agent/` without the boundary are off limits; IAM groups are not available.

## UniFi sites

The controller (`unifi.beary.cloud`, API `unifi-api.rudek.dev`, Executor app `unifi-network`) manages several sites. **Only one is this home network:**

| Site | Site ID | internalReference | Network | Scope |
|------|---------|-------------------|---------|-------|
| **Drosselstr. 17a** | `0ed0e32b-8b12-3617-b01c-0eefc26a3af2` | `s9humrm0` | `10.8.10.0/24`, gateway `10.8.10.1` | **home network: everything in this repo** |
| Dachsberg | `d5538e3d-46f2-3fbc-9146-5d386a13984b` | `4z1flmdf` | `192.168.1.0/24` | other location; read-only unless the user explicitly asks |
| Default | `88f7af54-98f8-306a-a1c7-c9349722b1f6` | `default` | — | empty |

"My network", "here" or "at home" means **Drosselstr. 17a**. Never change devices, clients or settings on another site without an explicit request naming it; the `unifi-network` app refuses such writes (`WRITABLE_SITES` in `executor-apps/unifi-network/sites.ts`).
