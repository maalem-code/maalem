terraform {
  required_version = ">= 1.3.0"

  required_providers {
    ct = {
      source  = "poseidon/ct"
      version = "~> 0.13"
    }
  }
}
