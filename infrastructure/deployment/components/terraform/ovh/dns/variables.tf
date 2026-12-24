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

variable "zone" {
  type        = string
  description = "The DNS zone, in the OVH account (maalem.dev)."
}

variable "subdomain" {
  type        = string
  default     = ""
  description = "The record's name inside the zone; empty for the apex."
}

variable "machine" {
  type        = string
  description = "The machine the name points at."
}

variable "addresses" {
  type        = map(string)
  description = "The public IP of each machine, by name: ovh/floating-ip's addresses."
}

variable "extra_subdomains" {
  type        = list(string)
  default     = []
  description = "More names of the zone pointing at the same machine."
}
