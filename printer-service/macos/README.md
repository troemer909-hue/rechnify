# macOS CUPS backend

`einvoify` is a CUPS network backend for macOS 13+. It accepts PDF jobs, uploads them to `POST /api/upload` as a tenant-scoped multipart form, and authenticates with the bearer Device-Token. It supports the CUPS discovery call and returns retryable status for network and temporary server failures. The upload is limited to 25 MB.

The job user's configuration is read from `~/.config/einvoify/config.json`; this resolves to the print job owner's home directory even when CUPS runs the backend as root. The installer in `../macos` provisions the configuration directory for the current user. Required fields are `apiUrl`, `deviceToken`, and `tenantId`.

CUPS submits PDF to the backend using the included PDF-capable queue description. A PDF-capable driver is required; the backend rejects other formats instead of uploading them as PDFs.
