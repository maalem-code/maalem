# The public name of the hosted service: an A record of the zone's apex (or of a subdomain of it) pointing at the machine.
resource "ovh_domain_zone_record" "public" {
  zone      = var.zone
  fieldtype = "A"
  subdomain = var.subdomain
  target    = var.addresses[var.machine]
  ttl       = 60
}

# Other names of the same machine (`preview`: where the service runs previewed apps).
resource "ovh_domain_zone_record" "extra" {
  for_each  = toset(var.extra_subdomains)
  zone      = var.zone
  fieldtype = "A"
  subdomain = each.value
  target    = var.addresses[var.machine]
  ttl       = 60
}
