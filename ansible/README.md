# Ansible

```sh
cd ansible
ansible-galaxy collection install -r requirements.yml
ansible-playbook -i inventory/hosts.yml playbooks/devbox.yml
ansible-playbook -i inventory/unifi.yml playbooks/unifi.yml   # UniFi controller (NAS copy of the autobackups)
```

The first run uses cloud-init's passwordless sudo; the last role, `admin_password`, sets the password and removes the NOPASSWD rule; keep it last in `devbox.yml`. Later runs need `--become-password-file <file>`.

| Variable | Effect when set |
|---|---|
| `HRUDEK_PASSWORD_HASH` | `$6$` hash (`openssl passwd -6`) for `hrudek`; without it sudo stays passwordless |
| `GH_TOKEN` | runs dotctl; its secrets layer is skipped until the devbox has joined Deadbolt (`deadbolt join`, `deadbolt unlock`, then `dotctl apply --only secrets`) |
| `OPENAI_API_KEY` | required by `parakeet_stt`; pass it with `deadbolt run` ([homeassistant.md](../docs/runbooks/homeassistant.md#voice)) |
| `TAILSCALE_AUTHKEY` | joins the tailnet as `devbox` |

dotctl needs sudo, so the NOPASSWD rule is only removed once dotctl has succeeded (`~/.local/state/dotctl-bootstrap.done`) or was skipped. If sudo got locked before dotctl ran, run `dotctl --yes init` on the devbox by hand.

`ios_sim_storage` bind-mounts the folders in `ios_sim_storage_binds` from the simulator disk over the home folder. Before its first run, move existing data in those folders to the disk (`/srv/ios-sim/<path with / as _>`); the mount hides whatever stays behind.
