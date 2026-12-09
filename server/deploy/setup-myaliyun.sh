#!/usr/bin/env bash
# Run on myaliyun with sudo:
#   Step 1 (generate myaliyun key): sudo bash setup-myaliyun.sh
#   Step 2 (complete WG + Nginx):   sudo bash setup-myaliyun.sh <FORTRESS_WG_PUBLIC_KEY>
set -euo pipefail

FORTRESS_PUBKEY="${1:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run with sudo." >&2
  exit 1
fi

apt-get update -qq
apt-get install -y -qq wireguard

mkdir -p /etc/wireguard /var/www/outline.tqs.homes
chmod 700 /etc/wireguard

if [ ! -f /etc/wireguard/aliyun.key ]; then
  wg genkey | tee /etc/wireguard/aliyun.key | wg pubkey > /etc/wireguard/aliyun.pub
  chmod 600 /etc/wireguard/aliyun.key
fi

ALIYUN_PRIV="$(cat /etc/wireguard/aliyun.key)"
ALIYUN_PUB="$(cat /etc/wireguard/aliyun.pub)"

echo "========================================"
echo "myaliyun WireGuard Public Key:"
echo "$ALIYUN_PUB"
echo "========================================"

if [ -z "$FORTRESS_PUBKEY" ]; then
  echo "Next: pass this key to tqs-fortress, then re-run:"
  echo "  sudo bash $0 <FORTRESS_WG_PUBLIC_KEY>"
  exit 0
fi

cat > /etc/wireguard/wg0.conf <<EOF
[Interface]
Address = 10.66.0.1/24
ListenPort = 51820
PrivateKey = $ALIYUN_PRIV

[Peer]
PublicKey = $FORTRESS_PUBKEY
AllowedIPs = 10.66.0.2/32
EOF
chmod 600 /etc/wireguard/wg0.conf

systemctl enable --now wg-quick@wg0
wg show

# Install initial HTTP-only Nginx site so certbot --nginx can issue TLS cleanly
cat > /etc/nginx/sites-available/outline.tqs.homes <<'EOF'
server {
    listen 80;
    server_name outline.tqs.homes;

    add_header X-Content-Type-Options nosniff always;
    client_max_body_size 5m;

    location /api/ {
        proxy_pass http://10.66.0.2:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 5s;
        proxy_read_timeout 20s;
    }

    root /var/www/outline.tqs.homes;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF

ln -sf /etc/nginx/sites-available/outline.tqs.homes /etc/nginx/sites-enabled/outline.tqs.homes
nginx -t && systemctl reload nginx

if command -v certbot >/dev/null 2>&1; then
  certbot --nginx -d outline.tqs.homes --non-interactive --agree-tos --redirect || \
    echo "Run 'sudo certbot --nginx -d outline.tqs.homes' interactively to finish HTTPS."
else
  echo "certbot not found; install certbot + python3-certbot-nginx and run: sudo certbot --nginx -d outline.tqs.homes"
fi
