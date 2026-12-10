# cloudflare-rudek-dev

Proxied `unifi-api.rudek.dev` (SSL "full": the UniFi origin certificate is self-signed). Reads `public_ip` from the `oci-unifi` state, so apply `oci-unifi` first.

```sh
export CLOUDFLARE_API_TOKEN="$(op item get "cloudflare-api-token (cert-manager)" --vault Infra --fields password --reveal)"
terraform init && terraform plan
```
