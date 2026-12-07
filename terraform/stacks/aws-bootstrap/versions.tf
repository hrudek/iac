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
  region              = "eu-central-1"
  allowed_account_ids = ["872096535821"]
  # Credentials: an admin profile (AWS_PROFILE=aws-bootstrap-admin, or aws-root
  # for a root `aws login` session). The backend keeps its own profile
  # terraform-state. agent-admin cannot apply this stack (guardrails in
  # agent.tf). Procedure: docs/runbooks/aws.md.
}
