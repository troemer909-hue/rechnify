"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Service } = require("node-windows");

const appData = process.env.APPDATA;
if (!appData) {
  console.error("APPDATA ist nicht gesetzt. Führe die Installation unter dem Windows-Benutzerkonto aus, das den Dienst nutzen soll.");
  process.exit(1);
}
const configPath = path.join(appData, "EInvoify", "config.json");
if (!fs.existsSync(configPath)) {
  console.error(`Konfiguration fehlt: ${configPath}. Führe zuerst scripts\\configure.ps1 aus.`);
  process.exit(1);
}

const service = new Service({
  name: "EInvoify Local IPP Printer",
  description: "Empfängt lokale IPP-Druckjobs und reicht Rechnungen bei EInvoify ein.",
  script: path.join(__dirname, "service.js"),
  env: [
    { name: "APPDATA", value: appData },
    { name: "EINVOIFY_CONFIG_PATH", value: configPath },
  ],
});

service.on("install", () => {
  console.info("EInvoify-Druckerdienst wurde installiert und wird gestartet.");
  service.start();
});
service.on("alreadyinstalled", () => console.info("EInvoify-Druckerdienst ist bereits installiert."));
service.on("error", (error) => { console.error("Dienstinstallation fehlgeschlagen", error); process.exitCode = 1; });
service.install();
