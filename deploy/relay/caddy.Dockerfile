# Caddy with the service's Caddyfile inside, so that the image alone is the deployment: nothing to copy to the machine.
FROM caddy:2
COPY deploy/relay/Caddyfile /etc/caddy/Caddyfile
