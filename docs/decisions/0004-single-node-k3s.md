# 0004. Single-node k3s

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Three k3s VMs on one physical host gave no real redundancy but cost three times the RAM and needed NFS for every volume.

## Decision

The `prod` cluster is one k3s server on `homebase` (`--disable traefik,servicelb`; MetalLB and Traefik come from Git). A `lab` cluster, if needed, is another single node.

## Consequences

- Node maintenance means HA downtime; acceptable for a home setup.
- Volumes can use `local-path` (0009).
