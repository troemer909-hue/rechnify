#!/bin/bash
set -euo pipefail

DOWNLOAD_BASE="${EINVOIFY_DOWNLOAD_BASE:-https://app.einvoify.de/downloads}"
CONFIG_DIR="$HOME/.config/einvoify"
CONFIG_FILE="$CONFIG_DIR/config.json"
BACKEND_DIR="/usr/lib/cups/backend"
CUPS_FILES_CONF="/etc/cups/cups-files.conf"
LOCAL_SERVER_BIN="/usr/local/lib/cups/einvoify-serverbin"
PPD_DIR="/Library/Printers/PPDs/Contents/Resources"
PPD_FILE="$PPD_DIR/EInvoify.ppd"
PRINTER_NAME="EInvoify"
TMP_DIR=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/einvoify-install.XXXXXX")
trap '/bin/rm -rf "$TMP_DIR"' EXIT

if [[ "$(/usr/bin/sw_vers -productVersion | /usr/bin/cut -d. -f1)" -lt 13 ]]; then
  echo "EInvoify printer requires macOS 13 or newer." >&2
  exit 1
fi
for tool in /usr/bin/curl /usr/bin/plutil /usr/sbin/lpadmin /usr/sbin/lpstat; do
  if [[ ! -x "$tool" ]]; then echo "Required macOS tool is missing: $tool" >&2; exit 1; fi
done

mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"
if [[ ! -f "$CONFIG_FILE" ]]; then
  umask 077
  cat > "$CONFIG_FILE" <<'JSON'
{
  "apiUrl": "https://app.einvoify.de",
  "deviceToken": "",
  "tenantId": ""
}
JSON
fi
chmod 600 "$CONFIG_FILE"

/usr/bin/curl --fail --silent --show-error "$DOWNLOAD_BASE/einvoify-backend" --output "$TMP_DIR/einvoify"
/usr/bin/curl --fail --silent --show-error "$DOWNLOAD_BASE/einvoify.ppd" --output "$TMP_DIR/einvoify.ppd"

sudo -v
if ! sudo /usr/bin/install -o root -g wheel -m 0700 "$TMP_DIR/einvoify" "$BACKEND_DIR/einvoify" 2>/dev/null; then
  # Recent macOS releases protect /usr. Use a private ServerBin tree while
  # linking Apple's existing filters and backends through unchanged.
  SERVER_BIN=$(/usr/bin/awk '/^[[:space:]]*ServerBin[[:space:]]+/ { print $2; exit }' "$CUPS_FILES_CONF" 2>/dev/null || true)
  if [[ -z "$SERVER_BIN" ]]; then
    if [[ -d /usr/libexec/cups/backend ]]; then SERVER_BIN=/usr/libexec/cups; else SERVER_BIN=/usr/lib/cups; fi
  fi
  if [[ ! -d "$SERVER_BIN/backend" ]]; then
    echo "Could not find the active CUPS backend directory under $SERVER_BIN." >&2
    exit 1
  fi
  sudo /bin/mkdir -p "$LOCAL_SERVER_BIN/backend"
  for entry in "$SERVER_BIN"/*; do
    [[ -e "$entry" ]] || continue
    name=$(/usr/bin/basename "$entry")
    if [[ "$name" == backend ]]; then
      for builtin in "$entry"/*; do
        [[ -e "$builtin" ]] || continue
        builtin_name=$(/usr/bin/basename "$builtin")
        [[ "$builtin_name" == einvoify ]] && continue
        if ! sudo /bin/ln -s "$builtin" "$LOCAL_SERVER_BIN/backend/$builtin_name" 2>/dev/null; then
          [[ -L "$LOCAL_SERVER_BIN/backend/$builtin_name" ]] || true
        fi
      done
    elif [[ ! -e "$LOCAL_SERVER_BIN/$name" ]]; then
      sudo /bin/ln -s "$entry" "$LOCAL_SERVER_BIN/$name"
    fi
  done
  sudo /usr/bin/install -o root -g wheel -m 0700 "$TMP_DIR/einvoify" "$LOCAL_SERVER_BIN/backend/einvoify"
  sudo /usr/bin/touch "$LOCAL_SERVER_BIN/.einvoify-managed"
  if [[ ! -e "$CUPS_FILES_CONF.einvoify-backup" ]]; then
    sudo /bin/cp -p "$CUPS_FILES_CONF" "$CUPS_FILES_CONF.einvoify-backup"
  fi
  /usr/bin/awk -v server_bin="$LOCAL_SERVER_BIN" '
    /^[[:space:]]*ServerBin[[:space:]]+/ { print "ServerBin " server_bin; found=1; next }
    { print }
    END { if (!found) print "ServerBin " server_bin }
  ' "$CUPS_FILES_CONF" > "$TMP_DIR/cups-files.conf"
  sudo /usr/bin/install -o root -g wheel -m 0644 "$TMP_DIR/cups-files.conf" "$CUPS_FILES_CONF"
  if ! sudo /bin/launchctl kickstart -k system/org.cups.cupsd 2>/dev/null; then
    sudo /bin/launchctl kickstart -k system/com.apple.cups.cupsd
  fi
  BACKEND_DIR="$LOCAL_SERVER_BIN/backend"
fi
sudo /usr/bin/install -o root -g wheel -m 0644 "$TMP_DIR/einvoify.ppd" "$PPD_FILE"
sudo /usr/sbin/lpadmin -p "$PRINTER_NAME" -E -v "einvoify://" -P "$PPD_FILE" -D "EInvoify – Rechnung einreichen"
/usr/sbin/lpstat -p "$PRINTER_NAME"

cat <<EOF

EInvoify printer installed.
Configuration: $CONFIG_FILE
Paste the Device-Token and Tenant-ID from EInvoify → Settings → Printer Tokens into the configuration file.
EOF
if [[ -t 1 ]]; then /usr/bin/open -a TextEdit "$CONFIG_FILE" || true; fi
