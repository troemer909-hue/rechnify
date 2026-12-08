#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/../.." && pwd)
VERSION=${1:-1.0.0}
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$ ]]; then
  echo "Version must look like 1.2.3." >&2
  exit 1
fi
DIST_DIR="$ROOT_DIR/dist/macos"
PAYLOAD_ROOT="$DIST_DIR/payload"
DMG_ROOT="$DIST_DIR/dmg"
PKG_PATH="$DIST_DIR/EInvoify-Printer.pkg"
DMG_PATH="$ROOT_DIR/dist/EInvoify-Printer-macOS.dmg"

/bin/rm -rf "$DIST_DIR" "$DMG_PATH"
/bin/mkdir -p "$PAYLOAD_ROOT/usr/local/lib/einvoify" "$DMG_ROOT"
/usr/bin/install -m 0755 "$ROOT_DIR/printer-service/macos/einvoify" "$PAYLOAD_ROOT/usr/local/lib/einvoify/einvoify"
/usr/bin/install -m 0644 "$ROOT_DIR/printer-service/macos/einvoify.ppd" "$PAYLOAD_ROOT/usr/local/lib/einvoify/einvoify.ppd"

/usr/bin/pkgbuild \
  --root "$PAYLOAD_ROOT" \
  --scripts "$ROOT_DIR/printer-service/macos/scripts" \
  --identifier de.einvoify.printer \
  --version "$VERSION" \
  --install-location / \
  --ownership recommended \
  "$PKG_PATH"
/bin/cp "$PKG_PATH" "$DMG_ROOT/"
/usr/bin/hdiutil create -quiet -volname "EInvoify Printer" -srcfolder "$DMG_ROOT" \
  -ov -format UDZO "$DMG_PATH"
echo "Created $DMG_PATH"
