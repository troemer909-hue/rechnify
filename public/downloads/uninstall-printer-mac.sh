#!/bin/bash
set -euo pipefail

BACKEND_DIR="/usr/lib/cups/backend"
CUPS_FILES_CONF="/etc/cups/cups-files.conf"
LOCAL_SERVER_BIN="/usr/local/lib/cups/einvoify-serverbin"
LIB_DIR="/usr/local/lib/einvoify"
PPD_FILE="/Library/Printers/PPDs/Contents/Resources/EInvoify.ppd"

sudo -v
sudo /usr/sbin/lpadmin -x EInvoify 2>/dev/null || true
sudo /bin/rm -f "$BACKEND_DIR/einvoify" /usr/libexec/cups/backend/einvoify "$PPD_FILE" "$LOCAL_SERVER_BIN/backend/einvoify"
if [[ -f "$LOCAL_SERVER_BIN/.einvoify-managed" ]]; then
  if [[ -f "$CUPS_FILES_CONF.einvoify-backup" ]]; then
    sudo /bin/cp -p "$CUPS_FILES_CONF.einvoify-backup" "$CUPS_FILES_CONF"
    sudo /bin/rm -f "$CUPS_FILES_CONF.einvoify-backup"
  fi
  sudo /bin/rm -rf "$LOCAL_SERVER_BIN"
  sudo /bin/launchctl kickstart -k system/org.cups.cupsd 2>/dev/null || sudo /bin/launchctl kickstart -k system/com.apple.cups.cupsd
fi
sudo /bin/rm -rf "$LIB_DIR"
sudo /usr/sbin/pkgutil --forget de.einvoify.printer >/dev/null 2>&1 || true
echo "EInvoify printer removed. Configuration in ~/.config/einvoify was preserved."
