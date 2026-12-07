# cloudflare-rudek-dev

Zone-level resources for `rudek.dev`: the proxied A record `unifi-api.rudek.dev` (UniFi API through Cloudflare's edge certificate) and the zone's configuration rules (SSL "full" for that host, because the UniFi origin certificate is self-signed). State: `s3://bearylabs-platform-tfstate-euc1/cloudflare-rudek-dev/terraform.tfstate`.

The record's address comes from `public_ip` in the `oci-unifi` state, so apply `oci-unifi` first when the instance changes. `beary.cloud` records are managed elsewhere (`unifi.beary.cloud` in `oci-unifi`).

The backend and the `oci-unifi` remote state use the AWS profile `terraform-state`. The Cloudflare token is the cert-manager token (DNS and Config Rules edit on `beary.cloud` and `rudek.dev`):

```sh
export CLOUDFLARE_API_TOKEN="$(op item get "cloudflare-api-token (cert-manager)" --vault Infra --fields password --reveal)"
terraform init
terraform plan
```
