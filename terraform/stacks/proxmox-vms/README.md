# proxmox-vms

VMs on `pve` (10.8.10.19). State: `s3://bearylabs-platform-tfstate-euc1/proxmox-vms/terraform.tfstate`.

Before the first apply:

- `local` must allow snippets: `pvesm set local --content iso,vztmpl,backup,import,snippets`.
- Export `PROXMOX_VE_API_TOKEN` (`user@realm!id=secret`, from 1Password).
- The snippet upload uses SSH as root. The bpg provider reads `SSH_AUTH_SOCK` and ignores `IdentityAgent` in `~/.ssh/config`, so point it at an agent that holds the `pve` root key:
  `export SSH_AUTH_SOCK=$XDG_RUNTIME_DIR/rebuild-ssh-agent.sock`.
- `local-lvm` is thin-provisioned and overcommitted. The pool is 138 GB, about 57 GB were free on 2026-12-06, and VMs 200–202 plus the 120 GB devbox disk total about 216 GB. Watch the pool (`lvs pve/data`) until VMs 201 and 202 are destroyed.

```sh
terraform init
terraform plan
```

cloud-init gives `hrudek` key-only SSH and passwordless sudo for the first Ansible run. `ansible/playbooks/devbox.yml` then sets the password and removes the NOPASSWD rule. Keep the password out of cloud-init, because the state lives in S3.

After apply, `terraform output devbox_mac_address` feeds the UniFi reservation. Then run the playbook (see `ansible/README.md`).
