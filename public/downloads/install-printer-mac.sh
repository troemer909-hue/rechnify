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

MACOS_VERSION=$(/usr/bin/sw_vers -productVersion)
MACOS_MAJOR=${MACOS_VERSION%%.*}
MACOS_MINOR=${MACOS_VERSION#*.}
MACOS_MINOR=${MACOS_MINOR%%.*}
if (( MACOS_MAJOR < 12 || (MACOS_MAJOR == 12 && MACOS_MINOR < 3) )); then
  echo "EInvoify printer requires macOS 12.3 or newer (Apple Python 3)." >&2
  exit 1
fi
for tool in /usr/bin/python3 /usr/bin/curl /usr/sbin/lpadmin /usr/sbin/lpstat; do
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

# Ask for credentials on first install without exposing the token in shell history
# or command-line arguments. Keep existing valid credentials during upgrades.
/usr/bin/python3 - "$CONFIG_FILE" <<'PY'
import getpass
import json
import os
import re
import sys
import tempfile
from pathlib import Path

config_path = Path(sys.argv[1])
try:
    config = json.loads(config_path.read_text(encoding="utf-8"))
except (OSError, UnicodeError, json.JSONDecodeError):
    config = {}
if not isinstance(config, dict):
    config = {}
token_pattern = re.compile(r"^einv_[a-fA-F0-9]{64}$")
tenant_pattern = re.compile(r"^[a-zA-Z0-9_-]{1,128}$")
if token_pattern.fullmatch(str(config.get("deviceToken", ""))) and tenant_pattern.fullmatch(str(config.get("tenantId", ""))):
    print("Vorhandener EInvoify-Token und Mandant werden beibehalten.")
else:
    print("Bitte gib den Device-Token und die Tenant-ID aus den Drucker-Einstellungen ein.")
    config["deviceToken"] = getpass.getpass("Device-Token (Eingabe verborgen): ").strip()
    if not token_pattern.fullmatch(config["deviceToken"]):
        raise SystemExit("Ungültiger Device-Token. Erwartet wird ein einv_-Token mit 64 Hex-Zeichen.")
    with open("/dev/tty", "r+", encoding="utf-8") as terminal:
        terminal.write("Tenant-ID: ")
        terminal.flush()
        config["tenantId"] = terminal.readline().strip()
    if not tenant_pattern.fullmatch(config["tenantId"]):
        raise SystemExit("Ungültige Tenant-ID.")
config["apiUrl"] = config.get("apiUrl") or "https://app.einvoify.de"
if not isinstance(config["apiUrl"], str) or not config["apiUrl"].startswith("https://"):
    raise SystemExit("Die API-URL muss mit https:// beginnen.")
config_dir = config_path.parent
fd, temporary_path = tempfile.mkstemp(prefix=".config-", dir=config_dir)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        json.dump(config, output, indent=2)
        output.write("\n")
    os.chmod(temporary_path, 0o600)
    os.replace(temporary_path, config_path)
finally:
    if os.path.exists(temporary_path):
        os.unlink(temporary_path)
PY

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
EOF
