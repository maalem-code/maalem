provider "openstack" {
  auth_url         = data.terraform_remote_state.sntns_application_ovhcloud.outputs.openstack.auth_url
  user_name        = data.terraform_remote_state.sntns_application_ovhcloud.outputs.openstack.username
  password         = data.terraform_remote_state.sntns_application_ovhcloud.outputs.openstack.password
  region           = data.terraform_remote_state.sntns_application_ovhcloud.outputs.openstack.region
  user_domain_name = data.terraform_remote_state.sntns_application_ovhcloud.outputs.openstack.user_domain_name
}
