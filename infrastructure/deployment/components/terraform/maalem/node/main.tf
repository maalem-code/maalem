locals {
  machines = {
    for name, ip in var.addresses : name => {
      role         = "docker"
      floating_ips = [ip]
    }
  }

  users_list = [
    for name, key in var.users : {
      name                = name
      ssh_authorized_keys = [key]
      groups              = ["sudo", "docker"]
    }
  ]

  tls_per_machine = var.certificates
  ca_cert_pem     = data.terraform_remote_state.sntns_application_pki.outputs.ca.cert_pem

  ct_role = {
    for name, machine in local.machines :
    name => templatefile("${path.module}/roles/${machine.role}.yaml.tftpl", {
      name = name
      ca   = jsonencode(base64decode(local.ca_cert_pem))
      cert = jsonencode(local.tls_per_machine[name].cert_pem)
      priv = jsonencode(local.tls_per_machine[name].private_key_pem)
    })
  }

  users_snippets = {
    for name, _ in local.machines :
    name => [
      templatefile("${path.module}/snippets/users.yaml.tftpl", { users = jsonencode(local.users_list) }),
    ]
  }

  floating_ips_snippets = {
    for name, m in local.machines :
    name => [
      templatefile("${path.module}/snippets/floating-ips.yaml.tftpl", {
        floating_ips = m.floating_ips
      })
    ]
  }

  update_snippets = {
    for name, _ in local.machines :
    name => [templatefile("${path.module}/snippets/update.yaml.tftpl", {})]
  }

  repartdisk_snippets = {
    for name, _ in local.machines :
    name => [
      templatefile("${path.module}/snippets/repartdisk.yaml.tftpl", {})
    ]
  }

  ct_snippets = {
    for name, _ in local.machines :
    name => concat(
      local.users_snippets[name],
      local.floating_ips_snippets[name],
      local.update_snippets[name],
      local.repartdisk_snippets[name],
    )
  }
}

data "ct_config" "machine" {
  for_each = local.machines
  content  = local.ct_role[each.key]
  snippets = local.ct_snippets[each.key]
}
