output "rendered" {
  description = "Per-machine base64-encoded Ignition configuration, ready for use as instance user_data."
  value = {
    for name, config in data.ct_config.machine : name => base64encode(config.rendered)
  }
}
