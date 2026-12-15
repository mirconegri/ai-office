"use strict";

// AI Office frontend. Session-cookie auth: the admin token is only ever
// typed into the login form and exchanged for an HttpOnly cookie.

const $ = (id) => document.getElementById(id);

let state = null;
let pollTimer = null;
let composerMode = "assign"; // assign | directive
let docSourceMode = false;
let editingAgentId = null;
let settingsCache = null;
let lastMessageCount = 0;
let stickToBottom = true;

// ---------- API ----------
async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") {
    showLogin("Session expired. Sign in again.");
  }
  if (!res.ok) {
    const err = new Error(data.error || "HTTP error " + res.status);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ---------- Auth ----------
function showLogin(message = "") {
  $("app").hidden = true;
  $("loginScreen").hidden = false;
  $("loginError").textContent = message;
  stopPolling();
  setTimeout(() => $("loginToken").focus(), 50);
}

function showApp() {
  $("loginScreen").hidden = true;
  $("app").hidden = false;
}

async function boot() {
  const tiktokResult = new URLSearchParams(location.search).get("tiktok");
  if (tiktokResult === "connected") toast("TikTok connected. Agents can now request publications.");
  if (tiktokResult === "error") toast("TikTok connection failed. Check the app credentials and redirect URI.");
  try {
    await api("/api/session");
    showApp();
    await refresh();
    startPolling();
  } catch {
    showLogin();
  }
}

$("loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = $("loginToken").value.trim();
  if (!token) return;
  $("loginBtn").disabled = true;
  $("loginError").textContent = "";
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    $("loginToken").value = "";
    showApp();
    await refresh();
    startPolling();
  } catch (err) {
    if (err.status === 503) {
      $("loginError").textContent =
        "The server has no ADMIN_TOKEN configured. Set it on the host and restart the deployment.";
    } else if (err.status === 429) {
      const mins = Math.max(1, Math.ceil((err.data?.retryAfterSeconds || 600) / 60));
      $("loginError").textContent =
        `Too many failed attempts. Try again in ${mins} min, or restart the deployment to clear the block.`;
    } else if (err.status === 401) {
      $("loginError").textContent =
        "Invalid token. Check it matches the host exactly (no quotes) and that the deployment was restarted after setting it.";
    } else {
      $("loginError").textContent = err.message;
    }
  } finally {
    $("loginBtn").disabled = false;
  }
});

$("logoutBtn").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
  } catch { /* session may already be gone */ }
  showLogin();
});

// ---------- Polling ----------
function startPolling() {
  stopPolling();
  pollTimer = setInterval(refresh, 2000);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function refresh() {
  try {
    state = await api("/api/state");
    render();
  } catch {
    // 401 is handled inside api(); transient errors just retry next tick.
  }
}

// ---------- Rendering ----------
function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function monogramEl(agent, sizeClass = "") {
  const el = document.createElement("span");
  el.className = "monogram " + sizeClass;
  el.textContent = initials(agent?.name);
  const color = agent?.color || "#8a8f98";
  el.style.backgroundColor = color + "26"; // ~15% alpha
  el.style.color = color;
  el.setAttribute("aria-hidden", "true");
  return el;
}

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

const STATUS_LABELS = {
  idle: "Idle",
  running: "Working",
  completed: "Completed",
  stopped: "Stopped",
  error: "Error",
  max_turns: "Turn limit reached",
};

function render() {
  if (!state) return;
  const { job, config } = state;

  // Top bar
  const pill = $("jobStatus");
  pill.replaceChildren();
  const dot = document.createElement("span");
  dot.className =
    "dot " +
    (job.running
      ? "dot-running"
      : job.status === "completed"
        ? "dot-done"
        : job.status === "error"
          ? "dot-error"
          : "dot-idle");
  pill.append(dot, document.createTextNode(STATUS_LABELS[job.status] || job.status));
  $("turnInfo").textContent = job.turn ? `Turn ${job.turn}/${job.maxTurns}` : "";
  $("providerInfo").textContent = config.hasApiKey
    ? `${config.providerLabel} · ${config.model}`
    : "No API key — open Settings";

  // Job bar
  $("jobBar").hidden = !job.running && job.status === "idle";
  $("jobTask").textContent = job.task || "";
  $("stopBtn").hidden = !job.running;
  const pct = job.maxTurns ? Math.min(100, (job.turn / job.maxTurns) * 100) : 0;
  $("progressFill").style.width = pct + "%";

  renderTeam();
  renderChat();
  renderDoc();
  updateComposer();
  refreshFiles();
  renderPublish();
}

function renderPublish() {
  const requests = state.publishRequests || [];
  const block = $("publishBlock");
  block.hidden = requests.length === 0;
  const pending = requests.filter((r) => r.status === "pending").length;
  $("publishMeta").textContent = pending ? `${pending} awaiting approval` : "";
  const list = $("publishList");
  list.replaceChildren();
  for (const req of [...requests].reverse()) {
    const li = document.createElement("li");
    const info = document.createElement("div");
    info.className = "publish-info";
    const file = document.createElement("div");
    file.className = "publish-file";
    file.textContent = req.file;
    const caption = document.createElement("div");
    caption.className = "publish-caption";
    caption.textContent = req.caption || "(no caption)";
    info.append(file, caption);
    if (req.error) {
      const error = document.createElement("div");
      error.className = "publish-error";
      error.textContent = req.error;
      info.append(error);
    }
    const status = document.createElement("span");
    status.className = `publish-status is-${req.status}`;
    status.textContent = `${req.status} · ${req.privacyLevel}`;
    li.append(info, status);
    if (req.status === "pending") {
      const actions = document.createElement("div");
      actions.className = "publish-actions";
      const approve = document.createElement("button");
      approve.type = "button";
      approve.className = "file-dl";
      approve.textContent = "Approve & publish";
      approve.addEventListener("click", () => decidePublish(req.id, "approve"));
      const reject = document.createElement("button");
      reject.type = "button";
      reject.className = "file-dl";
      reject.textContent = "Reject";
      reject.addEventListener("click", () => decidePublish(req.id, "reject"));
      actions.append(approve, reject);
      li.append(actions);
    }
    list.append(li);
  }
}

async function decidePublish(id, decision) {
  try {
    await api(`/api/publish/${id}/${decision}`, { method: "POST" });
    toast(decision === "approve" ? "Approved. Uploading to TikTok…" : "Publish request rejected.");
    await refresh();
  } catch (err) {
    toast(err.message);
  }
}

let filesSignature = "";
async function refreshFiles() {
  try {
    const { files } = await api("/api/files");
    const signature = files.map((f) => `${f.name}:${f.size}:${f.updatedAt}`).join("|");
    if (signature === filesSignature) return;
    filesSignature = signature;
    const block = $("filesBlock");
    block.hidden = files.length === 0;
    $("filesMeta").textContent = files.length ? `${files.length} files` : "";
    const list = $("filesList");
    list.replaceChildren();
    for (const file of files) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = file.name;
      const size = document.createElement("span");
      size.className = "meta-mono";
      size.textContent = file.size >= 1024 ? `${(file.size / 1024).toFixed(1)} KB` : `${file.size} B`;
      const dl = document.createElement("button");
      dl.type = "button";
      dl.className = "file-dl";
      dl.textContent = "Download";
      dl.addEventListener("click", () => downloadFile(file.name));
      li.append(name, size, dl);
      list.append(li);
    }
  } catch {
    // Files are best-effort UI; state polling already covers auth.
  }
}

async function downloadFile(name) {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
      credentials: "same-origin",
    });
    if (!res.ok) throw new Error("Download failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    toast(err.message);
  }
}

function renderTeam() {
  const wrap = $("floorPlan");
  wrap.replaceChildren();
  const workingId = state.job.workingAgentId;
  $("teamMeta").textContent = `${state.agents.length} agents`;

  for (const agent of state.agents) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "desk-card" + (agent.id === workingId ? " is-working" : "");
    card.setAttribute("aria-label", `Edit ${agent.name}`);

    const main = document.createElement("div");
    main.className = "desk-main";

    const top = document.createElement("div");
    top.className = "desk-top";
    const name = document.createElement("span");
    name.className = "desk-name";
    name.textContent = agent.name;
    top.append(name);

    const role = document.createElement("div");
    role.className = "desk-role";
    role.textContent = agent.role;

    const place = document.createElement("div");
    place.className = "desk-place";
    place.textContent = agent.desk || "";

    const status = document.createElement("div");
    status.className = "desk-status";
    const dot = document.createElement("span");
    dot.className = "dot " + (agent.id === workingId ? "dot-running" : "dot-idle");
    const statusText = document.createElement("span");
    statusText.className = "desk-status-text";
    statusText.textContent =
      agent.id === workingId ? "Working…" : agent.desk_status || "Waiting";
    status.append(dot, statusText);
    if (agent.id === workingId) {
      const turn = document.createElement("span");
      turn.className = "meta-mono desk-turn";
      turn.textContent = `turn ${state.job.turn}`;
      status.append(turn);
    }

    main.append(top, role, place, status);
    card.append(monogramEl(agent), main);
    card.addEventListener("click", () => openAgentEditor(agent));
    wrap.append(card);
  }
}

function renderChat() {
  const log = $("chatLog");
  const atBottom =
    log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  stickToBottom = atBottom || state.messages.length !== lastMessageCount;

  log.replaceChildren();
  const byId = new Map(state.agents.map((a) => [a.id, a]));

  for (const msg of state.messages) {
    if (msg.type === "system") {
      const el = document.createElement("div");
      el.className = "msg msg-system";
      const text = document.createElement("div");
      text.className = "msg-text";
      text.textContent = msg.text;
      el.append(text);
      log.append(el);
      continue;
    }
    if (msg.type === "tool") {
      const el = document.createElement("div");
      el.className = "msg msg-tool";
      const text = document.createElement("div");
      text.className = "msg-text";
      text.textContent = msg.text;
      el.append(text);
      log.append(el);
      continue;
    }

    const el = document.createElement("div");
    el.className = "msg" + (msg.type === "boss" ? " msg-boss" : "");

    if (msg.type === "boss") {
      const mono = document.createElement("span");
      mono.className = "monogram";
      mono.textContent = "You".slice(0, 2).toUpperCase();
      mono.setAttribute("aria-hidden", "true");
      el.append(mono);
    } else {
      el.append(monogramEl(byId.get(msg.agentId) || { name: msg.agentName || "?" }));
    }

    const body = document.createElement("div");
    body.className = "msg-body";
    const head = document.createElement("div");
    head.className = "msg-head";
    const name = document.createElement("span");
    name.className = "msg-name";
    name.textContent =
      msg.type === "boss" ? "You" : msg.agentName || byId.get(msg.agentId)?.name || "Agent";
    const time = document.createElement("span");
    time.className = "msg-time";
    time.textContent = fmtTime(msg.ts);
    head.append(name, time);
    const text = document.createElement("div");
    text.className = "msg-text";
    text.textContent = msg.text;
    body.append(head, text);
    el.append(body);
    log.append(el);
  }

  $("activityMeta").textContent = `${state.messages.length} messages`;
  if (stickToBottom) log.scrollTop = log.scrollHeight;
  lastMessageCount = state.messages.length;
}

function renderDoc() {
  const doc = state.deliverable;
  $("docName").textContent = doc.title || "Deliverable";
  const by = doc.updatedBy
    ? state.agents.find((a) => a.id === doc.updatedBy)?.name || doc.updatedBy
    : "";
  $("docUpdated").textContent = doc.updatedAt
    ? `${by ? by + " · " : ""}${fmtTime(doc.updatedAt)}`
    : "";
  if (docSourceMode) {
    $("docSource").textContent = doc.content || "";
  } else {
    $("docPreview").innerHTML = renderMarkdown(doc.content || "");
  }
}

// ---------- Composer ----------
function setMode(mode) {
  composerMode = mode;
  $("modeAssign").classList.toggle("is-active", mode === "assign");
  $("modeDirective").classList.toggle("is-active", mode === "directive");
  $("modeAssign").setAttribute("aria-selected", String(mode === "assign"));
  $("modeDirective").setAttribute("aria-selected", String(mode === "directive"));
  $("resetDocWrap").hidden = mode !== "assign";
  $("composerInput").placeholder =
    mode === "assign"
      ? "Describe the assignment for the team…"
      : "Send a directive: steer the work, or resume it…";
  $("sendLabel").textContent = mode === "assign" ? "Start job" : "Send directive";
}

$("modeAssign").addEventListener("click", () => setMode("assign"));
$("modeDirective").addEventListener("click", () => setMode("directive"));

function updateComposer() {
  if (!state) return;
  const running = state.job.running;
  $("composerHint").textContent = running
    ? "The team is working. A directive will be read next turn."
    : state.config.hasApiKey
      ? ""
      : "Add an API key in Settings to start a job.";
}

$("sendBtn").addEventListener("click", async () => {
  const text = $("composerInput").value.trim();
  $("composerError").textContent = "";
  if (!text) {
    $("composerError").textContent = "Write something first.";
    return;
  }
  $("sendBtn").disabled = true;
  try {
    if (composerMode === "assign") {
      await api("/api/jobs", {
        method: "POST",
        body: JSON.stringify({ task: text, resetDocument: $("resetDoc").checked }),
      });
    } else {
      await api("/api/jobs/nudge", {
        method: "POST",
        body: JSON.stringify({ message: text }),
      });
    }
    $("composerInput").value = "";
    await refresh();
  } catch (err) {
    $("composerError").textContent = err.message;
  } finally {
    $("sendBtn").disabled = false;
  }
});

$("composerInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    $("sendBtn").click();
  }
});

$("stopBtn").addEventListener("click", async () => {
  $("stopBtn").disabled = true;
  try {
    await api("/api/jobs/stop", { method: "POST", body: "{}" });
    await refresh();
  } catch (err) {
    toast(err.message);
  } finally {
    $("stopBtn").disabled = false;
  }
});

// ---------- Deliverable tools ----------
$("docViewBtn").addEventListener("click", () => {
  docSourceMode = !docSourceMode;
  $("docPreview").hidden = docSourceMode;
  $("docSource").hidden = !docSourceMode;
  $("docViewBtn").classList.toggle("is-active", docSourceMode);
  renderDoc();
});

$("copyBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(state.deliverable.content || "");
    toast("Markdown copied");
  } catch {
    toast("Copy failed: clipboard unavailable");
  }
});

$("downloadBtn").addEventListener("click", () => {
  const name =
    (state.deliverable.title || "deliverable")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "deliverable";
  const blob = new Blob([state.deliverable.content || ""], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".md";
  a.click();
  URL.revokeObjectURL(url);
});

// ---------- Agent editor ----------
function openModal(id) {
  $(id).hidden = false;
}
function closeModal(el) {
  el.closest(".modal-overlay").hidden = true;
}
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn));
});
document.querySelectorAll(".modal-overlay").forEach((overlay) => {
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) overlay.hidden = true;
  });
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    document.querySelectorAll(".modal-overlay").forEach((o) => (o.hidden = true));
  }
});

function openAgentEditor(agent) {
  editingAgentId = agent ? agent.id : null;
  $("agentModalTitle").textContent = agent ? `Edit ${agent.name}` : "Hire agent";
  $("agentName").value = agent?.name || "";
  $("agentRole").value = agent?.role || "";
  $("agentDesk").value = agent?.desk || "";
  $("agentColor").value = agent?.color || "#e8a33d";
  $("agentPersona").value = agent?.persona || "";
  $("agentError").textContent = "";
  $("fireBtn").hidden = !agent;
  openModal("agentModal");
  setTimeout(() => $("agentName").focus(), 50);
}

$("hireBtn").addEventListener("click", () => openAgentEditor(null));

$("agentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    name: $("agentName").value.trim(),
    role: $("agentRole").value.trim(),
    desk: $("agentDesk").value.trim(),
    color: $("agentColor").value,
    persona: $("agentPersona").value.trim(),
  };
  try {
    if (editingAgentId) {
      await api(`/api/agents/${editingAgentId}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    } else {
      await api("/api/agents", { method: "POST", body: JSON.stringify(payload) });
    }
    $("agentModal").hidden = true;
    await refresh();
  } catch (err) {
    $("agentError").textContent = err.message;
  }
});

$("fireBtn").addEventListener("click", async () => {
  if (!editingAgentId) return;
  const agent = state.agents.find((a) => a.id === editingAgentId);
  if (!confirm(`Let ${agent?.name || "this agent"} go? The desk will be freed.`)) return;
  try {
    await api(`/api/agents/${editingAgentId}`, { method: "DELETE" });
    $("agentModal").hidden = true;
    await refresh();
  } catch (err) {
    $("agentError").textContent = err.message;
  }
});

// ---------- Settings ----------
$("settingsBtn").addEventListener("click", async () => {
  try {
    const { settings } = await api("/api/settings");
    settingsCache = settings;
    fillSettings(settings);
    $("settingsError").textContent = "";
    $("testResult").textContent = "";
    openModal("settingsModal");
  } catch (err) {
    toast(err.message);
  }
});

function fillSettings(s) {
  const select = $("setProvider");
  select.replaceChildren();
  for (const p of s.providers) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label;
    select.append(opt);
  }
  select.value = s.provider;
  $("setModel").value = s.model;
  $("setBaseUrl").value = s.baseUrl;
  $("setApiKey").value = "";
  $("setClearKey").checked = false;
  $("apiKeyHint").textContent = s.hasApiKey
    ? `Saved key: ${s.apiKeyMasked}. Leave the field empty to keep it.`
    : "No key saved yet. Paste one to enable jobs.";
  $("setThinking").value = s.thinking;
  $("setEffort").value = s.reasoningEffort;
  $("setTemperature").value = s.temperature;
  $("tempValue").textContent = Number(s.temperature).toFixed(1);
  $("setMaxTurns").value = s.maxTurns;
  $("setPause").value = s.turnPauseMs;
  $("setToolWeb").checked = Boolean(s.tools?.web);
  $("setToolFiles").checked = Boolean(s.tools?.files);
  $("setToolTerminal").checked = Boolean(s.tools?.terminal);
  $("setTikTokKey").value = s.tiktok?.clientKey || "";
  $("setTikTokSecret").value = "";
  $("tiktokSecretHint").textContent = s.tiktok?.hasClientSecret
    ? `Saved secret: ${s.tiktok.clientSecretMasked} — leave empty to keep it.`
    : "No client secret saved yet.";
  $("setTikTokRedirect").value = s.tiktok?.redirectUri || "";
  $("tiktokStatus").textContent = s.tiktok?.connected
    ? `Connected (${s.tiktok.scope || "scopes granted"})`
    : "Not connected";
  $("tiktokDisconnectBtn").hidden = !s.tiktok?.connected;
  updateProviderHint();
}

function updateProviderHint() {
  const p = settingsCache?.providers.find((x) => x.id === $("setProvider").value);
  $("modelHint").textContent = p ? p.modelHint : "";
}

$("setProvider").addEventListener("change", () => {
  const p = settingsCache?.providers.find((x) => x.id === $("setProvider").value);
  if (!p) return;
  // Prefill preset defaults when switching provider.
  if (p.baseUrl) $("setBaseUrl").value = p.baseUrl;
  if (p.defaultModel) $("setModel").value = p.defaultModel;
  updateProviderHint();
});

$("setTemperature").addEventListener("input", () => {
  $("tempValue").textContent = Number($("setTemperature").value).toFixed(1);
});

function collectSettings() {
  return {
    provider: $("setProvider").value,
    model: $("setModel").value.trim(),
    baseUrl: $("setBaseUrl").value.trim(),
    apiKey: $("setApiKey").value.trim(),
    clearApiKey: $("setClearKey").checked,
    thinking: $("setThinking").value,
    reasoningEffort: $("setEffort").value,
    temperature: Number($("setTemperature").value),
    maxTurns: Number($("setMaxTurns").value),
    turnPauseMs: Number($("setPause").value),
    tools: {
      web: $("setToolWeb").checked,
      files: $("setToolFiles").checked,
      terminal: $("setToolTerminal").checked,
    },
    tiktok: {
      clientKey: $("setTikTokKey").value.trim(),
      clientSecret: $("setTikTokSecret").value.trim(),
      redirectUri: $("setTikTokRedirect").value.trim(),
    },
  };
}

$("tiktokConnectBtn").addEventListener("click", async () => {
  try {
    // Save current settings first so the server has key/secret/redirect.
    const saved = await api("/api/settings", { method: "PUT", body: collectSettings() });
    fillSettings(saved.settings);
    const { url } = await api("/api/tiktok/connect");
    window.open(url, "_blank", "noopener");
    toast("TikTok authorization opened in a new tab. Approve it there, then reopen Settings.");
  } catch (err) {
    $("settingsError").textContent = err.message;
  }
});

$("tiktokDisconnectBtn").addEventListener("click", async () => {
  try {
    const data = await api("/api/tiktok/disconnect", { method: "POST" });
    fillSettings(data.settings);
    toast("TikTok disconnected. Tokens removed from the server.");
  } catch (err) {
    $("settingsError").textContent = err.message;
  }
});

$("testBtn").addEventListener("click", async () => {
  const result = $("testResult");
  result.className = "test-result";
  result.textContent = "Testing…";
  $("testBtn").disabled = true;
  try {
    const data = await api("/api/settings/test", {
      method: "POST",
      body: JSON.stringify(collectSettings()),
    });
    result.className = "test-result is-ok";
    result.textContent =
      data.modelFound === false
        ? `Connected, but model "${data.model}" was not in the provider list (${data.modelsCount} models). Check the model id.`
        : `Connected. Model "${data.model}" is available.`;
  } catch (err) {
    result.className = "test-result is-error";
    result.textContent = err.message;
  } finally {
    $("testBtn").disabled = false;
  }
});

$("settingsForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("settingsError").textContent = "";
  try {
    const { settings } = await api("/api/settings", {
      method: "PUT",
      body: JSON.stringify(collectSettings()),
    });
    settingsCache = settings;
    $("settingsModal").hidden = true;
    toast("Settings saved");
    await refresh();
  } catch (err) {
    $("settingsError").textContent = err.message;
  }
});

// ---------- Toast ----------
let toastTimer = null;
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

// ---------- Minimal Markdown renderer (escape first, then format) ----------
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMd(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  return out;
}

function renderMarkdown(md) {
  const lines = String(md || "").split("\n");
  const html = [];
  let inCode = false;
  let codeBuf = [];
  let listType = null;
  let tableBuf = [];

  function flushList() {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  }
  function flushTable() {
    if (tableBuf.length === 0) return;
    const rows = tableBuf
      .filter((r) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r))
      .map((r) =>
        r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim())
      );
    if (rows.length) {
      html.push("<table>");
      rows.forEach((cells, i) => {
        const tag = i === 0 ? "th" : "td";
        html.push(
          "<tr>" + cells.map((c) => `<${tag}>${inlineMd(c)}</${tag}>`).join("") + "</tr>"
        );
      });
      html.push("</table>");
    }
    tableBuf = [];
  }

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inCode) {
        html.push("<pre><code>" + escapeHtml(codeBuf.join("\n")) + "</code></pre>");
        codeBuf = [];
        inCode = false;
      } else {
        flushList();
        flushTable();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushList();
      tableBuf.push(line);
      continue;
    }
    flushTable();

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushList();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMd(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flushList();
      html.push("<hr>");
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushList();
      html.push("<blockquote>" + inlineMd(line.replace(/^\s*>\s?/, "")) + "</blockquote>");
      continue;
    }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const type = ul ? "ul" : "ol";
      if (listType !== type) {
        flushList();
        html.push(`<${type}>`);
        listType = type;
      }
      html.push("<li>" + inlineMd((ul || ol)[1]) + "</li>");
      continue;
    }
    flushList();
    if (line.trim()) html.push("<p>" + inlineMd(line) + "</p>");
  }
  flushList();
  flushTable();
  if (inCode) html.push("<pre><code>" + escapeHtml(codeBuf.join("\n")) + "</code></pre>");
  return html.join("\n");
}

// ---------- Start ----------
setMode("assign");
boot();
