# oci-unifi

UniFi OS Server on an Always Free `VM.Standard.A1.Flex` (2 OCPU, 4 GB, Ubuntu 24.04 aarch64) in the `oci-network` subnet. Instance, hostname and Tailscale name are `unifi`; NSG `unifi-nsg`. State: `s3://bearylabs-platform-tfstate-euc1/oci-unifi/terraform.tfstate`.

It replaces `terraform/live/fra-prod/oci-unifi` (instance `fra-prod-unifi`). The DNS record `unifi.beary.cloud` stays in the old stack until the cutover.

Credentials as in `../oci-network/README.md`, plus the Tailscale auth key:

```sh
export TF_VAR_tenancy_ocid="op://Dev Keys/OCI API key terraform/tenancy ocid"
export TF_VAR_compartment_id="op://Dev Keys/OCI API key terraform/tenancy ocid"  # root compartment
export TF_VAR_user_ocid="op://Dev Keys/OCI API key terraform/user ocid"
export TF_VAR_fingerprint="op://Dev Keys/OCI API key terraform/fingerprint"
export TF_VAR_private_key="op://Dev Keys/OCI API key terraform/private key"
export TF_VAR_tailscale_auth_key="op://Dev Keys/Tailscale auth key unifi/credential"
op run -- terraform init
op run -- terraform plan
```

cloud-init installs Tailscale and UniFi OS Server on first boot only. `ignore_changes = [metadata]` keeps later template or key changes from replacing the instance, and `prevent_destroy` blocks deletion. The auth key ends up in the S3 state, so use a one-time key.

If the AD has no A1 capacity, set `availability_domain_index` to 1 or 2.
