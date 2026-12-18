"use strict";
// Asks Saveur for the next step (a long poll: the answer arrives the moment there is one), carries it out in Chrome and reports back.
const client = require("./client");
const { Session } = require("./session");

// The only things Saveur can ask this computer to do. Anything else is refused.
const OPS = ["begin", "open", "snapshot", "fill", "type_text", "choose", "check", "upload", "click", "blockers", "errors", "page_text",
  "settle", "combo_options", "attention", "release", "end"];
const IDLE_END_MS = 15 * 60 * 1000;      // a job Saveur stopped talking about: close its Chrome

class Poller {
  constructor({ getToken, version, profileDir, onUnauthorized, onState, onAttention }) {
    Object.assign(this, { getToken, version, profileDir, onUnauthorized, onState, onAttention });
    this.running = false;
    this.session = null;
    this.idleTimer = null;
    this.abort = null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.onState("waiting");
    void this.loop();
  }

  async stop() {
    this.running = false;
    if (this.abort) this.abort.abort();
    await this.endSession();
  }

  async endSession() {
    clearTimeout(this.idleTimer);
    const s = this.session;
    this.session = null;
    if (s) { try { await s.end(); } catch { /* closing */ } }
  }

  newSession() {
    const token = this.getToken();
    return new Session({
      profileDir: this.profileDir,
      fetchFile: (t) => client.file(this.getToken(), t),
      postEvent: (type) => client.event(token, type).catch(() => {}),
      onAttention: (note, code) => { this.onState("attention"); this.onAttention(note, code); },
    });
  }

  async loop() {
    while (this.running) {
      const token = this.getToken();
      if (!token) break;
      try {
        this.abort = new AbortController();
        const cmd = await client.next(token, this.version, this.abort.signal);
        if (cmd) await this.handle(token, cmd);
      } catch (e) {
        if (!this.running) break;
        if (e instanceof client.Unauthorized) {
          this.running = false;
          await this.endSession();
          this.onUnauthorized();
          break;
        }
        if (e instanceof client.UpdateRequired) {
          this.onState("update");
          await new Promise((r) => setTimeout(r, 60000));       // too old for Saveur: wait for the person to update
          continue;
        }
        await new Promise((r) => setTimeout(r, 3000));         // no connection: try again shortly
      }
    }
  }

  async handle(token, cmd) {
    const { id, op, args } = cmd;
    let ok = true, data = null, error = "";
    try {
      if (!OPS.includes(op)) throw new Error("unknown command");
      if (op === "begin") {
        await this.endSession();
        this.session = this.newSession();
        this.onState("working");
      } else if (!this.session) {
        throw new Error("no application in progress on this computer");
      }
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => { void this.endSession(); this.onState("waiting"); }, IDLE_END_MS);
      data = await this.session[op](args || {});
      if (op === "end") { this.session = null; clearTimeout(this.idleTimer); this.onState("waiting"); }
      if (op === "release" && this.session) this.onState("working");
    } catch (e) {
      ok = false;
      error = String((e && e.message) || e).slice(0, 300);
      if (e && e.code === "NO_CHROME") this.onState("no_chrome");
    }
    await client.result(token, id, ok, data === undefined ? null : data, error).catch(() => {});
  }
}

module.exports = { Poller, OPS };
