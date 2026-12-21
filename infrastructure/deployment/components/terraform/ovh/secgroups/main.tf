resource "openstack_networking_secgroup_v2" "admin" {
  name        = "${var.namespace}-secgroup-admin"
  description = "Management access: SSH and Docker TLS daemon."
}

resource "openstack_networking_secgroup_rule_v2" "ssh" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "tcp"
  port_range_min    = 22
  port_range_max    = 22
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.admin.id
}

resource "openstack_networking_secgroup_rule_v2" "docker" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "tcp"
  port_range_min    = 2376
  port_range_max    = 2376
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.admin.id
}

resource "openstack_networking_secgroup_v2" "ingress" {
  name        = "${var.namespace}-secgroup-ingress"
  description = "Public HTTP/HTTPS traffic for the Caddy reverse proxy."
}

resource "openstack_networking_secgroup_rule_v2" "http" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "tcp"
  port_range_min    = 80
  port_range_max    = 80
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.ingress.id
}

resource "openstack_networking_secgroup_rule_v2" "https" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "tcp"
  port_range_min    = 443
  port_range_max    = 443
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.ingress.id
}

resource "openstack_networking_secgroup_v2" "turn" {
  name        = "${var.namespace}-secgroup-turn"
  description = "STUN and TURN (coturn): the control port and the range of relayed UDP ports."
}

resource "openstack_networking_secgroup_rule_v2" "turn_udp" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "udp"
  port_range_min    = var.turn_port
  port_range_max    = var.turn_port
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.turn.id
}

resource "openstack_networking_secgroup_rule_v2" "turn_tcp" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "tcp"
  port_range_min    = var.turn_port
  port_range_max    = var.turn_port
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.turn.id
}

resource "openstack_networking_secgroup_rule_v2" "turn_relay" {
  direction         = "ingress"
  ethertype         = "IPv4"
  protocol          = "udp"
  port_range_min    = var.turn_min_port
  port_range_max    = var.turn_max_port
  remote_ip_prefix  = "0.0.0.0/0"
  security_group_id = openstack_networking_secgroup_v2.turn.id
}
