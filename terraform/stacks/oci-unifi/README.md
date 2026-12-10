# oci-unifi

UniFi OS Server on an Always Free A1 instance `unifi`, plus the unproxied `unifi.beary.cloud`. Runbook: [docs/runbooks/unifi.md](../../../docs/runbooks/unifi.md).

Credentials: the `TF_VAR_*` exports from [oci-network](../oci-network/README.md), plus:

```sh
export TF_VAR_tailscale_auth_key="op://Dev Keys/Tailscale auth key unifi/credential"   # one-time key, tag:server
export CLOUDFLARE_API_TOKEN="$(op item get "cloudflare-api-token (cert-manager)" --vault Infra --fields password --reveal)"
op run -- terraform init
op run -- terraform plan
```

- A port must be open in both the NSG and the host iptables (cloud-init); OCI images drop everything else.
- Changes to `metadata` and the image are ignored, so template edits never replace the instance; `prevent_destroy` is set.
- No A1 capacity: set `availability_domain_index` to 1 or 2.
