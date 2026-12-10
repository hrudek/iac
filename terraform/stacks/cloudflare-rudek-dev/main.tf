data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

data "terraform_remote_state" "unifi" {
  backend = "s3"
  config = {
    bucket  = var.state_bucket
    key     = "oci-unifi/terraform.tfstate"
    region  = var.state_region
    profile = "terraform-state"
  }
}

# Proxied so API clients get a valid edge cert; the origin cert is self-signed (SSL "full" for this host only).
# Device traffic (inform, STUN) must keep using the unproxied unifi.beary.cloud.

resource "cloudflare_dns_record" "unifi_api" {
  zone_id = data.cloudflare_zone.this.id
  name    = var.unifi_api_record_name
  type    = "A"
  content = data.terraform_remote_state.unifi.outputs.public_ip
  ttl     = 1
  proxied = true
  comment = "terraform managed (global/rudek-dev-zone); UniFi API via Cloudflare edge TLS"
}

# Owns the zone's single http_config_settings entrypoint: add every further rudek.dev config rule here.

resource "cloudflare_ruleset" "config_rules" {
  zone_id     = data.cloudflare_zone.this.id
  name        = "default"
  description = "Configuration rules for ${var.zone_name} (terraform managed)"
  kind        = "zone"
  phase       = "http_config_settings"

  rules = [
    {
      ref         = "unifi_api_ssl_full"
      description = "${var.unifi_api_record_name}: accept self-signed UniFi OS origin cert"
      expression  = "(http.host eq \"${var.unifi_api_record_name}\")"
      action      = "set_config"
      action_parameters = {
        ssl = "full"
      }
      enabled = true
    },
  ]
}
