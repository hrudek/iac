# 0006. Naming convention

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Old names mixed site, environment and role (`dus-cp-01`, `dc1-nas-01`, `fra-prod-unifi-2`).

## Decision

Hardware is named by model (`hp-elitebook`, `hp-prodesk-600`), VMs and cloud instances by function (`devbox`, `unifi`), clusters by environment (`prod`, `lab`), services as `<service>.rudek.dev`. No environment, site or role in hostnames. Details: `docs/conventions.md`.

## Consequences

- `homebase`, `pve` and `fluiddpi` are grandfathered.
- Legacy names stay until the system is rebuilt; running systems are not renamed in place.
