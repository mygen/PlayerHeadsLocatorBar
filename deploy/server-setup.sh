#!/usr/bin/env bash
# One-time root setup: switch locatorbar.mygen.co.uk from the old Node/Express
# service (systemd `locatorbar`, /var/www/locatorbar/web) to plain static files
# in /var/www/locatorbar-site, deployed by `ops deploy locatorbar`.
#
#   scp deploy/server-setup.sh mygen-prod:/tmp/locatorbar-server-setup.sh
#   ssh -t mygen-prod sudo bash /tmp/locatorbar-server-setup.sh                   # 1. folders only
#   ops deploy locatorbar                                                        # 2. ship the site
#   ssh -t mygen-prod sudo bash /tmp/locatorbar-server-setup.sh --switch         # 3. nginx -> static
#   ssh -t mygen-prod sudo bash /tmp/locatorbar-server-setup.sh --retire-node    # 4. later: stop Node
#
# Going back (until --retire-node): --restore-nginx puts the Node proxy vhost back.
# The old app and its data (web/data/stats.json) stay in /var/www/locatorbar.
set -euo pipefail

DOMAIN=locatorbar.mygen.co.uk
ROOT=/var/www/locatorbar-site
STATE=/var/www/.ops-locatorbar
SITE=/etc/nginx/sites-available/locatorbar
BACKUP=/etc/nginx/sites-available/locatorbar.pre-static
OPS_USER=${OPS_USER:-$(stat -c %U /var/www/.ops-paintings 2>/dev/null || echo ops)}

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }

reload_nginx() { nginx -t && systemctl reload nginx && echo "nginx reloaded."; }

case "${1:-}" in
  "")
    # Folders ops deploys into: the web root and its state beside it.
    install -d -o "$OPS_USER" -g www-data -m 755 "$ROOT"
    install -d -o "$OPS_USER" -g "$OPS_USER" -m 750 "$STATE"
    echo "Created $ROOT and $STATE (owner $OPS_USER). Now run: ops deploy locatorbar"
    ;;

  --switch)
    [ -f "$ROOT/index.html" ] || { echo "$ROOT/index.html is missing. Run 'ops deploy locatorbar' first."; exit 1; }
    [ -e "$SITE" ] || { echo "$SITE not found. Which file serves $DOMAIN? (grep -l $DOMAIN /etc/nginx/sites-enabled/*)"; exit 1; }
    if [ -e "$BACKUP" ]; then echo "$BACKUP already exists; keeping it (it's the Node proxy version)."; else cp -p "$SITE" "$BACKUP"; echo "Saved the Node proxy vhost as $BACKUP"; fi
    cat > "$SITE" <<'NGINX'
server {
    listen 80;
    server_name locatorbar.mygen.co.uk;

    root /var/www/locatorbar-site;
    index index.html;

    # Plain static site: no SPA fallback, unknown paths are a 404.
    location / {
        try_files $uri $uri/ =404;
    }

    # Nothing under a dotfile is public.
    location ~ /\. {
        deny all;
    }

    # File names don't change between deploys, so code and data must be
    # revalidated on every visit (cheap: an ETag check), or visitors and the
    # Cloudflare edge would keep running an old version after an update.
    location ~* \.(html|js|css|json|webmanifest)$ {
        add_header Cache-Control "no-cache";
        try_files $uri =404;
    }

    # Images and icons rarely change.
    location ~* \.(png|jpg|jpeg|webp|ico|svg)$ {
        add_header Cache-Control "public, max-age=604800";
        try_files $uri =404;
    }

    gzip on;
    gzip_types text/css application/javascript application/json application/manifest+json image/svg+xml;
    gzip_min_length 256;
}
NGINX
    echo "Wrote the static vhost to $SITE"
    reload_nginx
    # The certificate already exists; this puts its 443 block and the redirect back.
    certbot --nginx -d "$DOMAIN" --reinstall --redirect --non-interactive --agree-tos
    reload_nginx
    echo "Done: https://$DOMAIN now serves $ROOT. The Node service is still running (unused) until --retire-node."
    ;;

  --restore-nginx)
    [ -e "$BACKUP" ] || { echo "$BACKUP not found; nothing to restore."; exit 1; }
    cp -p "$BACKUP" "$SITE"
    systemctl start locatorbar 2>/dev/null || true
    reload_nginx
    echo "Restored the Node proxy vhost."
    ;;

  --retire-node)
    systemctl disable --now locatorbar
    echo "Stopped and disabled the locatorbar service. /var/www/locatorbar is left in place."
    ;;

  *)
    echo "Usage: $0 [--switch | --restore-nginx | --retire-node]"; exit 1 ;;
esac
