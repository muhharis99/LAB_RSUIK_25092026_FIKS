#!/usr/bin/env bash
set -Eeuo pipefail

SERVICE_NAME="rsuik-lab-gateway"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
UNIT_SOURCE="$REPO_DIR/systemd/${SERVICE_NAME}.service"
UNIT_TARGET="/etc/systemd/system/${SERVICE_NAME}.service"

APP_DIR="${APP_DIR:-/home/rsik/apps/LAB_RSUIK_25092026_FIKS}"
APP_USER="${APP_USER:-rsik}"
NODE_BIN="${NODE_BIN:-}"

if [[ $EUID -ne 0 ]]; then
    echo "Jalankan installer dengan sudo: sudo bash scripts/install-systemd.sh"
    exit 1
fi

if [[ ! -f "$UNIT_SOURCE" ]]; then
    echo "File unit tidak ditemukan: $UNIT_SOURCE"
    exit 1
fi

if [[ ! -d "$APP_DIR" ]]; then
    echo "Direktori aplikasi tidak ditemukan: $APP_DIR"
    exit 1
fi

if [[ ! -f "$APP_DIR/.env" ]]; then
    echo "File .env tidak ditemukan: $APP_DIR/.env"
    echo "Salin .env.example menjadi .env dan isi konfigurasi terlebih dahulu."
    exit 1
fi

if [[ ! -d "$APP_DIR/node_modules" ]]; then
    echo "Dependency belum terpasang. Jalankan npm install di $APP_DIR."
    exit 1
fi

if ! id "$APP_USER" >/dev/null 2>&1; then
    echo "User aplikasi tidak ditemukan: $APP_USER"
    exit 1
fi

APP_ACCOUNT="$(getent passwd "$APP_USER")"
APP_HOME="$(printf '%s\n' "$APP_ACCOUNT" | cut -d: -f6)"
APP_SHELL="$(printf '%s\n' "$APP_ACCOUNT" | cut -d: -f7)"
APP_GROUP="$(id -gn "$APP_USER")"

if [[ -z "$APP_HOME" || ! -d "$APP_HOME" ]]; then
    echo "Home directory user $APP_USER tidak valid: $APP_HOME"
    exit 1
fi

if [[ -z "$NODE_BIN" ]]; then
    echo "Mendeteksi Node.js dari environment user $APP_USER..."
    NODE_BIN="$(runuser -u "$APP_USER" -- "$APP_SHELL" -lc 'command -v node' 2>/dev/null | tail -n 1 || true)"
fi

if [[ -z "$NODE_BIN" && -x "$APP_HOME/.nvm/current/bin/node" ]]; then
    NODE_BIN="$APP_HOME/.nvm/current/bin/node"
fi

if [[ -z "$NODE_BIN" && -d "$APP_HOME/.nvm/versions/node" ]]; then
    NVM_DEFAULT="$(cat "$APP_HOME/.nvm/alias/default" 2>/dev/null || true)"

    if [[ -n "$NVM_DEFAULT" && -x "$APP_HOME/.nvm/versions/node/$NVM_DEFAULT/bin/node" ]]; then
        NODE_BIN="$APP_HOME/.nvm/versions/node/$NVM_DEFAULT/bin/node"
    else
        NODE_BIN="$(find "$APP_HOME/.nvm/versions/node" -mindepth 3 -maxdepth 3 -type f -name node -print 2>/dev/null | sort -V | tail -n 1 || true)"
    fi
fi

if [[ -z "$NODE_BIN" || "$NODE_BIN" != /* || ! -x "$NODE_BIN" ]]; then
    echo "Node.js tidak ditemukan melalui login shell user $APP_USER."
    echo "Jalankan command -v node sebagai user aplikasi, lalu ulangi dengan:"
    echo "sudo env NODE_BIN=/path/absolut/node bash scripts/install-systemd.sh"
    exit 1
fi

NODE_BIN="$(readlink -f "$NODE_BIN")"
NODE_DIR="$(dirname "$NODE_BIN")"

if ! runuser -u "$APP_USER" -- "$NODE_BIN" --version >/dev/null 2>&1; then
    echo "Node.js tidak dapat dijalankan oleh user service $APP_USER: $NODE_BIN"
    echo "Periksa permission direktori NVM dan file executable Node.js."
    exit 1
fi

if ! runuser -u "$APP_USER" -- test -r "$APP_DIR/.env"; then
    echo "User service $APP_USER tidak dapat membaca $APP_DIR/.env."
    exit 1
fi

if ! runuser -u "$APP_USER" -- test -r "$APP_DIR/server.js"; then
    echo "User service $APP_USER tidak dapat membaca $APP_DIR/server.js."
    exit 1
fi

if ! runuser -u "$APP_USER" -- test -w "$APP_DIR"; then
    echo "User service $APP_USER harus dapat menulis direktori aplikasi untuk sesi LocalAuth."
    exit 1
fi

if [[ -e "$APP_DIR/.wwebjs_auth" ]] && ! runuser -u "$APP_USER" -- test -w "$APP_DIR/.wwebjs_auth"; then
    echo "User service $APP_USER perlu hak tulis pada direktori .wwebjs_auth."
    exit 1
fi

if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo "Service $SERVICE_NAME sedang aktif."
    echo "Installer tidak akan me-restart service aktif secara otomatis."
    exit 1
fi

if [[ -n "$(ss -ltnH 'sport = :9001' 2>/dev/null || true)" ]]; then
    echo "Port 9001 sedang digunakan."
    echo "Periksa dengan: sudo ss -ltnp | grep ':9001'"
    echo "Hentikan instance gateway manual yang lama sebelum memasang service."
    exit 1
fi

if [[ "$APP_DIR$APP_HOME$NODE_BIN" == *"|"* ]]; then
    echo "Path aplikasi/Home/Node tidak boleh mengandung karakter |."
    exit 1
fi

UNIT_TEMP="$(mktemp)"
trap 'rm -f "$UNIT_TEMP"' EXIT

sed \
    -e "s|@APP_USER@|$APP_USER|g" \
    -e "s|@APP_GROUP@|$APP_GROUP|g" \
    -e "s|@APP_DIR@|$APP_DIR|g" \
    -e "s|@APP_HOME@|$APP_HOME|g" \
    -e "s|@NODE_DIR@|$NODE_DIR|g" \
    -e "s|@NODE_BIN@|$NODE_BIN|g" \
    "$UNIT_SOURCE" > "$UNIT_TEMP"

if grep -qE '@(APP_USER|APP_GROUP|APP_DIR|APP_HOME|NODE_DIR|NODE_BIN)@' "$UNIT_TEMP"; then
    echo "Template unit belum seluruhnya terisi."
    exit 1
fi

echo "Konfigurasi service:"
echo "  User      : $APP_USER"
echo "  App dir   : $APP_DIR"
echo "  Node.js   : $NODE_BIN"
echo "  Versi     : $(runuser -u "$APP_USER" -- "$NODE_BIN" --version)"
echo "  Port      : 9001"

install -o root -g root -m 0644 "$UNIT_TEMP" "$UNIT_TARGET"
systemctl daemon-reload
systemctl enable "$SERVICE_NAME"
systemctl start "$SERVICE_NAME"

sleep 2

if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo
    echo "Service $SERVICE_NAME berhasil aktif."
    systemctl --no-pager --full status "$SERVICE_NAME"
    echo
    echo "Log : sudo journalctl -u $SERVICE_NAME -f"
    echo "Stop: sudo systemctl stop $SERVICE_NAME"
else
    echo
    echo "Service gagal aktif. Periksa log:"
    echo "sudo journalctl -u $SERVICE_NAME -n 100 --no-pager"
    exit 1
fi
