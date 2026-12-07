module "networking" {
  source = "../../modules/oci/networking"

  compartment_id = var.compartment_id
  name_prefix    = "cloud"

  common_tags = {
    Environment = "prod"
    ManagedBy   = "terraform"
    Owner       = "bearylabs"
  }
}
