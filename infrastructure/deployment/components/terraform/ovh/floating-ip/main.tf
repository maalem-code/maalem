resource "openstack_networking_floatingip_v2" "machines" {
  for_each = var.machines
  pool     = each.value.pool
}
