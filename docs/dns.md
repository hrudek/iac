# DNS

LAN DNS for vlan1 and vlan2: CoreDNS at `10.8.10.92` (prod) and an identical secondary at `10.8.10.20` (devbox container). vlan3 uses `1.1.1.1`.

```text
LAN client → 10.8.10.92 or 10.8.10.20
  home.beary.cloud, *.prod.beary.cloud → 10.8.10.90 (Traefik)
  mqtt.beary.cloud                     → 10.8.10.91
  nas.beary.cloud, nas.rudek.dev       → 10.8.10.40
  home.rudek.dev, music.rudek.dev      → 10.8.10.90
  everything else                      → 1.1.1.1 / 1.0.0.1

Pod → cluster DNS 10.43.0.10
  beary.cloud, rudek.dev → 10.8.10.92 (coredns-custom ConfigMap)

homebase /etc/resolv.conf           → Tailscale MagicDNS 100.100.100.100
k3s /etc/rancher/k3s/resolv.conf    → 1.1.1.1 / 9.9.9.9
```

k3s must never depend on a DNS pod, or image pulls deadlock after a reboot.

## Configuration

- `kubernetes/platform/coredns/values.yaml` (`.92`) and `kubernetes/platform/coredns/Corefile.lan` (`.20`, via `ansible/roles/coredns_lan`): change both together.
- `kubernetes/platform/coredns/cluster-dns/coredns-custom.yaml`: private-zone forwarding for pods; do not patch k3s's generated Corefile.
- Keep `use_tcp: true` on the CoreDNS server zones. Removing TCP from the mixed-protocol Service breaks strategic-merge patches (`spec.ports: Required value`); never delete/recreate the DNS Service.

## Public access and TLS

- `home.beary.cloud` is public through the Cloudflare tunnel; LAN clients go to Traefik directly.
- `home.rudek.dev`, `music.rudek.dev`, `nas.rudek.dev`, `nas.beary.cloud` and `mqtt.beary.cloud` have no public record. `*.prod.beary.cloud` has one, pointing to the private `10.8.10.90`.
- Certificates for LAN-only names come from DNS-01 in the public zones.
- cert-manager verifies DNS-01 via `1.1.1.1`/`8.8.8.8` only (`--dns01-recursive-nameservers-only`) to bypass the private overrides.
- `home-edge1.beary.cloud` belongs to [`hrudek/iac-managed`](https://github.com/hrudek/iac-managed).

## Troubleshooting

An accepted Tailscale route for `10.8.10.0/24` or split DNS for `beary.cloud` makes LAN names time out on a client while the ingress is fine. Check the client's DNS answer and route first:

```sh
ip route get 10.8.10.90
resolvectl query home.beary.cloud
dig +short @10.8.10.92 home.beary.cloud; dig +short +tcp @10.8.10.20 home.beary.cloud
curl --fail https://home.beary.cloud/ -o /dev/null
```
