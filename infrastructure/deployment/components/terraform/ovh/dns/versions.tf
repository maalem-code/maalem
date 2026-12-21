terraform {
  required_version = ">= 1.3.0"

  required_providers {
    ovh = {
      source  = "ovh/ovh"
      version = "~> 2.25.0"
    }
  }
}
