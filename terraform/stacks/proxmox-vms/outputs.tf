output "devbox_mac_address" {
  description = "MAC address of the devbox NIC (for the UniFi reservation)."
  value       = proxmox_virtual_environment_vm.devbox.network_device[0].mac_address
}

output "devbox_ipv4" {
  description = "LAN IPv4 address reported by the guest agent (Docker and Tailscale addresses left out)."
  value       = try([for ip in flatten(proxmox_virtual_environment_vm.devbox.ipv4_addresses) : ip if startswith(ip, "10.8.10.")][0], null)
}
