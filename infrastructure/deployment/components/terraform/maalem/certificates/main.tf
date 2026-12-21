locals {
  machines = {
    for name, ip in var.addresses : name => {
      floating_ips = [ip]
    }
  }

  pki_ca_cert_pem        = data.terraform_remote_state.sntns_application_pki.outputs.ca.cert_pem
  pki_ca_private_key_pem = data.terraform_remote_state.sntns_application_pki.outputs.ca.private_key_pem
}

resource "tls_private_key" "machine" {
  for_each    = local.machines
  algorithm   = "ECDSA"
  ecdsa_curve = "P384"
}

resource "tls_cert_request" "machine" {
  for_each        = local.machines
  private_key_pem = tls_private_key.machine[each.key].private_key_pem
  dns_names       = [each.key]
  ip_addresses    = each.value.floating_ips

  subject {
    common_name  = each.key
    organization = "Maalem"
  }
}

resource "tls_locally_signed_cert" "machine" {
  for_each           = local.machines
  cert_request_pem   = tls_cert_request.machine[each.key].cert_request_pem
  ca_private_key_pem = base64decode(local.pki_ca_private_key_pem)
  ca_cert_pem        = base64decode(local.pki_ca_cert_pem)

  validity_period_hours = 3650 * 24

  allowed_uses = [
    "server_auth",
  ]
}
