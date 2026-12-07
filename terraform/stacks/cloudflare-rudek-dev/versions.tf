terraform {
  required_version = ">= 1.10"

  backend "s3" {
    bucket       = "bearylabs-platform-tfstate-euc1"
    key          = "cloudflare-rudek-dev/terraform.tfstate"
    region       = "eu-central-1"
    profile      = "terraform-state"
    use_lockfile = true
    encrypt      = true
  }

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
