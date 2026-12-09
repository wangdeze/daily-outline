#!/usr/bin/env bash
# Run on tqs-fortress with sudo:
#   sudo bash server/deploy/setup-wireguard-fortress.sh <MYALIYUN_WG_PUBLIC_KEY>
set -euo pipefail

ALIYUN_ENDPOINT="47.243.160.43:51820"
ALIYUN_PUBKEY="${1:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run with sudo." >&2
  exit 1
fi

apt-get update -qq
apt-get install -y -qq wireguard

mkdir -p /etc/wireguard
chmod 700 /etc/wireguard

if [ ! -f /etc/wireguard/fortress.key ]; then
  wg genkey | tee /etc/wireguard/fortress.key | wg pubkey > /etc/wireguard/fortress.pub
  chmod 600 /etc/wireguard/fortress.key
fi

FORTRESS_PRIV="$(cat /etc/wireguard/fortress.key)"
FORTRESS_PUB="$(cat /etc/wireguard/fortress.pub)"

echo "========================================"
echo "tqs-fortress WireGuard Public Key:"
echo "$FORTRESS_PUB"
echo "========================================"

if [ -z "$ALIYUN_PUBKEY" ]; then
  echo "Re-run with myaliyun public key as argument to write /etc/wireguard/wg0.conf:"
  echo "  sudo bash $0 <MYALIYUN_WG_PUBLIC_KEY>"
  exit 0
fi

cat > /etc/wireguard/wg0.conf <<EOF
[Interface]
Address = 10.66.0.2/24
PrivateKey = $FORTRESS_PRIV

[Peer]
PublicKey = $ALIYUN_PUBKEY
Endpoint = $ALIYUN_ENDPOINT
AllowedIPs = 10.66.0.1/32
PersistentKeepalive = 25
EOF
chmod 600 /etc/wireguard/wg0.conf

systemctl enable --now wg-quick@wg0
wg show
echo "Testing ping to myaliyun (10.66.0.1)..."
ping -c 3 10.66.0.1 || true
