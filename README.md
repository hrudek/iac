# iac

Home network infrastructure: single-node k3s (`prod`) for Home Assistant, a Proxmox host with a devbox, TrueNAS, Cloudflare DNS and a UniFi controller on OCI. Terraform, Ansible, Argo CD.

```sh
mise install
mise run check                  # same as CI
mise run tf:plan proxmox-vms
```

- Agents: [AGENTS.md](AGENTS.md)
- [Architecture](docs/architecture.md), [Conventions](docs/conventions.md), [DNS](docs/dns.md), [inventory/](inventory/)
- Runbooks: [prod cluster](docs/runbooks/k3s-prod.md), [add an app](docs/runbooks/new-app.md), [UniFi](docs/runbooks/unifi.md), [AWS](docs/runbooks/aws.md), [Home Assistant](docs/runbooks/homeassistant.md), [Music Assistant](docs/runbooks/music-assistant.md)
