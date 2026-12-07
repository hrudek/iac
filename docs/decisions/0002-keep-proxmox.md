# 0002. Keep Proxmox on the Mac Mini

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

`pve` (Mac Mini 2018, 16 GB) hosts all VMs. Replacing Proxmox with a plain OS would save some RAM but lose snapshots, VM isolation and cheap rebuilds.

## Decision

Proxmox VE stays on the Mac Mini as the VM host for the `devbox` and an optional `lab` VM later. The RAM upgrade to 64 GB is deferred.

## Consequences

- VMs can be rebuilt from Terraform (`terraform/stacks/proxmox-vms`) at any time.
- Nightly vzdump to the NAS is configured but disabled while the NAS disk is slow (see the rebuild runbook).
