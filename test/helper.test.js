"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const backend = path.join(__dirname, "..", "..", "Saveur-Backend", "app");

test("the helper answers exactly the commands the server can send", () => {
  const py = fs.readFileSync(path.join(backend, "services", "helper_service.py"), "utf8");
  const block = py.match(/OPS = \{([\s\S]*?)\}/)[1];
  const server = [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
  const { OPS } = require("../src/poller");
  assert.deepStrictEqual([...OPS].sort(), server);
});

test("every command has a handler on the session", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "session.js"), "utf8");
  const { OPS } = require("../src/poller");
  for (const op of OPS) assert.match(src, new RegExp(`async ${op}\\(`), op);
});

test("the page-reading scripts are the server's own", () => {
  for (const f of ["snapshot.js", "combo_options.js"]) {
    const mine = path.join(__dirname, "..", "scripts", f);
    const theirs = path.join(backend, "services", "browser_apply", f);
    if (fs.existsSync(theirs)) assert.strictEqual(fs.readFileSync(mine, "utf8"), fs.readFileSync(theirs, "utf8"), f + " is out of date: run npm run sync-scripts");
  }
});

test("captcha rule matches the server: only a visible, usably large widget blocks", () => {
  const { challengeBlocks } = require("../src/session");
  assert.strictEqual(challengeBlocks("https://www.google.com/recaptcha/api2/bframe", 400, 500, true, 100), true);
  assert.strictEqual(challengeBlocks("x size=invisible", 400, 500, true), false);
  assert.strictEqual(challengeBlocks("x", 400, 500, false), false);
  assert.strictEqual(challengeBlocks("x", 30, 500, true), false);
  assert.strictEqual(challengeBlocks("x", 400, 500, true, -900), false);
});

test("the poller refuses unknown commands, needs begin first, and reports every answer", async () => {
  const sent = [];
  const clientPath = require.resolve("../src/client");
  require.cache[clientPath] = { id: clientPath, filename: clientPath, loaded: true, exports: {
    Unauthorized: class extends Error {}, UpdateRequired: class extends Error {}, next: async () => null, event: async () => null, file: async () => Buffer.from("x"),
    result: async (_t, id, ok, data, error) => { sent.push({ id, ok, data, error }); },
  } };
  delete require.cache[require.resolve("../src/poller")];        // (loaded by an earlier test with the real client)
  const { Poller } = require("../src/poller");
  const p = new Poller({ getToken: () => "hlp_x", version: "1.0.0", profileDir: "/tmp/x", onState() {}, onUnauthorized() {}, onAttention() {} });
  await p.handle("hlp_x", { id: "a", op: "eval", args: { js: "alert(1)" } });
  await p.handle("hlp_x", { id: "b", op: "snapshot", args: {} });
  p.newSession = () => ({ snapshot: async () => ({ fields: [] }), end: async () => null, begin: async () => ({ scripts: "s" }) });
  await p.handle("hlp_x", { id: "c", op: "begin", args: {} });
  await p.handle("hlp_x", { id: "d", op: "snapshot", args: {} });
  await p.handle("hlp_x", { id: "e", op: "end", args: {} });
  assert.deepStrictEqual(sent.map((s) => [s.id, s.ok]), [["a", false], ["b", false], ["c", true], ["d", true], ["e", true]]);
  assert.match(sent[0].error, /unknown command/);
  assert.strictEqual(p.session, null);
  clearTimeout(p.idleTimer);
});
