# External states
data "terraform_remote_state" "sntns_application_ovhcloud" {
  backend = "s3"
  config = {
    bucket                      = "sntns-application-tfstate"
    key                         = "ovhcloud/production/terraform.tfstate"
    region                      = "gra"
    endpoints                   = { s3 = "https://s3.gra.io.cloud.ovh.net" }
    skip_credentials_validation = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    use_path_style              = true
  }
}

data "terraform_remote_state" "sntns_application_network" {
  backend = "s3"
  config = {
    bucket                      = "sntns-application-tfstate"
    key                         = "network/production/terraform.tfstate"
    region                      = "gra"
    endpoints                   = { s3 = "https://s3.gra.io.cloud.ovh.net" }
    skip_credentials_validation = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    use_path_style              = true
  }
}
