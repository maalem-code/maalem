locals {
  machines = {
    for name, ip in var.addresses : name => {
      flavor       = var.flavor
      size         = var.size
      floating_ips = [ip]
    }
  }
}

resource "openstack_images_image_v2" "flatcar" {
  name             = "Flatcar"
  image_source_url = "https://beta.release.flatcar-linux.net/amd64-usr/current/flatcar_production_openstack_image.img"
  container_format = "bare"
  disk_format      = "qcow2"
}

resource "openstack_networking_port_v2" "ports" {
  for_each = local.machines

  name           = each.key
  network_id     = data.terraform_remote_state.sntns_application_network.outputs.network_id
  admin_state_up = true

  security_group_ids = [
    var.admin_security_group_id,
    var.ingress_security_group_id,
    var.turn_security_group_id,
  ]
}

resource "openstack_networking_floatingip_associate_v2" "machines" {
  for_each = {
    for name, m in local.machines : name => m
    if length(m.floating_ips) > 0
  }

  floating_ip = each.value.floating_ips[0]
  port_id     = openstack_networking_port_v2.ports[each.key].id
}

resource "openstack_compute_instance_v2" "machines" {
  for_each    = local.machines
  name        = each.key
  flavor_name = each.value.flavor

  config_drive = "true"
  user_data    = var.user_data[each.key]

  network {
    port = openstack_networking_port_v2.ports[each.key].id
  }

  block_device {
    uuid                  = openstack_images_image_v2.flatcar.image_id
    source_type           = "image"
    volume_size           = tonumber(each.value.size)
    boot_index            = 0
    destination_type      = "volume"
    delete_on_termination = true
  }

  lifecycle {
    ignore_changes = [user_data]
  }
}
