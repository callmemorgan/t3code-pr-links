const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const extension = path.join(__dirname, "../extension");
const tick = () => new Promise(resolve => setImmediate(resolve));
const connection = { id: "local", name: "My T3", endpoint: "http://localhost:3773", environmentId: "env", expiresAt: "2026-11-01T00:00:00Z" };
function options(t, sendMessage, permissionsRequest = async () => true, storage) {
  const dom = new JSDOM(fs.readFileSync(path.join(extension, "options.html"), "utf8"), { url: "chrome-extension://test-id/options.html", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  dom.window.chrome = { runtime: { sendMessage }, permissions: { request: permissionsRequest }, ...(storage ? { storage } : {}) };
  for (const file of ["common.js", "ui.js", "api.js", "settings.js", "options.js"]) dom.window.eval(fs.readFileSync(path.join(extension, file), "utf8"));
  return dom;
}
function submit(dom) { dom.window.document.getElementById("settings-form").dispatchEvent(new dom.window.Event("submit", { cancelable: true })); }

test("opening settings requires no setup or permission, and pairing is tucked away", async t => {
  const calls = [];
  const dom = options(t, async message => {
    calls.push(message.type);
    return { ok: true, config: { connections: [] } };
  }, async () => { calls.push("permission"); });
  await tick();
  const document = dom.window.document;
  assert.deepEqual(calls, ["getConfig"]);
  assert.equal(document.getElementById("saved").hidden, true);
  assert.equal(document.getElementById("pair").open, false);
  assert.match(document.querySelector(".intro").textContent, /Open PRs without pairing/);
});

test("existing users can pause and resume all previews without deleting or re-pairing", async t => {
  let paused = false;
  const calls = [];
  const dom = options(t, async message => {
    calls.push(message.type);
    if (message.type === "setPreviewsPaused") paused = message.paused;
    return { ok: true, config: { paused, connections: [connection] } };
  });
  await tick();
  const document = dom.window.document;
  const pause = document.getElementById("pause");
  pause.click();
  await tick();
  assert.equal(pause.textContent, "Resume previews");
  assert.equal(document.getElementById("test").disabled, true);
  assert.match(document.getElementById("computers").textContent, /My T3/);
  pause.click();
  await tick();
  assert.equal(pause.textContent, "Pause previews");
  assert.equal(document.getElementById("test").disabled, false);
  assert.deepEqual(calls, ["getConfig", "setPreviewsPaused", "getConfig", "setPreviewsPaused", "getConfig"]);
});

test("pause controls follow a change from another settings tab without replacing form fields", async t => {
  let onChanged;
  let paused = false;
  const storage = {
    local: { async get() { return {}; }, async set() {} },
    onChanged: { addListener(listener) { onChanged = listener; } },
  };
  const dom = options(t, async message => {
    if (message.type === "getConfig") return { ok: true, config: { paused, connections: [connection] } };
    return { ok: true };
  }, async () => true, storage);
  await tick();
  const document = dom.window.document;
  const endpoint = document.getElementById("endpoint");
  endpoint.value = "http://localhost:7940";
  paused = true;
  onChanged({ t3PreviewsPaused: { newValue: true } }, "local");
  await tick();
  assert.equal(document.getElementById("pause").textContent, "Resume previews");
  assert.equal(document.getElementById("test").disabled, true);
  assert.equal(endpoint.value, "http://localhost:7940");
});

test("the saved list follows another settings tab, even during an action, and keeps the form", async t => {
  let onChanged, finishCheck;
  let config = { paused: true, connections: [connection] };
  const storage = { local: { async get() { return {}; } }, onChanged: { addListener(listener) { onChanged = listener; } } };
  const dom = options(t, message => message.type === "status" ? new Promise(resolve => { finishCheck = resolve; }) : Promise.resolve({ ok: true, config }), undefined, storage);
  await tick();
  const document = dom.window.document;
  const change = async next => { config = next; onChanged({ t3Connections: { newValue: next.connections } }, "local"); await tick(); };
  document.querySelector(".computer button").click();
  document.getElementById("name").value = "Half typed";
  await change({ paused: false, connections: [] });
  assert.equal(document.getElementById("saved").hidden, true);
  assert.equal(document.querySelectorAll(".computer").length, 0);
  assert.doesNotMatch(document.getElementById("status").textContent, /Previews are on/);
  assert.equal(document.getElementById("name").value, "Half typed");
  assert.equal(document.getElementById("cancel-edit").hidden, true);
  assert.equal(document.getElementById("save").textContent, "Connect");
  await change({ paused: false, connections: [connection] });
  assert.match(document.getElementById("computers").textContent, /My T3/);
  document.getElementById("test").click();
  await change({ paused: false, connections: [connection, { ...connection, id: "two", name: "Second" }] });
  assert.doesNotMatch(document.getElementById("computers").textContent, /Second/);
  finishCheck({ ok: true, environments: [] });
  await tick();
  assert.match(document.getElementById("computers").textContent, /Second/);
  assert.equal(document.getElementById("test").disabled, false);
});

test("a tab's own change keeps its own message when storage reports it", async t => {
  let onChanged;
  let saved = [connection];
  const storage = { local: { async get() { return {}; } }, onChanged: { addListener(listener) { onChanged = listener; } } };
  const dom = options(t, async message => {
    if (message.type === "removeConnection") { saved = []; onChanged({ t3Connections: { newValue: saved } }, "local"); }
    return { ok: true, config: { connections: saved } };
  }, undefined, storage);
  await tick();
  dom.window.document.querySelectorAll(".computer button")[1].click();
  await tick();
  assert.match(dom.window.document.getElementById("status").textContent, /Connection removed/);
});

test("optional setup requests only the selected endpoint and clears the pairing code on success", async t => {
  const messages = [], grants = [];
  let saved = [];
  const dom = options(t, async message => {
    messages.push(message);
    if (message.type === "getConfig") return { ok: true, config: { connections: saved } };
    saved = [connection];
    return { ok: true, connection };
  }, async grant => { grants.push(grant); return true; });
  await tick();
  const document = dom.window.document;
  assert.equal(document.getElementById("endpoint").value, "http://127.0.0.1:3773");
  assert.equal(document.getElementById("test").disabled, true);
  document.getElementById("endpoint").value = "https://t3.example.test/backend/";
  document.getElementById("pairing-code").value = "one-time-code";
  submit(dom);
  await tick();
  assert.deepEqual(Array.from(grants[0].origins), ["https://t3.example.test/*"]);
  assert.equal(messages[1].config.endpoint, "https://t3.example.test/backend");
  assert.equal(messages[1].config.pairingCode, "one-time-code");
  assert.equal(document.getElementById("pairing-code").value, "");
  assert.match(document.getElementById("status").textContent, /Connected/);
  assert.match(document.getElementById("computers").textContent, /My T3/);
});

test("permission denial and pairing failure preserve the unsaved endpoint", async t => {
  const requests = [];
  let granted = false;
  const dom = options(t, async message => {
    requests.push(message);
    return message.type === "getConfig" ? { ok: true, config: { connections: [] } } : { ok: false, error: "Pairing code expired" };
  }, async () => granted);
  await tick();
  const document = dom.window.document;
  document.getElementById("endpoint").value = "http://localhost:7940";
  document.getElementById("pairing-code").value = "code";
  submit(dom);
  await tick();
  assert.equal(requests.length, 1);
  assert.match(document.getElementById("form-status").textContent, /not granted/);
  assert.ok(document.getElementById("settings-form").contains(document.getElementById("form-status")));
  granted = true;
  submit(dom);
  await tick();
  assert.equal(document.getElementById("endpoint").value, "http://localhost:7940");
  assert.equal(document.getElementById("form-status").textContent, "Pairing code expired");
  assert.equal(document.getElementById("save").disabled, false);
});

test("editing can keep an existing pairing, connection checks use saved endpoints, and removal forgets it", async t => {
  const requests = [];
  let saved = [connection];
  const dom = options(t, async message => {
    requests.push(message);
    if (message.type === "getConfig") return { ok: true, config: { connections: saved } };
    if (message.type === "removeConnection") { saved = []; return { ok: true }; }
    if (message.type === "saveConfig") return { ok: true, connection };
    return { ok: false, environments: [{ name: "My T3", ok: false, error: "Offline" }] };
  });
  await tick();
  const document = dom.window.document;
  document.querySelector(".computer button").click();
  document.getElementById("name").value = "Renamed";
  document.getElementById("test").click();
  await tick();
  assert.equal(requests.at(-1).type, "status");
  assert.match(document.getElementById("connections").textContent, /My T3: Offline/);
  assert.equal(document.getElementById("name").value, "Renamed");
  submit(dom);
  await tick();
  const save = requests.find(message => message.type === "saveConfig");
  assert.equal(save.config.id, "local");
  assert.equal(save.config.pairingCode, "");
  document.querySelectorAll(".computer button")[1].click();
  await tick();
  assert.equal(requests.at(-2).type, "removeConnection");
  assert.equal(document.querySelectorAll(".computer").length, 0);
});

test("new endpoints require a code and invalid URIs never request site access", async t => {
  let permissionCalls = 0;
  const dom = options(t, async () => ({ ok: true, config: { connections: [] } }), async () => { permissionCalls++; return true; });
  await tick();
  submit(dom);
  assert.equal(permissionCalls, 0);
  assert.match(dom.window.document.getElementById("form-status").textContent, /pairing code.*Sharing & access/);
  dom.window.document.getElementById("endpoint").value = "http://user:secret@localhost:3773";
  submit(dom);
  assert.equal(permissionCalls, 0);
  assert.match(dom.window.document.getElementById("form-status").textContent, /without credentials/);
});

test("stored token remains usable when API verification fails after pairing", async t => {
  let saved = [];
  const dom = options(t, async message => {
    if (message.type === "getConfig") return { ok: true, config: { connections: saved } };
    saved = [connection];
    return { ok: true, warning: "T3 closed the connection." };
  });
  await tick();
  dom.window.document.getElementById("pairing-code").value = "code";
  submit(dom);
  await tick();
  assert.match(dom.window.document.getElementById("status").textContent, /Pairing saved.*T3 closed/);
  assert.equal(dom.window.document.getElementById("pairing-code").value, "");
});

test("MCP requests native messaging only and never forwards the direct pairing code", async t => {
  const grants = [], requests = [];
  const dom = options(t, async message => {
    requests.push(message);
    return { ok: true, config: { connections: [] } };
  }, async grant => { grants.push(grant); return true; });
  await tick();
  const document = dom.window.document;
  document.getElementById("pairing-code").value = "private";
  const endpoint = document.getElementById("endpoint");
  endpoint.value = "https://t3.example.test/mcp/";
  endpoint.dispatchEvent(new dom.window.Event("input"));
  assert.equal(document.getElementById("pairing-code").hidden, true);
  document.getElementById("linked").checked = true;
  submit(dom);
  await tick();
  assert.deepEqual(Array.from(grants[0].permissions), ["nativeMessaging"]);
  assert.equal(grants[0].origins, undefined);
  assert.equal(requests[1].config.linked, true);
  assert.equal(requests[1].config.pairingCode, "");
});
