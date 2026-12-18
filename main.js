"use strict";
// Saveur Helper: a small tray app. Connect it once with a code from Saveur; after that it waits quietly, and when Smart Apply is set to
// "My computer" it carries out applications in your own Chrome (see src/session.js).
const path = require("path");
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, shell } = require("electron");
const config = require("./src/config");
const client = require("./src/client");
const { Poller } = require("./src/poller");

if (!app.requestSingleInstanceLock()) app.quit();

let tray = null, pairWin = null, poller = null, state = "off";
const LABELS = {
  off: "Not connected", waiting: "Connected. Waiting for applications", working: "Working on an application…",
  attention: "Waiting for you in Chrome", update: "Please update Saveur Helper", no_chrome: "Google Chrome isn't installed",
};

function icon() {
  const img = nativeImage.createFromPath(path.join(__dirname, "build", "icon.png"));
  return process.platform === "darwin" ? img.resize({ width: 18, height: 18 }) : img.resize({ width: 20, height: 20 });
}

function setState(s) { state = s; buildMenu(); }

function buildMenu() {
  if (!tray) return;
  const connected = !!config.load().token;
  tray.setToolTip("Saveur Helper: " + LABELS[state]);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: LABELS[state], enabled: false },
    { type: "separator" },
    ...(connected
      ? [{ label: "Disconnect this computer", click: disconnect }]
      : [{ label: "Connect to Saveur…", click: showPair }]),
    { label: "Open Saveur", click: () => shell.openExternal("https://app.saveurnow.com/smartapply") },
    { label: "Start when I sign in", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin,
      click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }) },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]));
}

function showPair() {
  if (pairWin) { pairWin.focus(); return; }
  pairWin = new BrowserWindow({
    width: 420, height: 320, resizable: false, title: "Connect Saveur Helper", show: true,
    webPreferences: { preload: path.join(__dirname, "renderer", "preload.js"), contextIsolation: true, sandbox: true },
  });
  pairWin.setMenuBarVisibility(false);
  pairWin.loadFile(path.join(__dirname, "renderer", "pair.html"));
  pairWin.on("closed", () => { pairWin = null; });
}

function startPolling() {
  if (poller) return;
  poller = new Poller({
    getToken: () => config.load().token || "",
    version: app.getVersion(),
    profileDir: path.join(app.getPath("userData"), "chrome-profile"),
    onState: setState,
    onUnauthorized: () => { poller = null; config.clear(); setState("off"); showPair(); },
    onAttention: (note) => { if (Notification.isSupported()) new Notification({ title: "Saveur needs you", body: note }).show(); },
  });
  poller.start();
}

async function disconnect() {
  if (poller) { await poller.stop(); poller = null; }
  config.clear();
  setState("off");
}

ipcMain.handle("pair", async (_e, code) => {
  try {
    const got = await client.claim(String(code || ""), { name: require("os").hostname(), platform: process.platform, version: app.getVersion() });
    config.save({ token: got.token, device_id: got.device_id });
    startPolling();
    if (pairWin) pairWin.close();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

app.whenReady().then(() => {
  if (process.platform === "darwin" && app.dock) app.dock.hide();
  tray = new Tray(icon());
  if (config.load().token) startPolling(); else showPair();
  buildMenu();
});

app.on("window-all-closed", (e) => e.preventDefault());           // stay in the tray when the connect window closes
app.on("second-instance", () => { if (!config.load().token) showPair(); });
app.on("before-quit", () => { if (poller) void poller.stop(); });
