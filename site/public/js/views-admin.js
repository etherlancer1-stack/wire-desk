// Wire Desk 3.0 — Command Centre + Administration views.
(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, fmt, time, ago, icon, api, toast, state, badge } = WD;

  const STATUS_ICON = { online: "check", configuration_required: "sliders", degraded: "alert", offline: "x", checking: "clock" };

  /* ================= DASHBOARD ================= */
  WD.renderers.dashboard = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading command centre…");
    const [cfg, ov, learn, aiSt, health, act, toolsRes] = await Promise.all([
      api("/api/v1/config/public"), api("/api/v1/admin/overview"), api("/api/v1/learning/status"),
      api("/api/v1/ai/status"), api("/api/v1/health/detailed"), api("/api/v1/activity?limit=12"), api("/api/v1/tools"),
    ]);
    if (!state.user) return;
    const o = (ov.ok && ov.data) || {};
    const ls = (learn.ok && learn.data) || {};
    const ai = (aiSt.ok && aiSt.data) || {};
    const h = (health.ok && health.data) || { checks: [], counts: {} };
    const tools = (toolsRes.ok && toolsRes.data && toolsRes.data.tools) || [];
    const cfgD = (cfg.ok && cfg.data) || {};
    const events = (act.ok && act.data && act.data.events) || [];
    if (!state.opsEvents.length && events.length) state.opsEvents = events.slice();
    const operational = tools.filter((t) => t.availability === "operational").length;
    const needsSetup = (h.checks || []).filter((c) => c.status === "configuration_required").length;
    const checksHtml = (h.checks || []).map((c) => `<div class="diag"><span class="dot ${c.status === "online" ? "ok" : c.status === "offline" ? "bad" : "warn"}"></span><strong>${esc(c.name)}</strong><span style="margin-left:auto">${badge(c.status)}</span></div>`).join("");
    const live = ai.mode === "live";
    $("#content").innerHTML = `${WD.pageHead("dashboard", `<button class="btn sm" id="dashAsk">${icon("sparkles", 14)} Ask AI</button><button class="btn ghost sm" id="dashPalette">Commands <span class="kbd">Ctrl K</span></button>`)}
      <div class="hero">
        <div>
          <div class="eyebrow">Command Centre · ${esc(cfgD.mode || "cloud")} · v${esc(cfgD.version || "3.0.0")}</div>
          <h2>Your AI operating system.</h2>
          <p>One assistant across the whole console. Five layers: command centre, AI intelligence, specialized tools, development studio and administration. ${needsSetup ? `${needsSetup} integration(s) need setup before every feature is on.` : "Every configured layer is online."}</p>
        </div>
        <div class="row"><button class="btn" data-goto="assistant">Open Assistant</button><button class="btn ghost" data-goto="projects">New project</button></div>
      </div>
      <div class="grid cols-3">
        <div class="panel stat"><span class="label">Workspaces</span><span class="value">${esc(o.workspaces ?? "—")}</span><span class="sub">tenant scoped</span></div>
        <div class="panel stat"><span class="label">Agent + Hermes runs</span><span class="value">${esc(o.runs ?? "—")}</span><span class="sub">${esc(o.hermes_runs ?? 0)} Hermes runs</span></div>
        <div class="panel stat"><span class="label">Scans</span><span class="value">${esc(o.scans ?? "—")}</span><span class="sub">scope checked</span></div>
        <div class="panel stat"><span class="label">Active lessons</span><span class="value">${esc(ls.active_lessons ?? "—")}</span><span class="sub">${esc(ls.total_uses ?? 0)} uses · ${esc(Number(ls.avg_score || 0).toFixed(2))} avg score</span></div>
        <div class="panel stat"><span class="label">Chats</span><span class="value">${esc((h.counts || {}).chats ?? "—")}</span><span class="sub">${live ? "live model on" : "built-in mode"}</span></div>
        <div class="panel stat"><span class="label">Tools operational</span><span class="value">${esc(operational)} / ${esc(tools.length)}</span><span class="sub">${esc(needsSetup)} need setup</span></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <div class="panel-head"><h3>System status</h3><a class="btn ghost sm" href="#/health">Open health</a></div>
          <div style="border:1px solid var(--border);border-radius:var(--radius-sm);overflow:hidden">${checksHtml || `<div class="empty">No health data.</div>`}</div>
          <div class="row" style="margin-top:12px">${["policy", "memory", "tools", "model", "learning"].map((l) => `<span class="badge ${live ? "ok" : ""}">${l}</span>`).join("")}</div>
        </div>
        <div class="panel">
          <h3>Quick actions</h3>
          <p class="hint">Jump into a workspace or start a task.</p>
          <div class="row">
            <button class="btn ghost sm" data-goto="hermes">${icon("bot", 13)} Run Hermes</button>
            <button class="btn ghost sm" data-goto="agents">${icon("users", 13)} Agents</button>
            <button class="btn ghost sm" data-goto="scans">${icon("radar", 13)} New scan</button>
            <button class="btn ghost sm" data-goto="code">${icon("code", 13)} Review code</button>
            <button class="btn ghost sm" data-goto="projects">${icon("folder", 13)} Projects</button>
            <button class="btn ghost sm" data-goto="support">${icon("support", 13)} Support</button>
            <button class="btn ghost sm" data-goto="learning">${icon("brain", 13)} Learning</button>
            <button class="btn ghost sm" data-goto="models">${icon("cpu", 13)} Models</button>
          </div>
          <div class="divider" style="margin:14px 0"></div>
          <h3>Ops room</h3>
          <p class="hint">Members online in the shared lobby. Presence is live and is not stored.</p>
          <div class="members row" id="opsMembers"><span class="muted" style="font-size:12px">Connecting…</span></div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Live activity</h3><a class="btn ghost sm" href="#/activity">All activity</a></div>
        <p class="hint">Your latest events, plus live events from other signed-in members in the lobby.</p>
        <div class="list" id="opsFeed"></div>
      </div>`;
    $$("[data-goto]").forEach((b) => b.addEventListener("click", () => WD.navigate(b.dataset.goto)));
    $("#dashAsk").addEventListener("click", () => WD.navigate("assistant"));
    $("#dashPalette").addEventListener("click", () => WD.openPalette());
    WD.renderOps();
    if (WD.refreshNotifications) WD.refreshNotifications();
  };

  /* ================= ACTIVITY ================= */
  let actFilter = "";
  WD.renderers.activity = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading activity…");
    const r = await api("/api/v1/activity?limit=100");
    if (!state.user) return;
    const events = (r.ok && r.data && r.data.events) || [];
    const paint = () => {
      const q = actFilter.trim().toLowerCase();
      const list = events.filter((e) => !q || String(e.title + " " + (e.detail || "") + " " + (e.actor || "")).toLowerCase().includes(q));
      const box = $("#actList");
      if (box) box.innerHTML = list.map((e) => `<div class="item"><div><div class="item-title">${esc(e.title)}</div><div class="meta">${esc(e.detail || "")}${e.actor ? " · " + esc(e.actor) : ""}</div></div><span class="meta" style="white-space:nowrap">${esc(time(e.at))}</span></div>`).join("") || `<div class="empty">No matching activity.</div>`;
    };
    $("#content").innerHTML = `${WD.pageHead("activity")}
      <div class="panel">
        <div class="panel-head"><h3>All events</h3><span class="dim" style="font-size:12px">${events.length} event(s)</span></div>
        <input id="actSearch" placeholder="Filter activity…" value="${esc(actFilter)}" style="max-width:320px;margin-bottom:12px" aria-label="Filter activity">
        <div class="list" id="actList"></div>
      </div>`;
    const inp = $("#actSearch");
    inp.addEventListener("input", (e) => { actFilter = e.target.value; paint(); });
    paint();
  };

  /* ================= TOOL REGISTRY ================= */
  let toolFilter = "all";
  let toolQuery = "";
  WD.renderers.tools = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading tool registry…");
    const r = await api("/api/v1/tools");
    if (!state.user) return;
    const tools = (r.ok && r.data && r.data.tools) || [];
    const cats = ["all", ...new Set(tools.map((t) => t.category))];
    const paint = () => {
      const q = toolQuery.trim().toLowerCase();
      const list = tools.filter((t) => (toolFilter === "all" || t.category === toolFilter) && (!q || String(t.name + " " + t.id + " " + t.description).toLowerCase().includes(q)));
      const grid = $("#toolGrid");
      if (!grid) return;
      grid.innerHTML = list.map((t) => `<div class="panel" style="display:flex;flex-direction:column;gap:8px">
          <div class="row between"><strong>${esc(t.name)}</strong>${badge(t.availability)}</div>
          <div class="meta dim" style="font-size:12px">${esc(t.id)} · v${esc(t.version || "1.0.0")} · ${esc(t.category)}</div>
          <p class="hint" style="margin:0">${esc(t.description)}</p>
          ${t.endpoint ? `<div class="meta"><code>${esc(t.endpoint)}</code></div>` : ""}
          <div class="row" style="margin-top:auto">${(t.input || []).map((i) => `<span class="badge">${esc(i)}</span>`).join("")}${(t.needs || []).map((k) => `<span class="badge warn">${esc(k)}</span>`).join("")}<span class="badge ${t.health === "online" ? "ok" : "warn"}">health: ${esc(t.health)}</span></div>
        </div>`).join("") || `<div class="empty">No tools match.</div>`;
      const count = $("#toolCount"); if (count) count.textContent = `${list.length} of ${tools.length} tool(s)`;
    };
    $("#content").innerHTML = `${WD.pageHead("tools")}
      <div class="notice">Only tools with <strong>operational</strong> availability can act now. Tools marked <em>simulated</em>, <em>placeholder</em>, <em>catalog</em> or <em>configuration required</em> say so in their card. Health is real.</div>
      <div class="panel">
        <div class="row between" style="margin-bottom:12px">
          <div class="tabs" id="toolTabs">${cats.map((c) => `<button data-tcat="${esc(c)}" class="${c === toolFilter ? "active" : ""}">${esc(c === "all" ? "All" : c)}</button>`).join("")}</div>
          <input id="toolSearch" placeholder="Filter tools…" value="${esc(toolQuery)}" style="max-width:240px" aria-label="Filter tools">
        </div>
        <div class="row" style="margin-bottom:10px"><span class="dim" style="font-size:12px" id="toolCount"></span></div>
        <div class="grid cols-3" id="toolGrid"></div>
      </div>`;
    $("#toolTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tcat]"); if (!b) return; toolFilter = b.dataset.tcat; $$("#toolTabs button").forEach((x) => x.classList.toggle("active", x === b)); paint(); });
    $("#toolSearch").addEventListener("input", (e) => { toolQuery = e.target.value; paint(); });
    paint();

    // Offline tools panel
    const offlinePanel = document.createElement('div');
    offlinePanel.className = 'panel';
    offlinePanel.style.marginTop = '16px';
    offlinePanel.innerHTML = `
      <h3>Offline tools (no key needed)</h3>
      <div class="grid cols-2">
        <div>
          <label class="field">Base64 encode<input id="b64in" placeholder="text"></label>
          <button class="btn sm" id="b64encBtn">Encode</button>
          <div id="b64out" class="muted" style="margin-top:4px"></div>
        </div>
        <div>
          <label class="field">SHA-256 hash<input id="hashin" placeholder="text"></label>
          <button class="btn sm" id="hashBtn">Hash</button>
          <div id="hashout" class="muted" style="margin-top:4px"></div>
        </div>
        <div>
          <label class="field">JWT decode<input id="jwtin" placeholder="token"></label>
          <button class="btn sm" id="jwtBtn">Decode</button>
          <div id="jwtout" class="muted" style="margin-top:4px"></div>
        </div>
        <div>
          <label class="field">DNS lookup<input id="dnsin" placeholder="domain"></label>
          <button class="btn sm" id="dnsBtn">Lookup</button>
          <div id="dnsout" class="muted" style="margin-top:4px"></div>
        </div>
      </div>`;
    $("#content").appendChild(offlinePanel);
    $("#b64encBtn").addEventListener('click', async () => {
      const r = await api('/api/v1/tools/run', { method: 'POST', body: { action: 'base64-encode', text: $("#b64in").value } });
      $("#b64out").textContent = r.ok ? r.data.result : (r.error && r.error.message);
    });
    $("#hashBtn").addEventListener('click', async () => {
      const r = await api('/api/v1/tools/run', { method: 'POST', body: { action: 'hash', text: $("#hashin").value, algo: 'SHA-256' } });
      $("#hashout").textContent = r.ok ? r.data.result : (r.error && r.error.message);
    });
    $("#jwtBtn").addEventListener('click', async () => {
      const r = await api('/api/v1/tools/run', { method: 'POST', body: { action: 'jwt-decode', token: $("#jwtin").value } });
      $("#jwtout").textContent = r.ok ? JSON.stringify(r.data.payload) : (r.error && r.error.message);
    });
    $("#dnsBtn").addEventListener('click', async () => {
      const r = await api('/api/v1/tools/run', { method: 'POST', body: { action: 'dns-lookup', domain: $("#dnsin").value } });
      $("#dnsout").textContent = r.ok ? JSON.stringify(r.data.answers) : (r.error && r.error.message);
    });
  };

  /* ================= MODELS & PROVIDERS ================= */
  WD.renderers.models = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading model router…");
    const [m, h, st] = await Promise.all([api("/api/v1/models"), api("/api/v1/health/detailed"), api("/api/v1/ai/status")]);
    if (!state.user) return;
    const md = (m.ok && m.data) || { mode: "offline", models: [], providers: [] };
    const usage = (st.ok && st.data && st.data.usage) || null;
    const checks = (h.ok && h.data && h.data.checks) || [];
    const aiCheck = checks.find((c) => c.id === "ai") || {};
    const live = md.mode === "live";
    const modelRows = (md.models || []).map((x) => `<tr><td><strong>${esc(x.label)}</strong></td><td><code>${esc(x.id)}</code></td><td>${esc(x.provider)}</td><td>${x.default ? `<span class=\"badge ok\">default</span>` : `<span class=\"badge\">option</span>`}</td><td>${x.usable === false ? `<span class=\"badge warn\">needs key</span>` : (x.usable === true ? `<span class=\"badge ok\">usable</span>` : (live ? `<span class=\"badge ok\">available</span>` : `<span class=\"badge warn\">key needed</span>`))}</td></tr>`).join("");
    $("#content").innerHTML = `${WD.pageHead("models")}
      <div class="status-card ${live ? "online" : "configuration_required"}">
        <div class="si">${icon("cpu", 17)}</div>
        <div><div class="sc-name">AI model layer ${badge(live ? "online" : "configuration_required")}</div><div class="sc-detail">${esc(aiCheck.detail || (live ? "Live model connected." : "Built-in assistant is active."))}</div></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Model router</h3>
          <p class="hint">Wire Desk calls any OpenAI-compatible provider with tool calling. It tries configured providers in order and falls back to the built-in brain if a provider fails, so chat stays available. Keys stay on the server and never reach the browser.</p>
          <div class="kv">
            <div class="k">Mode</div><div>${badge(live ? "live" : "offline")}</div>
            <div class="k">Active provider</div><div>${esc(md.provider || "built-in")}</div>
            <div class="k">Default model</div><div><code>${esc(md.model || "wire-desk-local-brain")}</code></div>
            <div class="k">Configured</div><div>${(md.providers || []).map((p) => `<span class="badge">${esc(p.name)} · ${esc(p.model)}</span>`).join(" ") || `<span class="dim">none</span>`}</div>
            <div class="k">Chat limit today</div><div>${usage ? `${esc(usage.used)} / ${esc(usage.limit)} messages used · ${esc(usage.remaining)} left · resets at 00:00 UTC` : "—"}</div>
            <div class="k">Features</div><div class="row"><span class="badge">tool calling</span><span class="badge">fallback</span><span class="badge">timeout</span><span class="badge">retry</span><span class="badge">usage in runs</span></div>
          </div>
          <div class="divider" style="margin:14px 0"></div>
          <h3>Turn on a live model</h3>
          <p class="hint">Add one of these secrets in <strong>Sites → Secrets</strong> (production), then reload.</p>
          <div class="list">
            <div class="item"><div><strong>OpenRouter</strong><div class="meta"><code>OPENROUTER_API_KEY</code> · optional <code>OPENROUTER_MODEL</code> · <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">get a key</a></div></div><span class="badge">OpenAI-compatible</span></div>
            <div class="item"><div><strong>OpenAI</strong><div class="meta"><code>OPENAI_API_KEY</code> · optional <code>OPENAI_BASE_URL</code> · <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">get a key</a></div></div><span class="badge">OpenAI-compatible</span></div>
            <div class="item"><div><strong>Bazaarlink</strong><div class="meta"><code>BAZAARLINK_API_KEY</code> · optional <code>BAZAARLINK_MODEL</code></div></div><span class="badge">OpenAI-compatible</span></div>
            <div class="item"><div><strong>Any OpenAI-compatible API</strong><div class="meta"><code>AI_API_KEY</code> + <code>AI_BASE_URL</code> (for example LiteLLM, Ollama or vLLM) · optional <code>AI_MODEL</code></div></div><span class="badge">custom</span></div>
          </div>
          <div class="divider" style="margin:14px 0"></div>
          <h3>Add an AI provider key (one box)</h3>
          <p class="hint">Pick a company, paste its API key. Its models show up for every user through the router.</p>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <select id="aiProvSel" class="input" style="max-width:220px"></select>
            <input id="aiProvKey" class="input" type="password" placeholder="API key" style="flex:1;min-width:200px">
            <input id="aiProvBase" class="input" placeholder="Base URL (optional, for custom host)" style="flex:1;min-width:200px">
            <button class="btn primary sm" id="aiProvSave">Save key</button>
          </div>
          <div class="divider" style="margin:14px 0"></div>
          <h3>Add a custom model by hand</h3>
          <p class="hint">For a company not in the registry: name, base URL, model id, type.</p>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <input id="cmName" class="input" placeholder="Name" style="flex:1;min-width:140px">
            <input id="cmBase" class="input" placeholder="Base URL" style="flex:1;min-width:200px">
            <input id="cmModel" class="input" placeholder="Model id" style="flex:1;min-width:160px">
            <input id="cmKey" class="input" type="password" placeholder="API key (optional)" style="flex:1;min-width:160px">
            <select id="cmType" class="input" style="max-width:110px"><option value="text">text</option><option value="image">image</option><option value="audio">audio</option><option value="video">video</option><option value="embedding">embedding</option></select>
            <button class="btn primary sm" id="cmSave">Add model</button>
          </div>
          <div id="aiProvMsg" class="hint" style="margin-top:8px"></div>
        </div>
        <div class="panel flush">
          <div class="panel-head"><h3>Model catalog</h3><span class="dim" style="font-size:12px">${(md.models || []).length} model(s)</span></div>
          <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Label</th><th>Model ID</th><th>Provider</th><th>Role</th><th>Status</th></tr></thead><tbody>${modelRows}</tbody></table></div>
        </div>
      </div>`;
    // populate provider select
    const provSel = $("#aiProvSel");
    if (provSel) {
      const pr = await api("/api/v1/ai/providers");
      const list = (pr.ok && pr.data && pr.data.providers) || [];
      provSel.innerHTML = list.map((p) => `<option value="${esc(p.slug)}">${esc(p.name)}${p.has_key ? " (key saved)" : ""}</option>`).join("");
    }
    const msg = (t, ok) => { const el = $("#aiProvMsg"); if (el) { el.textContent = t; el.className = ok ? "hint ok" : "hint warn"; } };
    const saveBtn = $("#aiProvSave");
    if (saveBtn) saveBtn.addEventListener("click", async () => {
      const provider = provSel ? provSel.value : "";
      const key = ($("#aiProvKey") && $("#aiProvKey").value || "").trim();
      const base_url = ($("#aiProvBase") && $("#aiProvBase").value || "").trim();
      if (!provider || !key) { msg("Pick a provider and paste a key.", false); return; }
      const r = await api("/api/v1/ai/provider-key", { method: "POST", body: { provider, key, base_url } });
      msg(r.ok ? "Key saved for " + provider + "." : (r.error && r.error.message || "Failed"), !!r.ok);
      if (r.ok) { if ($("#aiProvKey")) $("#aiProvKey").value = ""; WD.renderers.models(); }
    });
    const cmSave = $("#cmSave");
    if (cmSave) cmSave.addEventListener("click", async () => {
      const body = {
        name: ($("#cmName") && $("#cmName").value || "").trim(),
        base_url: ($("#cmBase") && $("#cmBase").value || "").trim(),
        model_id: ($("#cmModel") && $("#cmModel").value || "").trim(),
        key: ($("#cmKey") && $("#cmKey").value || "").trim(),
        type: ($("#cmType") && $("#cmType").value) || "text",
        provider: "custom",
      };
      if (!body.name || !body.base_url || !body.model_id) { msg("Name, base URL and model id are required.", false); return; }
      const r = await api("/api/v1/ai/models/custom", { method: "POST", body });
      msg(r.ok ? "Custom model added." : (r.error && r.error.message || "Failed"), !!r.ok);
      if (r.ok) { ["#cmName","#cmBase","#cmModel","#cmKey"].forEach((s) => { const e = $(s); if (e) e.value = ""; }); WD.renderers.models(); }
    });
  };

  /* ================= HEALTH ================= */
  WD.renderers.health = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Running health checks…");
    const r = await api("/api/v1/health/detailed");
    if (!state.user) return;
    if (!r.ok) { $("#content").innerHTML = `${WD.pageHead("health")}<div class="notice warn">${esc(r.error.message)}</div>`; return; }
    const h = r.data;
    const counts = h.counts || {};
    const cards = (h.checks || []).map((c) => `<div class="status-card ${esc(c.status)}">
        <div class="si">${icon(STATUS_ICON[c.status] || "clock", 17)}</div>
        <div style="min-width:0"><div class="sc-name">${esc(c.name)} ${badge(c.status)}${c.latency_ms !== undefined ? `<span class="badge">${esc(c.latency_ms)} ms</span>` : ""}</div><div class="sc-detail">${esc(c.detail)}</div></div>
      </div>`).join("");
    $("#content").innerHTML = `${WD.pageHead("health", `<button class="btn sm" id="healthRefresh">${icon("refresh", 13)} Check again</button>`)}
      <div class="row"><span class="dim" style="font-size:12px">Checked ${esc(time(h.checked_at))} · service ${esc(h.service)} · v${esc(h.version)}</span></div>
      <div class="grid cols-2">${cards}</div>
      <div class="grid cols-4">
        <div class="panel stat"><span class="label">Agent runs</span><span class="value">${esc(counts.runs ?? "—")}</span><span class="sub">saved traces</span></div>
        <div class="panel stat"><span class="label">Scans</span><span class="value">${esc(counts.scans ?? "—")}</span><span class="sub">your account</span></div>
        <div class="panel stat"><span class="label">Lessons</span><span class="value">${esc(counts.lessons ?? "—")}</span><span class="sub">learning loop</span></div>
        <div class="panel stat"><span class="label">Failed runs · 24h</span><span class="value">${esc(h.recent_failures_24h ?? 0)}</span><span class="sub">${esc(counts.tickets ?? 0)} ticket(s) · ${esc(counts.chats ?? 0)} chat(s)</span></div>
      </div>
      <div class="panel">
        <h3>How to read this</h3>
        <p class="hint">Every row is a real server check. <strong>Online</strong> means it answered just now. <strong>Configuration required</strong> means the code path is ready but a secret or service is missing. <strong>Offline</strong> means a check failed. Nothing here is decorative.</p>
      </div>`;
    $("#healthRefresh").addEventListener("click", () => WD.renderers.health());
  };

  WD.renderers.system = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Running system check…");
    const r = await api("/api/v1/system/check");
    if (!state.user) return;
    if (!r.ok) { $("#content").innerHTML = `${WD.pageHead("system")}<div class="notice warn">${esc(r.error && r.error.message || "Failed")}</div>`; return; }
    const d = r.data;
    const groups = {};
    for (const c of (d.results || [])) { (groups[c.group] = groups[c.group] || []).push(c); }
    const statusIcon = { pass: "check", warn: "alert-triangle", fail: "x" };
    const cards = Object.keys(groups).map((g) => {
      const rows = groups[g].map((c) => `<div class="status-card ${esc(c.status)}">
        <div class="si">${icon(statusIcon[c.status] || "clock", 17)}</div>
        <div style="min-width:0"><div class="sc-name">${esc(c.name)} ${badge(c.status)}${c.ms ? `<span class="badge">${esc(c.ms)} ms</span>` : ""}</div><div class="sc-detail">${esc(c.detail)}</div></div>
      </div>`).join("");
      return `<div class="panel"><h3>${esc(g)}</h3><div class="grid cols-2">${rows}</div></div>`;
    }).join("");
    const needs = (d.needs_you || []).map((n) => `<div class="status-card warn"><div class="si">${icon("alert-triangle", 17)}</div><div style="min-width:0"><div class="sc-name">${esc(n.what)}</div><div class="sc-detail">${esc(n.why)} — add it at: ${esc(n.where)}</div></div></div>`).join("");
    const s = d.summary || {};
    $("#content").innerHTML = `${WD.pageHead("system", `<button class="btn sm" id="sysRefresh">${icon("refresh", 13)} Run check</button>`)}
      <div class="row"><span class="dim" style="font-size:12px">Checked ${esc(time(d.timestamp))} · ${esc(s.pass || 0)} pass · ${esc(s.warn || 0)} warn · ${esc(s.fail || 0)} fail · ${esc(s.total || 0)} total · ${esc(d.duration_ms || 0)} ms</span></div>
      ${needs ? `<div class="panel"><h3>What needs you</h3><div class="grid cols-1">${needs}</div></div>` : `<div class="notice ok">Nothing blocking. All required keys present or optional.</div>`}
      ${cards}`;
    $("#sysRefresh").addEventListener("click", () => WD.renderers.system());
  };

  /* ================= INTEGRATIONS ================= */
  WD.renderers.integrations = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading integrations…");
    const [acct, h, cfg] = await Promise.all([api("/api/v1/account"), api("/api/v1/health/detailed"), api("/api/v1/config/public")]);
    if (!state.user) return;
    const a = (acct.ok && acct.data) || {};
    const checks = (h.ok && h.data && h.data.checks) || [];
    const check = (id) => checks.find((c) => c.id === id) || { status: "configuration_required", detail: "" };
    const counts = (h.ok && h.data && h.data.counts) || {};
    const origin = location.origin;
    const rows = (list) => list.map((x) => `<div class="status-card ${esc(x.status)}"><div class="si">${icon(x.icon || "plug", 17)}</div><div><div class="sc-name">${esc(x.name)} ${badge(x.status)}</div><div class="sc-detail">${x.detail}</div></div></div>`).join("");
    const fb = check("auth-freebuff"), gg = check("auth-google"), gh = check("github"), sb = check("sandbox"), aiC = check("ai");
    $("#content").innerHTML = `${WD.pageHead("integrations")}
      <div class="panel">
        <h3>Authentication & OAuth</h3>
        <p class="hint">Sessions use HttpOnly cookies. OAuth uses state + PKCE and server-side secrets. No token is stored in the browser.</p>
        <div class="grid cols-2">
          ${rows([
            { name: "Freebuff Sign-in", status: fb.status, detail: esc(fb.detail), icon: "lock" },
            { name: "Google OAuth 2.0 / OIDC", status: gg.status, detail: esc(gg.detail), icon: "google" },
          ])}
        </div>
        <div class="notice" style="margin-top:12px"><strong>Google setup:</strong> Authorized redirect URI is <code>${esc(origin)}/auth/google/callback</code>. Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in Sites → Secrets. Tokens are checked for signature (RS256/JWKS), issuer, audience and expiry; PKCE and state are enforced. <a href="/auth/google/setup" target="_blank" rel="noopener">Open full guide</a>.</div>
      </div>
      <div class="panel">
        <h3>Connected accounts</h3>
        <p class="hint">Signed in as <strong>${esc((a.user || {}).name || (a.user || {}).email || "Member")}</strong> · provider <span class="badge">${esc((a.user || {}).provider || "freebuff")}</span></p>
        <div class="table-wrap"><table><thead><tr><th>Provider</th><th>Name</th><th>Created</th><th>Last seen</th><th>Expires</th><th></th></tr></thead><tbody>${(a.sessions || []).map((s) => `<tr><td>${esc(s.provider)} ${s.current ? `<span class="badge ok">this device</span>` : ""}</td><td>${esc(s.name || "—")}</td><td>${esc(time(s.created_at))}</td><td>${esc(ago(s.last_seen))}</td><td>${esc(time(s.expires_at))}</td><td>${s.current ? "" : `<button class="btn ghost sm" data-revoke="${esc(s.id)}">Revoke</button>`}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No web sessions. Freebuff sign-in sessions are managed by the auth provider.</td></tr>`}</tbody></table></div>
      </div>
      <div class="panel">
        <h3>Tool and service integrations</h3>
        <div class="grid cols-2">
          ${rows([
            { name: "AI model provider", status: aiC.status, detail: esc(aiC.detail), icon: "cpu" },
            { name: "GitHub", status: gh.status, detail: esc(gh.detail), icon: "github" },
            { name: "Cloud sandbox", status: sb.status, detail: esc(sb.detail), icon: "terminal" },
            { name: "Realtime lobby", status: check("realtime").status, detail: esc(check("realtime").detail), icon: "message" },
            { name: "Artex backend", status: "configuration_required", detail: "Local skill catalog is on. The Go Artex engine needs the Rust server and ARTEX_ADDR.", icon: "layers" },
            { name: "Kali host", status: "configuration_required", detail: "Catalog and simulated run are on. Real tool runs need the Rust server and Kali installed.", icon: "shield" },
          ])}
        </div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>API keys</h3>
          <p class="hint">Secrets are read from server environment only. They are never shown, never stored in the browser and never written to the repository.</p>
          <div class="list">
            ${["BAZAARLINK_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "AI_API_KEY + AI_BASE_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GITHUB_TOKEN", "SANDBOX_URL"].map((k) => `<div class="item"><div><code>${esc(k)}</code></div>${icon("key", 15)}</div>`).join("")}
          </div>
          <p class="hint" style="margin-top:10px">Set them in Freebuff: <strong>Sites → Secrets</strong>.</p>
        </div>
        <div class="panel">
          <h3>Database</h3>
          <p class="hint">Cloudflare D1 (SQLite). Every row is isolated by your account ID.</p>
          <div class="kv">
            <div class="k">Agent runs</div><div>${esc(counts.runs ?? 0)}</div>
            <div class="k">Scans</div><div>${esc(counts.scans ?? 0)}</div>
            <div class="k">Lessons</div><div>${esc(counts.lessons ?? 0)}</div>
            <div class="k">Tickets</div><div>${esc(counts.tickets ?? 0)}</div>
            <div class="k">Chats</div><div>${esc(counts.chats ?? 0)}</div>
            <div class="k">Feature flags</div><div><pre class="out" style="max-height:140px;margin:0">${esc(fmt((cfg.ok && cfg.data && cfg.data.features) || {}))}</pre></div>
          </div>
          <div class="divider" style="margin:14px 0"></div>
          <h3>Monitoring</h3>
          <p class="hint">Real checks for database, AI, realtime and integrations, with counts and failure history.</p>
          <a class="btn ghost sm" href="#/health">${icon("heart", 13)} Open System Health</a>
        </div>
      </div>`;
    $$("[data-revoke]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/account/sessions/" + encodeURIComponent(b.dataset.revoke), { method: "DELETE" });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Session revoked", "ok"); WD.renderers.integrations();
    }));

    // ---- Connector management panel ----
    const isOwner = !!(state.user && (state.user.is_owner || state.user.email === "etherlancer1@gmail.com"));
    const connRes = await api("/api/v1/integrations");
    const connectors = (connRes.ok && connRes.data && connRes.data.connectors) || [];
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.style.marginTop = "12px";
    panel.innerHTML = `<h3>Connectors (${connectors.length})</h3>
      <p class="hint">Real status per connector. Owner can set, replace, remove and test keys.</p>
      <div class="list" id="connList"></div>
      <div class="divider" style="margin:14px 0"></div>
      <h3>Custom connector (owner)</h3>
      <div class="grid cols-2">
        <div><label class="label">Name</label><input id="ccName" class="input" placeholder="My API"></div>
        <div><label class="label">Slug</label><input id="ccSlug" class="input" placeholder="my-api"></div>
        <div><label class="label">Base URL</label><input id="ccBase" class="input" placeholder="https://api.example.com/v1"></div>
        <div><label class="label">Auth type</label><select id="ccAuth" class="input"><option value="bearer">Bearer header</option><option value="header">Custom header</option><option value="query">Query param</option><option value="none">None</option></select></div>
        <div><label class="label">Auth name</label><input id="ccAuthName" class="input" placeholder="Authorization / api_key"></div>
        <div><label class="label">Key</label><input id="ccKey" class="input" type="password" placeholder="secret"></div>
      </div>
      <div class="row" style="margin-top:10px"><button class="btn primary sm" id="ccSave">Save custom</button><button class="btn ghost sm" id="ccTest">Test custom</button></div>
      <div id="ccMsg" class="muted" style="margin-top:8px;font-size:12px"></div>`;
    $("#content").appendChild(panel);
    const connList = $("#connList");
    connList.innerHTML = connectors.map((c) => `<div class="item" style="align-items:center">
      <div style="flex:1"><strong>${esc(c.name || c.slug)}</strong> <span class="badge ${c.status === 'configured' || c.status === 'ok' ? 'ok' : (c.status === 'test_failed' ? 'bad' : '')}">${esc(c.status || 'unknown')}</span>
      <div class="meta" style="font-size:11px">${esc(c.slug)} · ${esc(c.source || '')}</div></div>
      <div class="row">
        ${isOwner ? `<button class="btn ghost sm" data-conn-test="${esc(c.slug)}">Test</button>
        <button class="btn ghost sm" data-conn-set="${esc(c.slug)}">Set key</button>
        <button class="btn ghost sm" data-conn-rm="${esc(c.slug)}">Remove</button>` : ''}
      </div></div>`).join("") || `<div class="muted">No connectors.</div>`;
    $$("[data-conn-test]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/integrations/" + encodeURIComponent(b.dataset.connTest) + "/test", { method: "POST" });
      toast(r.ok ? "Test ok" : (r.error && r.error.message) || "Test failed", r.ok ? "ok" : "err");
      WD.renderers.integrations();
    }));
    $$("[data-conn-set]").forEach((b) => b.addEventListener("click", async () => {
      const v = prompt("Enter key/secret for " + b.dataset.connSet);
      if (!v) return;
      const r = await api("/api/v1/integrations/" + encodeURIComponent(b.dataset.connSet) + "/key", { method: "POST", body: { secret: v } });
      toast(r.ok ? "Key saved" : (r.error && r.error.message) || "Save failed", r.ok ? "ok" : "err");
      WD.renderers.integrations();
    }));
    $$("[data-conn-rm]").forEach((b) => b.addEventListener("click", async () => {
      toast("Remove not supported for this connector", "err");
    }));
    $("#ccSave").addEventListener("click", async () => {
      const body = { slug: $("#ccSlug").value.trim() || $("#ccName").value.trim(), name: $("#ccName").value.trim(), base_url: $("#ccBase").value.trim(), auth_type: $("#ccAuth").value, auth_header: $("#ccAuthName").value.trim() || "Authorization", key: $("#ccKey").value.trim() };
      const r = await api("/api/v1/integrations/custom", { method: "POST", body });
      $("#ccMsg").textContent = r.ok ? "Saved " + (r.data && r.data.slug) : (r.error && r.error.message) || "Save failed";
      if (r.ok) WD.renderers.integrations();
    });
    $("#ccTest").addEventListener("click", async () => {
      const slug = $("#ccSlug").value.trim() || $("#ccName").value.trim();
      if (!slug) return toast("Enter slug/name first", "err");
      const r = await api("/api/v1/integrations/" + encodeURIComponent(slug) + "/test", { method: "POST" });
      $("#ccMsg").textContent = r.ok ? "Test ok" : (r.error && r.error.message) || "Test failed";
    });

    // ---- Templates panel ----
    const templates = [
      { label: "Send me today's Bitcoin price", slug: "coingecko", action: "price", params: { ids: "bitcoin", vs_currencies: "usd" } },
      { label: "Create a GitHub issue", slug: "github", action: "create_issue", params: { owner: "octocat", repo: "Hello-World", title: "New issue", body: "Created from WIRE Desk" } },
      { label: "Translate text with DeepL", slug: "deepl", action: "translate", params: { text: "Hello world", target_lang: "ES" } },
      { label: "Send a Telegram message", slug: "telegram", action: "send", params: { chat_id: "123456", text: "Hello from WIRE Desk" } },
      { label: "Get current weather", slug: "openweather", action: "weather", params: { city: "London" } },
      { label: "List my Stripe balance", slug: "stripe", action: "balance", params: {} },
      { label: "Search the web", slug: "serpapi", action: "search", params: { q: "latest AI news" } },
      { label: "Post to Discord webhook", slug: "discord", action: "post", params: { content: "Hello from WIRE Desk" } },
      { label: "Send an email via Resend", slug: "resend", action: "send", params: { from: "onboarding@resend.dev", to: "delivered@resend.dev", subject: "Hello", html: "<p>Hello</p>" } },
      { label: "Get exchange rates", slug: "exchangerate", action: "latest", params: { base: "USD" } },
    ];
    const tplPanel = document.createElement("div");
    tplPanel.className = "panel";
    tplPanel.innerHTML = `<h3>One-click templates</h3><p class="hint">Fill the Run panel with a ready action.</p><div class="row" style="gap:6px;flex-wrap:wrap" id="tplBtns"></div>`;
    $("#content").appendChild(tplPanel);
    const tplBtns = tplPanel.querySelector("#tplBtns");
    if (tplBtns) {
      tplBtns.innerHTML = templates.map((t, i) => `<button class="btn ghost sm" data-tpl="${i}">${esc(t.label)}</button>`).join("");
      tplBtns.querySelectorAll("[data-tpl]").forEach((b) => {
        b.addEventListener("click", () => {
          const t = templates[Number(b.dataset.tpl)];
          if (runSlug) { runSlug.value = t.slug; refreshActions(); }
          if (runAction) runAction.value = t.action;
          const rp = $("#runParams"); if (rp) rp.value = JSON.stringify(t.params || {}, null, 2);
          toast("Filled: " + t.label, "ok");
        });
      });
    }

    // ---- Run panel ----
    const runPanel = document.createElement("div");
    runPanel.className = "panel";
    runPanel.innerHTML = `
      <h3>Run an integration</h3>
      <p class="hint">Pick a connected app, choose an action, fill inputs, run it.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <select id="runSlug" class="input" style="min-width:180px"></select>
        <select id="runAction" class="input" style="min-width:180px"></select>
        <button class="btn primary sm" id="runBtn">Run</button>
      </div>
      <div id="runInputs" style="margin-top:10px"></div>
      <pre class="out" id="runOut" style="margin-top:10px;max-height:300px;overflow:auto"></pre>`;
    $("#content").appendChild(runPanel);

    const connRes2 = await api("/api/v1/integrations");
    const conns = (connRes2.ok && connRes2.data && connRes2.data.connectors) || [];
    const runSlug = $("#runSlug");
    const runAction = $("#runAction");
    const runInputs = $("#runInputs");
    const runOut = $("#runOut");
    if (runSlug) {
      runSlug.innerHTML = conns.map((c) => `<option value="${esc(c.slug)}">${esc(c.name || c.slug)} (${esc(c.status || '')})</option>`).join("") || `<option value="">No connectors</option>`;
    }
    const refreshActions = () => {
      const slug = runSlug && runSlug.value;
      const c = conns.find((x) => x.slug === slug);
      const acts = (c && c.actions) || {};
      if (runAction) runAction.innerHTML = Object.keys(acts).map((a) => `<option value="${esc(a)}">${esc(a)} - ${esc(acts[a].desc || '')}</option>`).join("") || `<option value="">No actions</option>`;
      if (runInputs) runInputs.innerHTML = `<label class="field">Params (JSON) <textarea id="runParams" rows="3" placeholder='{"city":"London"}'></textarea></label>`;
    };
    if (runSlug) runSlug.addEventListener("change", refreshActions);
    refreshActions();
    const runBtn = $("#runBtn");
    if (runBtn) runBtn.addEventListener("click", async () => {
      const slug = runSlug.value;
      const action = runAction.value;
      const params = {};
      try { Object.assign(params, JSON.parse(($("#runParams") && $("#runParams").value) || "{}")); } catch (e) {}
      if (runOut) runOut.textContent = "Running…";
      const r = await api("/api/v1/integrations/run", { method: "POST", body: { slug, action, params } });
      if (runOut) runOut.textContent = r.ok ? JSON.stringify(r.data, null, 2) : ((r.error && r.error.message) || "Failed");
    });

    // ---- App catalog panel ----
    const catPanel = document.createElement("div");
    catPanel.className = "panel";
    catPanel.innerHTML = `
      <h3>App catalog</h3>
      <p class="hint">Search 5,000+ apps and services. Paste an API key in one box to connect an app for everyone.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <input id="catSearch" class="input" placeholder="Search apps… (weather, payment, stripe, currency)" style="flex:1;min-width:200px">
        <span class="badge" id="catCount">0 apps</span>
      </div>
      <div id="catChips" class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px"></div>
      <div id="catList" class="list"></div>
      <div class="row" style="margin-top:10px;gap:8px">
        <button class="btn ghost sm" id="catPrev">Prev</button>
        <span id="catPage" class="muted" style="font-size:12px"></span>
        <button class="btn ghost sm" id="catNext">Next</button>
        <button class="btn sm" id="catSeed">Seed from file</button>
        <span id="catSeedMsg" class="muted" style="font-size:12px"></span>
      </div>`;
    $("#content").appendChild(catPanel);

    const catState = { page: 1, limit: 25, q: "", category: "", total: 0, pages: 1 };

    async function loadCats() {
      const r = await api("/api/v1/integrations/categories");
      if (!r.ok) return;
      const cats = (r.data && r.data.categories) || [];
      const chips = $("#catChips");
      if (!chips) return;
      chips.innerHTML = `<button class="btn ${!catState.category ? 'primary' : 'ghost'} sm" data-cat="">All</button>` +
        cats.map((c) => `<button class="btn ${catState.category === c.category ? 'primary' : 'ghost'} sm" data-cat="${esc(c.category)}">${esc(c.category)} (${c.count})</button>`).join("");
      chips.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => {
        catState.category = b.dataset.cat; catState.page = 1; loadCatList(); loadCats();
      }));
    }

    const seedBtn = $("#catSeed");
    if (seedBtn) seedBtn.addEventListener("click", async () => {
      const msg = $("#catSeedMsg");
      if (msg) msg.textContent = "Loading file…";
      let data;
      try { const r = await fetch("/seed/catalog-10k.json"); data = await r.json(); } catch (e) { if (msg) msg.textContent = "File load failed"; return; }
      const rows = Array.isArray(data) ? data : [];
      const BATCH = 500;
      let totalInserted = 0;
      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH);
        const r = await api("/api/v1/integrations/catalog/seed-batch", { method: "POST", body: { rows: batch } });
        if (!r.ok) { if (msg) msg.textContent = (r.error && r.error.message) || "Seed failed"; return; }
        totalInserted += (r.data && r.data.inserted) || 0;
        if (msg) msg.textContent = `Seeded ${i + batch.length}/${rows.length} (inserted ${totalInserted})`;
      }
      if (msg) msg.textContent = `Done. Inserted ${totalInserted}. Total now ${rows.length}.`;
      loadCats(); loadCatList();
    });

    async function loadCatList() {
      const params = new URLSearchParams({ page: catState.page, limit: catState.limit });
      if (catState.q) params.set("q", catState.q);
      if (catState.category) params.set("category", catState.category);
      const r = await api("/api/v1/integrations/catalog?" + params.toString());
      if (!r.ok) { toast((r.error && r.error.message) || "Failed", "err"); return; }
      const d = r.data || {};
      catState.total = d.total || 0; catState.pages = d.pages || 1;
      const countEl = $("#catCount"); if (countEl) countEl.textContent = catState.total + " apps";
      const pageEl = $("#catPage"); if (pageEl) pageEl.textContent = "Page " + catState.page + " / " + catState.pages;
      const list = $("#catList");
      if (!list) return;
      const items = d.items || [];
      if (!items.length) { list.innerHTML = `<div class="muted">No apps found.</div>`; return; }
      list.innerHTML = items.map((it) => `
        <div class="item" style="align-items:flex-start;gap:8px">
          <div style="flex:1;min-width:0">
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <strong>${esc(it.name)}</strong>
              <span class="badge">${esc(it.category)}</span>
              ${it.has_connector ? `<span class="badge ok">actions defined</span>` : `<span class="badge">key saved, actions not defined yet</span>`}
              ${it.status === 'connected' ? `<span class="badge ok">connected</span>` : `<span class="badge warn">needs key</span>`}
            </div>
            <div class="meta" style="font-size:11px;margin-top:2px">${esc(it.description || '').slice(0,140)}</div>
            ${it.docs_url ? `<a href="${esc(it.docs_url)}" target="_blank" rel="noopener" style="font-size:11px">Docs</a>` : ""}
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;min-width:180px">
            <input class="input" data-cat-key="${esc(it.slug)}" placeholder="${esc(it.key_hint || (it.auth_style === "bearer" ? "Paste API token" : it.auth_style === "basic" ? "Paste username:password or API key" : it.auth_style === "query" ? "Paste API key" : it.auth_style === "path" ? "Paste API key" : it.auth_style === "header" ? "Paste API key" : it.auth_style === "none" ? "No key needed (webhook URL)" : "Paste API key"))}" style="font-size:12px">
            <div class="row" style="gap:4px">
              <button class="btn primary sm" data-cat-save="${esc(it.slug)}">Save</button>
              <button class="btn ghost sm" data-cat-test="${esc(it.slug)}">Test</button>
              <button class="btn ghost sm" data-cat-rm="${esc(it.slug)}">Remove</button>
            </div>
          </div>
        </div>`).join("");
      list.querySelectorAll("[data-cat-save]").forEach((b) => b.addEventListener("click", async () => {
        const slug = b.dataset.catSave;
        const inp = list.querySelector('[data-cat-key="' + slug + '"]');
        const v = (inp && inp.value || "").trim();
        if (!v) return toast("Enter a key", "err");
        const r = await api("/api/v1/integrations/" + encodeURIComponent(slug) + "/key", { method: "POST", body: { secret: v } });
        toast(r.ok ? "Key saved" : ((r.error && r.error.message) || "Save failed"), r.ok ? "ok" : "err");
        if (r.ok) loadCatList();
      }));
      list.querySelectorAll("[data-cat-test]").forEach((b) => b.addEventListener("click", async () => {
        const slug = b.dataset.catTest;
        const r = await api("/api/v1/integrations/" + encodeURIComponent(slug) + "/test", { method: "POST" });
        toast(r.ok ? "Test ok" : ((r.error && r.error.message) || "No live test for this app; key saved status only"), r.ok ? "ok" : "info");
      }));
      list.querySelectorAll("[data-cat-rm]").forEach((b) => b.addEventListener("click", async () => {
        const slug = b.dataset.catRm;
        const r = await api("/api/v1/integrations/" + encodeURIComponent(slug) + "/key", { method: "DELETE" });
        toast(r.ok ? "Key removed" : ((r.error && r.error.message) || "Remove failed"), r.ok ? "ok" : "err");
        if (r.ok) loadCatList();
      }));
    }

    let searchTimer = null;
    const searchInput = $("#catSearch");
    if (searchInput) searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { catState.q = searchInput.value.trim(); catState.page = 1; loadCatList(); }, 300);
    });
    const prevBtn = $("#catPrev"); if (prevBtn) prevBtn.addEventListener("click", () => { if (catState.page > 1) { catState.page--; loadCatList(); } });
    const nextBtn = $("#catNext"); if (nextBtn) nextBtn.addEventListener("click", () => { if (catState.page < catState.pages) { catState.page++; loadCatList(); } });

    loadCats();
    loadCatList();
  };

  /* ================= SETTINGS ================= */
  const ACCENTS = ["#FFFFFF", "#D4D4D4", "#A0A0A0", "#6B6B6B", "#F87171", "#9CA3AF", "#737373", "#525252"];
  WD.renderers.settings = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading settings…");
    const [acct, prefsRes] = await Promise.all([api("/api/v1/account"), api("/api/v1/preferences")]);
    if (!state.user) return;
    const a = (acct.ok && acct.data) || {};
    const u = a.user || state.user;
    const p = state.prefs;
    const themeCards = WD.THEMES.map((t) => `<button type="button" class="theme-card ${p.theme === t.id ? "active" : ""}" data-theme-pick="${esc(t.id)}">
        <div class="theme-prev" style="background:${t.prev[0]}"><div style="background:${t.prev[1]};border-right:1px solid rgba(128,128,128,.3)"></div><div style="padding:8px"><div style="width:60%;height:6px;border-radius:4px;background:${t.id === "custom" ? p.accent : t.prev[2]}"></div><div style="width:85%;height:5px;border-radius:4px;background:rgba(128,128,128,.35);margin-top:6px"></div><div style="width:45%;height:5px;border-radius:4px;background:rgba(128,128,128,.25);margin-top:5px"></div></div></div>
        <div><div class="tc-name">${esc(t.name)}</div><div class="tc-sub">${esc(t.sub)}</div></div>
      </button>`).join("");
    const swatches = ACCENTS.map((c) => `<button type="button" class="swatch ${p.accent.toLowerCase() === c.toLowerCase() ? "active" : ""}" style="background:${c}" data-accent="${c}" title="${c}" aria-label="Accent ${c}"></button>`).join("");
    const sessions = a.sessions || [];
    const roleRes = await api("/api/v1/admin/role");
    const role = (roleRes.ok && roleRes.data && roleRes.data.role) || 'user';
    const isOwner = !!(state.user && (state.user.is_owner || state.user.sub === 'owner' || (state.user.email || '').toLowerCase() === 'etherlancer1@gmail.com'));
    const isAdmin = isOwner || role === 'admin' || role === 'developer';
    const tabs = [`<button class="btn ghost sm tabBtn active" data-tab="user">My settings</button>`];
    if (isAdmin) tabs.push(`<button class="btn ghost sm tabBtn" data-tab="admin">Admin settings</button>`);
    if (isOwner) tabs.push(`<button class="btn ghost sm tabBtn" data-tab="owner">Owner settings</button>`);
    const tabBar = `<div class="row" style="margin-bottom:12px;gap:6px">${tabs.join('')}</div>`;
    $("#content").innerHTML = `${WD.pageHead("settings")}
      ${tabBar}
      <div class="tabPanel" data-tab="user">
      <div class="panel">
        <h3>Appearance</h3>
        <p class="hint">Aether design system. Changes apply at once and are saved to your account.</p>
        <div class="eyebrow">Theme</div>
        <div class="theme-grid" style="margin-bottom:16px">${themeCards}</div>
        <div class="grid cols-2">
          <div class="stack">
            <div><div class="eyebrow">Accent color</div><div class="row"><div class="swatches">${swatches}</div><input type="color" id="accentPick" value="${esc(p.accent)}" aria-label="Custom accent color"></div></div>
            <div class="row">
              <label class="field">Density<select id="prefDensity"><option value="compact" ${p.density === "compact" ? "selected" : ""}>Compact</option><option value="comfortable" ${p.density === "comfortable" ? "selected" : ""}>Comfortable</option><option value="spacious" ${p.density === "spacious" ? "selected" : ""}>Spacious</option></select></label>
              <label class="field">Font size<select id="prefFont"><option value="sm" ${p.font === "sm" ? "selected" : ""}>Small</option><option value="md" ${p.font === "md" ? "selected" : ""}>Medium</option><option value="lg" ${p.font === "lg" ? "selected" : ""}>Large</option></select></label>
            </div>
          </div>
          <div class="stack">
            <div class="row">
              <label class="field">Sidebar<select id="prefSidebar"><option value="expanded" ${p.sidebar === "expanded" ? "selected" : ""}>Expanded</option><option value="collapsed" ${p.sidebar === "collapsed" ? "selected" : ""}>Collapsed</option></select></label>
              <label class="field">Layout width<select id="prefLayout"><option value="comfortable" ${p.layout === "comfortable" ? "selected" : ""}>Comfortable</option><option value="wide" ${p.layout === "wide" ? "selected" : ""}>Wide</option></select></label>
            </div>
            <label class="check"><input type="checkbox" id="prefAnim" ${p.animation !== false ? "checked" : ""}> Interface animations</label>
            <div class="row"><button class="btn ghost sm" id="prefReset">Reset appearance</button></div>
          </div>
        </div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Profile</h3>
          <p class="hint">Your identity comes from your sign-in provider.</p>
          <div class="row" style="margin-bottom:12px"><span class="avatar" style="width:44px;height:44px;font-size:15px">${u.picture ? `<img src="${esc(u.picture)}" alt="">` : esc(String(u.name || u.email || "U").slice(0, 1).toUpperCase())}</span><div><strong>${esc(u.name || "Member")}</strong><div class="meta">${esc(u.email || "")}</div></div></div>
          <div class="kv">
            <div class="k">Provider</div><div><span class="badge">${esc(u.provider || "freebuff")}</span></div>
            <div class="k">Account ID</div><div><code>${esc(u.sub || "")}</code></div>
            <div class="k">First seen</div><div>${esc(time((a.profile || {}).first_seen))}</div>
          </div>
          <div class="row" style="margin-top:14px">
            ${(u.provider || "freebuff") === "google" || u.provider === "local" ? `<button class="btn ghost sm" id="signOutSettings">${icon("logout", 13)} Sign out</button>` : `<form method="POST" action="/auth/freebuff/signout"><input type="hidden" name="returnTo" value="/"><button class="btn ghost sm" type="submit">${icon("logout", 13)} Sign out</button></form>`}
          </div>
        </div>
        <div class="panel">
          <h3>Data and privacy</h3>
          <div class="list">
            <div class="item"><div><strong>Session</strong><div class="meta">HttpOnly cookie. No token in localStorage.</div></div><span class="badge ok">secure</span></div>
            <div class="item"><div><strong>Your data</strong><div class="meta">Workspaces, chats, lessons, tickets, scans, reviews, agents and projects are saved in D1 under your account ID.</div></div><span class="badge ok">persistent</span></div>
            <div class="item"><div><strong>Laptop / phone look</strong><div class="meta">Appearance is saved in this browser and synced to your account.</div></div><span class="badge">synced</span></div>
            <div class="item"><div><strong>Secrets</strong><div class="meta">Never stored in the browser or the repository.</div></div><span class="badge ok">safe</span></div>
            <div class="item"><div><strong>Data retention</strong><div class="meta">Scans older than your retention period are deleted automatically when scheduled runs execute. Default retention: 30 days.</div></div><span class="badge">auto</span></div>
          </div>
        </div>
      </div>
      <div class="panel">
        <h3>Web sessions</h3>
        <p class="hint">Google sign-in sessions for this account. Revoke any device you do not use.</p>
        <div class="table-wrap"><table><thead><tr><th>Provider</th><th>Device</th><th>Last seen</th><th>Expires</th><th></th></tr></thead><tbody>${sessions.map((s) => `<tr><td>${esc(s.provider)} ${s.current ? `<span class="badge ok">this device</span>` : ""}</td><td class="wrap">${esc(s.user_agent || "—")}</td><td>${esc(ago(s.last_seen))}</td><td>${esc(time(s.expires_at))}</td><td>${s.current ? "" : `<button class="btn ghost sm" data-revoke="${esc(s.id)}">Revoke</button>`}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No web sessions listed.</td></tr>`}</tbody></table></div>
      </div>
      ${state.user && (state.user.is_owner || state.user.sub === 'owner') ? `<div class="panel">
        <h3>Owner controls</h3>
        <p class="hint">Manage global AI keys, models, users and billing in the Owner view. Finance and treasury are in Finance.</p>
        <div class="row"><a class="btn sm" href="#/owner">Open Owner view</a><a class="btn ghost sm" href="#/finance">Open Finance</a></div>
        <div class="kv" style="margin-top:10px">
          <div class="k">Email provider</div><div id="ownerEmailStatus">checking…</div>
          <div class="k">Base currency</div><div><select id="ownerBaseCurr"></select></div>
        </div>
      </div>
      <div class="panel">
        <h3>Plans (owner)</h3>
        <p class="hint">Edit plan names and prices. Saved to the server.</p>
        <div id="plansArea">Loading…</div>
      </div>
      <div class="panel">
        <h3>Owner subscriptions</h3>
        <p class="hint">All subscriptions, MRR, refunds awaiting.</p>
        <div id="ownerSubsArea">Loading…</div>
      </div>
      <div class="panel">
        <h3>Role requests (owner)</h3>
        <p class="hint">Pending requests from users. Enter the 10-digit code to approve, or deny.</p>
        <div id="roleRequestsList" class="list"></div>
        <p class="hint" id="rrMsg"></p>
      </div>` : `<div class="panel">
        <h3>Request a role</h3>
        <p class="hint">Request admin or developer access. A 10-digit code will be sent to the owner for approval.</p>
        <div class="row"><select id="reqRole"><option value="developer">Developer</option><option value="admin">Admin</option></select><button class="btn" id="reqRoleBtn">Request</button></div>
        <p class="hint" id="reqRoleMsg"></p>
      </div>`}
      </div>
      ${isAdmin ? `<div class="tabPanel" data-tab="admin" style="display:none">
        <div class="panel">
          <h3>Admin settings</h3>
          <p class="hint">Site settings, content, users, moderation and integration toggles. Owner-only settings are hidden.</p>
          <div class="stack" id="adminSettingsArea">Loading…</div>
        </div>
      </div>` : ''}
      ${isOwner ? `<div class="tabPanel" data-tab="owner" style="display:none">
        <div class="panel">
          <h3>Owner settings</h3>
          <p class="hint">Everything: Kali/Artex switches, danger levels, keys, models, users, security, content, site, integrations, crew.</p>
          <div class="kv">
            <div class="k">Kali enabled</div><div><select id="kaliEnabled"><option value="1">On</option><option value="0">Off</option></select></div>
            <div class="k">Artex enabled</div><div><select id="artexEnabled"><option value="1">On</option><option value="0">Off</option></select></div>
            <div class="k">Danger level</div><div><select id="dangerLevel"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div>
          </div>
          <div class="row" style="margin-top:10px"><button class="btn sm" id="saveOwnerSettings">Save owner settings</button><span id="ownerSettingsMsg" class="muted" style="margin-left:8px"></span></div>
          <div class="panel" style="margin-top:12px">
            <h3>Admin access (10-digit code)</h3>
            <p class="hint">Grant admin/developer role. A 10-digit code is generated and must be delivered to the user; they enter it here to receive the role. Owner role is never granted by code. ${! (window.__hasEmailSender) ? 'Email sender key is not configured: codes cannot be emailed; deliver them manually.' : ''}</p>
            <div class="row"><input id="acEmail" placeholder="user email" style="max-width:240px"><select id="acRole"><option value="developer">Developer</option><option value="admin">Admin</option></select><button class="btn sm" id="acReq">Request code</button></div>
            <p class="hint" id="acMsg"></p>
            <div class="row" style="margin-top:8px"><input id="acCode" placeholder="10-digit code" style="max-width:180px"><button class="btn ghost sm" id="acVerify">Verify & grant</button></div>
          </div>
          <div class="panel" style="margin-top:12px">
            <h3>OAuth providers (server env)</h3>
            <p class="hint">Set GOOGLE_CLIENT_ID/SECRET and GITHUB_CLIENT_ID/SECRET in worker secrets. Status below.</p>
            <div id="oauthStatus" class="list">Loading…</div>
          </div>
        </div>
      </div>` : ''}
      <div class="panel danger-zone">
        <h3>Delete account</h3>
        <p class="hint">This removes your profile and all of your data from this site: workspaces, chats, memories, lessons, runs, tickets, scans, reviews, agents and projects. This cannot be undone.</p>
        <form class="row" id="deleteForm">
          <input name="confirm" placeholder='Type DELETE to confirm' style="max-width:240px" aria-label="Type DELETE to confirm" autocomplete="off">
          <button class="btn danger" type="submit">Delete my account</button>
        </form>
      </div>`;
         $$(".tabBtn").forEach((b) => b.addEventListener("click", () => {
       $$(".tabBtn").forEach((x) => x.classList.remove("active"));
       b.classList.add("active");
       const tab = b.dataset.tab;
       $$(".tabPanel").forEach((p) => { p.style.display = p.dataset.tab === tab ? "" : "none"; });
     }));
          // Owner settings load/save
     const ks = $("#kaliEnabled"); const as = $("#artexEnabled"); const dl = $("#dangerLevel");
     if (ks) {
       api("/api/v1/settings/site").then((r) => {
         const s = (r.ok && r.data && r.data.settings) || {};
         if (ks) ks.value = s.kali_enabled != null ? s.kali_enabled : "1";
         if (as) as.value = s.artex_enabled != null ? s.artex_enabled : "1";
         if (dl) dl.value = s.danger_level || "low";
       });
       const sb = $("#saveOwnerSettings");
       if (sb) sb.addEventListener("click", async () => {
         const r = await api("/api/v1/settings/site", { method: "POST", body: { kali_enabled: ks.value, artex_enabled: as.value, danger_level: dl.value } });
         const m = $("#ownerSettingsMsg");
         if (m) { m.textContent = r.ok ? "Saved." : ((r.error && r.error.message) || "Failed"); m.style.color = r.ok ? "var(--ok)" : "var(--danger)"; }
       });
     }
     // Admin code flow
     const acReq = $("#acReq");
     if (acReq) acReq.addEventListener("click", async () => {
       const email = String(($("#acEmail")||{}).value||"").trim();
       const role = ($("#acRole")||{}).value || "developer";
       const r = await api("/api/v1/admin/request-code", { method: "POST", body: { email, role } });
       const m = $("#acMsg");
       if (m) { m.textContent = r.ok ? (r.data.message || "Code requested.") : ((r.error && r.error.message) || "Failed"); m.style.color = r.ok ? "var(--ok)" : "var(--danger)"; }
     });
     const acVerify = $("#acVerify");
     if (acVerify) acVerify.addEventListener("click", async () => {
       const email = String(($("#acEmail")||{}).value||"").trim();
       const code = String(($("#acCode")||{}).value||"").trim();
       const role = ($("#acRole")||{}).value || "developer";
       const r = await api("/api/v1/admin/verify-code", { method: "POST", body: { email, code, role } });
       const m = $("#acMsg");
       if (m) { m.textContent = r.ok ? (r.data.message || "Granted.") : ((r.error && r.error.message) || "Failed"); m.style.color = r.ok ? "var(--ok)" : "var(--danger)"; }
     });
     // OAuth status
     const os = $("#oauthStatus");
     if (os) {
       api("/api/v1/system/check").then((r) => {
         // best-effort: show configured hints
         os.innerHTML = `<div class="item"><strong>Google</strong><div class="meta">Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in worker secrets.</div></div><div class="item"><strong>GitHub</strong><div class="meta">Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in worker secrets.</div></div>`;
       });
     }
     $$("[data-theme-pick]").forEach((b) => b.addEventListener("click", () => {
      const theme = b.dataset.themePick;
      if (theme !== "custom" && theme !== "high-contrast") {
        const t = WD.THEMES.find((x) => x.id === theme);
        const defAccent = { "aether-dark": "#FFFFFF", "aether-light": "#0A0A0A", midnight: "#FFFFFF", graphite: "#FFFFFF" }[theme] || p.accent;
        WD.savePrefs({ theme, accent: theme === "custom" ? p.accent : defAccent });
      } else {
        WD.savePrefs({ theme });
      }
      WD.renderers.settings();
    }));
    $$("[data-accent]").forEach((b) => b.addEventListener("click", () => {
      WD.savePrefs({ accent: b.dataset.accent, theme: state.prefs.theme === "aether-light" || state.prefs.theme === "graphite" ? "custom" : state.prefs.theme });
      WD.renderers.settings();
    }));
    $("#accentPick").addEventListener("input", (e) => WD.savePrefs({ accent: e.target.value, theme: state.prefs.theme === "graphite" ? "custom" : state.prefs.theme }));
    $("#prefDensity").addEventListener("change", (e) => WD.savePrefs({ density: e.target.value }));
    $("#prefFont").addEventListener("change", (e) => WD.savePrefs({ font: e.target.value }));
    $("#prefSidebar").addEventListener("change", (e) => WD.savePrefs({ sidebar: e.target.value }));
    $("#prefLayout").addEventListener("change", (e) => WD.savePrefs({ layout: e.target.value }));
    $("#prefAnim").addEventListener("change", (e) => WD.savePrefs({ animation: e.target.checked }));
    $("#prefReset").addEventListener("click", () => {
      WD.savePrefs({ theme: "aether-dark", accent: "#FFFFFF", density: "comfortable", font: "md", animation: true, sidebar: "expanded", layout: "comfortable" });
      toast("Appearance reset", "ok"); WD.renderers.settings();
    });
    const so = $("#signOutSettings");
    if (so) so.addEventListener("click", () => WD.signOut());
    $$("[data-revoke]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/account/sessions/" + encodeURIComponent(b.dataset.revoke), { method: "DELETE" });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Session revoked", "ok"); WD.renderers.settings();
    }));
    $("#deleteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = String(new FormData(e.target).get("confirm") || "").trim();
      if (v !== "DELETE") return toast('Type DELETE (capital letters) to confirm.', "err");
      if (!window.confirm("Delete your account and all data now? This cannot be undone.")) return;
      const r = await api("/api/v1/account", { method: "DELETE", body: { confirm: "DELETE" } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Account deleted. Signing out…", "ok");
      state.user = null;
      setTimeout(() => { location.hash = "#/assistant"; location.reload(); }, 800);
    });
    // Role requests wiring
    const isOwner = state.user && (state.user.is_owner || state.user.sub === 'owner');
    if (isOwner) {
      // plans editor
      const plansArea = $("#plansArea");
      if (plansArea) {
        const pr = await api("/api/v1/subscriptions/plans");
        const plans = (pr.ok && pr.data && pr.data.plans) || [];
        plansArea.innerHTML = plans.map((p) => `
          <div class="row" style="margin:6px 0">
            <input value="${esc(p.name)}" data-pname="${esc(p.id)}" style="max-width:140px">
            <input type="number" value="${esc(p.price_monthly)}" data-pm="${esc(p.id)}" style="max-width:100px" placeholder="monthly">
            <input type="number" value="${esc(p.price_yearly)}" data-py="${esc(p.id)}" style="max-width:100px" placeholder="yearly">
            <button class="btn sm" data-saveplan="${esc(p.id)}">Save</button>
          </div>`).join('');
        plansArea.querySelectorAll('[data-saveplan]').forEach((b) => b.addEventListener('click', async () => {
          const id = b.dataset.saveplan;
          const name = plansArea.querySelector(`[data-pname="${id}"]`).value;
          const pm = Number(plansArea.querySelector(`[data-pm="${id}"]`).value);
          const py = Number(plansArea.querySelector(`[data-py="${id}"]`).value);
          const r = await api('/api/v1/owner/plans', { method: 'POST', body: { plans: [{ id, name, price_monthly: pm, price_yearly: py, currency: 'BDT' }] } });
          if (!r.ok) return toast(r.error.message, 'err');
          toast('Plan saved', 'ok');
        }));
      }
      // owner subs list
      const osa = $("#ownerSubsArea");
      if (osa) {
        const r = await api('/api/v1/owner/subscriptions');
        const data = (r.ok && r.data) || {};
        const subs = data.subscriptions || [];
        osa.innerHTML = `<p class="hint">MRR: ${esc(data.mrr)} BDT · Pending refunds: ${esc((data.refunds_pending || []).length)}</p>` +
          `<div class="table-wrap"><table><thead><tr><th>User</th><th>Plan</th><th>Status</th><th>Period end</th><th>Refund</th></tr></thead><tbody>` +
          subs.map((s) => `<tr><td>${esc(s.owner)}</td><td>${esc(s.plan_name || s.plan_id)}</td><td>${esc(s.status)}</td><td>${esc(s.period_end)}</td><td>${esc(s.refund_status || '—')}</td></tr>`).join('') +
          `</tbody></table></div>`;
      }
      // email status
      const es = await api("/api/v1/email/status");
      const esEl = $("#ownerEmailStatus");
      if (esEl) esEl.textContent = (es.ok && es.data && es.data.configured) ? "configured" : "not configured (codes shown in panel)";
      // base currency select
      const bsel = $("#ownerBaseCurr");
      if (bsel) {
        const cur = await api("/api/v1/currencies");
        const list = (cur.ok && cur.data && cur.data.currencies) || [];
        const ts = await api("/api/v1/treasury/settings");
        const base = (ts.ok && ts.data && ts.data.base_currency) || "BDT";
        bsel.innerHTML = list.map((c) => `<option value="${esc(c.code)}" ${c.code === base ? "selected" : ""}>${esc(c.code)}</option>`).join("");
        bsel.addEventListener("change", async () => {
          await api("/api/v1/treasury/settings", { method: "POST", body: { base_currency: bsel.value } });
          toast("Base currency updated", "ok");
        });
      }
      const listEl = $("#roleRequestsList");
      const rr = await api("/api/v1/role-requests");
      const emailConfigured = !!(rr.ok && rr.data && rr.data.email_configured);
      const reqs = (rr.ok && rr.data && rr.data.requests) || [];
      if (listEl) {
        if (!emailConfigured) listEl.insertAdjacentHTML('beforebegin', `<p class="hint" style="color:var(--warn)">Email sender not set up. Codes are shown below; approval is blocked until a code exists.</p>`);
        if (!reqs.length) listEl.innerHTML = `<div class="muted">No pending requests.</div>`;
        else listEl.innerHTML = reqs.map((r) => `
          <div class="item">
            <div><strong>${esc(r.requester_name || r.requester_email)}</strong><div class="meta">${esc(r.requester_email)} · requests ${esc(r.requested_role)} · ${esc(r.created_at)}</div>
            ${r.otp_plain ? `<div class="meta" style="color:var(--warn)">Email not configured — code: <strong>${esc(r.otp_plain)}</strong></div>` : ''}
            </div>
            <div class="row">
              <input placeholder="10-digit code" id="otp-${esc(r.id)}" style="width:120px">
              <button class="btn sm" data-approve="${esc(r.id)}">Approve</button>
              <button class="btn ghost sm" data-deny="${esc(r.id)}">Deny</button>
            </div>
          </div>`).join('');
        $$("[data-approve]").forEach((b) => b.addEventListener("click", async () => {
          const code = $("#otp-" + b.dataset.approve).value;
          const r2 = await api("/api/v1/role-requests/" + encodeURIComponent(b.dataset.approve) + "/approve", { method: "POST", body: { otp: code } });
          const msg = $("#rrMsg");
          if (!r2.ok) { if (msg) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; } return; }
          if (msg) { msg.textContent = "Approved."; msg.style.color = "var(--ok)"; }
          WD.renderers.settings();
        }));
        $$("[data-deny]").forEach((b) => b.addEventListener("click", async () => {
          const r2 = await api("/api/v1/role-requests/" + encodeURIComponent(b.dataset.deny) + "/deny", { method: "POST", body: {} });
          if (!r2.ok) return toast((r2.error && r2.error.message) || "failed", "err");
          toast("Denied", "ok"); WD.renderers.settings();
        }));
      }
    } else {
      const btn = $("#reqRoleBtn");
      if (btn) btn.addEventListener("click", async () => {
        const role = $("#reqRole").value;
        const r2 = await api("/api/v1/role-requests", { method: "POST", body: { role } });
        const msg = $("#reqRoleMsg");
        if (!r2.ok) { if (msg) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; } return; }
        if (msg) { msg.textContent = "Request submitted. The owner will receive a code." + (r2.data && r2.data.email_configured ? "" : " (email not configured — code shown to owner)"); msg.style.color = "var(--ok)"; }
      });
    }
  };

  WD.renderers.account = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading account…");
    const [acct, keysRes, notifRes, totpRes, emailRes] = await Promise.all([
      api("/api/v1/account"),
      api("/api/v1/account/api-keys"),
      api("/api/v1/account/notification-settings"),
      api("/api/v1/account/totp/status"),
      api("/api/v1/email/status"),
    ]);
    if (!state.user) return;
    const a = (acct.ok && acct.data) || {};
    const u = a.user || state.user;
    const keys = (keysRes.ok && keysRes.data && keysRes.data.keys) || [];
    const notif = (notifRes.ok && notifRes.data && notifRes.data.settings) || {};
    const totp = (totpRes.ok && totpRes.data) || {};
    const email = (emailRes.ok && emailRes.data) || {};
    const sessions = a.sessions || [];
    $("#content").innerHTML = `${WD.pageHead("account")}
      <div class="panel">
        <h3>Profile</h3>
        <p class="hint">Your identity comes from your sign-in provider.</p>
        <div class="row" style="margin-bottom:12px"><span class="avatar" style="width:44px;height:44px;font-size:15px">${u.picture ? `<img src="${esc(u.picture)}" alt="">` : esc(String(u.name || u.email || "U").slice(0, 1).toUpperCase())}</span><div><strong>${esc(u.name || "Member")}</strong><div class="meta">${esc(u.email || "")}</div></div></div>
        <div class="kv">
          <div class="k">Provider</div><div><span class="badge">${esc(u.provider || "freebuff")}</span></div>
          <div class="k">Account ID</div><div><code>${esc(u.sub || "")}</code></div>
        </div>
        <div style="margin-top:12px"><button class="btn ghost sm" id="exportAccount">Export account data (JSON)</button></div>
      </div>
      <div class="panel">
        <h3>API keys</h3>
        <p class="hint">Base URL: <code>${esc(location.origin)}/api/v1</code>. Create a named key; it is shown once. Use as <code>Authorization: Bearer wk_…</code>.</p>
        <form class="row" id="apiKeyForm" style="margin-bottom:12px">
          <input name="name" placeholder="Key name" style="max-width:240px" aria-label="Key name">
          <button class="btn sm" type="submit">Create key</button>
        </form>
        <div id="apiKeyResult"></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Prefix</th><th>Created</th><th></th></tr></thead><tbody>
          ${keys.map((k) => `<tr><td>${esc(k.name)}</td><td><code>${esc(k.key_prefix)}…</code></td><td>${esc(time(k.created_at))}</td><td><button class="btn ghost sm" data-revoke-key="${esc(k.id)}">Revoke</button></td></tr>`).join("") || `<tr><td colspan="4" class="muted">No API keys yet.</td></tr>`}
        </tbody></table></div>
        <p class="hint" style="margin-top:8px">Example: <code>curl -H "Authorization: Bearer wk_…" ${esc(location.origin)}/api/v1/account</code></p>
      </div>
      <div class="panel">
        <h3>Two-factor authentication</h3>
        <p class="hint">Status: ${totp.enabled ? "<span class=\"badge ok\">enabled</span>" : "<span class=\"badge\">disabled</span>"}${totp.backup_codes_remaining ? " · " + totp.backup_codes_remaining + " backup codes remaining" : ""}.</p>
        ${totp.enabled ? `<button class="btn ghost sm" id="totpDisable">Disable 2FA</button>` : `<button class="btn sm" id="totpSetup">Set up 2FA</button>`}
        <div id="totpArea"></div>
      </div>
      <div class="panel">
        <h3>Subscription</h3>
        <div id="subArea">Loading…</div>
      </div>
      <div class="panel">
        <h3>Active sessions</h3>
        <p class="hint">Revoke any device you do not use.</p>
        <div class="row" style="margin-bottom:8px"><button class="btn ghost sm" id="revokeOthers">Sign out other sessions</button></div>
        <div class="table-wrap"><table><thead><tr><th>Device</th><th>Created</th><th>Last seen</th><th></th></tr></thead><tbody>
          ${sessions.map((s) => `<tr><td>${esc(s.user_agent || "unknown")}</td><td>${esc(time(s.created_at))}</td><td>${esc(time(s.last_seen))}</td><td>${s.current ? "<span class=\"badge ok\">current</span>" : `<button class=\"btn ghost sm\" data-revoke-session="${esc(s.id)}">Revoke</button>`}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No sessions listed.</td></tr>`}
        </tbody></table></div>
      </div>
      <div class="panel">
        <h3>Notifications</h3>
        <p class="hint">Email: ${email.configured ? "<span class=\"badge ok\">configured</span>" : "<span class=\"badge warn\">not configured</span>"}.</p>
        <label class="check"><input type="checkbox" id="nsEmail" ${notif.email_enabled ? "checked" : ""}> Email notifications</label>
        <label class="check"><input type="checkbox" id="nsScan" ${notif.scan_finished ? "checked" : ""}> Scan finished</label>
        <label class="check"><input type="checkbox" id="nsPipe" ${notif.pipeline_finished ? "checked" : ""}> Pipeline finished</label>
        <label class="check"><input type="checkbox" id="nsKey" ${notif.key_added ? "checked" : ""}> Key added</label>
        <label class="check"><input type="checkbox" id="nsSignin" ${notif.new_signin ? "checked" : ""}> New sign in</label>
        <div class="row" style="margin-top:8px"><button class="btn sm" id="saveNotif">Save</button></div>
      </div>
      <div class="panel">
        <h3>Audit log</h3>
        <p class="hint">Recent security events for your account.</p>
        <div class="row" style="margin-bottom:8px"><button class="btn ghost sm" id="exportAuditCsv">Export CSV</button><button class="btn ghost sm" id="exportAuditJson">Export JSON</button></div>
        <div id="auditArea"><p class="muted">Loading…</p></div>
      </div>`;

    // API key create
    $("#apiKeyForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = String(new FormData(e.target).get("name") || "").trim() || "API key";
      const r = await api("/api/v1/account/api-keys", { method: "POST", body: { name } });
      if (!r.ok) return toast(r.error.message, "err");
      $("#apiKeyResult").innerHTML = `<div class="panel" style="margin-top:8px"><strong>Key created (shown once):</strong> <code>${esc(r.data.key)}</code></div>`;
      toast("API key created", "ok"); WD.renderers.account();
    });
    $$("[data-revoke-key]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/account/api-keys/" + encodeURIComponent(b.dataset.revokeKey), { method: "DELETE" });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Key revoked", "ok"); WD.renderers.account();
    }));
    // TOTP
    const setupBtn = $("#totpSetup");
    if (setupBtn) setupBtn.addEventListener("click", async () => {
      const r = await api("/api/v1/account/totp/setup", { method: "POST", body: {} });
      if (!r.ok) return toast(r.error.message, "err");
             const qr = "https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=" + encodeURIComponent(r.data.otpauth_url);
       $("#totpArea").innerHTML = `<div style="margin-top:8px"><img src="${qr}" alt="QR code" style="width:180px;height:180px"><p>Secret: <code>${esc(r.data.secret)}</code></p><p>Backup codes (save these, shown once): ${r.data.backup_codes.map((c) => `<code>${esc(c)}</code>`).join(" ")}</p><p class="hint"><a href="data:text/plain;charset=utf-8,${encodeURIComponent(r.data.backup_codes.join('\n'))}" download="recovery-codes.txt">Download recovery codes</a></p><form class="row" id="totpVerifyForm"><input name="code" placeholder="6-digit code" style="max-width:160px"><button class="btn sm" type="submit">Verify & enable</button></form></div>`;
      $("#totpVerifyForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = String(new FormData(e.target).get("code") || "").trim();
        const vr = await api("/api/v1/account/totp/verify", { method: "POST", body: { code } });
        if (!vr.ok) return toast(vr.error.message, "err");
        toast("2FA enabled", "ok"); WD.renderers.account();
      });
    });
    const disableBtn = $("#totpDisable");
    if (disableBtn) disableBtn.addEventListener("click", async () => {
      const code = prompt("Enter current 2FA code to disable:");
      if (!code) return;
      const dr = await api("/api/v1/account/totp/disable", { method: "POST", body: { code } });
      if (!dr.ok) return toast(dr.error.message, "err");
      toast("2FA disabled", "ok"); WD.renderers.account();
    });
    // Sessions
    $("#revokeOthers").addEventListener("click", async () => {
      const rr = await api("/api/v1/account/sessions/revoke-others", { method: "POST", body: {} });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Other sessions revoked", "ok"); WD.renderers.account();
    });
    $$('[data-revoke-session]').forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/account/sessions/" + encodeURIComponent(b.dataset.revokeSession), { method: "DELETE" });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Session revoked", "ok"); WD.renderers.account();
    }));
    // Notifications
    $("#saveNotif").addEventListener("click", async () => {
      const body = {
        email_enabled: $("#nsEmail").checked,
        scan_finished: $("#nsScan").checked,
        pipeline_finished: $("#nsPipe").checked,
        key_added: $("#nsKey").checked,
        new_signin: $("#nsSignin").checked,
      };
      const rr = await api("/api/v1/account/notification-settings", { method: "PUT", body });
      if (!rr.ok) return toast(rr.error.message, "err");
      toast("Notification settings saved", "ok");
    });
    // Owner-only global audit log
    const isOwner = !!(state.user && (state.user.is_owner || state.user.sub === 'owner' || (state.user.email || '').toLowerCase() === 'etherlancer1@gmail.com'));
    if (isOwner) {
      const ownerAuditRes = await api("/api/v1/owner/audit");
      if (ownerAuditRes.ok) {
        const evs = ownerAuditRes.data.events || [];
        const panel = document.createElement('div');
        panel.className = 'panel';
        panel.innerHTML = `<h3>Owner audit (all users)</h3><p class="hint">Security events across all accounts.</p>` + (evs.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Actor</th><th>Event</th><th>Detail</th></tr></thead><tbody>${evs.map((e) => `<tr><td>${esc(time(e.created_at))}</td><td>${esc(e.actor || e.owner)}</td><td>${esc(e.event)}</td><td>${esc(e.detail || '')}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">No events yet.</p>`);
        $('#content').appendChild(panel);
      }
    }
    // Audit log
    const auditRes = await api("/api/v1/audit");
    if (auditRes.ok) {
      const events = auditRes.data.events || [];
      $("#auditArea").innerHTML = events.length ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Event</th><th>Detail</th></tr></thead><tbody>${events.map((e) => `<tr><td>${esc(time(e.created_at))}</td><td>${esc(e.event)}</td><td>${esc(e.detail || "")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No events yet.</p>`;
    }
    const exportAuditCsv = $("#exportAuditCsv");
    if (exportAuditCsv) exportAuditCsv.addEventListener("click", () => { window.open(SRV + "/api/v1/audit/export?format=csv", "_blank"); });
    const exportAuditJson = $("#exportAuditJson");
    if (exportAuditJson) exportAuditJson.addEventListener("click", async () => {
      const r = await api("/api/v1/audit/export?format=json");
      if (!r.ok) return toast(r.error.message, "err");
      WD.download("audit.json", JSON.stringify(r.data, null, 2), "application/json");
      toast("Exported audit as JSON", "ok");
    });
    const exportAccount = $("#exportAccount");
    if (exportAccount) exportAccount.addEventListener("click", () => { window.open(SRV + "/api/v1/account/export", "_blank"); toast("Exporting account data…", "info"); });
    // Subscription panel
    (async () => {
      const area = $("#subArea");
      if (!area) return;
      const [plansRes, subsRes] = await Promise.all([api("/api/v1/subscriptions/plans"), api("/api/v1/subscriptions")]);
      const plans = (plansRes.ok && plansRes.data && plansRes.data.plans) || [];
      const subs = (subsRes.ok && subsRes.data && subsRes.data.subscriptions) || [];
      const active = subs.find((s) => s.status === 'active');
      let html = '';
      if (active) {
        html += `<p><strong>${esc(active.plan_name || active.plan_id)}</strong> <span class="badge ok">active</span></p>`;
        html += `<p class="hint">Renews/ends: ${esc(active.period_end)}</p>`;
        html += `<button class="btn danger sm" id="cancelSubBtn" data-id="${esc(active.id)}">Cancel subscription</button>`;
      } else {
        html += `<p class="hint">No active subscription.</p>`;
      }
      html += `<div style="margin-top:12px"><div class="eyebrow">Plans</div>`;
      html += plans.map((p) => `<div class="row" style="margin:4px 0"><strong>${esc(p.name)}</strong> <span class="hint">${esc(p.price_monthly)} ${esc(p.currency)}/mo · ${esc(p.price_yearly)} ${esc(p.currency)}/yr</span> <button class="btn sm" data-sub="${esc(p.id)}" data-cycle="monthly">Subscribe monthly</button> <button class="btn ghost sm" data-sub="${esc(p.id)}" data-cycle="yearly">Yearly</button></div>`).join('');
      html += `</div>`;
      area.innerHTML = html;
      area.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', async () => {
        const r = await api('/api/v1/subscriptions/checkout', { method: 'POST', body: { plan_id: b.dataset.sub, cycle: b.dataset.cycle, provider: 'mock' } });
        if (!r.ok) return toast(r.error.message, 'err');
        toast('Subscribed', 'ok'); WD.renderers.account();
      }));
      const cancelBtn = area.querySelector('#cancelSubBtn');
      if (cancelBtn) cancelBtn.addEventListener('click', async () => {
        const id = cancelBtn.dataset.id;
        // preview refund by calling cancel with confirm_refund false? We'll compute via a dry run: call cancel? Instead, fetch sub and compute.
        const sub = subs.find((s) => s.id === id);
        const ageDays = (Date.now() - Date.parse(sub.created_at)) / (24*60*60*1000);
        let pct = 0.20; if (ageDays < 1) pct = 0.80; else if (ageDays <= 7) pct = 0.50;
        const refund = (sub.price_paid * pct).toFixed(2);
        if (!confirm(`Cancel subscription? Refund: ${refund} ${sub.currency} (${Math.round(pct*100)}%). Premium ends ${pct === 1 ? 'now' : 'at period end'}.`)) return;
        const r = await api('/api/v1/subscriptions/' + encodeURIComponent(id) + '/cancel', { method: 'POST', body: { confirm_refund: true } });
        if (!r.ok) return toast(r.error.message, 'err');
        toast(`Cancelled. Refund: ${r.data.refund_amount} (${r.data.refund_status})`, 'ok');
        WD.renderers.account();
      });
    })();
  };

  WD.renderers.api = async function () {
    WD.loading("Loading API reference…");
    const r = await api("/api/v1/openapi.json");
    if (!r.ok) { WD.toast(r.error && r.error.message, "err"); return; }
    const spec = r.data;
    const paths = spec.paths || {};
    const groups = {};
    for (const [p, methods] of Object.entries(paths)) {
      const area = p.split('/')[3] || 'other';
      if (!groups[area]) groups[area] = [];
      for (const [m, op] of Object.entries(methods)) {
        groups[area].push({ method: m.toUpperCase(), path: p, desc: op.summary || '' });
      }
    }
    let html = `${WD.pageHead("api")}<div class="panel"><h3>API reference</h3><p class="hint">${esc(spec.info.description)}</p>`;
    for (const [area, items] of Object.entries(groups)) {
      html += `<h4 style="margin-top:16px">${esc(area)}</h4><div class="table-wrap"><table><thead><tr><th>Method</th><th>Path</th><th>Description</th></tr></thead><tbody>`;
      for (const it of items) {
        html += `<tr><td><span class="badge">${esc(it.method)}</span></td><td><code>${esc(it.path)}</code></td><td>${esc(it.desc)}</td></tr>`;
      }
      html += `</tbody></table></div>`;
    }
    html += `</div>`;
    $("#content").innerHTML = html;
  };
})();

  /* ================= ENGINEERING CREW ================= */
  WD.renderers.crew = async function () {
    if (!WD.needAuth()) return;
    const st = (window.WD && WD.state) || {};
    if (!(st.user && (st.user.sub === 'owner' || st.user.is_owner))) { if (WD.toast) WD.toast('Owner only', 'warn'); return; }
    WD.loading('Loading crew…');
    const [ag, runs] = await Promise.all([api('/api/v1/crew/agents'), api('/api/v1/crew/runs')]);
    const agents = (ag.ok && ag.data && ag.data.agents) || [];
    const runsList = (runs.ok && runs.data && runs.data.runs) || [];
    const c = $('#content');
    if (!c) return;
    c.innerHTML = `${WD.pageHead('crew')}
      <div class="panel" style="margin-bottom:12px">
        <h3>Run all 5 agents via engine</h3>
        <div class="row"><input id="crewGoal" class="input" placeholder="goal" value="daily review" style="flex:1"><button class="btn" id="crewRunAll">Run</button></div>
        <div id="crewAllOut" style="margin-top:8px"></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Agents</h3>
          <div class="list" style="margin-top:10px">
            ${agents.map(a => `<div class="item">
              <div class="grow">
                <div class="item-title">${esc(a.name)}</div>
                <div class="meta">${esc(a.area)} · ${esc(a.status)} · mode: ${esc(a.mode)} · last run: ${a.last_run ? esc(a.last_run) : 'never'}</div>
              </div>
              <div class="actions">
                <button class="btn sm" data-crew-run="${esc(a.id)}">Run now</button>
                ${a.status === 'paused'
                  ? `<button class="btn sm ghost" data-crew-resume="${esc(a.id)}">Resume</button>`
                  : `<button class="btn sm ghost" data-crew-pause="${esc(a.id)}">Pause</button>`}
                <button class="btn sm ghost" data-crew-mode="${esc(a.id)}" data-mode="${a.mode === 'dry-run' ? 'auto-fix' : 'dry-run'}">${a.mode === 'dry-run' ? 'Enable auto-fix' : 'Switch to dry-run'}</button>
              </div>
            </div>`).join('') || '<div class="empty">No agents.</div>'}
          </div>
        </div>
        <div class="panel">
          <h3>Recent runs</h3>
          <div class="list" style="margin-top:10px">
            ${runsList.map(r => `<div class="item">
              <div class="grow">
                <div class="item-title">${esc(r.agent_id)} · ${esc(r.status)}</div>
                <div class="meta">${esc(r.started_at)} · mode: ${esc(r.mode)}</div>
                <div class="meta">${esc(r.report || '')}</div>
              </div>
            </div>`).join('') || '<div class="empty">No runs yet.</div>'}
          </div>
        </div>
      </div>`;
    c.querySelectorAll('[data-crew-run]').forEach(b => b.addEventListener('click', async () => {
      const r = await api('/api/v1/crew/agents/' + b.dataset.crewRun + '/run', { method: 'POST' });
      if (r.ok) { toast('Run complete', 'ok'); WD.renderers.crew(); } else toast(r.error && r.error.message || 'Failed', 'err');
    }));
    c.querySelectorAll('[data-crew-pause]').forEach(b => b.addEventListener('click', async () => {
      await api('/api/v1/crew/agents/' + b.dataset.crewPause + '/pause', { method: 'POST' });
      WD.renderers.crew();
    }));
    c.querySelectorAll('[data-crew-resume]').forEach(b => b.addEventListener('click', async () => {
      await api('/api/v1/crew/agents/' + b.dataset.crewResume + '/resume', { method: 'POST' });
      WD.renderers.crew();
    }));
    c.querySelectorAll('[data-crew-mode]').forEach(b => b.addEventListener('click', async () => {
      await api('/api/v1/crew/agents/' + b.dataset.crewMode + '/mode', { method: 'POST', body: { mode: b.dataset.mode } });
      WD.renderers.crew();
    }));
    const cra = $('#crewRunAll');
    if (cra) cra.addEventListener('click', async () => {
      const goal = $('#crewGoal').value.trim() || 'daily review';
      const out = $('#crewAllOut');
      out.innerHTML = '<div class="row"><span class="spinner"></span><span class="muted">Running…</span></div>';
      const r = await api('/api/v1/crew/run', { method: 'POST', body: { goal } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast((r.error && r.error.message) || 'Failed', 'err'); }
      out.innerHTML = (r.data.results || []).map(x => `<div class="item"><div class="grow"><div class="item-title">${esc(x.agent)}</div><pre class="out" style="max-height:120px">${esc(x.output || '')}</pre></div></div>`).join('');
    });
  };

  WD.renderers.usage = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading usage…");
    const r = await api("/api/v1/usage");
    const d = (r.ok && r.data && r.data.usage) || { messages_today: 0, tokens_today: 0, date: "", owner_totals: null, is_owner: false };
    const guestCount = (window.localStorage && Number(localStorage.getItem("wd_guest_used") || 0)) || 0;
    let html = `${WD.pageHead("usage")}
      <div class="hero"><div><div class="eyebrow">Usage · ${esc(d.date)}</div><h2>Your usage today.</h2><p>Messages and tokens used today. Resets at 00:00 UTC.</p></div></div>
      <div class="grid cols-3">
        <div class="panel stat"><span class="label">Messages today</span><span class="value">${esc(d.messages_today)}</span><span class="sub">signed-in account</span></div>
        <div class="panel stat"><span class="label">Tokens today</span><span class="value">${esc(d.tokens_today)}</span><span class="sub">estimated from AI calls</span></div>
        <div class="panel stat"><span class="label">Guest messages (this browser)</span><span class="value">${esc(guestCount)}</span><span class="sub">of 10 free</span></div>
      </div>`;
    if (d.is_owner && Array.isArray(d.owner_totals)) {
      html += `<div class="panel" style="margin-top:16px"><h3>Owner: messages per user today</h3><div class="table-wrap"><table><thead><tr><th>User</th><th>Messages</th></tr></thead><tbody>${d.owner_totals.map((u) => `<tr><td>${esc(u.user)}</td><td>${esc(u.messages)}</td></tr>`).join("") || `<tr><td colspan="2" class="muted">No usage yet.</td></tr>`}</tbody></table></div></div>`;
    }
    $("#content").innerHTML = html;
  };
