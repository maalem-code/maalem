# ---------------------------------------------------------------------------
# Atmos
# ---------------------------------------------------------------------------

variable "namespace" {
  type        = string
  description = "Namespace for all resources."
}

variable "stage" {
  type        = string
  description = "Deployment stage."
}

variable "ovhcloud_project" {
  type        = string
  description = "OVHcloud project ID."
}

variable "ovhcloud_region" {
  type        = string
  description = "OVHcloud region."
}

# ---------------------------------------------------------------------------

variable "users" {
  type        = map(string)
  description = "Map of username → SSH public key. All users are provisioned on every machine."
}

variable "addresses" {
  type        = map(string)
  description = "The public IP of each machine, by name: ovh/floating-ip's addresses."
}

variable "certificates" {
  type = map(object({
    cert_pem        = string
    private_key_pem = string
  }))
  sensitive   = true
  description = "The Docker daemon's certificate and key of each machine, by name: maalem/certificates' per_machine."
}
