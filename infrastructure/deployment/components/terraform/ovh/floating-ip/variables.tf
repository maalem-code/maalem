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

variable "machines" {
  type = map(object({
    pool = string
  }))
  description = "Map of machine name to floating IP pool."
}
