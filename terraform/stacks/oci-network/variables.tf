variable "tenancy_ocid" {
  description = "OCI tenancy OCID."
  type        = string
  sensitive   = true
}

variable "user_ocid" {
  description = "OCI user OCID of the API key."
  type        = string
  sensitive   = true
}

variable "fingerprint" {
  description = "OCI API key fingerprint."
  type        = string
  sensitive   = true
}

variable "private_key" {
  description = "OCI API private key (PEM content, not a path)."
  type        = string
  sensitive   = true
}

variable "region" {
  description = "OCI region."
  type        = string
  default     = "eu-frankfurt-1"
}

variable "compartment_id" {
  description = "OCI compartment OCID (the tenancy OCID for the root compartment)."
  type        = string
  sensitive   = true
}
