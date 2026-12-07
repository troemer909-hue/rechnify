# macOS CUPS backend

`einvoify` is a Bash CUPS backend for macOS 13+. It accepts PDF jobs, builds a tenant-scoped multipart upload for `POST /api/upload`, authenticates with the bearer Device-Token, and confirms success from the returned invoice ID. It uses Apple-provided `curl`, `plutil`, and `osascript`; no Python runtime is needed. Jobs over 25 MB and non-PDF documents are rejected.

The job user's config is read from `~/.config/einvoify/config.json`; the backend resolves the print owner home directory even when CUPS runs it as root. The config must contain `apiUrl`, `deviceToken`, and `tenantId`. The backend keeps the token out of the `curl` process arguments.

The included PPD makes the queue PDF-capable. `public/downloads/install-printer-mac.sh` downloads and installs the backend, PPD, and printer queue. On macOS versions where System Integrity Protection blocks writes to `/usr/lib/cups/backend`, the installer creates a separate CUPS `ServerBin` under `/usr/local`, links Apple's existing CUPS tools, and restores the original CUPS config during uninstall.
