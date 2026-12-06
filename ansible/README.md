# Ansible

## devbox

```sh
cd ansible
ansible-galaxy collection install -r requirements.yml
ansible-playbook -i inventory/hosts.yml playbooks/devbox.yml
```

The first run uses the passwordless sudo that cloud-init sets up. Its last role sets the password for `hrudek` and deletes `/etc/sudoers.d/90-cloud-init-users`. After that, sudo needs the password. Later runs need the become password:

```sh
ansible-playbook -i inventory/hosts.yml playbooks/devbox.yml --become-password-file <file>
```

Environment variables on the controller (all optional; each one only enables its step):

| Variable | Used for |
|---|---|
| `HRUDEK_PASSWORD_HASH` | Password for `hrudek` as a sha512-crypt hash (`openssl passwd -6`). Without it, the password is not set and passwordless sudo stays. |
| `GH_TOKEN` | GitHub token for dotctl. Without a TTY, dotctl requires it. It is also stored with `gh auth login` for later runs. |
| `TAILSCALE_AUTHKEY` | Joins the tailnet as `devbox`. |

dotctl runs once and only if `~/.config/op/service-account.env` exists on the devbox. That file is placed by hand. dotctl calls sudo itself, so its first run has to happen before the sudo lockdown, and later dotctl runs happen interactively. To bootstrap afterwards, put back a temporary NOPASSWD rule or run `dotctl --yes init` by hand.
