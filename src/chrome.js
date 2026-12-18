"use strict";
// Finds the person's own Chrome (or Edge, which every Windows PC has) and starts it with a private Saveur profile, then connects to it.
// It is their real, installed browser: real version, real fingerprint, their own connection. Their everyday profile is never touched; the
// Saveur profile is kept between runs so a site they sign in to once stays signed in.
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { chromium } = require("playwright-core");

function candidates() {
  const env = process.env;
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  if (process.platform === "win32") {
    const roots = [env["ProgramFiles"], env["ProgramFiles(x86)"], env["LocalAppData"]].filter(Boolean);
    return [
      ...roots.map((r) => path.join(r, "Google", "Chrome", "Application", "chrome.exe")),
      ...roots.map((r) => path.join(r, "Microsoft", "Edge", "Application", "msedge.exe")),
    ];
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
}

function findChrome() {
  return candidates().find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    srv.on("error", reject);
  });
}

async function waitForDebugger(port, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Chrome didn't start");
}

// Starts Chrome off-screen (the person doesn't watch the form being filled; the window comes forward only when they're needed).
async function launch(profileDir) {
  const exe = findChrome();
  if (!exe) {
    const e = new Error("Saveur Helper needs Google Chrome (or Microsoft Edge). Install Chrome, then try again.");
    e.code = "NO_CHROME";
    throw e;
  }
  const port = await freePort();
  const args = [
    `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profileDir}`,
    "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "--window-position=-2400,-2400",
    // An off-screen window must still draw and run timers normally, or pages stop reacting.
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
    "about:blank",
  ];
  const child = spawn(exe, args, { stdio: "ignore" });
  child.on("error", () => {});
  await waitForDebugger(port);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return { browser, child, port };
}

module.exports = { launch, findChrome };
