# Zone-level resources for rudek.dev, the primary domain for new names.
# beary.cloud records stay where they are (legacy, see README "Domains").

data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

data "terraform_remote_state" "unifi" {
  backend = "s3"
  config = {
    bucket  = var.state_bucket
    key     = "fra-prod/oci-unifi/terraform.tfstate"
    region  = var.state_region
    profile = "terraform-state" # same profile as the backend
  }
}

# --- UniFi API ---------------------------------------------------------------
# UniFi OS Server only has a self-signed cert (CN=unifi.local), which API
# clients such as Executor Cloud reject. This hostname is proxied through
# Cloudflare: clients see Cloudflare's valid edge certificate, and the config
# rule below lets Cloudflare accept the self-signed origin cert (SSL "full",
# not "strict") for this host only. Device traffic (inform, STUN) keeps using
# the unproxied unifi.beary.cloud record managed in fra-prod/oci-unifi.

# Both resources were created through the Cloudflare API on 2026-12-06 and are
# not in state yet. The imports need a token with rudek.dev zone access
# (pending, see docs/runbooks/rebuild-2026-12.md "Execution log").
import {
  to = cloudflare_dns_record.unifi_api
  id = "526f8c54c36ca2c0fcf246773637d186/f65a7b6908e9d99da1e6ccee0dbc19ec"
}

resource "cloudflare_dns_record" "unifi_api" {
  zone_id = data.cloudflare_zone.this.id
  name    = var.unifi_api_record_name
  type    = "A"
  content = data.terraform_remote_state.unifi.outputs.public_ip
  ttl     = 1    # auto (CF-managed)
  proxied = true # edge TLS; origin cert is self-signed
  comment = "terraform managed (global/rudek-dev-zone); UniFi API via Cloudflare edge TLS"
}

# --- Zone configuration rules ------------------------------------------------
# Owns the zone's http_config_settings phase entrypoint (one per zone).
# Add every further rudek.dev config rule here.

import {
  to = cloudflare_ruleset.config_rules
  id = "zones/526f8c54c36ca2c0fcf246773637d186/f56aedcff6d34519a6bca0c0f5ad7273"
}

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
