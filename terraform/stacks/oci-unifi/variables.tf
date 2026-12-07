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

variable "tailscale_auth_key" {
  description = "Tailscale one-time auth key, used by cloud-init on first boot only."
  type        = string
  sensitive   = true
}

variable "availability_domain_index" {
  description = "AD index (0-2). Increment if capacity is unavailable in the current AD."
  type        = number
  default     = 0

  validation {
    condition     = var.availability_domain_index >= 0 && var.availability_domain_index <= 2
    error_message = "availability_domain_index must be 0, 1, or 2."
  }
}
