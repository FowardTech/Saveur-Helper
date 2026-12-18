"use strict";
const fs = require("fs");
const path = require("path");
// (electron is loaded when needed, so the pure parts of the helper can be tested without it)
const electron = () => require("electron");

// Where the helper talks to. SAVEUR_API overrides it (for testing against a local server).
const API_BASE = process.env.SAVEUR_API || "https://api.saveurnow.com";

function file() {
  return path.join(electron().app.getPath("userData"), "helper.json");
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8"));
    const { safeStorage } = electron();
    if (raw.token_enc && safeStorage.isEncryptionAvailable()) {
      raw.token = safeStorage.decryptString(Buffer.from(raw.token_enc, "base64"));
    }
    return raw;
  } catch {
    return {};
  }
}

function save(data) {
  const out = { ...data };
  const { safeStorage } = electron();
  if (out.token && safeStorage.isEncryptionAvailable()) {
    out.token_enc = safeStorage.encryptString(out.token).toString("base64");   // the device token is kept encrypted by the operating system
    delete out.token;
  }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(out), { mode: 0o600 });
}

function clear() {
  try { fs.unlinkSync(file()); } catch { /* nothing to remove */ }
}

module.exports = { API_BASE, load, save, clear };
