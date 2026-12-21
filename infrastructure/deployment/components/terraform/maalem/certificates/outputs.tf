output "per_machine" {
  description = "Per-machine TLS certificate and private key PEM strings."
  sensitive   = true
  value = {
    for name in keys(local.machines) : name => {
      cert_pem        = tls_locally_signed_cert.machine[name].cert_pem
      private_key_pem = tls_private_key.machine[name].private_key_pem
    }
  }
}
