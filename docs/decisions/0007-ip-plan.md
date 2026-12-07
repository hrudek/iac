# 0007. IP plan

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

Addresses grew ad hoc: reservations inside DHCP pools, k3s VMs with static IPs outside UniFi, a Zigbee dongle on a dynamic address.

## Decision

Every VLAN uses the same layout: `.1` gateway, `.2–.19` network gear (static on the device), `.20–.39` servers and VMs, `.40–.49` storage, `.50–.69` virtual IPs, `.70–.89` k3s nodes, `.90–.99` MetalLB, `.100–.199` fixed-IP appliances, `.200–.254` DHCP. Existing reservations stay where they are (IoT devices `.6–.35` on vlan3, Zigbee dongle `.230`). Every fixed address also has a UniFi reservation. The data is in `inventory/network.yaml`.

## Consequences

- The vlan3 pool shrank to `.100–.254` after every active client below `.100` got a reservation.
- vlan2's pool (`.10–.99`) predates the plan and stays for now.
