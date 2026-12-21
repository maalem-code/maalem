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

variable "turn_port" {
  type        = number
  default     = 3478
  description = "The STUN/TURN port of coturn (UDP and TCP)."
}

variable "turn_min_port" {
  type        = number
  default     = 49160
  description = "First UDP port coturn relays traffic on (the compose file's --min-port)."
}

variable "turn_max_port" {
  type        = number
  default     = 49200
  description = "Last UDP port coturn relays traffic on (the compose file's --max-port)."
}
