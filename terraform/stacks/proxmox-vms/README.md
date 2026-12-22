# proxmox-vms

VMs on `pve` (10.8.10.19).

Before the first apply:

- `pvesm set local --content iso,vztmpl,backup,import,snippets`
- `PROXMOX_VE_API_TOKEN` from Deadbolt "Proxmox API token terraform" (vault `personal`, tag "Dev Keys"), format `<username>=<credential>`. Token `root@pam!terraform` with privilege separation and role `TerraformProv`:
  `deadbolt run --env U=deadbolt://personal/5eaa/username --env C=deadbolt://personal/5eaa/credential -- bash -c 'PROXMOX_VE_API_TOKEN="$U=$C" terraform plan'`
- The snippet upload uses SSH as root via `SSH_AUTH_SOCK` only (the provider ignores `IdentityAgent`); point it at an agent holding the `pve` root key.
- `local-lvm` is thin (192 GB); when it fills, Proxmox pauses the VMs. Check `lvs pve/data` before adding or growing disks.

devbox `scsi1` is the volume `vm-210-disk-0` on `usb-ssd`, attached by hand; Terraform does not create it, so it must exist before a rebuild. A new image URL does not recreate the VM (`ignore_changes`).

Keep the user password out of cloud-init (the state is in S3); Ansible sets it. After apply, `terraform output devbox_mac_address` feeds the UniFi reservation, then run the playbook ([ansible/README.md](../../../ansible/README.md)).
