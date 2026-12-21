output "fqdn" {
  description = "FQDN map of provisioned machines (name → hostname)."
  value = {
    for name, machine in openstack_compute_instance_v2.machines : name => machine.name
  }
}

output "private_ips" {
  description = "The private address of each machine, by name, on sntns-application's network."
  value = {
    for name, port in openstack_networking_port_v2.ports : name => port.all_fixed_ips[0]
  }
}
