# 0009. local-path storage for Home Assistant and friends

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

HA's SQLite database ran on NFS from a single-disk NAS. SQLite over NFS is risky, and the NAS SSD stalls under bulk writes (it hung Zigbee2MQTT for 16 minutes on 2026-12-06).

## Decision

App volumes in `prod` (HA config, Mosquitto data and log, Zigbee2MQTT data) use k3s `local-path` on homebase's SSD. Conditions: SMART ok (checked 2026-12-06), a nightly CronJob (`kubernetes/platform/local-path-backup`) archives all `local-path` volumes to `nas-01/backup/k3s-prod` (14 nightly archives), HA backups also go to the NAS, and restores are tested.

## Consequences

- No live app data on the NAS; NAS slowness no longer affects HA.
- Volumes are bound to homebase; moving them means a copy (restore from the nightly archive, `docs/runbooks/k3s-prod.md`).
