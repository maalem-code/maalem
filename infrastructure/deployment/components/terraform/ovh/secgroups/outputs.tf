output "admin_id" {
  description = "ID of the admin security group (SSH + Docker TLS)."
  value       = openstack_networking_secgroup_v2.admin.id
}

output "ingress_id" {
  description = "ID of the ingress security group (HTTP + HTTPS)."
  value       = openstack_networking_secgroup_v2.ingress.id
}

output "turn_id" {
  description = "ID of the TURN security group (coturn's ports)."
  value       = openstack_networking_secgroup_v2.turn.id
}
