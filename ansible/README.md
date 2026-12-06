# Ansible

## devbox

```sh
cd ansible
ansible-galaxy collection install -r requirements.yml
ansible-playbook -i inventory/hosts.yml playbooks/devbox.yml
```

The first run uses the passwordless sudo that cloud-init sets up. The last role, `admin_password`, checks that `HRUDEK_PASSWORD_HASH` is a `$6$` hash and sets it. It also checks that `hrudek` is in group `sudo` and that `/etc/sudoers` still has `%sudo ALL=(ALL:ALL) ALL`, and runs `visudo -c`. As its very last task it deletes `/etc/sudoers.d/90-cloud-init-users`. From then on, sudo needs the password, and later runs need it as the become password:

```sh
ansible-playbook -i inventory/hosts.yml playbooks/devbox.yml --become-password-file <file>
```

Environment variables on the controller (all optional; each one only enables its step):

| Variable | Used for |
|---|---|
| `HRUDEK_PASSWORD_HASH` | Password for `hrudek` as a sha512-crypt hash (`openssl passwd -6`). Without it, the password is not set and passwordless sudo stays. |
| `GH_TOKEN` | GitHub token for dotctl. Without a TTY, dotctl requires it. It is also stored with `gh auth login` for later runs. |
| `TAILSCALE_AUTHKEY` | Joins the tailnet as `devbox`. |

dotctl runs only if `GH_TOKEN` is set and `~/.config/op/service-account.env` exists on the devbox. That file is placed by hand. Once `dotctl --yes init` succeeds, the role writes `~/.local/state/dotctl-bootstrap.done`, and later runs skip dotctl. A partial run leaves no marker, so the next run retries it. dotctl calls sudo itself, so sudo stays passwordless while a bootstrap is still pending: `admin_password` only removes the NOPASSWD rule when the marker exists or dotctl was skipped on purpose. Otherwise it prints a warning. If dotctl was skipped and sudo got locked, run `dotctl --yes init` on the devbox by hand.
