# oci-unifi

UniFi OS Server on an Always Free `VM.Standard.A1.Flex` (2 OCPU, 4 GB, Ubuntu 24.04 aarch64) in the `oci-network` subnet. Instance, hostname and Tailscale name are `unifi`; NSG `unifi-nsg`. State: `s3://bearylabs-platform-tfstate-euc1/oci-unifi/terraform.tfstate`.

It replaces `terraform/live/fra-prod/oci-unifi` (instance `fra-prod-unifi`). It also owns the unproxied DNS record `unifi.beary.cloud` (devices use it for inform and STUN), adopted from the old stack with an `import` block. `terraform/stacks/cloudflare-rudek-dev` reads `public_ip` from this state for the proxied `unifi-api.rudek.dev`.

Credentials as in `../oci-network/README.md`, plus the Tailscale auth key and a Cloudflare API token with DNS edit rights on `beary.cloud` (the cert-manager token covers `beary.cloud` and `rudek.dev`):

```sh
export TF_VAR_tenancy_ocid="op://Dev Keys/OCI API key terraform/tenancy ocid"
export TF_VAR_compartment_id="op://Dev Keys/OCI API key terraform/tenancy ocid"  # root compartment
export TF_VAR_user_ocid="op://Dev Keys/OCI API key terraform/user ocid"
export TF_VAR_fingerprint="op://Dev Keys/OCI API key terraform/fingerprint"
export TF_VAR_private_key="op://Dev Keys/OCI API key terraform/private key"
export TF_VAR_tailscale_auth_key="op://Dev Keys/Tailscale auth key unifi/credential"
export CLOUDFLARE_API_TOKEN="$(op item get "cloudflare-api-token (cert-manager)" --vault Infra --fields password --reveal)"
op run -- terraform init
op run -- terraform plan
```

cloud-init installs Tailscale and UniFi OS Server on first boot and opens the UniFi ports in the host iptables (TCP 443, 8080, 11443; UDP 3478 STUN, 10001 discovery), persisted with `netfilter-persistent`. The compute module ignores changes to `metadata` and the image (`source_details[0].source_id`), so template edits, a new auth key or a newer Ubuntu image never update or replace the instance; `prevent_destroy` blocks deletion.

The Tailscale auth key must be a one-time key tagged `tag:server` (the ACLs grant access by that tag). It ends up in the S3 state.

If the AD has no A1 capacity, set `availability_domain_index` to 1 or 2.
