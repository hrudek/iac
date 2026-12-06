# Agent notes for this repo

**Active work:** infrastructure rebuild, see [docs/runbooks/rebuild-2026-12.md](docs/runbooks/rebuild-2026-12.md). Read it before changing anything.

## UniFi sites

The self-hosted UniFi controller (`unifi.beary.cloud`, API `unifi-api.rudek.dev`, Executor app `unifi-network`) manages several sites. **Only one is this home network:**

| Site | Site ID | internalReference | Network | Scope |
|------|---------|-------------------|---------|-------|
| **Drosselstr. 17a** | `0ed0e32b-8b12-3617-b01c-0eefc26a3af2` | `s9humrm0` | `10.8.10.0/24`, gateway `10.8.10.1` | **home network: homebase, pve, NAS, k3s, everything in this repo** |
| Dachsberg | `d5538e3d-46f2-3fbc-9146-5d386a13984b` | `4z1flmdf` | `192.168.1.0/24` | other location; read-only unless the user explicitly asks |
| Default | `88f7af54-98f8-306a-a1c7-c9349722b1f6` | `default` | — | empty |

When the user says "my network", "here" or "at home", use **Drosselstr. 17a**. Never change devices, clients or settings on another site without an explicit request naming it.
