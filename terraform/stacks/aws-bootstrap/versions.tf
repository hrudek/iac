terraform {
  required_version = ">= 1.10"

  backend "s3" {
    bucket       = "bearylabs-platform-tfstate-euc1"
    key          = "aws-bootstrap/terraform.tfstate"
    region       = "eu-central-1"
    profile      = "terraform-state"
    use_lockfile = true
    encrypt      = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = "eu-central-1"
  # Credentials: AWS_PROFILE=terraform-state (reads/writes state). Changing the
  # IAM user itself needs an admin profile; see docs/runbooks/rebuild-2026-12.md.
}
