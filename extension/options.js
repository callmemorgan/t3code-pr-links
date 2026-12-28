const computerContainer = document.getElementById("computers");
const status = document.getElementById("status");
let loaded = false;
let busy = false;
let editingId = null;
let saved = [];
let paused = false;
const PAUSED_STATUS = "Previews are paused. Your connections are saved.";
const pair = document.getElementById("pair");
const pause = document.getElementById("pause");
if (location.hash === "#pair") pair.open = true;

function updateMode() {
  let native = false;
  try { native = T3Api.isMcp(T3Api.normalizeEndpoint(document.getElementById("endpoint").value)); } catch {}
  document.getElementById("mcp-options").hidden = !native;
  document.getElementById("renew-label").hidden = !editingId;
  for (const el of document.querySelectorAll('#direct-instructions, label[for="pairing-code"], #pairing-code, #pairing-hint')) el.hidden = native;
  return native;
}
document.getElementById("endpoint").addEventListener("input", updateMode);
function updateControls() {
  updateMode();
  for (const id of ["save", "endpoint", "pairing-code", "name", "linked", "renew", "cancel-edit"]) document.getElementById(id).disabled = !loaded || busy;
  document.querySelectorAll(".computer button").forEach(button => { button.disabled = busy; });
  pause.disabled = !loaded || busy || !saved.length;
  document.getElementById("test").disabled = pause.disabled || paused;
  document.getElementById("save").textContent = busy ? "Connecting…" : editingId ? "Save connection" : "Connect";
}
function resetForm() {
  editingId = null;
  document.getElementById("linked").checked = document.getElementById("renew").checked = false;
  document.getElementById("endpoint").value = "http://127.0.0.1:3773";
  document.getElementById("pairing-code").value = "";
  document.getElementById("name").value = "";
  document.getElementById("cancel-edit").hidden = true;
  updateControls();
}
async function request(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "The connection could not be saved. Please try again.");
  return response;
}
// Lock the controls while an action runs, and show why it failed.
async function runBusy(action) {
  busy = true;
  updateControls();
  try { await action(); }
  catch (error) { status.textContent = error.message; }
  finally { busy = false; updateControls(); }
}
async function refreshConfig() { showConfig((await request({ type: "getConfig" })).config); }
function showConfig(config) {
  saved = config.connections || [];
  paused = config.paused === true;
  document.getElementById("saved").hidden = !saved.length;
  pause.textContent = paused ? "Resume previews" : "Pause previews";
  document.getElementById("connections").replaceChildren();
  computerContainer.replaceChildren();
  for (const connection of saved) {
    const row = T3Ui.element(document, "article", "computer");
    row.append(T3Ui.element(document, "h3", "", connection.name));
    row.append(T3Ui.element(document, "p", "endpoint", connection.endpoint));
    if (connection.expiresAt) row.append(T3Ui.element(document, "p", "hint", `Pairing expires ${new Date(connection.expiresAt).toLocaleDateString()}`));
    const actions = T3Ui.element(document, "div", "actions");
    const edit = T3Ui.element(document, "button", "", "Edit / pair again");
    edit.type = "button";
    edit.addEventListener("click", () => {
      editingId = connection.id;
      pair.open = true;
      document.getElementById("linked").checked = Boolean(connection.linked);
      document.getElementById("renew").checked = false;
      document.getElementById("endpoint").value = connection.endpoint;
      document.getElementById("name").value = connection.name;
      document.getElementById("pairing-code").value = "";
      document.getElementById("cancel-edit").hidden = false;
      status.textContent = T3Api.isMcp(connection.endpoint) ? "Select Sign in again to renew MCP access." : "Paste a fresh pairing code to renew access, or leave it blank to keep the existing pairing at this endpoint.";
      updateControls();
      document.getElementById("endpoint").focus();
    });
    const remove = T3Ui.element(document, "button", "", "Remove connection");
    remove.type = "button";
    remove.addEventListener("click", () => void runBusy(async () => {
      await request({ type: "removeConnection", id: connection.id });
      if (editingId === connection.id) resetForm();
      await refreshConfig();
      status.textContent = "Connection removed from this extension. You can revoke its client in T3’s settings too.";
    }));
    actions.append(edit, remove);
    row.append(actions);
    computerContainer.append(row);
  }
}
async function loadConfig() {
  document.getElementById("reload-config").hidden = true;
  try {
    await refreshConfig();
    loaded = true;
    status.textContent = paused ? PAUSED_STATUS : "";
  } catch (error) { status.textContent = error.message; document.getElementById("reload-config").hidden = false; }
  updateControls();
}
pause.addEventListener("click", () => void runBusy(async () => {
  await request({ type: "setPreviewsPaused", paused: !paused });
  await refreshConfig();
  status.textContent = paused ? PAUSED_STATUS : "Previews are on.";
}));
document.getElementById("reload-config").addEventListener("click", () => void loadConfig());
document.getElementById("cancel-edit").addEventListener("click", resetForm);
document.getElementById("settings-form").addEventListener("submit", event => {
  event.preventDefault();
  if (!loaded || busy) return;
  let endpoint;
  try { endpoint = T3Api.normalizeEndpoint(document.getElementById("endpoint").value); }
  catch (error) { status.textContent = error.message; return; }
  const native = updateMode();
  const pairingCode = native ? "" : document.getElementById("pairing-code").value.trim();
  if (!native && !pairingCode && (!editingId || saved.find(connection => connection.id === editingId)?.endpoint !== endpoint)) {
    status.textContent = "Enter a pairing code from T3 Code’s Connections settings.";
    document.getElementById("pairing-code").focus();
    return;
  }
  status.textContent = "Connecting to T3 Code…";
  void runBusy(async () => {
    // Must happen in this user gesture; request only the selected transport permission.
    const allowed = await chrome.permissions.request(native ? { permissions: ["nativeMessaging"] } : { origins: [T3Api.permissionOrigin(endpoint)] });
    if (!allowed) throw new Error("Endpoint access was not granted. Click Connect to try again.");
    if (native) status.textContent = "Connecting to MCP… If prompted, approve read-only access in your browser.";
    const response = await request({ type: "saveConfig", config: { id: editingId, endpoint, pairingCode,
      ...(native ? { linked: document.getElementById("linked").checked, renew: document.getElementById("renew").checked } : {}), name: document.getElementById("name").value.trim() } });
    document.getElementById("pairing-code").value = "";
    await refreshConfig();
    resetForm();
    pair.open = false;
    status.textContent = response.warning ? `Pairing saved. ${response.warning}` : paused ? "Connected. Resume previews to see matches." : "Connected. Thread previews are on.";
  });
});
document.getElementById("test").addEventListener("click", async () => {
  if (!loaded || busy) return;
  busy = true;
  updateControls();
  status.textContent = "Checking saved endpoints…";
  const container = document.getElementById("connections");
  container.replaceChildren();
  try {
    const response = await chrome.runtime.sendMessage({ type: "status" });
    status.textContent = response?.ok ? "Connection check finished." : response?.error || "The T3 endpoints could not be reached.";
    const list = T3Ui.element(document, "ul");
    for (const environment of response?.environments || []) list.append(T3Ui.element(document, "li", "", `${environment.name}: ${environment.ok ? "connected" : environment.error || "unavailable"}`));
    container.append(list);
  } catch { status.textContent = "The T3 endpoints could not be reached. Keep T3 running and check the saved URIs."; }
  finally { busy = false; updateControls(); }
});
T3Settings.onConnectionsChanged(() => {
  if (!loaded) return;
  void request({ type: "getConfig" }).then(response => {
    const nextPaused = response.config.paused === true;
    if (nextPaused === paused) return;
    paused = nextPaused;
    pause.textContent = paused ? "Resume previews" : "Pause previews";
    updateControls();
    if (!busy) status.textContent = paused ? PAUSED_STATUS : "Previews are on.";
  }).catch(() => {});
});
void loadConfig();
