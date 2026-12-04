import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLicensing, CH } from "../dist/main.js";

const KEY = "AAAAA-BBBBB-CCCCC-DDDDD-EEEEE";

function fakeApi({ floating = false } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubHex = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex");
  const kid = createHash("sha256").update(Buffer.from(pubHex, "hex")).digest("hex").slice(0, 16);
  const api = { pubHex, released: 0, approved: false, deviceFp: "" };
  const signObj = (o) => { const p = Buffer.from(JSON.stringify(o)); return { alg: "Ed25519", kid, payload: p.toString("base64"), signature: sign(null, p, privateKey).toString("base64") }; };
  api.sign = signObj;
  const token = (fp, nonce, auth = "key") => {
    const now = Date.now(), valid = floating ? 600e3 : 48 * 3600e3;
    return signObj({ v: 2, status: "valid", machine_fingerprint: fp, nonce, updates_policy: "lifetime", features: ["pro"],
      license_model: floating ? "floating" : "node_locked", auth, sku: "PLAN-PRO", issued_at: new Date(now).toISOString(),
      checkin_after: new Date(now + valid / 2).toISOString(), valid_until: new Date(now + valid).toISOString() });
  };
  api.server = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const body = JSON.parse(b || "{}");
      const send = (s, o) => res.writeHead(s, { "Content-Type": "application/json" }).end(JSON.stringify(o));
      if (req.url === "/activate" || req.url === "/validate") {
        if (body.license_key !== KEY && body.activation_secret !== "secret-1") return send(404, { error: "license_not_found" });
        return send(200, { data: token(body.machine_fingerprint, body.nonce, body.activation_secret ? "user" : "key") });
      }
      if (req.url === "/deactivate") { api.released++; return send(200, { data: {} }); }
      if (req.url === "/device/start") { api.deviceFp = body.machine_fingerprint; api.signInFor = [body.product_id, body.sku]; return send(200, { data: { device_code: "d", user_code: "ABCD-EFGH", verification_url: "https://shop/account/device?code=ABCD-EFGH", expires_in: 60, interval: 0 } }); }
      if (req.url === "/device/poll") {
        if (!api.approved) { api.approved = true; return send(200, { data: { status: "pending" } }); }
        return send(200, { data: { status: "approved", activation_secret: "secret-1", token: token(api.deviceFp, body.nonce, "user") } });
      }
      if (req.url === "/updates/check") return send(200, { data: { manifest: signObj({ kind: "update", machine_fingerprint: body.machine_fingerprint, nonce: body.nonce, update_available: true,
        latest: { version: "2.0.0", file_id: "f", file_name: "app-2.0.0.zip", sha256: createHash("sha256").update("binary").digest("hex") } }) } });
      if (req.url === "/releases/download") return res.writeHead(200).end("binary");
      send(404, {});
    });
  });
  return api;
}

function fakeElectron(userData) {
  const handlers = new Map(), sent = [], quitHooks = [];
  let quits = 0, opened = [];
  const electron = {
    app: { getPath: () => userData, getVersion: () => "1.2.3", on: (ev, fn) => { if (ev === "before-quit") quitHooks.push(fn); }, quit: () => { quits++; } },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    shell: { openExternal: async (url) => { opened.push(url); } },
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: join(userData, "req.req") }),
      showOpenDialog: async () => ({ canceled: false, filePaths: [join(userData, "licence.lic")] }),
    },
    BrowserWindow: { getAllWindows: () => [{ webContents: { send: (ch, v) => sent.push([ch, v]) } }] },
  };
  return {
    electron, sent, opened, quits: () => quits,
    invoke: (ch, ...args) => handlers.get(ch)({}, ...args),
    quit: () => { const e = { prevented: false, preventDefault() { this.prevented = true; } }; quitHooks.forEach((h) => h(e)); return e; },
  };
}

async function setup(opts = {}) {
  const api = fakeApi(opts);
  await new Promise((r) => api.server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "lic-el-"));
  const el = fakeElectron(dir);
  const lic = createLicensing(el.electron, { tenant: "shop", publicKeyHex: api.pubHex, productId: "p", fingerprint: "fp-1",
    baseUrl: `http://127.0.0.1:${api.server.address().port}`, disableHardwareInfo: true });
  return { api, el, lic, dir, close: () => { lic.dispose(); return new Promise((r) => api.server.close(r)); } };
}

test("activate over IPC; the renderer never sees the key", async () => {
  const { el, lic, dir, close } = await setup();
  try {
    const bad = await el.invoke(CH.activate, "ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ");
    assert.equal(bad.ok, false);
    assert.equal(bad.errorCode, "license_not_found");
    const r = await el.invoke(CH.activate, KEY);
    assert.ok(r.ok && r.value.canRun && r.value.features.includes("pro"));
    assert.ok(!JSON.stringify(r.value).includes(KEY), "view must not carry the key");
    assert.ok(existsSync(join(dir, "dirora-licence.json")), "cache in userData");
    assert.equal(el.sent.at(-1)[0], CH.changed);
    assert.equal(lic.client.licenseKey, KEY);
  } finally { await close(); }
});

test("sign-in opens the page and stores the sign-in", async () => {
  const { el, close } = await setup();
  try {
    const r = await el.invoke(CH.signIn);
    assert.ok(r.ok && r.value.signedIn && r.value.auth === "user" && r.value.sku === "PLAN-PRO");
    assert.deepEqual(el.opened, ["https://shop/account/device?code=ABCD-EFGH"]);
    assert.ok(el.sent.some(([ch, v]) => ch === CH.signInCode && v.userCode === "ABCD-EFGH"));
  } finally { await close(); }
});

test("a floating seat is released before quitting", async () => {
  const { api, el, close } = await setup({ floating: true });
  try {
    await el.invoke(CH.activate, KEY);
    const e = el.quit();
    assert.ok(e.prevented, "quit waits for the release");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(api.released, 1);
    assert.equal(el.quits(), 1);
    assert.ok(!el.quit().prevented, "only once");
  } finally { await close(); }
});

test("verified update download and offline files", async () => {
  const { api, el, dir, close } = await setup();
  try {
    await el.invoke(CH.activate, KEY);
    const up = await el.invoke(CH.checkForUpdate);
    assert.ok(up.ok && up.value.update_available);
    const dl = await el.invoke(CH.downloadUpdate, up.value.latest);
    assert.ok(dl.ok && readFileSync(dl.value, "utf8") === "binary");
    // The renderer can't swap the checksum: it always comes from the signed manifest.
    const swapped = await el.invoke(CH.downloadUpdate, { ...up.value.latest, sha256: "0".repeat(64) });
    assert.ok(swapped.ok);
    const unknown = await el.invoke(CH.downloadUpdate, { file_id: "not-in-manifest" });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.errorCode, "release_not_found");

    const saved = await el.invoke(CH.saveOfflineRequest, KEY);
    assert.ok(saved.ok && saved.value);
    const req = JSON.parse(Buffer.from(readFileSync(join(dir, "req.req"), "utf8"), "base64").toString());
    const now = Date.now();
    writeFileSync(join(dir, "licence.lic"), JSON.stringify({ kind: "dirora_offline_licence", v: 1, token: api.sign({ v: 2, status: "valid",
      machine_fingerprint: "fp-1", nonce: req.nonce, offline: true, updates_policy: "lifetime", features: [],
      issued_at: new Date(now).toISOString(), checkin_after: new Date(now + 365 * 86400e3).toISOString(), valid_until: new Date(now + 365 * 86400e3).toISOString() }) }));
    const imp = await el.invoke(CH.importOfflineLicence);
    assert.ok(imp.ok && imp.value.offline && imp.value.canRun);
  } finally { await close(); }
});
