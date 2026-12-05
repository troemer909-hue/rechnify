# macOS CUPS backend and installer

`einvoify` is a Python 3 CUPS backend for macOS 12.3 and newer. It uses only Python's standard library and Apple-provided CUPS tools; no Go, Homebrew, downloaded runtime, or third-party Python packages are needed. `/usr/bin/python3` handles PDF validation, multipart upload to `POST /api/upload`, HTTPS bearer authentication, bounded retries, and CUPS discovery. Jobs over 25 MB and non-PDF documents are rejected.

## Install

Download and open `EInvoify-Printer-macOS.dmg`, then double-click `EInvoify-Printer.pkg`. The signed-in user receives a hidden token dialog and a Tenant-ID dialog. Both values are validated and saved atomically with owner-only permissions to `~/.config/einvoify/config.json`. The macOS Installer installs the backend and PPD, registers the `EInvoify` queue, and requires no Terminal interaction or manually installed software.

The API requires the tenant-bound Device-Token and its Tenant-ID for every upload. The current Tenant-ID is shown in **Rechnify → Einstellungen → Drucker-Tokens**. The CUPS backend resolves the print owner's home directory from the CUPS username and reads that user's configuration.

Transient network errors and HTTP 408, 429, and 5xx responses are retried up to three total attempts with 1-second and 5-second delays. Success and final failure trigger a macOS notification via `osascript`. CUPS discovery mode prints the `einvoify://` device URI. The backend returns exit code 0 on success and 1 on final failure.

## Build

On macOS 14 or newer:

```bash
./printer-service/macos/build-installer.sh 1.0.0
```

This produces `dist/EInvoify-Printer-macOS.dmg`, containing the flat `EInvoify-Printer.pkg`. GitHub Actions builds and publishes the DMG for tags matching `printer-v*`.

## Uninstall

Run `curl -fsSL https://app.einvoify.de/downloads/uninstall-printer-mac.sh | bash` in Terminal. The script removes the CUPS queue, backend, PPD, package receipt, and installed files. It leaves the user's configuration and spool metadata in place.
