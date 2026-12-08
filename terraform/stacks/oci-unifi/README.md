# oci-unifi

UniFi OS Server on an Always Free `VM.Standard.A1.Flex` (2 OCPU, 4 GB, Ubuntu 24.04 aarch64) in the `oci-network` subnet. Instance, hostname and Tailscale name are `unifi`; NSG `unifi-nsg`. State: `s3://bearylabs-platform-tfstate-euc1/oci-unifi/terraform.tfstate`.

It also owns the unproxied DNS record `unifi.beary.cloud` (devices use it for inform and STUN). `terraform/stacks/cloudflare-rudek-dev` reads `public_ip` from this state for the proxied `unifi-api.rudek.dev`.

Credentials: the `TF_VAR_*` exports from [`../oci-network/README.md`](../oci-network/README.md), plus the Tailscale auth key and a Cloudflare API token with DNS edit rights on `beary.cloud` (the cert-manager token covers `beary.cloud` and `rudek.dev`):

```sh
export TF_VAR_tailscale_auth_key="op://Dev Keys/Tailscale auth key unifi/credential"
export CLOUDFLARE_API_TOKEN="$(op item get "cloudflare-api-token (cert-manager)" --vault Infra --fields password --reveal)"
op run -- terraform init
op run -- terraform plan
```

cloud-init installs podman, Tailscale and UniFi OS Server (installer `unifi_deb_url` in `main.tf`) on first boot and opens the UniFi ports in the host iptables (TCP 443, 8080, 11443; UDP 3478 STUN, 10001 discovery; NAT 443 → 11443), persisted with `netfilter-persistent`. The NSG allows the same ports plus Tailscale (UDP 41641); OCI images drop everything not listed in iptables, so a port needs both. The compute module ignores changes to `metadata` and the image (`source_details[0].source_id`), so template edits, a new auth key or a newer Ubuntu image never update or replace the instance; `prevent_destroy` blocks deletion.

The Tailscale auth key must be a one-time key tagged `tag:server` (the ACLs grant access by that tag). It ends up in the instance metadata and the S3 state.

If the AD has no A1 capacity, set `availability_domain_index` to 1 or 2.
