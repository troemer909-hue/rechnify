# EInvoify Druckdienste

## Windows

Der Windows-Dienst ist ein eigenständiges Go-Programm. Er benötigt weder Node.js noch npm und stellt unter `http://localhost:63100/printers/einvoify` einen lokalen IPP-Drucker bereit. Unterstützt werden Print-Job, Create-Job, Send-Document, Cancel-Job, Get-Printer-Attributes, Validate-Job und Get-Job-Attributes. PDF-Druckjobs werden lokal zwischengespeichert und an `POST /api/upload` übertragen. Temporäre Netzwerkfehler werden bis zu drei Mal wiederholt.

Voraussetzungen: Windows 10 oder 11, Administratorrechte zur Installation, ein Device-Token und die Tenant-ID aus **Rechnify → Einstellungen → Drucker-Tokens**.

### Installation

Lade `EInvoify-Printer-Setup.exe` aus dem GitHub-Release herunter und starte es. Der Installer öffnet `%APPDATA%\EInvoify\config.json`; trage dort API-URL, Device-Token und Tenant-ID ein und speichere die Datei. Danach installiert der Installer den automatisch startenden Windows-Dienst und registriert den IPP-Drucker.

Die Konfiguration sieht so aus:

```json
{
  "apiUrl": "https://app.einvoify.de",
  "deviceToken": "einv_…",
  "tenantId": "…",
  "port": 63100
}
```

Das Binary liegt im Installationsordner als `einvoify-printer.exe`. Es unterstützt außerdem `--install --config <Pfad>` und `--uninstall`; ohne Optionen läuft es im Vordergrund. Für eine stille Installation (`/S`) muss die gültige Konfiguration vorab angelegt sein.

Die lokale Warteschlange und Konfiguration liegen in `%APPDATA%\EInvoify`. Druckdateien werden nach erfolgreichem Upload oder nach dem letzten Fehlversuch entfernt; Status-Metadaten bleiben für IPP-Jobabfragen erhalten. Die Deinstallation entfernt Dienst und Drucker, lässt aber Konfiguration und Warteschlange bestehen.

### Windows-Build

Auf Windows mit Go 1.27.4 und NSIS:

```powershell
.\printer-service\windows\build.ps1 -Version 1.0.0
```

Das Skript baut ein statisch gelinktes amd64-Binary und den NSIS-Installer. Die GitHub-Action veröffentlicht den Installer bei einem Tag `printer-v*`. Für Authenticode-Signierung können die Repository-Secrets `WINDOWS_SIGNING_CERTIFICATE_BASE64` und `WINDOWS_SIGNING_CERTIFICATE_PASSWORD` gesetzt werden.

## macOS CUPS-Backend

Für macOS 12.3+ installierst du das Python-3-CUPS-Backend im Terminal mit:

```bash
curl -fsSL https://app.einvoify.de/downloads/install-printer-mac.sh | bash
```

Der Installer fragt Device-Token und Tenant-ID bei der ersten Einrichtung ab und schreibt sie geschützt nach `~/.config/einvoify/config.json`; bei Updates bleiben vorhandene gültige Daten erhalten. Das Backend nutzt nur `/usr/bin/python3` und dessen Standardbibliothek, ohne Go, Homebrew oder zusätzliche Laufzeiten. Es wiederholt vorübergehende Upload-Fehler höchstens drei Mal mit 1- und 5-Sekunden-Backoff. Zur Deinstallation führe `curl -fsSL https://app.einvoify.de/downloads/uninstall-printer-mac.sh | bash` aus; Konfiguration und Druckwarteschlange bleiben erhalten.
