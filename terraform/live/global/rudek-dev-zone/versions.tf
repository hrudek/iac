terraform {
  required_version = ">= 1.10"

  backend "s3" {}

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }
}

provider "cloudflare" {
  # reads CLOUDFLARE_API_TOKEN from environment
}
