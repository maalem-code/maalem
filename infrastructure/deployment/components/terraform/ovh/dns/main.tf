# The public name of the hosted service: an A record of the zone's apex (or of a subdomain of it) pointing at the machine.
resource "ovh_domain_zone_record" "public" {
  zone      = var.zone
  fieldtype = "A"
  subdomain = var.subdomain
  target    = var.addresses[var.machine]
  ttl       = 60
}
