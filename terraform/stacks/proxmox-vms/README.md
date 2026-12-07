# proxmox-vms

VMs on `pve` (10.8.10.19). State: `s3://bearylabs-platform-tfstate-euc1/proxmox-vms/terraform.tfstate`.

Before the first apply:

- `local` must allow snippets: `pvesm set local --content iso,vztmpl,backup,import,snippets`.
- Export `PROXMOX_VE_API_TOKEN` as `<username>=<credential>` from the 1Password item "Proxmox API token terraform" (vault "Dev Keys").
  The token is `root@pam!terraform` (since 2026-12-07) with privilege separation: its ACL on `/` grants only the custom role `TerraformProv` (Datastore.Allocate/AllocateSpace/AllocateTemplate/Audit, Pool.Audit, SDN.Audit, SDN.Use, Sys.Audit, Sys.Modify, VM.Allocate, VM.Audit, VM.Clone, VM.Config.CDROM/CPU/Cloudinit/Disk/HWType/Memory/Network/Options, VM.Console, VM.GuestAgent.Audit, VM.Migrate, VM.PowerMgmt).
- The snippet upload uses SSH as root. The bpg provider reads `SSH_AUTH_SOCK` and ignores `IdentityAgent` in `~/.ssh/config`, so point it at an agent that holds the `pve` root key:
  `export SSH_AUTH_SOCK=$XDG_RUNTIME_DIR/rebuild-ssh-agent.sock`.
- `local-lvm` is thin-provisioned (138 GB pool). It filled to 93 % on 2026-12-07 and paused the devbox until VMs 200–202 were destroyed; it is at about 40 % since. Watch it (`lvs pve/data`) before adding VMs or growing disks.

```sh
terraform init
terraform plan
```

cloud-init gives `hrudek` key-only SSH and passwordless sudo for the first Ansible run. `ansible/playbooks/devbox.yml` then sets the password and removes the NOPASSWD rule. Keep the password out of cloud-init, because the state lives in S3.

After apply, `terraform output devbox_mac_address` feeds the UniFi reservation. Then run the playbook (see `ansible/README.md`).
