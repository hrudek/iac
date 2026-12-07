# 0011. Rakazo deployment stays in hrudek/rakazo-ops

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Rakazo prod and test moved from homebase to the devbox during the rebuild. Its deployment (install script, units, backup timer, egress rules) lives in the private repo `hrudek/rakazo-ops`. This repo is public.

## Decision

`hrudek/rakazo-ops` stays a separate private repo and is the only place that deploys Rakazo. This repo only references it (`inventory/services.yaml`); no Rakazo code or config is copied here.

## Consequences

- Rakazo changes do not need this repo's review or CI.
- The devbox Ansible playbook prepares the host; `rakazo-ops/install.sh` does the rest.
