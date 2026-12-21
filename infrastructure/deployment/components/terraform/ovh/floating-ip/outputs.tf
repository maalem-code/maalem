output "addresses" {
  description = "Map of machine name to allocated floating IP address."
  value = {
    for name, fip in openstack_networking_floatingip_v2.machines : name => fip.address
  }
}
