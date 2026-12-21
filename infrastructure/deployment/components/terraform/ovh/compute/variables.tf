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

variable "flavor" {
  type        = string
  description = "OVH compute flavor for all instances."
  default     = "d2-2"
}

variable "size" {
  type        = string
  description = "Root disk size in GB."
  default     = "25"
}

variable "addresses" {
  type        = map(string)
  description = "The public IP of each machine, by name: ovh/floating-ip's addresses."
}

variable "admin_security_group_id" {
  type        = string
  description = "The security group of SSH and the Docker API: ovh/secgroups' admin_id."
}

variable "ingress_security_group_id" {
  type        = string
  description = "The security group of HTTP and HTTPS: ovh/secgroups' ingress_id."
}

variable "turn_security_group_id" {
  type        = string
  description = "The security group of STUN and TURN: ovh/secgroups' turn_id."
}

variable "user_data" {
  type        = map(string)
  sensitive   = true
  description = "The Ignition of each machine, by name, base64-encoded: maalem/node's rendered."
}
