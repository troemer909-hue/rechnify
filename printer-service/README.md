# EInvoify Windows IPP-Druckdienst

Der Dienst stellt unter `http://localhost:63100/printers/einvoify` einen lokalen IPP-Drucker bereit. Er nimmt PDF-Druckjobs entgegen, speichert sie lokal bis zum Upload und sendet sie an `POST /api/upload` mit dem tenantgebundenen Device-Token. Temporäre Netzwerkfehler werden höchstens dreimal wiederholt. Nach erfolgreicher Übermittlung oder endgültigem Fehler wird eine Windows-Benachrichtigung angezeigt.

## Voraussetzungen

- Windows 10 oder 11 mit Microsoft IPP Class Driver
- Node.js 20 oder neuer
- PowerShell als Administrator für die Drucker- und Dienstinstallation
- ein Device-Token und die Tenant-ID aus **Rechnify → Einstellungen → Drucker-Tokens**

## Installation

1. Kopiere `printer-service` auf den Windows-PC und öffne PowerShell im Ordner.
2. Führe `npm install` aus.
3. Als normaler Windows-Benutzer `scripts\configure.ps1` starten. Trage in `%APPDATA%\EInvoify\config.json` API-URL, Device-Token und Tenant-ID ein. Der Token wird für den Windows-Dienst an genau diesen APPDATA-Pfad gebunden.
4. Installiere den Dienst in einer PowerShell **als Administrator** mit `npm run service:install`. Der Windows-Dienst startet automatisch und verwendet die Konfiguration des Benutzers, der die Installation ausführt.
5. Registriere den Drucker in einer PowerShell **als Administrator** mit `scripts\install-printer.ps1`.

Die Konfiguration sieht so aus:

```json
{
  "apiUrl": "https://app.einvoify.de",
  "deviceToken": "einv_…",
  "tenantId": "…",
  "port": 63100,
}
```

Der Drucker meldet `application/pdf` als unterstütztes Format. Der Dienst akzeptiert maximal 25 MB je Druckjob.

## Deinstallation

In einer PowerShell als Administrator:

```powershell
scripts\uninstall-printer.ps1
npm run service:uninstall
```

Die lokale Warteschlange liegt in `%APPDATA%\EInvoify\spool`. Druckdateien werden nach erfolgreichem Upload oder nach dem letzten Fehlversuch entfernt; Status-Metadaten bleiben für IPP-Jobabfragen erhalten.

## Protokoll und Sicherheit

Der HTTP-Listener ist ausschließlich an `127.0.0.1` gebunden. Der Dienst überträgt den Device-Token nur im HTTPS-Authorization-Header an Rechnify. Er speichert den Token lokal in der Benutzerkonfiguration; widerrufe ihn in den Rechnify-Einstellungen, wenn der PC nicht mehr verwendet wird. Gerätetokens sind an den Mandanten gebunden und werden nicht an Benutzer-Sitzungen gekoppelt.

## Windows Installer

Der NSIS-Installer wird durch das Windows-Buildskript und den GitHub-Release-Workflow erstellt. Er bündelt Node.js, registriert `EInvoify Printer Service` als `LocalService`, richtet den lokalen IPP-Drucker ein und öffnet anschließend die Konfiguration. Konfiguration und lokale Warteschlange bleiben bei der Deinstallation erhalten. NSIS unterstützt die stille Installation mit `/S`, sofern die Konfiguration bereits mit einem gültigen Token und einer Tenant-ID vorbereitet wurde.

Für einen signierten Installer muss das Release mit einem Code-Signing-Zertifikat gebaut werden. Ohne Zertifikat kann Windows SmartScreen den üblichen Warnhinweis anzeigen.

Ein versionierter Tag `printer-v*` startet den Windows-Build und veröffentlicht das Setup als GitHub-Release-Asset. Für Authenticode-Signierung müssen die Repository-Secrets `WINDOWS_SIGNING_CERTIFICATE_BASE64` und `WINDOWS_SIGNING_CERTIFICATE_PASSWORD` gesetzt sein; ohne diese Secrets wird das Setup unsigniert veröffentlicht.

## macOS CUPS-Backend

Für macOS 13+ installierst du das CUPS-Backend im Terminal mit:

```bash
curl -fsSL https://app.einvoify.de/downloads/install-printer-mac.sh | bash
```

Der Installer registriert den PDF-Drucker und öffnet anschließend `~/.config/einvoify/config.json`. Trage Device-Token und Tenant-ID aus den Drucker-Einstellungen ein. Zur Deinstallation führe `curl -fsSL https://app.einvoify.de/downloads/uninstall-printer-mac.sh | bash` aus; Konfiguration und Druckwarteschlange bleiben erhalten.
