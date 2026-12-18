"use strict";
const { API_BASE } = require("./config");

class Unauthorized extends Error {}
class UpdateRequired extends Error {}

async function request(path, { token, method = "POST", body, signal, raw } = {}) {
  const res = await fetch(API_BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (res.status === 401) throw new Unauthorized("not connected");
  if (res.status === 426) throw new UpdateRequired("update required");
  if (res.status === 204) return null;
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `request failed (${res.status})`);
  return data;
}

module.exports = {
  Unauthorized,
  UpdateRequired,
  claim: (code, info) => request("/api/v1/helper/claim", { body: { code, ...info } }),
  next: (token, version, signal) => request("/api/v1/helper/next", { token, body: { version }, signal }),
  result: (token, id, ok, data, error) => request("/api/v1/helper/result", { token, body: { id, ok, data, error } }),
  event: (token, type) => request("/api/v1/helper/event", { token, body: { type } }),
  async file(token, fileToken) {
    const res = await request(`/api/v1/helper/files/${encodeURIComponent(fileToken)}`, { token, method: "GET", raw: true });
    if (!res.ok) throw new Error("the file is no longer available");
    return Buffer.from(await res.arrayBuffer());
  },
};
