output "devbox_mac_address" {
  description = "MAC address of the devbox NIC (for the UniFi reservation)."
  value       = proxmox_virtual_environment_vm.devbox.network_device[0].mac_address
}
