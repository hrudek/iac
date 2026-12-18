locals {
  gateway     = "10.8.10.1"
  dns_servers = ["10.8.10.92", "1.1.1.1"]
}

resource "proxmox_download_file" "ubuntu_2604" {
  node_name    = var.proxmox_node
  datastore_id = "local"
  content_type = "import"
  url          = "https://cloud-images.ubuntu.com/releases/resolute/release/ubuntu-26.04-server-cloudimg-amd64.img"
  file_name    = "ubuntu-26.04-server-cloudimg-amd64.qcow2"
  overwrite    = false
}

# Requires `snippets` in the content types of `local`.
resource "proxmox_virtual_environment_file" "devbox_user_data" {
  node_name    = var.proxmox_node
  datastore_id = "local"
  content_type = "snippets"

  source_raw {
    file_name = "devbox-user-data.yaml"
    data = templatefile("${path.module}/templates/devbox-user-data.yaml.tftpl", {
      admin_user      = var.admin_user
      ssh_public_keys = var.ssh_public_keys
    })
  }
}

resource "proxmox_virtual_environment_vm" "devbox" {
  name      = "devbox"
  node_name = var.proxmox_node
  vm_id     = 210
  tags      = ["devbox"]
  on_boot   = true

  agent {
    enabled = true
  }

  cpu {
    cores = 6
    type  = "host"
  }

  memory {
    dedicated = var.devbox_memory_mb
  }

  disk {
    datastore_id = "local-lvm"
    import_from  = proxmox_download_file.ubuntu_2604.id
    interface    = "scsi0"
    size         = 185
    discard      = "on"
    iothread     = true
    ssd          = true
  }

  # iOS simulator data (bind-mounted by ansible role ios_sim_storage). Whole
  # USB SSD on pve (LVM storage usb-ssd); cache data, so no vzdump backup.
  disk {
    datastore_id      = "usb-ssd"
    path_in_datastore = "vm-210-disk-0" # attached by hand; keeps the existing volume
    interface         = "scsi1"
    file_format       = "raw"
    size              = 232
    aio               = "io_uring"
    cache             = "none"
    discard           = "on"
    iothread          = true
    ssd               = true
    backup            = false
    replicate         = false
  }

  scsi_hardware = "virtio-scsi-single"

  network_device {
    bridge = "vmbr0"
    model  = "virtio"
  }

  operating_system {
    type = "l26"
  }

  serial_device {}

  initialization {
    datastore_id      = "local-lvm"
    user_data_file_id = proxmox_virtual_environment_file.devbox_user_data.id

    ip_config {
      ipv4 {
        address = "10.8.10.20/24"
        gateway = local.gateway
      }
    }

    dns {
      servers = local.dns_servers
    }
  }

  lifecycle {
    # A new image URL must not recreate the VM.
    ignore_changes = [disk[0].import_from]
  }
}
