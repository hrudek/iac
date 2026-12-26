# Agent notes for this repo

Infrastructure for the home network: k3s `prod` on `homebase`, VMs on `pve`, NAS, Cloudflare DNS, UniFi on OCI. Public repo: never commit secrets. Start with [docs/architecture.md](docs/architecture.md), [docs/conventions.md](docs/conventions.md) and [inventory/](inventory/); `mise run check` runs what CI runs.

## Rules

- Always `terraform plan` before `apply`; never `destroy` stateful stacks; adopt hand-made resources with `import` blocks.
- Secrets live in Deadbolt only, never in Git, not even encrypted.
- Never run two Zigbee2MQTT instances against the dongle (`tcp://10.8.10.230:6638`); never let two MetalLB instances announce `.90`–`.93`.
- Update `inventory/` in the same PR as the change it describes. `mise run check` must pass.
- Terraform state: S3 `bearylabs-platform-tfstate-euc1`, backend profile `terraform-state` (S3 rights only). Kubernetes: `KUBECONFIG=~/.kube/config-prod`.

## AWS

Account `872096535821` ([runbook](docs/runbooks/aws.md)). Build only through stacks under `terraform/stacks/`, run as `AWS_PROFILE=agent-admin`; the backend keeps `profile = "terraform-state"`. Do not touch `aws-bootstrap`, the CloudTrail trail or the IAM users `agent`/`terraform-state` (owner only). Every IAM role or user you create **must** set `path = "/agent/"` and `permissions_boundary = "arn:aws:iam::872096535821:policy/agent-boundary"`; identities outside `/agent/` without the boundary are off limits; IAM groups are not available.

## Paid Google API tests

Tests that use Google API tokens (Gemini, Gemini Live, Google TTS or transcription) cost at most **1 USD per development**: one feature or fix from start to merge, all agents, subagents, retries and fix rounds together.

- Keep them to a minimum: first use unit tests, fake models and recorded responses; call the API only for what these cannot show, with the fewest and shortest runs.
- Before the first call, estimate the cost from current prices and state it. Keep a running total from the token usage in the responses, and give every test script a hard limit on calls. If the usage cannot be measured, count the estimate, rounded up.
- Stop before the total would pass 1 USD, report what is untested and ask the user. Only the user can raise the limit.
- When delegating, put the remaining budget in the brief; parallel agents share it.
- The household's voice control uses the same Google project and spending cap: on a quota or spending-cap error (429), stop at once and do not retry.

## UniFi sites

The controller (`unifi.beary.cloud`, API `unifi-api.rudek.dev`, Executor app `unifi-network`) manages several sites. **Only one is this home network:**

| Site | Site ID | internalReference | Network | Scope |
|------|---------|-------------------|---------|-------|
| **Drosselstr. 17a** | `0ed0e32b-8b12-3617-b01c-0eefc26a3af2` | `s9humrm0` | `10.8.10.0/24`, gateway `10.8.10.1` | **home network: everything in this repo** |
| Dachsberg | `d5538e3d-46f2-3fbc-9146-5d386a13984b` | `4z1flmdf` | `192.168.1.0/24` | other location; read-only unless the user explicitly asks |
| Default | `88f7af54-98f8-306a-a1c7-c9349722b1f6` | `default` | — | empty |

"My network", "here" or "at home" means **Drosselstr. 17a**. Never change devices, clients or settings on another site without an explicit request naming it; the `unifi-network` app refuses such writes (`WRITABLE_SITES` in `executor-apps/unifi-network/sites.ts`).
