# 0008. LAN DNS: CoreDNS in prod plus a secondary on the devbox

Status: accepted, 2026-12-06 (infrastructure rebuild, `docs/runbooks/rebuild-2026-12.md`)

## Context

The USG 3P cannot hold local DNS records through the controller UI, and its `config.gateway.json` lives on the OCI controller, out of scope. If the only LAN resolver (`.92`) is down, vlan1 and vlan2 lose all name resolution, including the internet.

## Decision

CoreDNS stays in the `prod` cluster on MetalLB IP `10.8.10.92`. An identical CoreDNS container runs on the devbox at `10.8.10.20:53`, generated from the same Corefile (`kubernetes/platform/coredns/Corefile.lan`, role `ansible/roles/coredns_lan`). DHCP on vlan1 and vlan2 hands out `10.8.10.92, 10.8.10.20`.

## Consequences

- Either host can be down without breaking name resolution.
- A record change must go into both the Helm values and `Corefile.lan`.
- k3s and the pods do not depend on LAN DNS: netplan and k3s on homebase use `1.1.1.1, 9.9.9.9` (the host `/etc/resolv.conf` is Tailscale MagicDNS).
