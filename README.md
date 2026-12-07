# Rechnify

**PDF hochladen, ZUGFeRD-Rechnung erhalten.**

Rechnify (Arbeitstitel: Rechnungsbrücke) ist ein Web-Tool, das eigene PDF-Rechnungen in validierte ZUGFeRD-E-Rechnungen überführt. Es richtet sich an Unternehmen und Vereine, deren bisheriges Rechnungsprogramm nur PDF-Ausgabe unterstützt.

## Produktkonzept

→ [docs/konzept.md](docs/konzept.md)

## Kernfunktionen

- PDF/DOCX hochladen, Rechnungsdaten automatisch erkennen (inkl. OCR für Scans)
- Erkannte Daten in einer Prüfmaske kontrollieren und korrigieren
- ZUGFeRD-Datei (EN 16931) mit eingebettetem XML erstellen und validieren
- Berichtigungsworkflow für bereits versandte Rechnungen
- Mehrmandantenfähig mit Rollen und Freigabe

## Tarife

| Tarif | Preis |
| --- | --- |
| Free | 3 Rechnungen/Monat kostenlos |
| Einzelrechnung | 1,49 € je Rechnung |
| Monatspauschale | 14,90 € / Monat (bis zu 100 Rechnungen) |

## Status

Konzeptphase – MVP in Entwicklung.

## Betrieb mit ZUGFeRD-Validierung

Das mitgelieferte Dockerfile installiert Java 21, LibreOffice Writer und Mustang CLI 2.26.0. Damit werden DOCX-Quelldateien in PDF umgewandelt, CII eingebettet und XML sowie PDF/A-3 im selben Worker validiert.

```sh
docker build -t rechnify .
docker run --env-file .env -p 3000:3000 rechnify
```

Für einen Betrieb außerhalb von Docker müssen Java 21, LibreOffice Writer und Mustang CLI 2.26.0 installiert sein. Setze `JAVA_BINARY`, `LIBREOFFICE_BINARY` und `MUSTANG_CLI_JAR` auf die entsprechenden ausführbaren Dateien und das Mustang-JAR.


## Hintergrundprozesse und Abrechnung

Für die Verarbeitung und den täglichen Löschlauf muss zusätzlich zum Webprozess ein Worker mit denselben Umgebungsvariablen laufen:

```sh
docker run --env-file .env rechnify pnpm worker
```

Das Billing wird über Bizzify abgewickelt. Hinterlege `BIZZIFY_BASE_URL`, `BIZZIFY_APP_KEY` und `BIZZIFY_INBOUND_SECRET` in der Laufzeitumgebung und konfiguriere im Bizzify-Katalog die Artikel `RN-INVOICE-SINGLE`, `RN-PACK-20`, `RN-PACK-50` sowie den Tarif `rechnify-monatspauschale`. Bizzify-Webhooks müssen auf `/api/webhooks/bizzify` mit dem `X-Bizzify-Signature`-Header zeigen. Nach dem Schema-Update ist `pnpm db:push` auszuführen.


## Windows-IPP-Druckdienst

Der optionale lokale Windows-Druckdienst liegt unter [`printer-service/`](printer-service/README.md). Er registriert einen IPP-Drucker auf `localhost:63100`, authentifiziert Uploads mit einem Device-Token und legt Jobs bei vorübergehenden Netzwerkfehlern in eine lokale Retry-Warteschlange.
