variable "proxmox_endpoint" {
  description = "Proxmox VE API endpoint."
  type        = string
  default     = "https://10.8.10.19:8006"
}

variable "proxmox_node" {
  description = "Proxmox node name."
  type        = string
  default     = "pve"
}

variable "admin_user" {
  description = "Login user created by cloud-init."
  type        = string
  default     = "hrudek"
}

variable "ssh_public_keys" {
  description = "SSH public keys for the admin user."
  type        = list(string)
  default = [
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEf179pnQsCNRFSsAM28vF0+VScozr11xIjjZCCmaxJ6 homebase",
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGCC5gpZlCnQxzZ9zy9j7/RaP/nCw7RvPjgqUCJCphCw k3s_onprem",
  ]
}

variable "devbox_memory_mb" {
  description = "Memory of the devbox VM in MB."
  type        = number
  default     = 13312
}
