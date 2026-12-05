# EInvoify Druckdienste

## Windows

Der Windows-Dienst ist ein eigenständiges Go-Programm. Er benötigt weder Node.js noch npm und stellt unter `http://localhost:63100/printers/einvoify` einen lokalen IPP-Drucker bereit. Unterstützt werden Print-Job, Create-Job, Send-Document, Cancel-Job, Get-Printer-Attributes, Validate-Job und Get-Job-Attributes. PDF-Druckjobs werden lokal zwischengespeichert und an `POST /api/upload` übertragen. Temporäre Netzwerkfehler werden bis zu drei Mal wiederholt.

Voraussetzungen: Windows 10 oder 11, Administratorrechte zur Installation, ein Device-Token und die Tenant-ID aus **Rechnify → Einstellungen → Drucker-Tokens**.

### Installation

Lade `EInvoify-Printer-Setup.exe` aus dem GitHub-Release herunter und starte es. Gib Device-Token und Tenant-ID aus **Rechnify → Einstellungen → Drucker-Tokens** ein. Der Dialog prüft das Tokenformat und die erlaubten Zeichen der Tenant-ID. Anschließend legt der Installer die Konfiguration an, installiert und startet den Windows-Dienst automatisch und registriert den IPP-Drucker.

Die Konfiguration sieht so aus:

```json
{
  "apiUrl": "https://app.einvoify.de",
  "deviceToken": "einv_…",
  "tenantId": "…",
  "port": 63100
}
```

Das heruntergeladene Setup ist eine einzelne EXE mit dem eingebetteten Go-Dienst. Es benötigt keine separate Node.js-, Go- oder .NET-Installation. Das Dienst-Binary liegt im Installationsordner als `einvoify-printer.exe`; es unterstützt `--install --config <Pfad>` und `--uninstall`. Für eine stille Installation (`/S`) muss die gültige Konfiguration vorab angelegt sein.

Die lokale Warteschlange und Konfiguration liegen in `%APPDATA%\EInvoify`. Druckdateien werden nach erfolgreichem Upload oder nach dem letzten Fehlversuch entfernt; Status-Metadaten bleiben für IPP-Jobabfragen erhalten. Die Deinstallation entfernt Dienst und Drucker, lässt aber Konfiguration und Warteschlange bestehen.

### Windows-Build

Auf Windows mit Go 1.27.4 und NSIS:

```powershell
.\printer-service\windows\build.ps1 -Version 1.0.0
```

Das Skript baut ein statisch gelinktes amd64-Binary und den NSIS-Installer. Die GitHub-Action veröffentlicht den Installer bei einem Tag `printer-v*`. Für Authenticode-Signierung können die Repository-Secrets `WINDOWS_SIGNING_CERTIFICATE_BASE64` und `WINDOWS_SIGNING_CERTIFICATE_PASSWORD` gesetzt werden.

## macOS DMG-Installer

Lade `EInvoify-Printer-macOS.dmg` aus dem GitHub-Release herunter, öffne das Image und starte das enthaltene `EInvoify-Printer.pkg`. Der macOS-Installer fragt den Device-Token und die Tenant-ID ab und richtet den Drucker ohne Terminal ein. Er benötigt macOS 12.3 oder neuer, das mitgelieferte `/usr/bin/python3` sowie die integrierten CUPS-Werkzeuge; Homebrew oder manuell installierte Laufzeiten sind nicht nötig.

Das Paket installiert das Python-Backend, die PDF-PPD und registriert die `EInvoify`-Druckerwarteschlange. Es schreibt die Zugangsdaten mit Benutzerrechten nach `~/.config/einvoify/config.json`. Uploads werden höchstens drei Mal mit 1- und 5-Sekunden-Backoff wiederholt. Das Uninstall-Skript entfernt Drucker und Backend; die Konfiguration bleibt für eine spätere Neuinstallation erhalten.
