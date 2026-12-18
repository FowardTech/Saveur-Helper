"use strict";
// One application on this computer. The Saveur server's engine decides what to do; this carries out each step in Chrome and reports what
// it sees. It is a port of the server's Playwright driver (services/browser_apply/playwright_driver.py), so a helper run behaves like a
// cloud run. It never reads or sends passwords or codes: when a person is needed, their Chrome window comes forward and they do it.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { launch } = require("./chrome");

const SNAP = fs.readFileSync(path.join(__dirname, "..", "scripts", "snapshot.js"), "utf8");
const COMBO = fs.readFileSync(path.join(__dirname, "..", "scripts", "combo_options.js"), "utf8");
const SCRIPTS_HASH = crypto.createHash("sha256").update(fs.readFileSync(path.join(__dirname, "..", "scripts", "snapshot.js")))
  .update(fs.readFileSync(path.join(__dirname, "..", "scripts", "combo_options.js"))).digest("hex").slice(0, 16);

const CAPTCHA_FRAMES = ["recaptcha", "hcaptcha", "turnstile", "arkoselabs", "funcaptcha", "geetest"];
const CAPTCHA_SELECTORS = ".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile']";
const ERRORS_JS = `() => {
  const out = [];
  const clean = (t) => (t || '').replace(/\\s+/g, ' ').trim();
  const shown = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
  document.querySelectorAll('[role=alert], [aria-live=assertive], .invalid-feedback, .field-error, [class*=error-message], [class*=errorMessage], [class*=error_message], [class*=validation-message]').forEach(e => {
    const t = clean(e.textContent);
    if (t && t.length < 160 && shown(e)) out.push(t);
  });
  document.querySelectorAll('[aria-invalid=true]').forEach(e => {
    if (!shown(e)) return;
    const l = (e.labels && e.labels[0] ? clean(e.labels[0].textContent) : '') || e.getAttribute('aria-label') || e.getAttribute('name') || 'a field';
    out.push(l + ' is not valid');
  });
  return Array.from(new Set(out)).slice(0, 5);
}`;
const OFFSCREEN = { left: -2400, top: -2400, width: 1280, height: 900, windowState: "normal" };
const ONSCREEN = { left: 80, top: 50, width: 1280, height: 900, windowState: "normal" };
const MIME = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", txt: "text/plain", rtf: "application/rtf" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = () => sleep(50 + Math.random() * 100);

// Is this captcha element a challenge the person must solve right now? (Same rule as the server's engine.challenge_blocks.)
function challengeBlocks(src, width, height, visible, top = 0) {
  const u = (src || "").toLowerCase();
  if (u.includes("size=invisible") || u.includes("badge=")) return false;
  if (!visible || top < -500 || width <= 40 || height <= 40) return false;
  return true;
}

class Session {
  constructor({ profileDir, fetchFile, postEvent, onAttention }) {
    this.profileDir = profileDir;
    this.fetchFile = fetchFile;           // (token) => Buffer
    this.postEvent = postEvent;           // (type) => Promise
    this.onAttention = onAttention || (() => {});
    this.chrome = null;
    this.page = null;
    this.frames = {};                     // field id -> Frame
    this.choices = {};                    // radio / checkbox group id -> { option label: element id }
    this.multi = new Set();
    this.buttons = {};                    // label -> [Frame, element id]
    this.opened = [];
    this.note = "";
    this.attentionOn = false;
  }

  // ------------------------------------------------------------ plumbing
  loc(fid) {
    const fr = this.frames[fid];
    if (!fr) throw new Error(`unknown field ${fid}`);
    return fr.locator(`[data-saveur-id="${fid}"]`).first();
  }

  async cdp() {
    const s = await this.page.context().newCDPSession(this.page);
    const { windowId } = await s.send("Browser.getWindowForTarget");
    return { s, windowId };
  }

  async moveWindow(bounds) {
    try {
      const { s, windowId } = await this.cdp();
      await s.send("Browser.setWindowBounds", { windowId, bounds });
      await s.detach();
    } catch { /* the window stays where it is */ }
  }

  // ------------------------------------------------------------ the commands
  async begin() {
    if (!this.chrome) {
      this.chrome = await launch(this.profileDir);
      const ctx = this.chrome.browser.contexts()[0];
      this.page = ctx.pages()[0] || (await ctx.newPage());
      ctx.on("page", (p) => this.opened.push(p));                  // an "Apply" link that opens the form in a new tab
      await this.wire(this.page);
    }
    return { scripts: SCRIPTS_HASH, version: require("../package.json").version };
  }

  async wire(page) {
    try { await page.exposeFunction("__saveurEvent", (type) => { void this.postEvent(type); }); } catch { /* already there */ }
    page.on("domcontentloaded", () => { if (this.attentionOn) void this.showBanner(); });
  }

  async open({ url }) {
    if (!/^https:\/\//i.test(url || "")) throw new Error("only secure pages are opened");
    try {
      await this.page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    } catch (e) {
      throw new Error("couldn't open the page: " + e.message);
    }
    return { url: this.page.url() };
  }

  async settle() {
    try { await this.page.waitForLoadState("networkidle", { timeout: 3500 }); } catch { /* pages with live traffic never go idle */ }
    await sleep(300);
  }

  async snapshot() {
    this.frames = {}; this.choices = {}; this.buttons = {}; this.multi = new Set();
    const fields = [], buttons = [], disabled = [];
    const frames = this.page.frames();
    for (let i = 0; i < frames.length; i++) {
      const fr = frames[i];
      let snap;
      try { snap = await fr.evaluate(SNAP, `f${i}_`); } catch { continue; }          // cross-origin / navigating frames are skipped
      for (const f of snap.fields) {
        this.frames[f.id] = fr;
        if (f.kind === "checkboxes") this.multi.add(f.id);
      }
      for (const [cid, m] of Object.entries(snap.choices || {})) {
        this.choices[cid] = m;
        for (const sid of Object.values(m)) this.frames[sid] = fr;
      }
      for (const b of snap.buttons) if (!this.buttons[b.label]) this.buttons[b.label] = [fr, b.id];
      disabled.push(...(snap.disabled || []));
      fields.push(...snap.fields);
      buttons.push(...snap.buttons.map((b) => b.label));
    }
    return { fields, buttons, disabled, url: this.page.url() };
  }

  async fill({ id, value }) {
    const loc = this.loc(id);
    const combo = (await loc.getAttribute("role")) === "combobox" || !!(await loc.getAttribute("aria-autocomplete"));
    if (combo) await this.pickFromCombobox(id, loc, value);
    else await loc.fill(value, { timeout: 8000 });
    await pause();
  }

  async type_text({ id, value }) {
    const loc = this.loc(id);
    await loc.click({ timeout: 3000 });
    await loc.fill("", { timeout: 3000 });
    await loc.pressSequentially(value, { delay: 25, timeout: 15000 });
    await loc.press("Tab");
    await pause();
  }

  async pickFromCombobox(id, loc, value) {
    const fr = this.frames[id];
    try { await this.page.keyboard.press("Escape"); } catch { /* nothing open */ }
    try { await loc.click({ timeout: 2500 }); } catch { await loc.click({ force: true, timeout: 3000 }); }
    try { await loc.fill(value, { timeout: 3000 }); } catch { await this.page.keyboard.type(value, { delay: 30 }); }
    try { await fr.locator("[role=option]").first().waitFor({ timeout: 2500 }); } catch { /* may list nothing */ }
    let opt = fr.getByRole("option", { name: value, exact: true });
    if (!(await opt.count())) opt = fr.locator("[role=option]").filter({ hasText: value });
    if (await opt.count()) {
      try { await opt.first().click({ timeout: 3000 }); } catch { await opt.first().click({ force: true, timeout: 3000 }); }
    } else {
      await loc.press("Enter");
    }
    try {
      if (await fr.locator("[role=option]:visible").count()) await this.page.keyboard.press("Escape");   // a "check all that apply" list stays open
    } catch { /* fine */ }
  }

  async combo_options({ id }) {
    const loc = this.loc(id);
    try {
      try { await this.page.keyboard.press("Escape"); } catch { /* nothing open */ }
      try { await loc.click({ timeout: 2000 }); } catch { await loc.click({ force: true, timeout: 2500 }); }
      try { await this.frames[id].locator("[role=option]").first().waitFor({ timeout: 1500 }); } catch { /* may list nothing */ }
      const texts = (await loc.evaluate(COMBO)) || [];
      return [...new Set(texts.map((t) => String(t).trim()).filter(Boolean))].slice(0, 60);
    } catch {
      return [];
    } finally {
      try { await this.page.keyboard.press("Escape"); } catch { /* fine */ }
    }
  }

  async choose({ id, option }) {
    if (this.choices[id]) {                                             // a radio group, or boxes that answer one question
      const wanted = this.multi.has(id) ? option.split(";").map((s) => s.trim()).filter(Boolean) : [option];
      for (const opt of wanted) {
        const sid = this.choices[id][opt];
        if (!sid) throw new Error(`no option ${opt}`);
        await this.check({ id: sid, on: true });
      }
    } else {
      const loc = this.loc(id);
      if ((await loc.evaluate((e) => e.tagName)) === "SELECT") await loc.selectOption({ label: option });
      else await this.fill({ id, value: option });
    }
    await pause();
  }

  async check({ id, on }) {
    const loc = this.loc(id);
    try {
      if (on) await loc.check({ timeout: 3000 }); else await loc.uncheck({ timeout: 3000 });
    } catch {
      // Many forms draw their own tick-box and hide the real one under a label: click what a person would click.
      if ((await loc.isChecked()) !== on) {
        let clicked = false;
        try {
          let lab = loc.locator("xpath=ancestor::label[1]");
          if (!(await lab.count())) {
            const domId = await loc.getAttribute("id");
            if (domId) lab = this.frames[id].locator(`label[for="${domId}"]`);
          }
          if (await lab.count()) { await lab.first().click({ timeout: 3000 }); clicked = true; }
        } catch { /* try the box itself */ }
        if (!clicked || (await loc.isChecked()) !== on) {
          if (on) await loc.check({ force: true, timeout: 3000 }); else await loc.uncheck({ force: true, timeout: 3000 });
        }
      }
    }
    await pause();
  }

  async upload({ id, file, name }) {
    const buffer = await this.fetchFile(file);
    const ext = (name.split(".").pop() || "").toLowerCase();
    await this.loc(id).setInputFiles({ name, mimeType: MIME[ext] || "application/octet-stream", buffer });
    await sleep(500);
  }

  async click({ label }) {
    let hit = this.buttons[label];
    if (!hit) { await this.snapshot(); hit = this.buttons[label]; }
    if (!hit) throw new Error(`no button ${label}`);
    const [fr, bid] = hit;
    await fr.locator(`[data-saveur-id="${bid}"]`).first().click({ timeout: 8000 });
    await pause();
    if (this.opened.length) {                                           // carry on in the tab the click opened
      const newest = this.opened[this.opened.length - 1];
      this.opened = [];
      try { await newest.waitForLoadState("domcontentloaded", { timeout: 30000 }); } catch { /* fine */ }
      this.page = newest;
      await this.wire(newest);
      this.frames = {}; this.choices = {}; this.buttons = {};
    }
  }

  async blockers() {
    const found = [];
    try {
      for (const fr of this.page.frames()) {
        if (fr === this.page.mainFrame() || !CAPTCHA_FRAMES.some((k) => (fr.url() || "").toLowerCase().includes(k))) continue;
        try {
          const el = await fr.frameElement();
          const box = await el.boundingBox();
          const vis = await el.isVisible();
          if (box && challengeBlocks(fr.url(), box.width, box.height, vis, box.y)) { found.push("captcha"); break; }
        } catch { /* gone */ }
      }
      if (!found.length) {
        for (const el of await this.page.locator(CAPTCHA_SELECTORS).all()) {
          try {
            const b = await el.boundingBox();
            const vis = await el.isVisible();
            const src = ((await el.getAttribute("src")) || "") + " " + ((await el.getAttribute("data-size")) === "invisible" ? "size=invisible" : "");
            if (b && challengeBlocks(src, b.width, b.height, vis, b.y) && b.width > 100) { found.push("captcha"); break; }
          } catch { /* gone */ }
        }
      }
    } catch { /* nothing readable */ }
    return found;
  }

  contentFrames() {
    const main = this.page.mainFrame();
    return this.page.frames().filter((fr) => {
      const u = (fr.url() || "").toLowerCase();
      return fr === main || !(u.startsWith("about:") || CAPTCHA_FRAMES.some((k) => u.includes(k)));
    });
  }

  async errors() {
    const found = [];
    for (const fr of this.contentFrames()) {
      try { found.push(...((await fr.evaluate(ERRORS_JS)) || [])); } catch { /* skip */ }
    }
    return [...new Set(found)].slice(0, 5);
  }

  async page_text() {
    const parts = [];
    for (const fr of this.contentFrames()) {
      try { parts.push(((await fr.innerText("body", { timeout: 3000 })) || "").slice(0, 4000)); } catch { /* skip */ }
    }
    return parts.filter(Boolean).join("\n").slice(0, 8000);
  }

  // ------------------------------------------------------------ the person's part
  async showBanner() {
    const note = this.note;
    const js = (text) => {
      const old = document.getElementById("__saveur_bar");
      if (old) old.remove();
      const bar = document.createElement("div");
      bar.id = "__saveur_bar";
      bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 16px;background:#1d4ed8;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.3)";
      const msg = document.createElement("span");
      msg.textContent = "Saveur: " + text;
      const btns = document.createElement("span");
      for (const [label, type] of [["I've finished", "human_done"], ["Cancel", "cancel"]]) {
        const b = document.createElement("button");
        b.textContent = label;
        b.style.cssText = "margin-left:8px;padding:6px 12px;border-radius:8px;border:0;font:600 13px system-ui;cursor:pointer;background:" + (type === "cancel" ? "transparent;color:#fff;outline:1px solid #fff" : "#fff;color:#1d4ed8");
        b.onclick = () => window.__saveurEvent && window.__saveurEvent(type);
        btns.appendChild(b);
      }
      bar.append(msg, btns);
      document.documentElement.appendChild(bar);
    };
    try { await this.page.evaluate(js, note); } catch { /* the page is changing: the next load puts it back */ }
  }

  async attention({ code, note }) {
    this.note = note || "Finish this step, then press I've finished.";
    this.attentionOn = true;
    await this.moveWindow(ONSCREEN);
    try { await this.page.bringToFront(); } catch { /* fine */ }
    await this.showBanner();
    this.onAttention(this.note, code);
  }

  async release() {
    this.attentionOn = false;
    try { await this.page.evaluate(() => { const b = document.getElementById("__saveur_bar"); if (b) b.remove(); }); } catch { /* fine */ }
    await this.moveWindow(OFFSCREEN);
  }

  async end() {
    this.attentionOn = false;
    const c = this.chrome;
    this.chrome = null; this.page = null; this.frames = {}; this.choices = {}; this.buttons = {};
    if (!c) return null;
    try { await c.browser.close(); } catch { /* already closed */ }
    try { c.child.kill(); } catch { /* already gone */ }
    return null;
  }
}

module.exports = { Session, SCRIPTS_HASH, challengeBlocks };
