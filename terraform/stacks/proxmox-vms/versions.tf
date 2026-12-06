terraform {
  required_version = ">= 1.10"

  backend "s3" {
    bucket       = "bearylabs-platform-tfstate-euc1"
    key          = "proxmox-vms/terraform.tfstate"
    region       = "eu-central-1"
    profile      = "terraform-state"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    proxmox = {
      source  = "bpg/proxmox"
      version = "~> 0.125"
    }
  }
}

# Token from PROXMOX_VE_API_TOKEN ("user@realm!id=secret").
# SSH (root via ssh-agent) is needed to upload the cloud-init snippet.
provider "proxmox" {
  endpoint = var.proxmox_endpoint
  insecure = true # self-signed certificate

  ssh {
    agent    = true
    username = "root"
  }
}
