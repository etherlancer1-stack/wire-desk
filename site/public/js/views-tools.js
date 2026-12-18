// Wire Desk 3.0 — Specialized Tools views: Artex, Kali, Scans, Code Review, Media, Support.
(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, fmt, time, icon, api, toast, state, badge } = WD;

  /* ================= ARTEX ================= */
  WD.renderers.artex = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading Artex…");
    const [status, skills, stats, tasks] = await Promise.all([api("/api/v1/artex/status"), api("/api/v1/artex/skills"), api("/api/v1/artex/stats"), api("/api/v1/artex/tasks")]);
    if (!state.user) return;
    const skillList = (() => { if (!skills.ok || !skills.data) return []; const d = skills.data; return Array.isArray(d) ? d : (Array.isArray(d.skills) ? d.skills : []);   WD.renderers.research = async function () {
    if (!WD.needAuth()) return;
    $("#content").innerHTML = `${WD.pageHead("research")}
      <div class="panel">
        <h3>Research a question</h3>
        <p class="hint">Fetches real sources (Wikipedia) and writes a report. No fabricated sources.</p>
        <div class="stack">
          <label class="field">Question<input id="rq" class="input" placeholder="What is quantum computing?"></label>
          <label class="field">Depth<select id="rDepth" class="input"><option value="quick">Quick</option><option value="standard" selected>Standard</option><option value="deep">Deep</option></select></label>
          <button class="btn" id="rRun">Research</button>
        </div>
        <div id="rOut" style="margin-top:12px"></div>
      </div>`;
    $("#rRun").addEventListener("click", async () => {
      const q = $("#rq").value.trim();
      if (!q) return toast("Enter a question", "err");
      const out = $("#rOut");
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Researching…</span></div>`;
      const depth = $("#rDepth").value;
      const r = await api("/api/v1/ai/research", { method: "POST", body: { question: q, depth } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      const srcs = (r.data.sources || []).map((s, i) => `<li><span class="muted" style="font-size:11px">${i+1}.</span> <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a> <span class="muted" style="font-size:11px">(${esc(s.domain)})</span>${s.extract ? `<div class="muted" style="font-size:11px">${esc(s.extract.slice(0,160))}</div>` : ''}</li>`).join("");
      out.innerHTML = `<pre class="out">${esc(r.data.report)}</pre>
        <div class="muted" style="font-size:11px;margin-top:4px">${esc(r.data.provider)} / ${esc(r.data.model)} · ${esc(r.data.source_count)} sources · ${esc(r.data.depth)}</div>
        ${srcs ? `<div style="margin-top:8px"><strong>Sources (${r.data.source_count})</strong><ul style="padding-left:18px">${srcs}</ul></div>` : ''}`;
    });
  };

})();
    const st = (status.ok && status.data) || null;
    const statsD = (stats.ok && stats.data) || null;
    const taskItems = (tasks.ok && tasks.data && (tasks.data.tasks || tasks.data.items)) || [];
    const reachable = Boolean(st && (st.reachable || st.mode === "catalog"));
    $("#content").innerHTML = `${WD.pageHead("artex")}
      <div class="grid cols-3">
        <div class="panel stat"><span class="label">Engine</span><span class="value">${reachable ? "Catalog" : "Offline"}</span><span class="sub">${esc((st && st.mode) || "cloud")} · version ${esc((st && st.version) || "—")}</span></div>
        <div class="panel stat"><span class="label">Skills</span><span class="value">${esc(skillList.length)}</span><span class="sub">available in catalog</span></div>
        <div class="panel stat"><span class="label">Queued tasks</span><span class="value">${esc((statsD && statsD.tasks) ?? taskItems.length)}</span><span class="sub">saved in your account</span></div>
      </div>
      <div class="notice warn"><strong>Hosted mode.</strong> ${esc((st && st.note) || "Skill catalog is local. Real Artex scanning needs the Rust and Go backend.")} Use only on systems you are authorized to test.</div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Queue a task</h3>
          <p class="hint">Tasks are saved in the Artex task queue for your workspace. They do not run scans from this hosted console.</p>
          <form class="stack" id="artexForm">
            <label class="field">Task name<textarea name="name" rows="2" required placeholder="Map the public web routes of client.example.com" maxlength="160"></textarea></label>
            <button class="btn" type="submit">Queue task</button>
          </form>
        </div>
        <div class="panel">
          <h3>Task queue</h3>
          <p class="hint">${taskItems.length} task(s) saved.</p>
          <div class="list" style="max-height:260px;overflow:auto">${taskItems.map((t) => `<div class="item"><div><div class="item-title">${esc(t.name || t.title || "—")}</div><div class="meta"><code>${esc(String(t.id || "").slice(0, 12))}</code> · ${esc(time(t.created_at))}</div></div>${badge(t.status || "queued")}</div>`).join("") || `<div class="empty" style="padding:16px">No tasks yet.</div>`}</div>
        </div>
      </div>
      <div class="panel">
        <h3>Artex skills</h3>
        <p class="hint">${skillList.length} skill(s). Each skill maps to a capability in the Artex engine when the Go backend is connected.</p>
        <div class="grid cols-3">${skillList.map((s) => { const name = typeof s === "string" ? s : (s.name || s.id || "skill"); const desc = typeof s === "string" ? "" : (s.description || ""); return `<div class="item"><div><strong>${esc(name)}</strong><div class="meta">${esc(desc)}</div></div><span class="badge">skill</span></div>`; }).join("") || `<div class="muted">No skills reported.</div>`}</div>
      </div>`;
    $("#artexForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = String(new FormData(e.target).get("name") || "").trim();
      if (!name) return;
      const r = await api("/api/v1/artex/tasks", { method: "POST", body: { name } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Task queued", "ok"); WD.renderers.artex();
    });
  };

  /* ================= KALI ================= */
  WD.renderers.kali = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading Kali tools…");
    const [r, runsRes] = await Promise.all([api("/api/v1/kali/tools"), api("/api/v1/kali/runs")]);
    if (!state.user) return;
    const tools = (r.ok && r.data && r.data.tools) || [];
    const runs = (runsRes.ok && runsRes.data && runsRes.data.runs) || [];
    const groups = {};
    tools.forEach((t) => { (groups[t.category] = groups[t.category] || []).push(t); });
    const cards = Object.keys(groups).map((g) => `<div class="panel"><h3>${esc(g)}</h3><p class="hint">${groups[g].length} tool(s)</p><div class="list">${groups[g].map((t) => `<div class="item"><div><strong>${esc(t.name)}</strong><div class="meta">${esc(t.description)}</div></div><span class="badge">${esc(t.risk || "scoped")}</span></div>`).join("")}</div></div>`).join("");
    const runRows = runs.map((x) => `<tr><td><code>${esc(String(x.id).slice(0, 12))}</code></td><td>${esc(x.tool)}</td><td>${esc(x.target)}</td><td>${badge(x.status)}</td><td>${esc(time(x.created_at))}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No runs yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("kali")}
      <div class="notice warn"><strong>Authorized use only.</strong> Kali tools run only on assets you own or have written permission to test. The hosted console checks the target scope and records a <strong>simulated</strong> run. Real tool runs need the Rust server and Kali host.</div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Run a Kali tool</h3>
          <p class="hint">Target must be a public hostname or address. Private and loopback targets are refused.</p>
          <form class="stack" id="kaliForm">
            <label class="field">Tool<select name="tool">${tools.map((t) => `<option value="${esc(t.name)}">${esc(t.name)} — ${esc(t.category)}</option>`).join("")}</select></label>
            <div class="row">
              <label class="field">Target<input name="target" required placeholder="example.com"></label>
              <label class="field">Extra flags <span class="opt">(optional)</span><input name="flags" placeholder="-sV -p 80,443"></label>
            </div>
            <label class="check"><input type="checkbox" name="authorized" required> I confirm I am authorized to test this target.</label>
            <button class="btn" type="submit">Run tool (simulated)</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Tool output</h3><span class="badge" id="kaliBadge">idle</span></div>
          <pre class="out" id="kaliOut" style="max-height:320px">No run yet.</pre>
        </div>
      </div>
      <div class="grid cols-3">${cards || `<div class="panel muted">No tools.</div>`}</div>
      <div class="panel flush">
        <div class="panel-head"><h3>Run history</h3><span class="dim" style="font-size:12px">${runs.length} run(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Tool</th><th>Target</th><th>Status</th><th>Created</th></tr></thead><tbody>${runRows}</tbody></table></div>
      </div>`;
    $("#kaliForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const out = $("#kaliOut"), b = $("#kaliBadge");
      if (b) { b.className = "badge warn"; b.textContent = "running"; }
      out.textContent = "Running scope checks…";
      const r2 = await api("/api/v1/kali/run", { method: "POST", body: { tool: fd.get("tool"), target: fd.get("target"), flags: fd.get("flags") } });
      if (!r2.ok) { out.textContent = fmt(r2.error); if (b) { b.className = "badge bad"; b.textContent = "refused"; } return toast(r2.error.message, "err"); }
      out.textContent = r2.data.output + "\n\n" + fmt({ id: r2.data.id, tool: r2.data.tool, target: r2.data.target, flags: r2.data.flags, status: r2.data.status, mode: r2.data.mode });
      if (b) { b.className = "badge ok"; b.textContent = "completed"; }
      toast("Tool run recorded (simulated)", "ok");
      const fresh = await api("/api/v1/kali/runs");
      if (fresh.ok && fresh.data) {
        const tb = $("#content .table-wrap tbody");
        if (tb) tb.innerHTML = fresh.data.runs.map((x) => `<tr><td><code>${esc(String(x.id).slice(0, 12))}</code></td><td>${esc(x.tool)}</td><td>${esc(x.target)}</td><td>${badge(x.status)}</td><td>${esc(time(x.created_at))}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No runs yet.</td></tr>`;
      }
    });
  };

  /* ================= SCANS ================= */
  const SCAN_PROFILES = [
    { id: "passive_recon", name: "Passive recon", desc: "Checks that the host is in scope and owned by you or your client." },
    { id: "dns_tls_audit", name: "DNS + TLS audit", desc: "Reviews TLS policy, HSTS, certificate chain, SPF, DKIM and DMARC." },
    { id: "ssrf_check", name: "SSRF check", desc: "Reviews server-side URL fetch paths for private and loopback ranges." },
    { id: "sast_repo", name: "SAST repo", desc: "Reviews input handling paths for injection and unsafe deserialization." },
    { id: "dep_audit", name: "Dependency audit", desc: "Checks dependency pinning and update alerts." },
  ];
  const SEV = { critical: "high", high: "high", medium: "medium", low: "low" };
  function findingsHtml(findings) {
    return `<div class="findings">${(findings || []).map((f) => `<div class="finding ${esc(SEV[String(f.severity || "").toLowerCase()] || "low")}"><div class="row between"><strong>${esc(f.title || "Finding")}</strong>${badge(f.severity || "info")}</div><span>${esc(f.detail || "")}</span></div>`).join("") || `<div class="empty">No findings saved for this scan.</div>`}</div>`;
  }
  function diffHtml(diff) {
    if (!diff) return '';
    const newItems = (diff.new || []).map((f) => `<li class="muted" style="color:var(--bad)">+ ${esc(f.title || 'Finding')}</li>`).join('');
    const fixedItems = (diff.fixed || []).map((f) => `<li class="muted" style="color:var(--ok)">- ${esc(f.title || 'Finding')}</li>`).join('');
    return `<div class="panel" style="margin-top:8px"><h4>Scan diff vs previous</h4><p class="hint">New: ${(diff.new || []).length} · Fixed: ${(diff.fixed || []).length} · Unchanged: ${diff.unchanged || 0}</p><ul>${newItems}${fixedItems}</ul></div>`;
  }
  function trendHtml(trend) {
    return `<div class="panel" style="margin-top:8px"><h4>Score trend</h4><p class="hint">${trend.map((t) => `${t.score} (${t.grade})`).join(' → ')}</p></div>`;
  }
  WD.renderers.webhooks = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading webhooks…");
    const r = await api("/api/v1/webhooks");
    if (!state.user) return;
    const list = (r.ok && r.data && r.data.webhooks) || [];
    const rows = list.map((w) => `<tr><td><code>${esc(String(w.id).slice(0, 12))}</code></td><td>${esc(w.url)}</td><td>${esc((w.events || []).join(', '))}</td><td>${esc(w.last_status_code || '—')}</td><td>${esc(w.last_delivery_at ? time(w.last_delivery_at) : 'never')}</td><td><button class="btn ghost sm" data-test="${esc(w.id)}">Test send</button> <button class="btn ghost sm" data-del="${esc(w.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">No webhooks yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("webhooks")}
      <div class="grid cols-2">
        <div class="panel">
          <h3>New webhook</h3>
          <form class="stack" id="whForm">
            <label class="field">URL<input name="url" required placeholder="https://example.com/hook"></label>
            <label class="field">Events<input name="events" placeholder="scan.completed,agent.run.completed"></label>
            <button class="btn" type="submit">Register</button>
          </form>
        </div>
        <div class="panel flush">
          <div class="panel-head"><h3>Webhooks</h3></div>
          <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>URL</th><th>Events</th><th>Last status</th><th>Last delivery</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        </div>
      </div>`;
    $("#whForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const events = String(fd.get("events") || "").split(",").map((s) => s.trim()).filter(Boolean);
      const body = { url: fd.get("url"), events: events.length ? events : ["scan.completed"] };
      const r = await api("/api/v1/webhooks", { method: "POST", body });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Webhook registered", "ok");
      WD.renderers.webhooks();
    });
    $$("[data-test]").forEach((btn) => btn.addEventListener("click", async () => {
      const r = await api("/api/v1/webhooks/" + encodeURIComponent(btn.dataset.test) + "/test", { method: "POST" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Test sent: " + (r.data.delivery.status_code || 'error'), r.data.delivery.success ? "ok" : "err");
      WD.renderers.webhooks();
    }));
    $$("[data-del]").forEach((btn) => btn.addEventListener("click", async () => {
      const r = await api("/api/v1/webhooks/" + encodeURIComponent(btn.dataset.del), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Webhook deleted", "ok");
      WD.renderers.webhooks();
    }));
  };

  WD.renderers.reports = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading reports…");
    const r = await api("/api/v1/reports");
    if (!state.user) return;
    const list = (r.ok && r.data && r.data.reports) || [];
    const rows = list.map((rep) => `<tr><td><code>${esc(String(rep.report_token).slice(0, 12))}</code></td><td>${esc(rep.target)}</td><td>${esc(rep.grade)}</td><td>${esc(rep.score)}</td><td>${esc(time(rep.created_at))}</td><td><button class="btn ghost sm" data-open="${esc(rep.report_token)}">Open</button> <button class="btn ghost sm" data-copy="${esc(rep.report_token)}">Copy link</button> <button class="btn ghost sm" data-del="${esc(rep.report_token)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">No reports yet. Run a scan to generate one.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("reports")}
      <div class="panel flush">
        <div class="panel-head"><h3>Reports</h3><span class="dim" style="font-size:12px">${list.length} report(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Token</th><th>Target</th><th>Grade</th><th>Score</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    $$("[data-open]").forEach((btn) => btn.addEventListener("click", () => {
      const url = WD.API + "/api/v1/reports/" + encodeURIComponent(btn.dataset.open);
      window.open(url, "_blank");
    }));
    $$("[data-copy]").forEach((btn) => btn.addEventListener("click", async () => {
      const url = WD.API + "/api/v1/reports/" + encodeURIComponent(btn.dataset.copy);
      try { await navigator.clipboard.writeText(url); toast("Link copied", "ok"); } catch { toast("Copy failed", "err"); }
    }));
    $$("[data-del]").forEach((btn) => btn.addEventListener("click", async () => {
      const r = await api("/api/v1/reports/" + encodeURIComponent(btn.dataset.del), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Report deleted", "ok");
      WD.renderers.reports();
    }));
  };

  WD.renderers.scans = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading scans…");
    const [ws, scans] = await Promise.all([api("/api/v1/workspaces"), api("/api/v1/scans")]);
    if (!state.user) return;
    const list = (ws.ok && ws.data && ws.data.workspaces) || [];
    const scansList = (scans.ok && scans.data) || [];
    const options = list.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("") || `<option value="">Default workspace (auto)</option>`;
    const totalFindings = scansList.reduce((n, s) => n + (Number(s.findings_count) || 0), 0);
    const rows = scansList.map((s) => `<tr><td><code>${esc(String(s.id).slice(0, 12))}</code></td><td>${esc(s.target)}</td><td>${esc(s.scan_type)}</td><td>${badge(s.status)}</td><td>${esc(s.findings_count)}</td><td>${esc(time(s.created_at))}</td><td><button class="btn ghost sm" data-scan="${esc(s.id)}">Findings</button></td></tr>`).join("") || `<tr><td colspan="7" class="muted">No scans yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("scans")}
      <div class="grid cols-4">
        <div class="panel stat"><span class="label">Scans</span><span class="value">${esc(scansList.length)}</span><span class="sub">saved in your account</span></div>
        <div class="panel stat"><span class="label">Findings</span><span class="value">${esc(totalFindings)}</span><span class="sub">across all scans</span></div>
        <div class="panel stat"><span class="label">Profiles</span><span class="value">${esc(SCAN_PROFILES.length)}</span><span class="sub">choose a scan type</span></div>
        <div class="panel stat"><span class="label">Scope guard</span><span class="value">on</span><span class="sub">private targets blocked</span></div>
      </div>
      <div class="notice"><strong>Simulated in cloud mode.</strong> Findings are review prompts from a scope-checked profile. Real network checks need the Rust server. Use only on systems you are authorized to test.</div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>New scan</h3>
          <p class="hint">Target must be public. Private, loopback and link-local targets are refused.</p>
          <form class="stack" id="scanForm">
            <label class="field">Workspace<select name="workspace_id">${options}</select></label>
            <label class="field">Target<input name="target" required placeholder="example.com"></label>
            <label class="field">Scan profile<select name="scan_type">${SCAN_PROFILES.map((p) => `<option value="${p.id}">${esc(p.name)} · ${esc(p.id)}</option>`).join("")}</select></label>
            <button class="btn" type="submit">Run scan</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Findings</h3><span class="row" id="scanActions"></span></div>
          <p class="hint" id="scanHint">Select a scan to inspect its findings, evidence and remediation advice.</p>
          <div id="scanOut"><div class="empty">No scan selected.</div></div>
        </div>
      </div>
      <div class="panel">
        <h3>Scan profiles</h3>
        <p class="hint">Each profile runs a fixed set of checks.</p>
        <div class="grid cols-3">${SCAN_PROFILES.map((p) => `<div class="item"><div><strong>${esc(p.name)}</strong><div class="meta">${esc(p.desc)}</div></div><span class="badge">${esc(p.id)}</span></div>`).join("")}</div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Scan history</h3><span class="row"><button class="btn ghost sm" id="exportScansCsv">Export CSV</button><button class="btn ghost sm" id="exportScansJson">Export JSON</button></span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Target</th><th>Type</th><th>Status</th><th>Findings</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    const showScan = (data, target) => {
      const out = $("#scanOut"), hint = $("#scanHint"), actions = $("#scanActions");
      if (hint) hint.textContent = `Findings for ${data.target || target} (${data.mode || "simulated"}). Each finding lists evidence and a fix to review.`;
      if (out) out.innerHTML = findingsHtml(data.findings) + (data.diff ? diffHtml(data.diff) : '') + (data.trend && data.trend.length > 1 ? trendHtml(data.trend) : '');
      if (actions) {
        actions.innerHTML = `<button class="btn ghost sm" id="scanExport">${icon("download", 13)} Export report</button>`;
        const btn = $("#scanExport");
        if (btn) btn.addEventListener("click", () => {
          const findings = data.findings || [];
          const lines = [`# Scan report: ${data.target || target}`, "", `Scan ID: ${data.scan_id || "—"}`, `Mode: ${data.mode || "simulated"}`, `Generated: ${new Date().toISOString()}`, "", `## Summary`, "", `${findings.length} finding(s).`, "", `## Findings`, ""];
          findings.forEach((f, i) => { lines.push(`### ${i + 1}. ${f.title || "Finding"} (${f.severity || "info"})`, "", `Evidence / advice: ${f.detail || ""}`, "", `Remediation: review this item and confirm the fix on the target.`, ""); });
          WD.download(`wire-scan-report-${String(data.scan_id || "report").slice(0, 12)}.md`, lines.join("\n"), "text/markdown");
          toast("Report exported", "ok");
        });
      }
    };
    $("#scanForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { target: fd.get("target"), scan_type: fd.get("scan_type") };
      if (fd.get("workspace_id")) body.workspace_id = fd.get("workspace_id");
      const out = $("#scanOut"); if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Running scope checks and profile…</span></div>`;
      const r = await api("/api/v1/scans", { method: "POST", body });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      showScan(r.data, body.target);
      toast("Scan finished: " + r.data.status, "ok");
      WD.renderers.scans();
    });
    $$("[data-scan]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/scans/" + encodeURIComponent(b.dataset.scan) + "/findings");
      if (!r.ok) return toast(r.error.message, "err");
      showScan(r.data);
    }));
    const exportCsv = $("#exportScansCsv");
    if (exportCsv) exportCsv.addEventListener("click", () => { window.open(SRV + "/api/v1/scans/export?format=csv", "_blank"); });
    const exportJson = $("#exportScansJson");
    if (exportJson) exportJson.addEventListener("click", async () => {
      const r = await api("/api/v1/scans/export?format=json");
      if (!r.ok) return toast(r.error.message, "err");
      WD.download("scans.json", JSON.stringify(r.data, null, 2), "application/json");
      toast("Exported scans as JSON", "ok");
    });
  };

  /* ================= CODE REVIEW ================= */
  let codeSelected = null;
  function reviewHtml(rv) {
    const issues = rv.issues || [];
    const counts = rv.counts || issues.reduce((c, i) => { const k = ["high", "medium", "low"].includes(i.severity) ? i.severity : "low"; c[k]++; return c; }, { high: 0, medium: 0, low: 0 });
    const risk = rv.risk || (counts.high ? "high" : counts.medium ? "medium" : counts.low ? "low" : "none");
    const score = rv.score !== undefined ? rv.score : Math.max(0, 100 - counts.high * 25 - counts.medium * 10 - counts.low * 2);
    return `<div class="stack">
      <div class="row between"><div class="row">${badge(rv.status || "completed")}<span class="badge">${esc(rv.language)}</span><span class="badge">${esc(rv.lines || 0)} lines</span><span class="badge ${risk === "high" ? "bad" : risk === "medium" ? "warn" : risk === "none" ? "ok" : ""}">score ${esc(score)}/100 · risk ${esc(risk)}</span></div><span class="dim" style="font-size:12px">${esc(time(rv.created_at))}</span></div>
      <div><div class="eyebrow">Summary</div><div>${esc(rv.summary || "")}</div><div class="row" style="margin-top:6px"><span class="badge bad">${esc(counts.high)} high</span><span class="badge warn">${esc(counts.medium)} medium</span><span class="badge">${esc(counts.low)} low</span></div></div>
      <div><div class="eyebrow">Findings (${issues.length})</div>${issues.length ? `<div class="findings">${issues.map((i) => `<div class="finding ${esc(SEV[String(i.severity || "").toLowerCase()] || "low")}"><div class="row between"><strong>${esc(i.message || "Finding")}</strong><span class="row">${badge(i.severity || "info")}${i.line ? `<span class="badge">line ${esc(i.line)}</span>` : ""}</span></div>${i.snippet ? `<pre class="out" style="margin:6px 0;padding:6px 8px;max-height:80px">${esc(i.snippet)}</pre>` : ""}${i.fix ? `<span><strong>Fix:</strong> ${esc(i.fix)}</span>` : ""}${i.rule ? `<span class="dim" style="font-size:11px;margin-top:4px">rule: ${esc(i.rule)}</span>` : ""}</div>`).join("")}</div>` : `<div class="muted">No findings from the built-in checker.</div>`}</div>
      <div><div class="eyebrow">Suggested actions</div><ul style="margin:4px 0 0;padding-left:20px;color:var(--text-2)">${(rv.suggestions || []).map((s) => `<li>${esc(s)}</li>`).join("") || "<li>No suggestions.</li>"}</ul></div>
    </div>`;
  }
  WD.renderers.code = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading code reviews…");
    const hist = await api("/api/v1/code-review");
    if (!state.user) return;
    const reviews = (hist.ok && hist.data && hist.data.reviews) || [];
    if (!codeSelected && reviews.length) codeSelected = reviews[0].id;
    const selected = reviews.find((r) => r.id === codeSelected) || null;
    const rows = reviews.map((r) => `<tr data-crow="${esc(r.id)}" style="cursor:pointer"><td><code>${esc(String(r.id).slice(0, 12))}</code></td><td>${esc(r.language)}</td><td class="wrap">${esc(r.summary)}</td><td>${badge(r.status)}</td><td>${esc(time(r.created_at))}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No reviews yet.</td></tr>`;
    // Load projects for selector
    const projRes = await api("/api/v1/projects");
    const projects = (projRes.ok && projRes.data && projRes.data.projects) || [];
    const projOptions = `<option value="">Paste code (no project)</option>` + projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");
    $("#content").innerHTML = `${WD.pageHead("code")}
      <div class="panel" style="margin-bottom:12px">
        <div class="row between">
          <div class="row" style="flex:1">
            <label class="field" style="flex:1;margin:0">Project <select id="codeProjectSel" style="max-width:300px">${projOptions}</select></label>
            <button class="btn ghost sm" id="codeNewFileBtn" style="display:none">New file</button>
            <button class="btn ghost sm" id="codeExportBtn" style="display:none">Export</button>
          </div>
        </div>
        <div id="codeFileTree" style="margin-top:8px"></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Review code</h3>
          <p class="hint">Paste a snippet for a static review: bugs, hard-coded secrets, injection, unsafe HTML, panics and missing tests.</p>
          <form class="stack" id="codeForm">
            <label class="field">Language<select name="language"><option>Rust</option><option>Go</option><option>TypeScript</option><option>JavaScript</option><option>Python</option><option>SQL</option><option>HTML</option></select></label>
            <label class="field">Code<textarea name="code" rows="10" required placeholder="fn main() { ... }" spellcheck="false" style="font-family:var(--mono);font-size:12.5px"></textarea></label>
            <label class="field">Or load a file <input type="file" id="codeFileInput" accept=".rs,.go,.ts,.tsx,.js,.jsx,.py,.sql,.html,.css,.md,.json" style="font-size:12px"></label>
            <button class="btn" type="submit">Review code</button>
            <button class="btn ghost" type="button" id="aiReviewBtn">AI review (engine)</button>
          </form>
          <div id="aiReviewOut" style="margin-top:8px"></div>
          <div class="row" style="margin-top:8px;flex-wrap:wrap">
            <button class="btn sm ghost" data-code-action="fix">Fix bugs</button>
            <button class="btn sm ghost" data-code-action="explain">Explain</button>
            <button class="btn sm ghost" data-code-action="tests">Add tests</button>
            <button class="btn sm ghost" data-code-action="refactor">Refactor</button>
            <button class="btn sm ghost" data-code-action="docs">Generate docs</button>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Review output</h3><span class="dim" style="font-size:12px">${selected ? esc(selected.language) : "new"}</span></div>
          <div id="codeOut">${selected ? reviewHtml(selected) : `<div class="empty">Paste code and run a review. Findings and suggested patches appear here.</div>`}</div>
        </div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Review history</h3><span class="dim" style="font-size:12px">${reviews.length} review(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Language</th><th>Summary</th><th>Status</th><th>Created</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    const codeFileInput = $("#codeFileInput");
    if (codeFileInput) codeFileInput.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const text = await f.text();
      const ta = $("#codeForm textarea[name=code]");
      if (ta) ta.value = text;
      toast("Loaded " + f.name, "ok");
    });
    $("#codeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const out = $("#codeOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Reviewing…</span></div>`;
      const r = await api("/api/v1/code-review", { method: "POST", body: { language: fd.get("language"), code: fd.get("code") } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      codeSelected = r.data.id;
      toast("Review completed · " + r.data.summary, "ok");
      WD.renderers.code();
    });
    const aiBtn = $("#aiReviewBtn");
    if (aiBtn) aiBtn.addEventListener("click", async () => {
      const code = $("#codeForm textarea[name=code]").value;
      const lang = $("#codeForm select[name=language]").value;
      const out = $("#aiReviewOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">AI reviewing…</span></div>`;
      const r = await api("/api/v1/ai/feature", { method: "POST", body: { feature: "code_review", input: code, system: "You are a code reviewer. Review the " + lang + " code. List issues with severity and suggested fixes." } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      if (out) out.innerHTML = `<pre class="out">${esc(r.data.content)}</pre><div class="muted" style="font-size:11px;margin-top:4px">${esc(r.data.provider)} / ${esc(r.data.model)}</div>`;
    });
    $$("[data-crow]").forEach((tr) => tr.addEventListener("click", () => {
      codeSelected = tr.dataset.crow;
      const rv = reviews.find((r) => r.id === codeSelected);
      const out = $("#codeOut");
      if (rv && out) out.innerHTML = reviewHtml(rv);
    }));
    // Project file management
    let selectedProjectId = '';
    let selectedFilePath = '';
    const projectSel = $("#codeProjectSel");
    const fileTree = $("#codeFileTree");
    const newFileBtn = $("#codeNewFileBtn");
    const exportBtn = $("#codeExportBtn");
    const loadProjectFiles = async (pid) => {
      if (!pid) { if (fileTree) fileTree.innerHTML = ''; if (newFileBtn) newFileBtn.style.display = 'none'; if (exportBtn) exportBtn.style.display = 'none'; return; }
      const r = await api('/api/v1/projects/' + encodeURIComponent(pid));
      if (!r.ok) return toast(r.error.message, 'err');
      const files = r.body.files || r.body.data?.files || [];
      if (fileTree) fileTree.innerHTML = `<div class="row" style="flex-wrap:wrap;gap:4px">${files.map((f) => `<button class="btn ghost sm" data-openfile="${esc(f.path)}">${esc(f.path)}</button>`).join('') || '<span class="muted">No files yet.</span>'}</div>`;
      if (newFileBtn) newFileBtn.style.display = 'inline-flex';
      if (exportBtn) exportBtn.style.display = 'inline-flex';
      $$("[data-openfile]").forEach((b) => b.addEventListener('click', async () => {
        const fr = await api('/api/v1/projects/' + encodeURIComponent(pid) + '/files?path=' + encodeURIComponent(b.dataset.openfile));
        // Actually fetch from project detail
        const pr = await api('/api/v1/projects/' + encodeURIComponent(pid));
        if (!pr.ok) return toast(pr.error.message, 'err');
        const pf = (pr.body.files || pr.body.data?.files || []).find((f) => f.path === b.dataset.openfile);
        if (pf) {
          const ta = $("#codeForm textarea[name=code]");
          if (ta) ta.value = pf.content || '';
          selectedFilePath = b.dataset.openfile;
          const saveBtn = Array.from(document.querySelectorAll('button')).find((x) => x.textContent === 'Save file');
          const delBtn = Array.from(document.querySelectorAll('button')).find((x) => x.textContent === 'Delete file');
          if (saveBtn) saveBtn.style.display = 'inline-flex';
          if (delBtn) delBtn.style.display = 'inline-flex';
          toast('Opened ' + b.dataset.openfile, 'ok');
        }
      }));
    };
    if (projectSel) projectSel.addEventListener('change', async (e) => {
      selectedProjectId = e.target.value;
      await loadProjectFiles(selectedProjectId);
    });
    if (newFileBtn) newFileBtn.addEventListener('click', async () => {
      const path = prompt('New file path (e.g. src/index.ts):');
      if (!path) return;
      const r = await api('/api/v1/projects/' + encodeURIComponent(selectedProjectId) + '/files', { method: 'PUT', body: JSON.stringify({ path, content: '' }) });
      if (!r.ok) return toast(r.error.message, 'err');
      toast('File created', 'ok');
      await loadProjectFiles(selectedProjectId);
    });
    if (exportBtn) exportBtn.addEventListener('click', async () => {
      const r = await api('/api/v1/projects/' + encodeURIComponent(selectedProjectId) + '/export');
      if (!r.ok) return toast(r.error.message, 'err');
      WD.download('project.json', JSON.stringify(r.body.data || r.body, null, 2), 'application/json');
      toast('Project exported', 'ok');
    });
    // Save file button
    const saveFileBtn = document.createElement('button');
    saveFileBtn.className = 'btn sm';
    saveFileBtn.textContent = 'Save file';
    saveFileBtn.style.display = 'none';
    const formEl = $("#codeForm");
    if (formEl) formEl.appendChild(saveFileBtn);
    const updateSaveBtn = () => { if (saveFileBtn) saveFileBtn.style.display = selectedProjectId && selectedFilePath ? 'inline-flex' : 'none'; };
    const origOpenFile = $$("[data-openfile]");
    // Show save button when file is open
    const codeTextarea = $("#codeForm textarea[name=code]");
    if (codeTextarea) codeTextarea.addEventListener('input', updateSaveBtn);
    saveFileBtn.addEventListener('click', async () => {
      if (!selectedProjectId || !selectedFilePath) return;
      const content = $("#codeForm textarea[name=code]").value;
      const r = await api('/api/v1/projects/' + encodeURIComponent(selectedProjectId) + '/files', { method: 'PUT', body: JSON.stringify({ path: selectedFilePath, content }) });
      if (!r.ok) return toast(r.error.message, 'err');
      toast('File saved', 'ok');
    });
    // Delete file button
    const deleteFileBtn = document.createElement('button');
    deleteFileBtn.className = 'btn sm danger';
    deleteFileBtn.textContent = 'Delete file';
    deleteFileBtn.style.display = 'none';
    if (formEl) formEl.appendChild(deleteFileBtn);
    const updateDeleteBtn = () => { if (deleteFileBtn) deleteFileBtn.style.display = selectedProjectId && selectedFilePath ? 'inline-flex' : 'none'; };
    if (codeTextarea) codeTextarea.addEventListener('input', updateDeleteBtn);
    deleteFileBtn.addEventListener('click', async () => {
      if (!selectedProjectId || !selectedFilePath) return;
      if (!confirm('Delete ' + selectedFilePath + '?')) return;
      const r = await api('/api/v1/projects/' + encodeURIComponent(selectedProjectId) + '/files?path=' + encodeURIComponent(selectedFilePath), { method: 'DELETE' });
      if (!r.ok) return toast(r.error.message, 'err');
      toast('File deleted', 'ok');
      selectedFilePath = '';
      const ta = $("#codeForm textarea[name=code]");
      if (ta) ta.value = '';
      updateSaveBtn(); updateDeleteBtn();
      await loadProjectFiles(selectedProjectId);
    });

    $$("[data-code-action]").forEach((btn) => btn.addEventListener("click", async () => {
      const code = $("#codeForm textarea[name=code]").value;
      const lang = $("#codeForm select[name=language]").value;
      const action = btn.dataset.codeAction;
      const prompts = {
        fix: `Fix the bugs in this ${lang} code. Return the corrected code.\n\n${code}`,
        explain: `Explain this ${lang} code in simple terms.\n\n${code}`,
        tests: `Write unit tests for this ${lang} code.\n\n${code}`,
        refactor: `Refactor this ${lang} code for clarity and performance.\n\n${code}`,
        docs: `Generate documentation for this ${lang} code.\n\n${code}`,
      };
      const out = $("#codeOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Running ${esc(action)}…</span></div>`;
      const r = await api("/api/v1/ai/chat", { method: "POST", body: { message: prompts[action] } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      const reply = r.data.reply ? r.data.reply.content : (r.data.content || 'No response');
      if (out) out.innerHTML = `<div class="stack"><div class="row"><span class="badge ok">${esc(action)}</span><button class="btn sm ghost" onclick="navigator.clipboard.writeText(this.dataset.text)" data-text="${esc(reply)}">Copy</button></div><pre class="out" style="white-space:pre-wrap">${esc(reply)}</pre></div>`;
      toast(action + " done", "ok");
    }));
  };

  /* ================= MEDIA STUDIO ================= */
  WD.renderers.media = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading media jobs…");
    const jobsRes = await api("/api/v1/media/jobs");
    if (!state.user) return;
    const jobs = (jobsRes.ok && jobsRes.data && jobsRes.data.jobs) || [];
    const rows = jobs.map((j) => `<tr><td><code>${esc(String(j.id).slice(0, 12))}</code></td><td>${esc(j.kind)}</td><td class="wrap">${esc(j.prompt)}</td><td>${esc(j.aspect)}</td><td>${badge(j.status)}</td><td>${esc(time(j.created_at))}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No media jobs yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("media")}
      <div class="notice warn"><strong>Provider needed for real output.</strong> Image and video generation need a media provider key on the server. This hosted console validates and saves the job, and returns a <strong>placeholder</strong> artifact.</div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>New media job</h3>
          <p class="hint">Describe the image or video you want, choose a kind and aspect ratio.</p>
          <form class="stack" id="mediaForm">
            <div class="row">
              <label class="field">Kind<select name="kind"><option value="image">Image</option><option value="video">Video</option></select></label>
              <label class="field">Aspect<select name="aspect"><option>1:1</option><option>16:9</option><option>9:16</option><option>4:3</option></select></label>
            </div>
            <label class="field">Prompt<textarea name="prompt" rows="4" required placeholder="A dark operations room with soft indigo light, cinematic" maxlength="2000"></textarea></label>
            <button class="btn" type="submit">Create job</button>
            <button class="btn ghost" type="button" id="mediaAiBtn">AI plan (engine)</button>
          </form>
          <div id="mediaAiOut" style="margin-top:8px"></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Job detail</h3><span class="badge" id="mediaBadge">idle</span></div>
          <div id="mediaOut"><div class="empty">Create a job to see its status and artifact.</div></div>
        </div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Media jobs</h3><span class="dim" style="font-size:12px">${jobs.length} job(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Kind</th><th>Prompt</th><th>Aspect</th><th>Status</th><th>Created</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    const mediaAiBtn = $("#mediaAiBtn");
    if (mediaAiBtn) mediaAiBtn.addEventListener("click", async () => {
      const prompt = $("#mediaForm textarea[name=prompt]").value.trim();
      if (!prompt) return toast("Enter a prompt", "err");
      const out = $("#mediaAiOut");
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Planning…</span></div>`;
      const r = await api("/api/v1/ai/feature", { method: "POST", body: { feature: "media", input: prompt, system: "You are a media director. Turn the prompt into a detailed image/video generation plan." } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      out.innerHTML = `<pre class="out">${esc(r.data.content)}</pre><div class="muted" style="font-size:11px;margin-top:4px">${esc(r.data.provider)} / ${esc(r.data.model)}</div>`;
    });
    $("#mediaForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const out = $("#mediaOut"), b = $("#mediaBadge");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Creating job…</span></div>`;
      const r = await api("/api/v1/media/jobs", { method: "POST", body: { kind: fd.get("kind"), prompt: fd.get("prompt"), aspect: fd.get("aspect") } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      if (b) { b.className = "badge ok"; b.textContent = r.data.status; }
      let imgHtml = '';
      if (r.data.artifact && r.data.artifact.startsWith('data:image')) {
        imgHtml = `<img src="${esc(r.data.artifact)}" style="max-width:100%;border-radius:8px;margin-top:8px" alt="generated"><br><a class="btn sm" href="${esc(r.data.artifact)}" download="media.png">Download</a>`;
      }
      if (out) out.innerHTML = `<div class="stack"><div class="row">${badge(r.data.status)}<span class="badge ${r.data.mode === 'live' ? 'ok' : 'warn'}">${esc(r.data.mode || "placeholder")}</span><span class="badge">${esc(r.data.kind)} · ${esc(r.data.aspect)}</span></div><p class="hint">${esc(r.data.note || '')}</p>${imgHtml}</div>`;
      toast(r.data.mode === 'live' ? "Media generated" : "Media job saved", r.data.mode === 'live' ? "ok" : "info");
      WD.renderers.media();
    });
  };

  /* ================= SUPPORT CENTRE ================= */
  let faqSearch = "";
  let faqCache = [];
  let supportFocus = "";
  WD.renderers.support = async function (param) {
    const c = $("#content");
    const faqRes = await api("/api/v1/support/faq");
    faqCache = (faqRes.ok && faqRes.data && faqRes.data.faq) || [];
    let tickets = [];
    if (state.user) {
      const list = await api("/api/v1/support/tickets");
      tickets = (list.ok && list.data && list.data.tickets) || [];
    }
    const faqPanel = `<div class="panel faq">
      <div class="panel-head"><h3>Documentation and FAQ</h3><input id="faqSearch" placeholder="Search help…" value="${esc(faqSearch)}" style="max-width:200px" aria-label="Search help"></div>
      <div id="faqList">${faqHtml()}</div>
    </div>`;
    if (!state.user) {
      c.innerHTML = `${WD.pageHead("support")}
        <div class="grid cols-2"><div class="panel"><h3>Open a ticket</h3><p class="hint">Sign in to open and track support tickets with replies.</p><div class="row"><a class="btn" href="/auth/freebuff/signin?returnTo=%2F">Sign in with Freebuff</a><a class="btn ghost" href="/auth/google/start?returnTo=%2F">Continue with Google</a></div></div>${faqPanel}</div>`;
      bindFaq();
      return;
    }
    const rows = tickets.map((t) => `<tr><td><code>${esc(String(t.id).slice(0, 12))}</code></td><td class="wrap">${esc(t.subject)}</td><td>${esc(t.category)}</td><td>${badge(t.status)}</td><td>${esc(t.priority)}</td><td>${esc(time(t.created_at))}</td><td><button class="btn ghost sm" data-ticket="${esc(t.id)}">Open</button></td></tr>`).join("") || `<tr><td colspan="7" class="muted">No tickets yet.</td></tr>`;
    c.innerHTML = `${WD.pageHead("support")}
      <div class="grid cols-2">
        <div class="panel">
          <h3>Open a ticket</h3>
          <p class="hint">Tell us what broke or what you need. Tickets are saved to your account.</p>
          <form class="stack" id="ticketForm">
            <label class="field">Subject<input name="subject" required placeholder="Scan failed on example.com" maxlength="160"></label>
            <div class="row">
              <label class="field">Category<select name="category"><option>Account</option><option>Hermes</option><option>Artex</option><option>Kali</option><option>Scans</option><option>AI Assistant</option><option>Billing</option><option>Other</option></select></label>
              <label class="field">Priority<select name="priority"><option>Normal</option><option>High</option><option>Low</option></select></label>
            </div>
            <label class="field">Message<textarea name="message" rows="4" required placeholder="Describe the issue and the steps to reproduce it." maxlength="4000"></textarea></label>
            <button class="btn" type="submit">Submit ticket</button>
          </form>
        </div>
        ${faqPanel}
      </div>
      <div class="grid cols-2">
        <div class="panel flush">
          <div class="panel-head"><h3>Your tickets</h3><span class="dim" style="font-size:12px">${tickets.length} ticket(s)</span></div>
          <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Subject</th><th>Category</th><th>Status</th><th>Priority</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        </div>
        <div class="panel"><div class="panel-head"><h3>Ticket detail</h3><span id="ticketBadge"></span></div><div id="ticketDetail"><div class="muted">Open a ticket to read the thread and reply.</div></div></div>
      </div>
      <div class="panel">
        <h3>AI draft reply</h3>
        <div class="stack">
          <label class="field">Question<input id="supQ" class="input" placeholder="Customer question"></label>
          <button class="btn" id="supRun">Draft reply</button>
        </div>
        <div id="supOut" style="margin-top:8px"></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Diagnostics</h3><button class="btn ghost sm" id="diagBtn">${icon("heart", 13)} Run diagnostics</button></div>
        <p class="hint">Run real server checks against your page and save a short report to your notifications.</p>
        <div id="diagOut"><div class="muted" style="font-size:12px">No diagnostics run yet.</div></div>
      </div>`;
    bindFaq();
    $("#ticketForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/api/v1/support/tickets", { method: "POST", body: { subject: fd.get("subject"), category: fd.get("category"), priority: fd.get("priority"), message: fd.get("message") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Ticket created: " + r.data.ticket.id.slice(0, 12), "ok");
      faqSearch = "";
      WD.renderers.support(r.data.ticket.id);
    });
    const openTicket = async (id) => {
      const r = await api("/api/v1/support/tickets/" + encodeURIComponent(id));
      const box = $("#ticketDetail");
      if (!box) return;
      if (!r.ok) { box.innerHTML = `<div class="muted">${esc(r.error.message)}</div>`; return; }
      const t = r.data.ticket, replies = r.data.replies || [];
      box.innerHTML = `<div class="kv">
          <div class="k">Subject</div><div><strong>${esc(t.subject)}</strong></div>
          <div class="k">Status</div><div>${badge(t.status)} ${esc(t.priority)} · ${esc(t.category)}</div>
          <div class="k">Opened</div><div>${esc(time(t.created_at))}</div>
        </div>
        <pre class="out" style="margin-top:10px">${esc(t.message)}</pre>
        <div class="list" style="margin-top:10px">${replies.map((rp) => `<div class="item"><div><strong>${esc(rp.author_name || "Member")}</strong><div class="meta">${esc(rp.body)}</div></div><span class="meta">${esc(time(rp.created_at))}</span></div>`).join("") || `<div class="muted" style="font-size:12px">No replies yet.</div>`}</div>
        <form class="stack" id="replyForm" style="margin-top:10px">
          <label class="field">Add a reply<textarea name="body" rows="2" required placeholder="Add detail or say it is solved."></textarea></label>
          <div class="row"><button class="btn sm" type="submit">Send reply</button><button class="btn ghost sm" type="button" data-status="resolved">Mark resolved</button><button class="btn ghost sm" type="button" data-status="open">Reopen</button><button class="btn ghost sm" type="button" data-status="closed">Close</button></div>
        </form>`;
      $("#replyForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const body = new FormData(e.target).get("body");
        const rr = await api("/api/v1/support/tickets/" + encodeURIComponent(id) + "/replies", { method: "POST", body: { body } });
        if (!rr.ok) return toast(rr.error.message, "err");
        toast("Reply sent", "ok"); await openTicket(id);
      });
      box.querySelectorAll("[data-status]").forEach((b) => b.addEventListener("click", async () => {
        const rr = await api("/api/v1/support/tickets/" + encodeURIComponent(id) + "/status", { method: "POST", body: { status: b.dataset.status } });
        if (!rr.ok) return toast(rr.error.message, "err");
        toast("Ticket " + b.dataset.status, "ok"); await openTicket(id);
      }));
    };
    $$("[data-ticket]").forEach((b) => b.addEventListener("click", () => openTicket(b.dataset.ticket)));
    $("#diagBtn").addEventListener("click", async () => {
      const out = $("#diagOut");
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Running checks…</span></div>`;
      const r = await api("/api/v1/support/diagnostics", { method: "POST", body: { page: state.view, viewport: window.innerWidth + "x" + window.innerHeight, platform: navigator.platform || "", ua: navigator.userAgent || "" } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      const rep = r.data.report;
      out.innerHTML = `<div class="stack"><div class="row">${badge("completed")}<span class="dim" style="font-size:12px">generated ${esc(time(rep.generated_at))} · page ${esc(rep.client.page)}</span></div><div style="border:1px solid var(--border);border-radius:var(--radius-sm);overflow:hidden">${rep.checks.map((ch) => `<div class="diag"><span class="dot ${ch.ok ? "ok" : "warn"}"></span><strong>${esc(ch.name)}</strong><span class="muted" style="margin-left:auto">${esc(ch.detail)}</span></div>`).join("")}</div></div>`;
      toast("Diagnostics complete", "ok");
      if (WD.refreshNotifications) WD.refreshNotifications();
    });
    if (param || supportFocus) {
      const id = param || supportFocus; supportFocus = "";
      openTicket(id);
    }
  };
  function faqHtml() {
    const q = faqSearch.trim().toLowerCase();
    const list = faqCache.filter((f) => !q || String(f.q + " " + f.a).toLowerCase().includes(q));
    return list.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("") || `<div class="muted" style="font-size:12px">No matching help topics.</div>`;
  }
  function bindFaq() {
    const inp = $("#faqSearch");
    if (inp) inp.addEventListener("input", (e) => { faqSearch = e.target.value; const el = $("#faqList"); if (el) el.innerHTML = faqHtml(); });
  }
})();

(() => {
  const WD = window.WD;
  const { $, $$, esc, fmt, icon, api, toast, state } = WD;
  WD.renderers.browse = async function () {
    if (!WD.needAuth()) return;
    $("#content").innerHTML = `${WD.pageHead("browse")}
      <div class="panel">
        <h3>Browser tool test</h3>
        <p class="hint">Open, read, click and screenshot a real page. Clicks, typing and screenshots need the Cloudflare Browser Rendering token.</p>
        <div class="stack">
          <label class="field">URL<input id="bUrl" class="input" value="https://example.com"></label>
          <label class="field">Click text (optional)<input id="bClick" class="input" placeholder="More information"></label>
          <div class="row">
            <button class="btn" id="bOpen">Open</button>
            <button class="btn" id="bRead">Read</button>
            <button class="btn" id="bClickBtn">Click</button>
            <button class="btn" id="bShot">Screenshot</button>
          </div>
        </div>
        <div id="bOut" style="margin-top:12px"></div>
      </div>`;
    const out = $("#bOut");
    const url = () => $("#bUrl").value.trim();
    $("#bOpen").addEventListener("click", async () => {
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Opening…</span></div>`;
      const r = await api("/api/v1/browser/open", { method: "POST", body: { url: url() } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return; }
      const d = r.data;
      out.innerHTML = `<div class="muted" style="font-size:11px">${esc(d.mode)} · ${esc(d.title)}</div><pre class="out" style="white-space:pre-wrap">${esc((d.text || "").slice(0, 1500))}</pre>${(d.links || []).length ? `<div style="margin-top:8px"><strong>Links</strong><ul style="padding-left:18px">${d.links.slice(0,10).map((l) => `<li><a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.text || l.href)}</a></li>`).join("")}</ul></div>` : ""}`;
    });
    $("#bRead").addEventListener("click", async () => {
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Reading…</span></div>`;
      const r = await api("/api/v1/browser/read", { method: "POST", body: { url: url() } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return; }
      const d = r.data;
      out.innerHTML = `<div class="muted" style="font-size:11px">${esc(d.mode)} · ${esc(d.title)}</div><pre class="out" style="white-space:pre-wrap">${esc((d.text || "").slice(0, 3000))}</pre>`;
    });
    $("#bClickBtn").addEventListener("click", async () => {
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Clicking…</span></div>`;
      const r = await api("/api/v1/browser/click", { method: "POST", body: { url: url(), text: $("#bClick").value.trim() } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return; }
      const d = r.data;
      out.innerHTML = `<div class="muted" style="font-size:11px">${esc(d.title)} · ${esc(d.url)}</div><pre class="out" style="white-space:pre-wrap">${esc((d.text || "").slice(0, 1500))}</pre>`;
    });
    $("#bShot").addEventListener("click", async () => {
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Capturing…</span></div>`;
      const r = await api("/api/v1/browser/screenshot", { method: "POST", body: { url: url() } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return; }
      const d = r.data;
      out.innerHTML = `<div class="muted" style="font-size:11px">${esc(d.title)}</div><img src="data:${esc(d.mime || "image/jpeg")};base64,${d.image}" alt="screenshot" style="max-width:100%;border:1px solid var(--border);border-radius:8px;margin-top:8px">`;
    });
  };

})();
