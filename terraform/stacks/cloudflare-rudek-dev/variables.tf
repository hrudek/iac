variable "zone_name" {
  description = "Cloudflare zone managed by this stack"
  type        = string
  default     = "rudek.dev"
}

variable "state_bucket" {
  description = "S3 bucket holding the other stacks' Terraform state"
  type        = string
  default     = "bearylabs-platform-tfstate-euc1"
}

variable "state_region" {
  description = "AWS region of the state bucket"
  type        = string
  default     = "eu-central-1"
}

variable "unifi_api_record_name" {
  description = "Proxied hostname for UniFi API clients (valid edge TLS)"
  type        = string
  default     = "unifi-api.rudek.dev"
}
