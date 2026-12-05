# macOS CUPS backend

`einvoify` is a Python 3 CUPS backend for macOS 12.3 and newer. It uses only Python's standard library and Apple-provided CUPS tools; it needs no Go, Homebrew, downloaded runtime, or third-party Python packages. `/usr/bin/python3` handles PDF validation, multipart upload to `POST /api/upload`, HTTPS bearer authentication, bounded retries, and CUPS discovery. Jobs over 25 MB and non-PDF documents are rejected.

The backend resolves the print owner's home directory from the CUPS username and reads `~/.config/einvoify/config.json`. The installer asks for a Device-Token and Tenant-ID on first setup, stores them with owner-only permissions, and preserves valid credentials during upgrades. Tokens do not appear in command-line arguments or logs.

Transient network errors and HTTP 408, 429, and 5xx responses are retried up to three total attempts with 1-second and 5-second delays. Success and final failure trigger a macOS notification via `osascript`. CUPS discovery mode prints the `einvoify://` device URI. The backend returns exit code 0 on success and 1 on final failure.

The included PPD makes the queue PDF-capable. `public/downloads/install-printer-mac.sh` installs the Python backend, PPD, and printer queue. On macOS versions where System Integrity Protection blocks writes to `/usr/lib/cups/backend`, the installer creates a separate CUPS `ServerBin` under `/usr/local`, links Apple's existing CUPS tools, and restores the original CUPS config during uninstall.
