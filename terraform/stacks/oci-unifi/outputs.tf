output "public_ip" {
  description = "Public IP of the UniFi controller"
  value       = module.unifi.public_ip
}
