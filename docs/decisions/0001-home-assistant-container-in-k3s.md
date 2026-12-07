# 0001. Home Assistant Container in k3s on homebase

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Home Assistant, Mosquitto, Zigbee2MQTT and cloudflared ran on a three-VM k3s cluster on `pve`, next to development work. The alternative is Home Assistant OS on dedicated hardware, which means reflashing a device and leaving GitOps for the HA stack. The owner also wants to evaluate Anomaly's `totem` (github.com/anomalyco/totem) side by side later.

## Decision

Run Home Assistant Container (the `app-template` chart) in the single-node `prod` k3s cluster on `homebase` (Raspberry Pi 5). Mosquitto and Zigbee2MQTT stay separate, platform-neutral containers; Zigbee2MQTT reaches the dongle over TCP (`tcp://10.8.10.230:6638`), so there is no USB dependency.

## Consequences

- No reflashing; homebase keeps Debian 13.
- HA add-ons are not available; their equivalents run as separate apps.
- homebase is a single point of failure for HA. Mitigation: GitOps, HA backups and nightly `local-path` backups to the NAS (0009).
