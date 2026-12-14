"use strict";

// ---------- Auth (HttpOnly session cookie, no token in JS storage) ----------
let authenticated = false;
let pollTimer = null;

async function api(path, options = {}){
  const res = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/api/login") {
    showLogin("Sessione scaduta: accedi di nuovo.");
  }
  if (!res.ok) {
    const err = new Error(data.error || ("Errore HTTP " + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function showLogin(message){
  authenticated = false;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  $("loginScreen").classList.add("open");
  $("loginError").textContent = message || "";
  $("loginToken").value = "";
  setTimeout(() => $("loginToken").focus(), 50);
}

function hideLogin(){
  $("loginScreen").classList.remove("open");
  $("loginError").textContent = "";
}

async function enterOffice(){
  authenticated = true;
  hideLogin();
  await refresh();
  if (!pollTimer) pollTimer = setInterval(refresh, 2000);
}

async function doLogin(){
  const token = $("loginToken").value.trim();
  if (!token) { $("loginError").textContent = "Inserisci il token di accesso."; return; }
  $("loginBtn").disabled = true;
  try {
    await api("/api/login", { method: "POST", body: JSON.stringify({ token }) });
    $("loginToken").value = "";
    await enterOffice();
    toast("Benvenuto in ufficio, capo.");
  } catch (err) {
    if (err.status === 503) {
      $("loginError").textContent =
        "Il server non ha ADMIN_TOKEN configurato: impostalo su Homedroid e riavvia il deployment.";
    } else if (err.status === 429) {
      const mins = Math.max(1, Math.ceil((err.data?.retryAfterSeconds || 600) / 60));
      $("loginError").textContent =
        `Troppi tentativi sbagliati: riprova tra ${mins} min, oppure riavvia il deployment per azzerare il blocco.`;
    } else if (err.status === 401) {
      $("loginError").textContent =
        "Token non valido: controlla che sia identico a quello su Homedroid (niente virgolette) e di aver riavviato il deployment dopo averlo impostato.";
    } else {
      $("loginError").textContent = err.message;
    }
    const card = $("loginCard");
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
  } finally {
    $("loginBtn").disabled = false;
  }
}

async function doLogout(){
  try { await api("/api/logout", { method: "POST", body: "{}" }); } catch { /* session may already be gone */ }
  showLogin("Sei uscito dall'ufficio. A presto!");
}

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);
function esc(s){
  return String(s ?? "")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
function fmtTime(iso){
  if (!iso) return "";
  try { return new Date(iso).toLocaleString("it-IT", {day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}); }
  catch { return iso; }
}
let toastTimer = null;
function toast(msg, isError=false){
  const el = $("toast");
  el.textContent = msg;
  el.className = "show" + (isError ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>{ el.className=""; }, 3600);
}

// ---------- Minimal safe Markdown renderer ----------
function renderInline(s){
  let out = esc(s);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}
function renderMarkdown(md){
  const lines = String(md || "").split(/\r?\n/);
  const html = [];
  let inCode = false, codeBuf = [];
  let listType = null;
  let tableBuf = [];

  function closeList(){ if (listType){ html.push(listType === "ul" ? "</ul>" : "</ol>"); listType = null; } }
  function flushTable(){
    if (!tableBuf.length) return;
    const rows = tableBuf.filter(r => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r));
    if (rows.length){
      html.push("<table>");
      rows.forEach((r, i)=>{
        const cells = r.trim().replace(/^\||\|$/g,"").split("|").map(c=>c.trim());
        const tag = i === 0 ? "th" : "td";
        html.push("<tr>" + cells.map(c=>`<${tag}>${renderInline(c)}</${tag}>`).join("") + "</tr>");
      });
      html.push("</table>");
    }
    tableBuf = [];
  }

  for (const line of lines){
    if (/^\s*```/.test(line)){
      if (inCode){ html.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>"); codeBuf=[]; inCode=false; }
      else { closeList(); flushTable(); inCode=true; }
      continue;
    }
    if (inCode){ codeBuf.push(line); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)){ closeList(); tableBuf.push(line); continue; }
    flushTable();

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h){ closeList(); const lvl = h[1].length; html.push(`<h${lvl}>${renderInline(h[2])}</h${lvl}>`); continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)){ closeList(); html.push("<hr>"); continue; }
    const bq = line.match(/^\s*>\s?(.*)$/);
    if (bq){ closeList(); html.push(`<blockquote>${renderInline(bq[1])}</blockquote>`); continue; }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul){ if (listType !== "ul"){ closeList(); html.push("<ul>"); listType="ul"; } html.push(`<li>${renderInline(ul[1])}</li>`); continue; }
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ol){ if (listType !== "ol"){ closeList(); html.push("<ol>"); listType="ol"; } html.push(`<li>${renderInline(ol[1])}</li>`); continue; }
    closeList();
    if (line.trim()) html.push(`<p>${renderInline(line)}</p>`);
  }
  if (inCode) html.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>");
  closeList(); flushTable();
  return html.join("\n");
}

// ---------- State rendering ----------
let currentState = null;
let showRaw = false;
let lastChatSignature = "";

const STATUS_LABELS = {
  idle:"in attesa", running:"al lavoro", completed:"completato",
  stopped:"interrotto", error:"errore", max_turns:"limite turni",
};

function renderDesks(state){
  const workingId = state.job.workingAgentId;
  const nextId = state.job.running ? state.job.currentAgentId : null;
  $("desks").innerHTML = state.agents.map(a => `
    <div class="desk ${a.id === workingId ? "working" : ""} ${a.id === nextId && a.id !== workingId ? "next" : ""}"
         data-agent="${esc(a.id)}" data-color="${esc(a.color)}" title="Clicca per modificare">
      <span class="badge">AL LAVORO</span>
      <div class="avatar">${esc(a.avatar || "🪑")}</div>
      <div class="name">${esc(a.name)}</div>
      <div class="role">${esc(a.role)}</div>
      <div class="place">📍 ${esc(a.desk)}</div>
      <div class="status">${esc(a.desk_status || "In attesa")}</div>
      <div class="next-tag">▸ PROSSIMO TURNO</div>
    </div>`).join("");
  document.querySelectorAll(".desk").forEach(el => {
    // Colors are applied via CSSOM so the strict CSP needs no unsafe-inline.
    if (/^#[0-9a-fA-F]{3,8}$/.test(el.dataset.color || "")) {
      el.style.borderTopColor = el.dataset.color;
    }
    el.addEventListener("click", () => openAgentModal(el.dataset.agent));
  });
}

function renderChat(state){
  const signature = state.messages.map(m => m.id).join(",");
  if (signature === lastChatSignature) return;
  const wrap = $("chatWrap");
  const nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
  lastChatSignature = signature;

  $("chat").innerHTML = state.messages.map(m => {
    if (m.type === "system") {
      return `<div class="msg system"><div class="text">${esc(m.text)}</div><div class="when">${fmtTime(m.ts)}</div></div>`;
    }
    if (m.type === "boss") {
      return `<div class="msg boss"><div class="meta"><span class="who">👑 Capo (tu)</span><span class="when">${fmtTime(m.ts)}</span></div><div class="text">${esc(m.text)}</div></div>`;
    }
    const color = esc(m.color || "#39d0d8");
    return `<div class="msg agent" data-color="${color}">
      <div class="meta"><span class="who">${esc(m.avatar || "")} ${esc(m.agentName || m.agentId || "Agente")}</span><span class="when">${fmtTime(m.ts)}</span></div>
      ${m.deskStatus ? `<div class="deskline">alla scrivania: ${esc(m.deskStatus)}</div>` : ""}
      <div class="text">${esc(m.text)}</div></div>`;
  }).join("");

  document.querySelectorAll(".msg.agent").forEach(el => {
    if (/^#[0-9a-fA-F]{3,8}$/.test(el.dataset.color || "")) {
      el.style.borderLeftColor = el.dataset.color;
      const who = el.querySelector(".who");
      if (who) who.style.color = el.dataset.color;
    }
  });

  if (nearBottom) wrap.scrollTop = wrap.scrollHeight;
}

function renderDoc(state){
  const d = state.deliverable;
  $("docTitle").textContent = d.title || "Documento senza titolo";
  $("docMeta").textContent = d.updatedAt
    ? `Ultima modifica di ${d.updatedBy || "—"} · ${fmtTime(d.updatedAt)}`
    : "Nessuna modifica ancora.";
  $("docView").innerHTML = renderMarkdown(d.content || "");
  $("docRaw").textContent = d.content || "";
  $("docView").style.display = showRaw ? "none" : "block";
  $("docRaw").style.display = showRaw ? "block" : "none";
  $("viewPreview").classList.toggle("active", !showRaw);
  $("viewRaw").classList.toggle("active", showRaw);
}

function render(state){
  currentState = state;
  $("jobStatus").textContent = STATUS_LABELS[state.job.status] || state.job.status;
  $("turnInfo").textContent = `${state.job.turn}/${state.job.maxTurns}`;
  $("modelInfo").textContent = state.config.model;
  $("apiWarn").style.display = state.config.hasApiKey ? "none" : "block";
  $("stopBtn").disabled = !state.job.running;
  $("assignBtn").disabled = state.job.running;
  const dot = $("connDot");
  dot.className = "dot " + (state.job.running ? "work" : "on");
  $("connText").textContent = state.job.running ? "ufficio al lavoro" : "connesso";
  renderDesks(state);
  renderChat(state);
  renderDoc(state);
}

async function refresh(){
  try {
    const state = await api("/api/state");
    render(state);
  } catch (err) {
    $("connDot").className = "dot";
    $("connText").textContent = "disconnesso";
    if (authenticated && !refresh.warned) { toast(err.message, true); refresh.warned = true; setTimeout(()=>refresh.warned=false, 15000); }
  }
}

// ---------- Actions ----------
$("assignBtn").addEventListener("click", async () => {
  const task = $("composerText").value.trim();
  if (!task) return toast("Scrivi prima l'incarico per la squadra.", true);
  try {
    const data = await api("/api/jobs", {
      method: "POST",
      body: JSON.stringify({ task, resetDocument: $("resetDoc").checked }),
    });
    $("composerText").value = "";
    render(data.state);
    toast("Incarico assegnato: la squadra è al lavoro.");
  } catch (err) { toast(err.message, true); }
});

$("nudgeBtn").addEventListener("click", async () => {
  const message = $("composerText").value.trim();
  if (!message) return toast("Scrivi prima la direttiva.", true);
  try {
    const data = await api("/api/jobs/nudge", {
      method: "POST",
      body: JSON.stringify({ message }),
    });
    $("composerText").value = "";
    render(data.state);
    toast(data.resumed ? "Direttiva inviata: l'ufficio ha ripreso il lavoro." : "Direttiva registrata: sarà letta al prossimo turno.");
  } catch (err) { toast(err.message, true); }
});

$("composerText").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    (currentState && currentState.job.running ? $("nudgeBtn") : $("assignBtn")).click();
  }
});

$("stopBtn").addEventListener("click", async () => {
  try {
    const data = await api("/api/jobs/stop", { method: "POST", body: "{}" });
    render(data.state);
    toast("Stop inviato: il ciclo si interrompe subito.");
  } catch (err) { toast(err.message, true); }
});

$("resetBtn").addEventListener("click", async () => {
  if (!confirm("Azzerare chat, documento e incarico corrente? La squadra resta.")) return;
  try {
    const data = await api("/api/reset", { method: "POST", body: "{}" });
    lastChatSignature = "";
    render(data.state);
    toast("Ufficio azzerato.");
  } catch (err) { toast(err.message, true); }
});

$("copyBtn").addEventListener("click", async () => {
  if (!currentState) return;
  try {
    await navigator.clipboard.writeText(currentState.deliverable.content || "");
    toast("Markdown copiato negli appunti.");
  } catch {
    toast("Copia non riuscita: usa la vista Markdown e copia manualmente.", true);
  }
});

$("downloadBtn").addEventListener("click", () => {
  if (!currentState) return;
  const d = currentState.deliverable;
  const slug = (d.title || "deliverable").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"") || "deliverable";
  const blob = new Blob([d.content || ""], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = slug + ".md";
  a.click();
  URL.revokeObjectURL(a.href);
});

$("viewPreview").addEventListener("click", () => { showRaw = false; if (currentState) renderDoc(currentState); });
$("viewRaw").addEventListener("click", () => { showRaw = true; if (currentState) renderDoc(currentState); });

// ---------- Agent modal ----------
let editingAgentId = null;

function openAgentModal(agentId){
  editingAgentId = agentId || null;
  const agent = agentId && currentState ? currentState.agents.find(a => a.id === agentId) : null;
  $("modalTitle").textContent = agent ? `Scheda di ${agent.name}` : "Assumi un nuovo agente";
  $("fName").value = agent ? agent.name : "";
  $("fRole").value = agent ? agent.role : "";
  $("fDesk").value = agent ? agent.desk : "";
  $("fAvatar").value = agent ? (agent.avatar || "") : "🪑";
  $("fColor").value = agent && /^#[0-9a-fA-F]{6}$/.test(agent.color || "") ? agent.color : "#39d0d8";
  $("fPersona").value = agent ? agent.persona : "";
  $("deleteAgentBtn").style.display = agent ? "inline-block" : "none";
  $("agentOverlay").classList.add("open");
  $("fName").focus();
}
function closeAgentModal(){ $("agentOverlay").classList.remove("open"); editingAgentId = null; }

$("hireBtn").addEventListener("click", () => openAgentModal(null));
$("cancelAgentBtn").addEventListener("click", closeAgentModal);
$("agentOverlay").addEventListener("click", (e) => { if (e.target === $("agentOverlay")) closeAgentModal(); });

$("saveAgentBtn").addEventListener("click", async () => {
  const payload = {
    name: $("fName").value.trim(),
    role: $("fRole").value.trim(),
    desk: $("fDesk").value.trim(),
    avatar: $("fAvatar").value.trim() || "🪑",
    color: $("fColor").value,
    persona: $("fPersona").value.trim(),
  };
  if (!payload.name || !payload.role || !payload.desk || !payload.persona) {
    return toast("Nome, ruolo, postazione e istruzioni sono obbligatori.", true);
  }
  try {
    const data = editingAgentId
      ? await api(`/api/agents/${encodeURIComponent(editingAgentId)}`, { method: "PUT", body: JSON.stringify(payload) })
      : await api("/api/agents", { method: "POST", body: JSON.stringify(payload) });
    render(data.state);
    closeAgentModal();
    toast(editingAgentId ? "Scheda agente aggiornata." : `${payload.name} è stato assunto. Benvenuto in ufficio!`);
  } catch (err) { toast(err.message, true); }
});

$("deleteAgentBtn").addEventListener("click", async () => {
  if (!editingAgentId) return;
  const agent = currentState.agents.find(a => a.id === editingAgentId);
  if (!confirm(`Licenziare ${agent ? agent.name : "questo agente"}? La sua scrivania resterà libera.`)) return;
  try {
    const data = await api(`/api/agents/${encodeURIComponent(editingAgentId)}`, { method: "DELETE" });
    render(data.state);
    closeAgentModal();
    toast("Agente licenziato.");
  } catch (err) { toast(err.message, true); }
});

// ---------- Boot ----------
$("loginBtn").addEventListener("click", doLogin);
$("loginToken").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); doLogin(); }
});
$("logoutBtn").addEventListener("click", doLogout);

(async function boot(){
  try {
    const session = await api("/api/session");
    if (session.authenticated) {
      await enterOffice();
    } else {
      showLogin();
    }
  } catch {
    showLogin("Server non raggiungibile: controlla che l'ufficio sia acceso.");
  }
})();
