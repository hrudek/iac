# proxmox-vms

VMs on `pve` (10.8.10.19). State: `s3://bearylabs-platform-tfstate-euc1/proxmox-vms/terraform.tfstate`.

Before the first apply:

- `local` must allow snippets: `pvesm set local --content iso,vztmpl,backup,import,snippets`.
- Export `PROXMOX_VE_API_TOKEN` (`user@realm!id=secret`, from 1Password) and load the root key for `pve` into the SSH agent (snippet upload).

```sh
terraform init
terraform plan
```

After apply, `terraform output devbox_mac_address` feeds the UniFi reservation, then run `ansible/playbooks/devbox.yml`.
