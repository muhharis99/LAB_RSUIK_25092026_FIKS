#!/usr/bin/env bash
set -Eeuo pipefail

SERVICE_NAME="rsuik-lab-gateway"
UNIT_SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/systemd/${SERVICE_NAME}.service"
UNIT_TARGET="/etc/systemd/system/${SERVICE_NAME}.service"

APP_DIR="${APP_DIR:-/home/rsik/apps/LAB_RSUIK_25092026_FIKS}"
APP_USER="${APP_USER:-rsik}"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"

if [[ $EUID -ne 0 ]]; then
    echo "Jalankan installer dengan sudo: sudo bash scripts/install-systemd.sh"
    exit 1
fi

if [[ ! -f "$UNIT_SOURCE" ]]; then
    echo "File unit tidak ditemukan: $UNIT_SOURCE"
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

if [[ -z "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
    echo "Node.js tidak ditemukan. Atur NODE_BIN ke path absolut hasil command -v node."
    exit 1
fi

if ! id "$APP_USER" >/dev/null 2>&1; then
    echo "User aplikasi tidak ditemukan: $APP_USER"
    echo "Gunakan APP_USER=<user> atau buat user service khusus terlebih dahulu."
    exit 1
fi

if [[ ! -d "$APP_DIR" ]]; then
    echo "Direktori aplikasi tidak ditemukan: $APP_DIR"
    exit 1
fi

if [[ ! -r "$APP_DIR/.env" ]]; then
    echo "User service $APP_USER harus dapat membaca $APP_DIR/.env."
    exit 1
fi

if [[ ! -r "$APP_DIR/server.js" ]]; then
    echo "User service $APP_USER harus dapat membaca source aplikasi."
    exit 1
fi

if [[ ! -w "$APP_DIR" ]]; then
    echo "User service $APP_USER harus dapat menulis sesi LocalAuth di $APP_DIR."
    exit 1
fi

if [[ ! -w "$APP_DIR/.wwebjs_auth" && -e "$APP_DIR/.wwebjs_auth" ]]; then
    echo "User service $APP_USER perlu hak tulis pada direktori .wwebjs_auth."
    exit 1
fi

if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo "Service $SERVICE_NAME sedang aktif."
    echo "Installer tidak akan mematikan proses yang mungkin sedang menggunakan sesi WhatsApp."
    echo "Hentikan instance manual dengan aman terlebih dahulu, kemudian ulangi installer."
    exit 1
fi

if [[ -n "$(ss -ltnH 'sport = :9001' 2>/dev/null || true)" ]]; then
    echo "Port 9001 sedang digunakan. Periksa dengan: sudo ss -ltnp | grep ':9001'"
    echo "Hentikan instance gateway manual yang lama sebelum memasang service."
    exit 1
fi

if [[ "$NODE_BIN" != "/usr/bin/node" ]]; then
    echo "Path Node.js yang terdeteksi adalah $NODE_BIN (bukan /usr/bin/node)."
    echo "Unit systemd default memakai /usr/bin/node."
    echo "Buat override dengan: sudo systemctl edit $SERVICE_NAME"
    echo "Lalu isi:"
    echo "[Service]"
    echo "ExecStart="
    echo "ExecStart=$NODE_BIN $APP_DIR/server.js"
    exit 1
fi

install -o root -g root -m 0644 "$UNIT_SOURCE" "$UNIT_TARGET"
systemctl daemon-reload
systemctl enable "$SERVICE_NAME"
systemctl start "$SERVICE_NAME"

sleep 2
if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo "Service $SERVICE_NAME berhasil aktif."
    systemctl --no-pager --full status "$SERVICE_NAME"
    echo
    echo "Log: sudo journalctl -u $SERVICE_NAME -f"
    echo "Stop: sudo systemctl stop $SERVICE_NAME"
else
    echo "Service gagal aktif. Periksa log:"
    echo "sudo journalctl -u $SERVICE_NAME -n 100 --no-pager"
    exit 1
fi
