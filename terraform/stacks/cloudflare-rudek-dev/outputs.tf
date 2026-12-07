output "zone_id" {
  description = "Cloudflare zone ID of rudek.dev"
  value       = data.cloudflare_zone.this.id
}

output "unifi_api_url" {
  description = "UniFi Network integration API base (proxied through Cloudflare)"
  value       = "https://${var.unifi_api_record_name}/proxy/network/integration"
}
