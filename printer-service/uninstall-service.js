"use strict";

const path = require("node:path");
const { Service } = require("node-windows");

const service = new Service({
  name: "EInvoify Printer Service",
  script: path.join(__dirname, "service.js"),
  execPath: process.execPath,
});
service.on("uninstall", () => console.info("EInvoify-Druckerdienst wurde entfernt."));
service.on("alreadyuninstalled", () => console.info("EInvoify-Druckerdienst war nicht installiert."));
service.on("error", (error) => { console.error("Dienst konnte nicht entfernt werden", error); process.exitCode = 1; });
service.uninstall();
