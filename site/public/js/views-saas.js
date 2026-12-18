(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, fmt, time, ago, icon, api, toast, state, badge, md } = WD;
  const pageHead = (v, a) => WD.pageHead(v, a);
  function convertCurrency(amount, from, to, rates) {
    from = (from || '').toUpperCase(); to = (to || '').toUpperCase();
    if (from === to) return amount;
    const rFrom = (rates && rates[from]) || (from === (rates && rates.__base) ? 1 : null) || 1;
    const rTo = (rates && rates[to]) || (to === (rates && rates.__base) ? 1 : null) || 1;
    return (amount / rFrom) * rTo;
  }

  // ---------- Pipelines ----------
  WD.renderers.pipelines = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading pipelines…");
    const [listRes, agentsRes] = await Promise.all([api("/api/v1/pipelines"), api("/api/v1/agents")]);
    if (!state.user) return;
    const pipelines = (listRes.ok && listRes.data && listRes.data.pipelines) || [];
    const agents = (agentsRes.ok && agentsRes.data && agentsRes.data.agents) || [];
    const agentOpts = agents.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(a.type)})</option>`).join("") || `<option value="">No agents yet</option>`;
    const rows = pipelines.map((p) => `<tr>
      <td><code>${esc(String(p.id).slice(0, 10))}</code></td>
      <td class="wrap">${esc(p.goal)}</td>
      <td>${badge(p.status)}</td>
      <td>${esc(p.steps ? p.steps.length : 0)}</td>
      <td>${esc(time(p.created_at))}</td>
      <td><button class="btn ghost sm" data-pipe="${esc(p.id)}">View</button></td>
    </tr>`).join("") || `<tr><td colspan="6" class="muted">No pipelines yet. Create one below.</td></tr>`;
    $("#content").innerHTML = `${pageHead("pipelines")}
      <div class="grid cols-2">
        <div class="panel">
          <h3>Run a new pipeline</h3>
          <p class="hint">Plans, researches, codes, tests, reviews security and final-reviews a goal. Each step uses the existing agent runner.</p>
          <form class="stack" id="pipeForm">
            <label class="field">Goal <input name="goal" required placeholder="Build a REST endpoint for user profiles"></label>
            <label class="field">Agent <span class="opt">(optional)</span><select name="agent_id">${agentOpts}</select></label>
            <button class="btn" type="submit">${icon("play", 13)} Start pipeline</button>
          </form>
        </div>
        <div class="panel" id="pipeOut">
          <h3>Output</h3>
          <pre class="out" style="max-height:360px">${esc(window._pipeOut || "No pipeline run yet.")}</pre>
        </div>
      </div>
      <div class="panel">
        <h3>Schedules</h3>
        <p class="hint">Schedule a pipeline goal to run automatically. Frequency: hourly, daily, or weekly.</p>
        <form class="row" id="pipeScheduleForm">
          <input name="goal" placeholder="Pipeline goal" style="flex:1" required>
          <select name="frequency" style="max-width:120px"><option value="hourly">Hourly</option><option value="daily" selected>Daily</option><option value="weekly">Weekly</option></select>
          <button class="btn sm" type="submit">Schedule pipeline</button>
        </form>
        <div id="pipeSchedules" style="margin-top:8px"></div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Pipeline history</h3><span class="dim" style="font-size:12px">${pipelines.length} run(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Goal</th><th>Status</th><th>Steps</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    $("#pipeForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { goal: fd.get("goal"), agent_id: fd.get("agent_id") || undefined };
      WD.loading("Running pipeline…");
      const r = await api("/api/v1/pipelines", { method: "POST", body });
      if (!r.ok) { toast(r.error.message, "err"); WD.renderers.pipelines(); return; }
      const p = r.data.pipeline;
      window._pipeOut = JSON.stringify(p.steps, null, 2);
      toast("Pipeline " + p.status, p.status === "completed" ? "ok" : "warn");
      WD.renderers.pipelines();
    });
    $$("[data-pipe]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/pipelines/" + encodeURIComponent(b.dataset.pipe));
      if (!r.ok) return toast(r.error.message, "err");
      window._pipeOut = JSON.stringify(r.data.pipeline, null, 2);
      toast("Loaded pipeline", "ok");
      WD.renderers.pipelines();
    }));
    // Load pipeline schedules
    const schedRes = await api("/api/v1/schedules");
    const scheds = (schedRes.ok && schedRes.data && schedRes.data.schedules) || [];
    const pipeScheds = scheds.filter((s) => s.type === "pipeline");
    const schedBox = $("#pipeSchedules");
    if (schedBox) {
      schedBox.innerHTML = pipeScheds.length ? pipeScheds.map((s) => `<div class="item"><div><strong>${esc(s.target_name || s.target_id)}</strong><div class="meta">${esc(s.frequency)} · next run ${esc(time(s.next_run_at))} · ${s.enabled ? "active" : "paused"}</div></div><div class="actions"><button class="btn ghost sm" data-pipeschedtoggle="${esc(s.id)}" data-enabled="${s.enabled ? 0 : 1}">${s.enabled ? "Pause" : "Resume"}</button><button class="btn danger sm" data-pipescheddel="${esc(s.id)}">Delete</button></div></div>`).join("") : `<p class="muted">No pipeline schedules yet.</p>`;
    }
    const pipeSchedForm = $("#pipeScheduleForm");
    if (pipeSchedForm) pipeSchedForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/api/v1/schedules", { method: "POST", body: { type: "pipeline", target_id: "pipe_" + Date.now(), target_name: fd.get("goal"), frequency: fd.get("frequency") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Pipeline schedule created", "ok");
      WD.renderers.pipelines();
    });
    $$("[data-pipeschedtoggle]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/schedules/" + encodeURIComponent(b.dataset.pipeschedtoggle), { method: "PATCH", body: { enabled: Number(b.dataset.enabled) } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Schedule updated", "ok"); WD.renderers.pipelines();
    }));
    $$("[data-pipescheddel]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/schedules/" + encodeURIComponent(b.dataset.pipescheddel), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Schedule deleted"); WD.renderers.pipelines();
    }));
  };

  // ---------- Organizations ----------
  WD.renderers.invite = async function (param) {
    if (!WD.needAuth()) return;
    WD.loading("Loading invite…");
    const token = param || (state.param || "");
    if (!token) { $("#content").innerHTML = `${pageHead("invite")}<div class="panel"><p class="muted">No invite token provided.</p></div>`; return; }
    const r = await api("/api/v1/invites/" + encodeURIComponent(token) + "/accept", { method: "GET" });
    // GET may not exist; try listing pending invites
    const listRes = await api("/api/v1/invites");
    const pending = (listRes.ok && listRes.data && listRes.data.invites) || [];
    const invite = pending.find((i) => i.token === token) || null;
    if (!invite) {
      // Try to show a generic accept/decline form
      $("#content").innerHTML = `${pageHead("invite")}
        <div class="panel" style="max-width:480px;margin:0 auto">
          <h3>Organization invite</h3>
          <p class="muted">Token: <code>${esc(token)}</code></p>
          <p class="muted">Accept or decline this invite.</p>
          <div class="row" style="margin-top:16px">
            <button class="btn" id="acceptInviteBtn">Accept invite</button>
            <button class="btn ghost" id="declineInviteBtn">Decline</button>
          </div>
        </div>`;
    } else {
      $("#content").innerHTML = `${pageHead("invite")}
        <div class="panel" style="max-width:480px;margin:0 auto">
          <h3>Organization invite</h3>
          <p>You have been invited to join <strong>${esc(invite.org_id)}</strong> as <strong>${esc(invite.role)}</strong>.</p>
          <p class="muted">Invited by ${esc(invite.invited_by)} · expires ${esc(time(invite.expires_at))}</p>
          <div class="row" style="margin-top:16px">
            <button class="btn" id="acceptInviteBtn">Accept invite</button>
            <button class="btn ghost" id="declineInviteBtn">Decline</button>
          </div>
        </div>`;
    }
    const acceptBtn = $("#acceptInviteBtn");
    if (acceptBtn) acceptBtn.addEventListener("click", async () => {
      const res = await api("/api/v1/invites/" + encodeURIComponent(token) + "/accept", { method: "POST" });
      if (!res.ok) return toast(res.error.message, "err");
      toast("Invite accepted", "ok");
      WD.navigate("organizations");
    });
    const declineBtn = $("#declineInviteBtn");
    if (declineBtn) declineBtn.addEventListener("click", async () => {
      const res = await api("/api/v1/invites/" + encodeURIComponent(token) + "/decline", { method: "POST" });
      if (!res.ok) return toast(res.error.message, "err");
      toast("Invite declined", "ok");
      WD.navigate("organizations");
    });
  };

  WD.renderers.organizations = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading organizations…");
    const orgsRes = await api("/api/v1/orgs");
    if (!state.user) return;
    const owned = (orgsRes.ok && orgsRes.data && orgsRes.data.owned) || [];
    const memberOf = (orgsRes.ok && orgsRes.data && orgsRes.data.member_of) || [];
    const ownedRows = owned.map((o) => `<tr>
      <td>${esc(o.name)}</td><td>${esc(o.plan)}</td><td>${badge("active")}</td><td>${esc(time(o.created_at))}</td>
      <td><button class="btn ghost sm" data-orgdel="${esc(o.id)}">${icon("trash", 12)} Delete</button></td>
    </tr>`).join("") || `<tr><td colspan="5" class="muted">No organizations yet.</td></tr>`;
    const memberRows = memberOf.map((m) => `<tr>
      <td>${esc(m.org_id)}</td><td>${esc(m.role)}</td><td>${esc(time(m.joined_at))}</td>
    </tr>`).join("") || `<tr><td colspan="3" class="muted">Not a member of any organization.</td></tr>`;
    $("#content").innerHTML = `${pageHead("organizations")}
      <div class="grid cols-2">
        <div class="panel">
          <h3>Create organization</h3>
          <form class="stack" id="orgForm">
            <label class="field">Name <input name="name" required placeholder="Acme Corp"></label>
            <label class="field">Plan <select name="plan"><option value="free">Free</option><option value="starter">Starter</option><option value="pro">Pro</option><option value="team">Team</option></select></label>
            <button class="btn" type="submit">${icon("plus", 13)} Create</button>
          </form>
        </div>
        <div class="panel">
          <h3>Invite member</h3>
          <form class="stack" id="inviteForm">
            <label class="field">Organization ID <input name="org_id" required placeholder="org_..."></label>
            <label class="field">Email <input name="email" type="email" required placeholder="user@example.com"></label>
            <label class="field">Role <select name="role"><option value="member">Member</option><option value="developer">Developer</option><option value="analyst">Analyst</option><option value="admin">Admin</option></select></label>
            <button class="btn ghost" type="submit">${icon("users", 13)} Invite</button>
          </form>
        </div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Organizations you own</h3><span class="dim" style="font-size:12px">${owned.length}</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Name</th><th>Plan</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${ownedRows}</tbody></table></div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Organizations you belong to</h3><span class="dim" style="font-size:12px">${memberOf.length}</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Org ID</th><th>Role</th><th>Joined</th></tr></thead><tbody>${memberRows}</tbody></table></div>
      </div>`;
    $("#orgForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/api/v1/orgs", { method: "POST", body: { name: fd.get("name"), plan: fd.get("plan") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Organization created", "ok");
      WD.renderers.organizations();
    });
    $("#inviteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/api/v1/orgs/" + encodeURIComponent(fd.get("org_id")) + "/invites", { method: "POST", body: { email: fd.get("email"), role: fd.get("role") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Invite sent", "ok");
      WD.renderers.organizations();
    });
    // Load pending invites
    const invitesRes = await api("/api/v1/invites");
    const pendingInvites = (invitesRes.ok && invitesRes.data && invitesRes.data.invites) || [];
    const inviteRows = pendingInvites.map((i) => `<tr><td>${esc(i.email)}</td><td>${esc(i.org_id)}</td><td>${esc(i.role)}</td><td>${esc(time(i.expires_at))}</td><td><button class="btn ghost sm" data-copyinvite="${esc(i.token)}">Copy link</button><button class="btn danger sm" data-revokeinvite="${esc(i.token)}">Revoke</button></td></tr>`).join("") || `<tr><td colspan="5" class="muted">No pending invites.</td></tr>`;
    // Add pending invites panel after memberOf panel
    const invitePanel = `<div class="panel flush" style="margin-top:12px"><div class="panel-head"><h3>Pending invites</h3><span class="dim" style="font-size:12px">${pendingInvites.length}</span></div><div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Email</th><th>Org</th><th>Role</th><th>Expires</th><th></th></tr></thead><tbody>${inviteRows}</tbody></table></div></div>`;
    const content = $("#content");
    if (content) content.insertAdjacentHTML("beforeend", invitePanel);
    $$("[data-copyinvite]").forEach((b) => b.addEventListener("click", () => {
      const link = location.origin + "/#/invite/" + encodeURIComponent(b.dataset.copyinvite);
      navigator.clipboard.writeText(link).then(() => toast("Invite link copied", "ok")).catch(() => toast(link, "info"));
    }));
    $$("[data-revokeinvite]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/invites/" + encodeURIComponent(b.dataset.revokeinvite) + "/decline", { method: "POST" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Invite revoked"); WD.renderers.organizations();
    }));
    $$("[data-orgdel]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/orgs/" + encodeURIComponent(b.dataset.orgdel), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Organization deleted");
      WD.renderers.organizations();
    }));
  };

  // ---------- Analytics ----------
  WD.renderers.analytics = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading analytics…");
    const r = await api("/api/v1/analytics?days=30");
    if (!state.user) return;
    const d = (r.ok && r.data) || {};
    const u = d.usage || { requests: 0, prompt_tokens: 0, completion_tokens: 0 };
    $("#content").innerHTML = `${pageHead("analytics")}
      <div class="grid cols-3">
        <div class="panel"><h3>AI requests</h3><div style="font-size:28px;font-weight:700">${esc(u.requests)}</div><div class="meta">Last ${esc(d.period_days || 30)} days</div></div>
        <div class="panel"><h3>Prompt tokens</h3><div style="font-size:28px;font-weight:700">${esc(u.prompt_tokens)}</div><div class="meta">Input tokens</div></div>
        <div class="panel"><h3>Completion tokens</h3><div style="font-size:28px;font-weight:700">${esc(u.completion_tokens)}</div><div class="meta">Output tokens</div></div>
        <div class="panel"><h3>Agents</h3><div style="font-size:28px;font-weight:700">${esc(d.agents || 0)}</div><div class="meta">Total agents</div></div>
        <div class="panel"><h3>Projects</h3><div style="font-size:28px;font-weight:700">${esc(d.projects || 0)}</div><div class="meta">Total projects</div></div>
        <div class="panel"><h3>Agent runs</h3><div style="font-size:28px;font-weight:700">${esc(d.agent_runs || 0)}</div><div class="meta">Last ${esc(d.period_days || 30)} days</div></div>
        <div class="panel"><h3>Pipelines</h3><div style="font-size:28px;font-weight:700">${esc(d.pipelines || 0)}</div><div class="meta">Last ${esc(d.period_days || 30)} days</div></div>
      </div>`;
  };

  // ---------- Marketplace ----------
  WD.renderers.marketplace = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading marketplace…");
    const r = await api("/api/v1/marketplace");
    if (!state.user) return;
    const items = (r.ok && r.data && r.data.items) || [];
    const rows = items.map((i) => `<tr>
      <td><strong>${esc(i.name)}</strong><div class="meta">${esc(i.description)}</div></td>
      <td>${esc(i.type)}</td>
      <td>$${esc(i.price_usd)}</td>
      <td>${esc(i.installs)}</td>
      <td><button class="btn ghost sm" data-install="${esc(i.id)}">Install</button></td>
    </tr>`).join("") || `<tr><td colspan="5" class="muted">No items.</td></tr>`;
    $("#content").innerHTML = `${pageHead("marketplace")}
      <div class="panel">
        <p class="hint">${esc((r.ok && r.data && r.data.note) || "")}</p>
      </div>
      <div class="panel flush">
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Item</th><th>Type</th><th>Price</th><th>Installs</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>`;
    $$("[data-install]").forEach((b) => b.addEventListener("click", () => toast("Install requires a payment provider (not yet connected)", "warn")));
  };

  // ---------- Finance / Treasury (owner only) ----------
  WD.renderers.finance = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading finance…");
    const [r, settingsRes, currRes] = await Promise.all([
      api("/api/v1/treasury/summary"),
      api("/api/v1/treasury/settings"),
      api("/api/v1/currencies"),
    ]);
    const settings = (settingsRes.ok && settingsRes.data) || { base_currency: 'BDT', display_currency: 'BDT' };
    const currencies = (currRes.ok && currRes.data && currRes.data.currencies) || [];
    const baseCurrency = settings.base_currency || 'BDT';
    const displayCurrency = settings.display_currency || baseCurrency;
    const ratesRes = await api('/api/v1/fx/rates?base=' + encodeURIComponent(baseCurrency));
    const rates = (ratesRes.ok && ratesRes.data && ratesRes.data.rates) || {};
    if (!state.user) return;
    if (!r.ok) {
      $("#content").innerHTML = `${pageHead("finance")}
        <div class="panel"><h3>Owner access required</h3><p class="hint">This page is only available to the platform owner. ${esc((r.error && r.error.message) || "")}</p></div>`;
      return;
    }
    const d = r.data || {};
    const acct = d.account || {};
    const buckets = d.buckets || [];
    const txs = d.transactions || [];
    const withdrawals = d.withdrawals || [];
    const schedules = d.schedules || [];
    const audit = d.audit || [];
    const rules = d.rules || {};
    const totalPct = buckets.reduce((s, b) => s + (b.pct || 0), 0) || 100;
    const bucketBars = buckets.map((b) => `
      <div class="panel" style="padding:10px">
        <div class="row between"><strong>${esc(b.name)}</strong><span class="hint">${Number(b.pct).toFixed(0)}%</span></div>
        <div class="bar" style="height:8px;margin:6px 0"><span style="width:${Math.min(100, (b.balance / (acct.balance || 1)) * 100)}%"></span></div>
        <div class="hint">${convertCurrency(Number(b.balance||0), baseCurrency, displayCurrency, rates).toFixed(2)} ${esc(displayCurrency)} (${Number(b.balance||0).toFixed(2)} ${esc(baseCurrency)})</div>
      </div>`).join("");
    const txRows = txs.slice(0, 15).map((t) => `<tr><td>${esc(t.type)}</td><td>${convertCurrency(Number(t.amount||0), t.currency || baseCurrency, displayCurrency, rates).toFixed(2)} ${esc(displayCurrency)}</td><td>${Number(t.amount).toFixed(2)} ${esc(t.currency || baseCurrency)}</td><td>${esc(t.ref_type)}</td><td>${esc(t.created_at)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No transactions.</td></tr>`;
    const wdRows = withdrawals.map((w) => `<tr><td>${esc(w.method)}</td><td>${convertCurrency(Number(w.amount||0), w.currency || baseCurrency, displayCurrency, rates).toFixed(2)} ${esc(displayCurrency)}</td><td>${Number(w.amount).toFixed(2)} ${esc(w.currency || baseCurrency)}</td><td>${esc(w.provider)}</td><td>${esc(w.status)}</td><td>${esc(w.created_at)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No withdrawals.</td></tr>`;
    const schedRows = schedules.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.service)}</td><td>${Number(s.amount).toFixed(2)}</td><td>${esc(s.frequency)}</td><td>${esc(s.next_run_at)}</td><td>${s.auto_pay ? 'auto' : 'manual'}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No schedules.</td></tr>`;
    const auditRows = audit.slice(0, 20).map((a) => `<tr><td>${esc(a.action)}</td><td>${esc(a.actor)}</td><td>${esc(a.detail)}</td><td>${esc(a.created_at)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">No audit entries.</td></tr>`;
    const baseBal = Number(acct.balance || 0);
    const dispBal = convertCurrency(baseBal, baseCurrency, displayCurrency, rates);
    const conv = (amt, from, to) => convertCurrency(amt, from, to, rates);
    $("#content").innerHTML = `${pageHead("finance")}
      <div class="panel"><h3>Treasury balance</h3>
        <div style="font-size:28px;font-weight:700">${dispBal.toFixed(2)} ${esc(displayCurrency)}</div>
        <p class="hint">Base: ${baseBal.toFixed(2)} ${esc(baseCurrency)}. Minimum reserve: ${Number(rules.min_reserve || 0).toFixed(2)} ${esc(baseCurrency)}. Approval threshold: ${Number(rules.approval_threshold || 0).toFixed(2)} ${esc(baseCurrency)}. FX rates as of ${esc(ratesRes && ratesRes.data && ratesRes.data.fetched_at || 'n/a')}.</p>
        <div class="row" style="margin-top:8px">
          <label class="field">Display currency <select id="displayCurrSel">${currencies.map((c) => `<option value="${esc(c.code)}" ${c.code === displayCurrency ? 'selected' : ''}>${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field">Base currency <select id="baseCurrSel">${currencies.map((c) => `<option value="${esc(c.code)}" ${c.code === baseCurrency ? 'selected' : ''}>${esc(c.code)} ${esc(c.name)}</option>`).join('')}</select></label>
          <button class="btn sm" id="saveCurrBtn">Save</button>
        </div>
      </div>
      <div class="grid cols-3">${bucketBars}</div>
      <div class="panel"><h3>Test payment</h3>
        <div class="row"><input id="payAmt" type="number" value="1000" style="width:120px"><select id="payCurr"><option value="BDT">BDT</option>${currencies.map((c) => `<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('')}</select><select id="payProvider"><option value="mock">mock</option><option value="aamarpay">aamarPay</option><option value="sslcommerz">SSLCOMMERZ</option><option value="stripe">Stripe</option></select><button class="btn" id="payBtn">Pay</button></div>
        <p class="hint" id="payMsg"></p>
      </div>
      <div class="panel"><h3>Withdrawal</h3>
        <div class="row"><select id="wdMethod"><option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="bank">Bank</option></select><input id="wdDest" placeholder="destination number/account" style="flex:1"><input id="wdAmt" type="number" value="500" style="width:100px"><select id="wdCurr"><option value="BDT">BDT</option>${currencies.map((c) => `<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('')}</select><button class="btn" id="wdBtn">Withdraw</button></div>
        <p class="hint" id="wdMsg"></p>
      </div>
      <div class="panel flush"><h3 style="padding:12px 14px 0">Recent transactions</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>Type</th><th>Amount</th><th>Currency</th><th>Ref</th><th>When</th></tr></thead><tbody>${txRows}</tbody></table></div></div>
      <div class="panel flush"><h3 style="padding:12px 14px 0">Withdrawals</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>Method</th><th>Amount</th><th>Provider</th><th>Status</th><th>When</th></tr></thead><tbody>${wdRows}</tbody></table></div></div>
      <div class="panel flush"><h3 style="padding:12px 14px 0">Scheduled costs</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>Name</th><th>Service</th><th>Amount</th><th>Freq</th><th>Next run</th><th>Mode</th></tr></thead><tbody>${schedRows}</tbody></table></div></div>
      <div class="panel flush"><h3 style="padding:12px 14px 0">Audit log</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>Action</th><th>Actor</th><th>Detail</th><th>When</th></tr></thead><tbody>${auditRows}</tbody></table></div></div>
      <div class="panel"><h3>Test data</h3><div class="row"><button class="btn ghost" id="resetTestDataBtn">Reset test data</button></div><p class="hint" id="resetMsg"></p></div>
      <div class="panel"><h3>Allocation rules</h3>
        <div class="row"><label class="field">Min reserve (BDT) <input id="ruleReserve" type="number" value="${Number(rules.min_reserve || 0)}" style="width:120px"></label>
        <label class="field">Approval threshold <input id="ruleThresh" type="number" value="${Number(rules.approval_threshold || 0)}" style="width:120px"></label>
        <label class="field">Max per service/month <input id="ruleMax" type="number" value="${Number(rules.max_per_service_month || 0)}" style="width:120px"></label>
        <button class="btn" id="ruleBtn">Save rules</button></div>
        <p class="hint" id="ruleMsg"></p>
      </div>`;
    // wire pay
    const payBtn = $("#payBtn");
    if (payBtn) payBtn.addEventListener("click", async () => {
      const amt = Number($("#payAmt").value || 0);
      const curr = $("#payCurr").value;
      const prov = $("#payProvider").value;
      const r2 = await api("/api/v1/payments/checkout", { method: "POST", body: { amount: amt, currency: curr, provider: prov } });
      const msg = $("#payMsg");
      if (!r2.ok) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; return; }
      if (r2.data && r2.data.mock) {
        msg.textContent = "Mock payment completed and split into buckets." + (r2.data.note ? " " + r2.data.note : ""); msg.style.color = "var(--ok)";
        setTimeout(() => WD.navigate("finance"), 600);
      } else {
        msg.textContent = "Checkout created: " + (r2.data.checkout_url || r2.data.payment_id) + (r2.data.note ? " " + r2.data.note : ""); msg.style.color = "var(--ok)";
      }
    });
    // wire withdraw
    const wdBtn = $("#wdBtn");
    if (wdBtn) wdBtn.addEventListener("click", async () => {
      const amt = Number($("#wdAmt").value || 0);
      const curr = $("#wdCurr").value;
      const method = $("#wdMethod").value;
      const dest = $("#wdDest").value;
      const r2 = await api("/api/v1/treasury/withdraw", { method: "POST", body: { amount: amt, currency: curr, method, destination: dest } });
      const msg = $("#wdMsg");
      if (!r2.ok) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; return; }
      msg.textContent = "Withdrawal recorded (" + r2.data.provider + ")."; msg.style.color = "var(--ok)";
      setTimeout(() => WD.navigate("finance"), 600);
    });
    // wire rules
    const ruleBtn = $("#ruleBtn");
    if (ruleBtn) ruleBtn.addEventListener("click", async () => {
      const r2 = await api("/api/v1/treasury/rules", { method: "POST", body: { min_reserve: Number($("#ruleReserve").value), approval_threshold: Number($("#ruleThresh").value), max_per_service_month: Number($("#ruleMax").value), allocation: buckets.map((b) => ({ id: b.id, pct: b.pct })) } });
      const msg = $("#ruleMsg");
      if (!r2.ok) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; return; }
      msg.textContent = "Rules saved."; msg.style.color = "var(--ok)";
    });
    const dispSel = $("#displayCurrSel");
    if (dispSel) dispSel.addEventListener("change", async () => {
      await api("/api/v1/treasury/settings", { method: "POST", body: { display_currency: dispSel.value } });
      WD.navigate("finance");
    });
    const baseSel = $("#baseCurrSel");
    if (baseSel) baseSel.addEventListener("change", async () => {
      await api("/api/v1/treasury/settings", { method: "POST", body: { base_currency: baseSel.value } });
      WD.navigate("finance");
    });
    const saveCurrBtn = $("#saveCurrBtn");
    if (saveCurrBtn) saveCurrBtn.addEventListener("click", async () => {
      const bc = $("#baseCurrSel").value;
      const dc = $("#displayCurrSel").value;
      const r2 = await api("/api/v1/treasury/settings", { method: "POST", body: { base_currency: bc, display_currency: dc } });
      const msg = $("#payMsg");
      if (!r2.ok) { if (msg) { msg.textContent = "failed"; msg.style.color = "var(--danger)"; } return; }
      WD.navigate("finance");
    });
    const resetBtn = $("#resetTestDataBtn");
    if (resetBtn) resetBtn.addEventListener("click", async () => {
      if (!confirm("Clear all test/mock treasury data?")) return;
      const r2 = await api("/api/v1/treasury/reset-test", { method: "POST", body: {} });
      const msg = $("#resetMsg");
      if (!r2.ok) { msg.textContent = (r2.error && r2.error.message) || "failed"; msg.style.color = "var(--danger)"; return; }
      msg.textContent = "Test data cleared."; msg.style.color = "var(--ok)";
      setTimeout(() => WD.navigate("finance"), 600);
    });
  };

  // ---------- Owner panel ----------
  WD.renderers.owner = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Checking owner access…");
    const statusRes = await api("/api/v1/owner/status");
    if (!state.user) return;
    if (!statusRes.ok) {
      $("#content").innerHTML = `${pageHead("owner")}
        <div class="panel"><h3>Owner access required</h3><p class="hint">This page is only available to the platform owner. You are signed in as ${esc(state.user.email || state.user.sub)}.</p></div>
        <div class="panel"><h3>Owner password login</h3>
          <form class="stack" id="ownerPwForm">
            <label class="field">Email <input name="email" type="email" required value="" autocomplete="username"></label>
            <label class="field">Password <input name="password" type="password" required minlength="8"></label>
            <div class="row"><button class="btn" type="submit">Sign in as owner</button></div>
            <p class="hint" id="ownerPwMsg"></p>
          </form>
        </div>`;
      $("#ownerPwForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const r = await api("/api/v1/owner/password-login", { method: "POST", body: { email: fd.get("email"), password: fd.get("password") } });
        const msg = $("#ownerPwMsg");
        if (r.data && r.data.totp_required) {
          const code = window.prompt("Enter your 6-digit authenticator code (or a recovery code):");
          if (!code) return;
          const r2 = await api("/api/v1/owner/password-login", { method: "POST", body: { email: fd.get("email"), password: fd.get("password"), totp_code: code.trim() } });
          if (!r2.ok) { msg.textContent = (r2.error && r2.error.message) || "Login failed"; msg.style.color = "var(--danger)"; return; }
          msg.textContent = "Signed in. Reloading…"; msg.style.color = "var(--ok)";
          setTimeout(() => WD.navigate("owner"), 400);
          return;
        }
        if (!r.ok) { msg.textContent = (r.error && r.error.message) || "Login failed"; msg.style.color = "var(--danger)"; return; }
        msg.textContent = "Signed in. Reloading…"; msg.style.color = "var(--ok)";
        setTimeout(() => WD.navigate("owner"), 400);
      });
      return;
    }
    const keysRes = await api("/api/v1/owner/keys");
    const providers = (keysRes.ok && keysRes.data && keysRes.data.providers) || [];
    const rows = providers.map((p) => `<tr>
      <td><strong>${esc(p.name)}</strong><div class="meta">${esc(p.env || "custom")}</div></td>
      <td>${p.configured ? badge("configured") : badge("not set")}</td>
      <td>${esc(p.key_hint || "—")}</td>
      <td>${badge(p.test_status)}</td>
      <td>${esc(p.last_tested_at ? time(p.last_tested_at) : "—")}</td>
      <td>
        ${p.configured ? `<button class="btn ghost sm" data-rotate="${esc(p.id)}">Rotate</button> <button class="btn ghost sm" data-test="${esc(p.id)}">Test</button> <button class="btn danger sm" data-remove="${esc(p.id)}">Remove</button> ${p.enabled ? `<button class="btn ghost sm" data-disable="${esc(p.id)}">Disable</button>` : `<button class="btn ghost sm" data-enable="${esc(p.id)}">Enable</button>`}` : `<button class="btn sm" data-add="${esc(p.id)}">Add key</button>`}
      </td>
    </tr>`).join("");
    const anyConfigured = providers.some((p) => p.configured);
    const banner = anyConfigured ? '' : `<div class="panel" style="border-color:#f59e0b;background:rgba(245,158,11,.08)"><h3>Main AI API key not set</h3><p class="hint">No AI provider key is configured. AI features will run in offline mode until you connect a main API key below.</p></div>`;
    $("#content").innerHTML = `${pageHead("owner")}
      ${banner}
      <div class="panel" id="quickKeyPanel">
        <h3>Quick add API key</h3>
        <p class="hint">Paste a key and press Save. Provider is auto-detected from the key prefix. No other steps needed.</p>
        <form class="stack" id="quickKeyForm">
          <label class="field">API key <input name="key" type="password" required placeholder="sk-or-... / gsk_... / AIza... / sk-ant-... / sk-..."></label>
          <div class="row"><button class="btn" type="submit">Save key</button><span id="quickKeyMsg" class="muted" style="margin-left:8px"></span></div>
        </form>
      </div>
      <div class="panel">
        <h3>Owner: ${esc(statusRes.data.owner)}</h3>
        <p class="hint">Add or replace provider keys. Keys are stored encrypted and never shown after save. Only the owner account can access this page.</p>
        <div class="row" style="margin-top:8px"><button class="btn ghost sm" id="refreshModelsBtn">Refresh models</button></div>
      </div>
      <div class="panel flush">
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Provider</th><th>Status</th><th>Key hint</th><th>Test</th><th>Last tested</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <div class="panel" id="ownerSettingsPanel">
        <h3>Global AI settings (owner)</h3>
        <p class="hint">Apply to all users. Saved to the server.</p>
        <form class="stack" id="ownerSettingsForm">
          <label class="field">AI enabled for everyone <select name="ai_enabled"><option value="true">Yes</option><option value="false">No</option></select></label>
          <label class="field">Per-user daily token cap <input name="daily_token_cap" type="number" min="0" placeholder="0 = unlimited"></label>
          <label class="field">Per-user daily message cap <input name="daily_message_cap" type="number" min="0" placeholder="0 = unlimited"></label>
          <label class="field">Provider priority (ordered; use arrows)</label>
          <div id="provPrioList" class="list" style="margin:6px 0"></div>
          <input type="hidden" name="provider_priority" id="provPrioHidden" value="">
          <label class="field">Default AI personality (site-wide)
            <select name="ai_personality">
              <option value="default">Default</option>
              <option value="friendly">Friendly</option>
              <option value="professional">Professional</option>
              <option value="concise">Straight to the point</option>
              <option value="mentor">Mentor</option>
              <option value="custom">Custom</option>
            </select>
          </label>
          <label class="field">Default custom style words <input name="ai_custom_prompt" type="text" placeholder="e.g. answer in Bangla"></label>
          <div class="row"><button class="btn" type="submit">Save settings</button><span id="ownerSettingsMsg" class="muted" style="margin-left:8px"></span></div>
        </form>
      </div>
      <div class="panel" id="ownerContentPanel">
        <h3>Site content editor (owner)</h3>
        <p class="hint">Edit public text shown on the landing page. Saved to the server.</p>
        <form class="stack" id="ownerContentForm">
          <label class="field">Hero headline <textarea name="content_hero_headline" rows="2" placeholder="AI Software Engineering,
Cloud and Security"></textarea></label>
          <label class="field">Hero sub text <textarea name="content_hero_sub" rows="2" placeholder="Build, review, audit and deploy..."></textarea></label>
          <label class="field">Banner message <input name="content_banner" placeholder="Optional banner shown at top"></label>
          <label class="field">Pricing (JSON array of {name, price, features}) <textarea name="content_pricing" rows="6" placeholder='[{"name":"Free","price":"$0","features":["50 messages/day"]}]'></textarea></label>
          <div class="row"><button class="btn" type="submit">Save content</button><button class="btn ghost" type="button" id="ownerContentReset">Reset to default</button><span id="ownerContentMsg" class="muted" style="margin-left:8px"></span></div>
        </form>
        <div class="panel" style="margin-top:12px;background:var(--bg-2)">
          <h4>Preview</h4>
          <h2 id="contentPreviewHead" style="margin:6px 0"></h2>
          <p id="contentPreviewSub" class="muted"></p>
          <div id="contentPreviewBanner" class="notice" style="display:none;margin-top:8px"></div>
        </div>
      </div>
      <div class="panel" id="ownerUsersPanel">
        <h3>User management (owner)</h3>
        <p class="hint">List users, set plan, suspend or restore. Owner only.</p>
        <div id="ownerUsersArea"><p class="muted">Loading…</p></div>
      </div>
      <div class="panel" id="ownerUsagePanel">
        <h3>AI usage dashboard (owner)</h3>
        <p class="hint">AI calls per provider and model, tokens, and recent calls. Owner only.</p>
        <div id="ownerUsageArea"><p class="muted">Loading…</p></div>
      </div>
      <div class="panel" id="ownerFormPanel" style="display:none">
        <h3 id="ownerFormTitle">Add key</h3>
        <form class="stack" id="ownerKeyForm">
          <input type="hidden" name="provider" id="ownerProvider">
          <label class="field">API key <input name="key" type="password" required placeholder="sk-..."></label>
          <label class="field">Base URL <span class="opt">(optional)</span><input name="base" placeholder="https://api.example.com/v1"></label>
          <div class="row"><button class="btn" type="submit">Save key</button><button class="btn ghost" type="button" id="ownerCancel">Cancel</button></div>
        </form>
      </div>`;
    function showForm(provider, title) {
      $("#ownerFormPanel").style.display = "block";
      $("#ownerFormTitle").textContent = title;
      $("#ownerProvider").value = provider;
    }
    $$("[data-add]").forEach((b) => b.addEventListener("click", () => showForm(b.dataset.add, "Add key for " + b.dataset.add)));
    $$("[data-rotate]").forEach((b) => b.addEventListener("click", () => showForm(b.dataset.rotate, "Rotate key for " + b.dataset.rotate)));
    $("#ownerCancel").addEventListener("click", () => { $("#ownerFormPanel").style.display = "none"; });
    const refreshBtn = $("#refreshModelsBtn");
    if (refreshBtn) refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      const r = await api("/api/v1/ai/providers/refresh", { method: "POST", body: {} });
      refreshBtn.disabled = false;
      if (!r.ok) return toast(r.error.message, "err");
      toast("Models refreshed", "ok");
      WD.renderers.owner();
    });
    // Load owner users
    (async () => {
      const ur = await api("/api/v1/owner/users");
      const area = $("#ownerUsersArea");
      if (!area) return;
      if (!ur.ok) { area.innerHTML = `<p class="muted">${esc((ur.error && ur.error.message) || "Not available")}</p>`; return; }
      const users = (ur.data && ur.data.users) || [];
      area.innerHTML = `<div class="table-wrap"><table><thead><tr><th>User</th><th>Plan</th><th>Last active</th><th>Status</th><th></th></tr></thead><tbody>${users.map((u) => `<tr>
        <td>${esc(u.name || u.id)}<div class="meta">${esc(u.email || u.id)}</div></td>
        <td><select data-userplan="${esc(u.id)}">${["free","starter","pro","team","business","enterprise"].map((p) => `<option value="${p}" ${u.plan === p ? "selected" : ""}>${p}</option>`).join("")}</select></td>
        <td>${esc(time(u.last_active))}</td>
        <td>${u.suspended ? badge("suspended") : badge("active")}</td>
        <td>
          ${u.suspended ? `<button class="btn ghost sm" data-restoreuser="${esc(u.id)}">Restore</button>` : `<button class="btn ghost sm" data-suspenduser="${esc(u.id)}">Suspend</button>`}
        </td>
      </tr>`).join("") || `<tr><td colspan="5" class="muted">No users.</td></tr>`}</tbody></table></div>`;
      $$("[data-userplan]").forEach((s) => s.addEventListener("change", async () => {
        const r = await api("/api/v1/owner/users/" + encodeURIComponent(s.dataset.userplan) + "/plan", { method: "PATCH", body: { plan: s.value } });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Plan updated", "ok");
      }));
      $$("[data-suspenduser]").forEach((b) => b.addEventListener("click", async () => {
        const r = await api("/api/v1/owner/users/" + encodeURIComponent(b.dataset.suspenduser) + "/suspend", { method: "POST", body: {} });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Suspended", "ok"); WD.renderers.owner();
      }));
      $$("[data-restoreuser]").forEach((b) => b.addEventListener("click", async () => {
        const r = await api("/api/v1/owner/users/" + encodeURIComponent(b.dataset.restoreuser) + "/restore", { method: "POST", body: {} });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Restored", "ok"); WD.renderers.owner();
      }));
    })();
    // Load owner usage
    const usageRes = await api("/api/v1/owner/usage?days=7");
    if (usageRes.ok && usageRes.data) {
      const d = usageRes.data;
      const t = d.totals || {};
      const byProv = (d.by_provider || []).map((p) => `<tr><td>${esc(p.provider)}</td><td>${esc(p.requests)}</td><td>${esc(p.errors)}</td><td>${esc(p.total_tokens)}</td><td>${esc(p.avg_latency_ms)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No data.</td></tr>`;
      const byMod = (d.by_model || []).map((m) => `<tr><td>${esc(m.provider)}</td><td>${esc(m.model)}</td><td>${esc(m.requests)}</td><td>${esc(m.errors)}</td><td>${esc(m.total_tokens)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No data.</td></tr>`;
      const recent = (d.recent_calls || []).slice(0, 20).map((c) => `<tr><td>${esc(time(c.created_at))}</td><td>${esc(c.owner)}</td><td>${esc(c.provider)}</td><td>${esc(c.model)}</td><td>${badge(c.status)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No calls yet.</td></tr>`;
      $("#ownerUsageArea").innerHTML = `
        <div class="kv" style="margin-bottom:12px">
          <div class="k">Requests</div><div>${esc(t.requests)}</div>
          <div class="k">Errors</div><div>${esc(t.errors)}</div>
          <div class="k">Prompt tokens</div><div>${esc(t.prompt_tokens)}</div>
          <div class="k">Completion tokens</div><div>${esc(t.completion_tokens)}</div>
          <div class="k">Total tokens</div><div>${esc(t.total_tokens)}</div>
          <div class="k">Avg latency</div><div>${esc(t.avg_latency_ms)} ms</div>
        </div>
        <h4>By provider</h4>
        <div class="table-wrap"><table><thead><tr><th>Provider</th><th>Requests</th><th>Errors</th><th>Tokens</th><th>Avg ms</th></tr></thead><tbody>${byProv}</tbody></table></div>
        <h4>By model</h4>
        <div class="table-wrap"><table><thead><tr><th>Provider</th><th>Model</th><th>Requests</th><th>Errors</th><th>Tokens</th></tr></thead><tbody>${byMod}</tbody></table></div>
        <h4>Recent calls</h4>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Provider</th><th>Model</th><th>Status</th></tr></thead><tbody>${recent}</tbody></table></div>`;
    }
    function detectProvider(key) {
      const k = String(key || '').trim();
      if (k.startsWith('sk-or-')) return 'openrouter';
      if (k.startsWith('gsk_')) return 'groq';
      if (k.startsWith('AIza')) return 'gemini';
      if (k.startsWith('sk-ant-')) return 'anthropic';
      if (k.startsWith('sk-proj-') || k.startsWith('sk-')) return 'openai';
      return 'openrouter';
    }
    const qkForm = $("#quickKeyForm");
    if (qkForm) qkForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const key = fd.get("key");
      const provider = detectProvider(key);
      const msg = $("#quickKeyMsg");
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(provider), { method: "POST", body: { key: key, base: "" } });
      if (!r.ok) { if (msg) { msg.textContent = (r.error && r.error.message) || "Save failed"; msg.style.color = "var(--danger)"; } return toast((r.error && r.error.message) || "Save failed", "err"); }
      if (msg) { msg.textContent = "Key saved. Chat is now live for everyone."; msg.style.color = "var(--ok)"; }
      toast("Key saved (" + provider + "). Testing…", "ok");
      const tr = await api("/api/v1/owner/keys/" + encodeURIComponent(provider) + "/test", { method: "POST", body: {} });
      if (tr.ok) toast(provider + " test: " + (tr.data.test_status || "ok"), tr.data.test_status === "ok" ? "ok" : "warn");
      else toast(provider + " test failed: " + ((tr.error && tr.error.message) || "error"), "err");
      WD.renderers.owner();
    });
    // Remove button wiring
    $$("[data-remove]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Remove key for " + b.dataset.remove + "?")) return;
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(b.dataset.remove), { method: "DELETE" });
      if (!r.ok) return toast((r.error && r.error.message) || "Remove failed", "err");
      toast("Key removed", "ok");
      WD.renderers.owner();
    }));
    window.renderProvPrio = function (val) {
      const list = $("#provPrioList");
      const hidden = $("#provPrioHidden");
      if (!list) return;
      const items = (val || '').split(',').map(x => x.trim()).filter(Boolean);
      if (!items.length) items.push('openrouter');
      list.innerHTML = items.map((p, i) => `<div class="item" data-prio="${esc(p)}" style="align-items:center">
        <div style="flex:1">${esc(p)}</div>
        <div class="row"><button class="btn ghost sm" data-prio-up="${i}">↑</button><button class="btn ghost sm" data-prio-down="${i}">↓</button><button class="btn ghost sm" data-prio-rm="${i}">×</button></div>
      </div>`).join('');
      const sync = () => {
        const arr = Array.from(list.querySelectorAll('[data-prio]')).map(e => e.dataset.prio);
        if (hidden) hidden.value = arr.join(',');
      };
      list.querySelectorAll('[data-prio-up]').forEach((b) => b.addEventListener('click', () => {
        const i = Number(b.dataset.prioUp); if (i <= 0) return;
        const els = Array.from(list.children); const t = els[i]; const p = els[i-1];
        list.insertBefore(t, p); sync();
      }));
      list.querySelectorAll('[data-prio-down]').forEach((b) => b.addEventListener('click', () => {
        const i = Number(b.dataset.prioDown); const els = Array.from(list.children); if (i >= els.length - 1) return;
        const t = els[i]; const n = els[i+1]; list.insertBefore(n, t); sync();
      }));
      list.querySelectorAll('[data-prio-rm]').forEach((b) => b.addEventListener('click', () => {
        const i = Number(b.dataset.prioRm); const els = Array.from(list.children); if (els[i]) els[i].remove(); sync();
      }));
      sync();
    };
    const osForm = $("#ownerSettingsForm");
    if (window.renderProvPrio) window.renderProvPrio("");
    if (osForm) {
      // load current
      (async () => {
        const r = await api("/api/v1/owner/settings");
        if (r.ok && r.data && r.data.settings) {
          const st = r.data.settings;
          const f = osForm;
          if (st.ai_enabled !== undefined) f.querySelector('[name="ai_enabled"]').value = st.ai_enabled;
          if (st.daily_token_cap !== undefined) f.querySelector('[name="daily_token_cap"]').value = st.daily_token_cap;
          if (st.daily_message_cap !== undefined) { const el = f.querySelector('[name="daily_message_cap"]'); if (el) el.value = st.daily_message_cap; }
          if (st.provider_priority !== undefined) {
            const h = f.querySelector('#provPrioHidden');
            if (h) h.value = st.provider_priority;
            renderProvPrio(st.provider_priority);
          }
          if (st.ai_personality !== undefined) {
            const sel = f.querySelector('[name="ai_personality"]');
            if (sel) sel.value = st.ai_personality;
          }
          if (st.ai_custom_prompt !== undefined) {
            const inp = f.querySelector('[name="ai_custom_prompt"]');
            if (inp) inp.value = st.ai_custom_prompt;
          }
        }
      })();
      osForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = {
          ai_enabled: fd.get("ai_enabled"),
          daily_token_cap: fd.get("daily_token_cap"),
          daily_message_cap: fd.get("daily_message_cap"),
          provider_priority: (document.querySelector('#provPrioHidden') && document.querySelector('#provPrioHidden').value) || '',
          ai_personality: fd.get("ai_personality"),
          ai_custom_prompt: fd.get("ai_custom_prompt"),
        };
        const r = await api("/api/v1/owner/settings", { method: "POST", body });
        const msg = $("#ownerSettingsMsg");
        if (!r.ok) { if (msg) { msg.textContent = (r.error && r.error.message) || "Save failed"; msg.style.color = "var(--danger)"; } return toast((r.error && r.error.message) || "Save failed", "err"); }
        if (msg) { msg.textContent = "Settings saved."; msg.style.color = "var(--ok)"; }
        toast("Settings saved", "ok");
      });
    }
    // Site content editor
    const ocForm = $("#ownerContentForm");
    if (ocForm) {
      (async () => {
        const r = await api("/api/v1/content/public");
        if (r.ok && r.data) {
          const d = r.data;
          const f = ocForm;
          const h = f.querySelector('[name="content_hero_headline"]'); if (h) h.value = (d.hero_headline || "").replace(/\\n/g, "\n");
          const sub = f.querySelector('[name="content_hero_sub"]'); if (sub) sub.value = d.hero_sub || "";
          const b = f.querySelector('[name="content_banner"]'); if (b) b.value = d.banner || "";
          const pr = f.querySelector('[name="content_pricing"]'); if (pr) pr.value = d.pricing || "";
          updateContentPreview();
        }
      })();
      function updateContentPreview() {
        const h = ocForm.querySelector('[name="content_hero_headline"]').value;
        const sub = ocForm.querySelector('[name="content_hero_sub"]').value;
        const b = ocForm.querySelector('[name="content_banner"]').value;
        const ph = $("#contentPreviewHead"); if (ph) ph.textContent = h;
        const ps = $("#contentPreviewSub"); if (ps) ps.textContent = sub;
        const pb = $("#contentPreviewBanner"); if (pb) { if (b) { pb.textContent = b; pb.style.display = ""; } else pb.style.display = "none"; }
      }
      ocForm.addEventListener("input", updateContentPreview);
      ocForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = {
          content_hero_headline: fd.get("content_hero_headline"),
          content_hero_sub: fd.get("content_hero_sub"),
          content_banner: fd.get("content_banner"),
          content_pricing: fd.get("content_pricing"),
        };
        const r = await api("/api/v1/owner/settings", { method: "POST", body });
        const msg = $("#ownerContentMsg");
        if (!r.ok) { if (msg) { msg.textContent = (r.error && r.error.message) || "Save failed"; msg.style.color = "var(--danger)"; } return toast((r.error && r.error.message) || "Save failed", "err"); }
        if (msg) { msg.textContent = "Saved."; msg.style.color = "var(--ok)"; }
        toast("Content saved", "ok");
      });
      const resetBtn = $("#ownerContentReset");
      if (resetBtn) resetBtn.addEventListener("click", async () => {
        const defaults = { content_hero_headline: "AI Software Engineering,\nCloud and Security", content_hero_sub: "Build, review, audit and deploy with AI agents. Connect 1000+ apps. Run real security scans. All in one platform.", content_banner: "", content_pricing: "" };
        const r = await api("/api/v1/owner/settings", { method: "POST", body: defaults });
        if (!r.ok) return toast((r.error && r.error.message) || "Reset failed", "err");
        const f = ocForm;
        f.querySelector('[name="content_hero_headline"]').value = defaults.content_hero_headline;
        f.querySelector('[name="content_hero_sub"]').value = defaults.content_hero_sub;
        f.querySelector('[name="content_banner"]').value = "";
        f.querySelector('[name="content_pricing"]').value = "";
        updateContentPreview();
        toast("Reset to default", "ok");
      });
    }
    $("#ownerKeyForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const provider = fd.get("provider");
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(provider), { method: "POST", body: { key: fd.get("key"), base: fd.get("base") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Key saved (masked: " + r.data.key_hint + ")", "ok");
      WD.renderers.owner();
    });
    $$("[data-test]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(b.dataset.test) + "/test", { method: "POST", body: {} });
      if (!r.ok) return toast(r.error.message, "err");
      toast(b.dataset.test + ": " + r.data.test_status, r.data.test_status === "ok" ? "ok" : "warn");
      WD.renderers.owner();
    }));
    $$("[data-disable]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(b.dataset.disable) + "/disable", { method: "POST", body: {} });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Disabled", "ok"); WD.renderers.owner();
    }));
    $$("[data-enable]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/owner/keys/" + encodeURIComponent(b.dataset.enable) + "/enable", { method: "POST", body: {} });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Enabled", "ok"); WD.renderers.owner();
    }));
  };

  // ---------- Security scans ----------
  WD.renderers.scans = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading scans…");
    const res = await api("/api/v1/scans");
    const scans = (res.ok && res.data && res.data.scans) || [];
    const list = scans.map((s) => `<tr>
      <td><a href="#" data-viewscan="${esc(s.id)}">${esc(s.target)}</a></td>
      <td>${esc(s.mode)}</td>
      <td>${badge(s.grade)}</td>
      <td>${esc(String(s.score))}</td>
      <td>${esc(time(s.created_at))}</td>
      <td><a href="/report.html?token=${esc(s.report_token)}" target="_blank" class="btn ghost sm">Report</a></td>
    </tr>`).join("");
    $("#content").innerHTML = `${pageHead("scans")}
      <div class="panel">
        <h3>New scan</h3>
        <form class="stack" id="scanForm">
          <label class="field">Target <input name="target" required placeholder="https://example.com or paste code"></label>
          <label class="field">Mode <select name="mode"><option value="url">URL / domain</option><option value="code">Code / text</option></select></label>
          <button class="btn" type="submit">Run scan</button>
        </form>
      </div>
      <div class="panel flush">
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Target</th><th>Mode</th><th>Grade</th><th>Score</th><th>When</th><th></th></tr></thead><tbody>${list || '<tr><td colspan="6" class="empty">No scans yet</td></tr>'}</tbody></table></div>
      </div>
      <div id="scanDetail" style="display:none"></div>`;
    $("#scanForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      WD.loading("Running scan…");
      const r = await api("/api/v1/scans", { method: "POST", body: { target: fd.get("target"), mode: fd.get("mode") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Scan complete: " + r.data.scan.grade + " (" + r.data.scan.score + ")", r.data.scan.grade === "A" ? "ok" : "warn");
      WD.renderers.scans();
    });
    $$("[data-viewscan]").forEach((a) => a.addEventListener("click", async (e) => {
      e.preventDefault();
      const id = a.dataset.viewscan;
      const r = await api("/api/v1/scans/" + encodeURIComponent(id));
      if (!r.ok) return toast(r.error.message, "err");
      const d = r.data;
      const findings = (d.findings || []).map((f) => `<div class="panel" style="margin:8px 0">
        <div class="row"><strong>${esc(f.title)}</strong> ${badge(f.severity)}</div>
        <p>${esc(f.description)}</p>
        <p class="hint"><strong>Fix:</strong> ${esc(f.fix)}</p>
        ${f.evidence ? `<p class="meta">Evidence: ${esc(f.evidence)}</p>` : ""}
      </div>`).join("");
      const detail = $("#scanDetail");
      detail.style.display = "block";
      detail.innerHTML = `<div class="panel"><h3>${esc(d.scan.target)} — ${esc(d.scan.grade)} (${esc(String(d.scan.score))})</h3><p>${esc(d.scan.summary)}</p></div>${findings}`;
    }));
  };

  // ---------- App directory ----------
  WD.renderers.apps = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading app directory…");
    const [catRes, appsRes] = await Promise.all([
      api("/api/v1/apps/categories"), api("/api/v1/apps?page=1")]);
    if (!state.user) return;
    const categories = (catRes.ok && catRes.data && catRes.data.categories) || [];
    const apps = (appsRes.ok && appsRes.data && appsRes.data.apps) || [];
    const total = (appsRes.ok && appsRes.data && appsRes.data.total) || 0;
    const totalPages = (appsRes.ok && appsRes.data && appsRes.data.totalPages) || 1;
    const catOptions = categories.map((c) => `<option value="${esc(c.category)}">${esc(c.category)} (${esc(String(c.c))})</option>`).join("");
    const cards = apps.map((a) => `<div class="panel" style="padding:12px">
      <div class="row between"><strong>${esc(a.name)}</strong>${a.connected ? badge("connected") : ""}</div>
      <div class="meta">${esc(a.category)} · ${esc(a.auth_type)}</div>
      <div class="meta" style="margin-top:4px">${esc(a.description || '')}</div>
      <div class="row" style="margin-top:8px">
        ${a.connected ? `<button class="btn ghost sm" data-disconnect="${esc(a.slug)}">Disconnect</button>` : `<button class="btn sm" data-connect="${esc(a.slug)}">Connect</button>`}
        ${a.docs_url ? `<a href="${esc(a.docs_url)}" target="_blank" class="btn ghost sm">Docs</a>` : ""}
      </div>
    </div>`).join("");
    $("#content").innerHTML = `${pageHead("apps")}
      <div class="panel">
        <h3>App directory (${esc(String(total))} apps)</h3>
        <p class="hint">Browse and connect apps. Search, filter by category and auth type. Connected apps show in My connections.</p>
        <form class="row" id="appFilterForm" style="margin-top:8px">
          <input name="q" placeholder="Search apps…" style="flex:1">
          <select name="category"><option value="">All categories</option>${catOptions}</select>
          <select name="auth_type"><option value="">All auth types</option><option value="oauth">OAuth</option><option value="api_key">API key</option><option value="webhook">Webhook</option><option value="none">None</option></select>
          <button class="btn sm" type="submit">Filter</button>
        </form>
      </div>
      <div class="grid cols-3">${cards || '<div class="empty">No apps found</div>'}</div>
      <div class="row" style="margin-top:12px;justify-content:center" id="appPagination"></div>`;
    // Pagination
    const pag = $("#appPagination");
    if (pag && totalPages > 1) {
      for (let i = 1; i <= Math.min(totalPages, 10); i++) {
        const b = document.createElement("button");
        b.className = "btn ghost sm";
        b.textContent = String(i);
        b.addEventListener("click", () => { WD.renderers.apps(); });
        pag.appendChild(b);
      }
    }
    $("#appFilterForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const q = encodeURIComponent(fd.get("q") || "");
      const cat = encodeURIComponent(fd.get("category") || "");
      const at = encodeURIComponent(fd.get("auth_type") || "");
      WD.loading("Filtering…");
      const r = await api("/api/v1/apps?q=" + q + "&category=" + cat + "&auth_type=" + at + "&page=1");
      if (!r.ok) return toast(r.error.message, "err");
      // Re-render with filtered results
      const filteredApps = r.data.apps || [];
      const filteredCards = filteredApps.map((a) => `<div class="panel" style="padding:12px">
        <div class="row between"><strong>${esc(a.name)}</strong>${a.connected ? badge("connected") : ""}</div>
        <div class="meta">${esc(a.category)} · ${esc(a.auth_type)}</div>
        <div class="meta" style="margin-top:4px">${esc(a.description || '')}</div>
        <div class="row" style="margin-top:8px">
          ${a.connected ? `<button class="btn ghost sm" data-disconnect="${esc(a.slug)}">Disconnect</button>` : `<button class="btn sm" data-connect="${esc(a.slug)}">Connect</button>`}
          ${a.docs_url ? `<a href="${esc(a.docs_url)}" target="_blank" class="btn ghost sm">Docs</a>` : ""}
        </div>
      </div>`).join("");
      const grid = document.querySelector(".grid.cols-3");
      if (grid) grid.innerHTML = filteredCards || '<div class="empty">No apps found</div>';
      // Re-wire buttons
      wireAppButtons();
    });
    function wireAppButtons() {
      $$("[data-connect]").forEach((b) => b.addEventListener("click", async () => {
        const slug = b.dataset.connect;
        const r = await api("/api/v1/connections", { method: "POST", body: { app_slug: slug, credentials: "" } });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Connected to " + slug, "ok");
        WD.renderers.apps();
      }));
      $$("[data-disconnect]").forEach((b) => b.addEventListener("click", async () => {
        const slug = b.dataset.disconnect;
        // Find connection id by slug
        const cr = await api("/api/v1/connections");
        const conn = (cr.ok && cr.data && cr.data.connections || []).find((c) => c.app_slug === slug);
        if (conn) {
          const r = await api("/api/v1/connections/" + encodeURIComponent(conn.id), { method: "DELETE" });
          if (!r.ok) return toast(r.error.message, "err");
          toast("Disconnected", "ok");
          WD.renderers.apps();
        }
      }));
    }
    wireAppButtons();
  };

  // ---------- My connections ----------
  WD.renderers.connections = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading connections…");
    const res = await api("/api/v1/connections");
    if (!state.user) return;
    const conns = (res.ok && res.data && res.data.connections) || [];
    const rows = conns.map((c) => `<tr>
      <td><strong>${esc(c.name || c.app_slug)}</strong><div class="meta">${esc(c.category || '')}</div></td>
      <td>${badge(c.status || 'connected')}</td>
      <td>${esc(c.cred_hint || '—')}</td>
      <td>${badge(c.test_status || 'untested')}</td>
      <td>${c.last_tested_at ? esc(time(c.last_tested_at)) : '—'}</td>
      <td>
        <button class="btn ghost sm" data-testconn="${esc(c.id)}">Test</button>
        <button class="btn ghost sm" data-actionconn="${esc(c.id)}">Action</button>
        <button class="btn ghost sm" data-delconn="${esc(c.id)}">Remove</button>
      </td>
    </tr>`).join("");
    $("#content").innerHTML = `${pageHead("connections")}
      <div class="panel">
        <h3>My connections (${conns.length})</h3>
        <p class="hint">Apps you have connected. Test, run actions, or remove.</p>
      </div>
      <div class="panel flush">
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>App</th><th>Status</th><th>Key hint</th><th>Test</th><th>Last tested</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">No connections yet. Browse the App directory to connect.</td></tr>'}</tbody></table></div>
      </div>`;
    $$("[data-testconn]").forEach((b) => b.addEventListener("click", async () => {
      WD.loading("Testing connection…");
      const r = await api("/api/v1/connections/" + encodeURIComponent(b.dataset.testconn) + "/test", { method: "POST", body: {} });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Test: " + r.data.test_status + (r.data.detail ? " — " + r.data.detail : ""), r.data.test_status === "ok" ? "ok" : "warn");
      WD.renderers.connections();
    }));
    $$("[data-delconn]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/connections/" + encodeURIComponent(b.dataset.delconn), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Removed", "ok");
      WD.renderers.connections();
    }));
    $$("[data-actionconn]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.actionconn;
      const action = prompt("Action name (e.g. send_message, request):") || "";
      if (!action) return;
      const r = await api("/api/v1/connections/" + encodeURIComponent(id) + "/action", { method: "POST", body: { action, input: {} } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Action result: " + JSON.stringify(r.data.result).slice(0, 100), r.data.result && r.data.result.ok ? "ok" : "warn");
    }));
  };

  // ---------- Onboarding ----------
  WD.renderers.onboarding = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading onboarding…");
    const [agentsRes, scansRes, projectsRes, aiStatusRes] = await Promise.all([
      api("/api/v1/agents"),
      api("/api/v1/scans"),
      api("/api/v1/projects"),
      api("/api/v1/ai/status"),
    ]);
    if (!state.user) return;
    const hasAgent = (agentsRes.ok && agentsRes.data && (agentsRes.data.agents || []).length > 0);
    const hasScan = (scansRes.ok && scansRes.data && (scansRes.data.scans || []).length > 0);
    const hasProject = (projectsRes.ok && projectsRes.data && (projectsRes.data.projects || []).length > 0);
    const hasProvider = (aiStatusRes.ok && aiStatusRes.data && aiStatusRes.data.mode && aiStatusRes.data.mode !== 'offline');
    const tick = (ok) => ok ? '<span class="badge ok">done</span>' : '<span class="badge warn">pending</span>';
    $("#content").innerHTML = `${pageHead("onboarding")}
      <div class="panel"><h3>Welcome to Wire Desk</h3><p class="hint">Pick a goal to get started. You can skip anytime.</p></div>
      <div class="panel">
        <h3>Checklist</h3>
        <div class="kv">
          <div class="k">Signed in</div><div>${tick(true)}</div>
          <div class="k">Provider key available</div><div>${tick(hasProvider)}</div>
          <div class="k">First agent created</div><div>${tick(hasAgent)}</div>
          <div class="k">First scan run</div><div>${tick(hasScan)}</div>
          <div class="k">First project created</div><div>${tick(hasProject)}</div>
        </div>
      </div>
      <div class="grid cols-2">
        <div class="panel" style="cursor:pointer" data-goal="scan"><h3>Security scan</h3><p class="hint">Audit a website for vulnerabilities.</p><button class="btn sm" data-goto="scans">Start scan</button></div>
        <div class="panel" style="cursor:pointer" data-goal="review"><h3>Code review</h3><p class="hint">Paste code and get static analysis.</p><button class="btn sm" data-goto="code">Review code</button></div>
        <div class="panel" style="cursor:pointer" data-goal="agent"><h3>Build with an agent</h3><p class="hint">Use AI agents to plan and build.</p><button class="btn sm" data-goto="assistant">Open assistant</button></div>
        <div class="panel" style="cursor:pointer" data-goal="apps"><h3>Connect apps</h3><p class="hint">Browse 1000+ app integrations.</p><button class="btn sm" data-goto="apps">Browse apps</button></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn ghost" id="skipOnboarding">Skip to dashboard</button></div>`;
    $$("[data-goto]").forEach((b) => b.addEventListener("click", () => WD.navigate(b.dataset.goto)));
    const skip = $("#skipOnboarding");
    if (skip) skip.addEventListener("click", () => WD.navigate("dashboard"));
  };

  // ---------- Templates ----------
  WD.renderers.templates = async function () {
    if (!WD.needAuth()) return;
    const projectTemplates = [
      { id: 'node-api', name: 'Node.js Express API', desc: 'Express REST API with routes and middleware.', kind: 'project' },
      { id: 'react-app', name: 'React App', desc: 'React app with components and routing.', kind: 'project' },
      { id: 'python-flask', name: 'Python Flask App', desc: 'Flask web app with routes.', kind: 'project' },
    ];
    const templates = [
      { id: 'security-audit', name: 'Website Security Audit', desc: 'Run a full security scan on a URL. Grade, score, findings and fixes.', action: 'scan' },
      { id: 'code-review', name: 'Code Review', desc: 'Paste code and get static analysis with 18+ rules.', action: 'review' },
      { id: 'api-review', name: 'API Security Review', desc: 'Review API endpoints for common vulnerabilities.', action: 'scan' },
      { id: 'landing-copy', name: 'Landing Page Copy', desc: 'Generate landing page copy with headline, features and CTA.', action: 'agent' },
      { id: 'bug-fix-plan', name: 'Bug Fix Plan', desc: 'Describe a bug and get a step-by-step fix plan.', action: 'agent' },
      { id: 'invoice-gen', name: 'Invoice Generator', desc: 'Generate a professional invoice from client details.', action: 'agent' },
      { id: 'lead-followup', name: 'Lead Follow-up Email', desc: 'Draft a follow-up email for a sales lead.', action: 'agent' },
      { id: 'finance-report', name: 'Finance Report', desc: 'Summarize financial data into a report.', action: 'agent' },
      { id: 'weekly-analytics', name: 'Weekly Analytics Summary', desc: 'Summarize weekly metrics into a concise report.', action: 'agent' },
      { id: 'email-campaign', name: 'Email Campaign', desc: 'Draft an email marketing campaign.', action: 'agent' },
      { id: 'social-post', name: 'Social Media Post', desc: 'Generate social media posts for multiple platforms.', action: 'agent' },
      { id: 'blog-outline', name: 'Blog Post Outline', desc: 'Create a structured blog post outline.', action: 'agent' },
      { id: 'meeting-notes', name: 'Meeting Notes Summary', desc: 'Summarize meeting notes into action items.', action: 'agent' },
      { id: 'job-description', name: 'Job Description', desc: 'Write a job posting from role requirements.', action: 'agent' },
      { id: 'product-spec', name: 'Product Spec', desc: 'Draft a product specification document.', action: 'agent' },
      { id: 'test-plan', name: 'Test Plan', desc: 'Generate a test plan from feature description.', action: 'agent' },
      { id: 'release-notes', name: 'Release Notes', desc: 'Generate release notes from changes.', action: 'agent' },
      { id: 'onboarding-doc', name: 'Onboarding Document', desc: 'Create an onboarding guide for new team members.', action: 'agent' },
      { id: 'privacy-policy', name: 'Privacy Policy', desc: 'Draft a privacy policy template.', action: 'agent' },
      { id: 'terms-of-service', name: 'Terms of Service', desc: 'Draft terms of service template.', action: 'agent' },
      { id: 'faq-gen', name: 'FAQ Generator', desc: 'Generate FAQ from product description.', action: 'agent' },
      { id: 'competitor-analysis', name: 'Competitor Analysis', desc: 'Analyze competitors from a brief description.', action: 'agent' },
    ];
    const allTemplates = [...projectTemplates.map((t) => ({ ...t, action: 'project' })), ...templates];
    const cards = allTemplates.map((t) => `<div class="panel" style="padding:12px">
      <div class="row between"><strong>${esc(t.name)}</strong><span class="badge">${esc(t.kind || t.action)}</span></div>
      <div class="meta" style="margin-top:4px">${esc(t.desc)}</div>
      <button class="btn sm" style="margin-top:8px" data-template="${esc(t.id)}" data-action="${esc(t.action)}" data-kind="${esc(t.kind || '')}">Use template</button>
    </div>`).join("");
    $("#content").innerHTML = `${pageHead("templates")}
      <div class="panel"><h3>Templates (${templates.length})</h3><p class="hint">Ready-to-use templates. Click to open a prefilled form and run.</p></div>
      <div class="grid cols-3">${cards}</div>`;
    $$("[data-template]").forEach((b) => b.addEventListener("click", async () => {
      const action = b.dataset.action;
      const kind = b.dataset.kind;
      if (kind === 'project') {
        const r = await api("/api/v1/projects/from-template", { method: "POST", body: { template_id: b.dataset.template } });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Project created from template", "ok");
        WD.navigate('code', r.data.project.id);
        return;
      }
      if (action === 'scan') { WD.navigate('scans'); toast('Open Scans to run an audit', 'info'); }
      else if (action === 'review') { WD.navigate('code'); toast('Open Code to review', 'info'); }
      else {
        const prompt = b.parentElement.querySelector('.meta') ? b.parentElement.querySelector('.meta').textContent : t.desc;
        const r = await api('/api/v1/templates/run', { method: 'POST', body: { prompt: 'Template: ' + t.name + '. ' + t.desc } });
        if (r.ok) { toast('Template run complete', 'ok'); WD.navigate('assistant'); }
        else toast((r.error && r.error.message) || 'Failed', 'err');
      }
    }));
  };

  // ---------- Docs ----------
  WD.renderers.docs = async function () {
    if (!WD.needAuth()) return;
    const sections = [
      { title: 'Getting started', body: 'Sign in with Google or Freebuff. Pick a goal from the onboarding screen. Run your first scan or code review.' },
      { title: 'Sign in', body: 'Use Google OAuth or Freebuff. The first login with etherlancer1@gmail.com gets owner role.' },
      { title: 'Owner panel and keys', body: 'Owner-only page. Add provider keys (OpenRouter, Groq, etc.) for live AI. Keys are stored encrypted, masked hints only.' },
      { title: 'Apps and connections', body: 'Browse 1000+ apps in the directory. Connect with API key or webhook. Test, run actions, remove.' },
      { title: 'Audits', body: 'Run URL scans (HTTPS, headers, cookies, exposed files, admin paths) or code scans (risky patterns). Get grade, score, findings and fixes. Share via public report link.' },
      { title: 'Billing', body: '6 plans from free to enterprise. Stripe checkout when STRIPE_SECRET_KEY is set. Otherwise honest not-configured state.' },
      { title: 'API overview', body: 'REST API at /api/v1/. Auth via session cookie. Endpoints for agents, projects, scans, connections, billing, owner, health.' },
    ];
    const html = sections.map((s) => `<div class="panel"><h3>${esc(s.title)}</h3><p>${esc(s.body)}</p></div>`).join("");
    $("#content").innerHTML = `${pageHead("docs")}
      <div class="panel"><h3>Documentation</h3><p class="hint">Reference for Wire Desk features.</p></div>
      ${html}`;
  };

  // ---------- Pricing ----------
  WD.renderers.pricing = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading pricing…");
    const res = await api("/api/v1/billing/plans");
    if (!state.user) return;
    const plans = (res.ok && res.data && res.data.plans) || [];
    const subRes = await api("/api/v1/billing/subscription");
    const sub = (subRes.ok && subRes.data && subRes.data.subscription) || { plan: "free", status: "active" };
    const cards = plans.map((p) => `<div class="panel" style="padding:16px;text-align:center">
      <h3>${esc(p.name)}</h3>
      <div style="font-size:28px;font-weight:800;margin:8px 0">$${esc(p.price_usd)}<span style="font-size:14px;color:#94a3b8">/mo</span></div>
      <ul style="list-style:none;padding:0;text-align:left;margin:12px 0">
        <li>Messages: ${esc(p.limits.messages_per_day)}/day</li>
        <li>Runs: ${esc(p.limits.runs_per_day)}/day</li>
        <li>Pipelines: ${esc(p.limits.pipelines_per_day)}/day</li>
      </ul>
      ${p.id === sub.plan ? badge("current") : `<button class="btn sm" data-plan="${esc(p.id)}">Choose ${esc(p.name)}</button>`}
    </div>`).join("");
    $("#content").innerHTML = `${pageHead("pricing")}
      <div class="panel"><h3>Pricing</h3><p class="hint">Choose a plan. Upgrade anytime.</p></div>
      <div class="grid cols-3">${cards}</div>`;
    $$("[data-plan]").forEach((b) => b.addEventListener("click", async () => {
      const checkout = await api("/api/v1/billing/checkout", { method: "POST", body: { plan: b.dataset.plan } });
      if (checkout.ok && checkout.data && checkout.data.checkout_url) { window.location.href = checkout.data.checkout_url; return; }
      const r = await api("/api/v1/billing/subscription", { method: "POST", body: { plan: b.dataset.plan } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Plan changed to " + b.dataset.plan, "ok");
      WD.renderers.pricing();
    }));
  };

  // ---------- Billing ----------
  WD.renderers.billing = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading billing…");
    const [plansRes, subRes, usageRes, invRes] = await Promise.all([
      api("/api/v1/billing/plans"), api("/api/v1/billing/subscription"),
      api("/api/v1/billing/usage"), api("/api/v1/billing/invoices")]);
    if (!state.user) return;
    const plans = (plansRes.ok && plansRes.data && plansRes.data.plans) || [];
    const sub = (subRes.ok && subRes.data && subRes.data.subscription) || { plan: "free", status: "active" };
    const usage = (usageRes.ok && usageRes.data && usageRes.data.usage) || { messages: 0, runs: 0, pipeline_steps: 0, execution_ms: 0 };
    const limits = (usageRes.ok && usageRes.data && usageRes.data.limits) || {};
    const counts = (usageRes.ok && usageRes.data && usageRes.data.counts) || {};
    const invoices = (invRes.ok && invRes.data && invRes.data.invoices) || [];
    const planCards = plans.map((p) => `<div class="panel" style="padding:12px">
      <div class="row between"><strong>${esc(p.name)}</strong>${p.id === sub.plan ? badge("active") : ""}</div>
      <div class="meta">$${esc(p.price_usd)}/mo</div>
      <div class="meta" style="margin-top:6px">Messages: ${esc(p.limits.messages_per_day)}/day · Runs: ${esc(p.limits.runs_per_day)}/day · Pipelines: ${esc(p.limits.pipelines_per_day)}/day</div>
      ${p.id !== sub.plan ? `<button class="btn ghost sm" style="margin-top:8px" data-plan="${esc(p.id)}">Switch to ${esc(p.name)}</button>` : ""}
    </div>`).join("");
    const invRows = invoices.map((i) => `<tr><td><code>${esc(String(i.id).slice(0, 10))}</code></td><td>${esc(i.plan)}</td><td>$${esc(i.amount_usd)}</td><td>${badge(i.status)}</td><td>${esc(time(i.created_at))}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No invoices yet.</td></tr>`;
    $("#content").innerHTML = `${pageHead("billing")}
      <div class="panel">
        <h3>Current plan: ${esc(sub.plan)} ${badge(sub.status || "active")}</h3>
        <p class="hint" id="billingHint">Loading billing status…</p>
        <div class="row" style="margin-top:8px;flex-wrap:wrap;gap:12px">
          <span class="meta">Messages: ${esc(usage.messages)} / ${esc(limits.messages_per_day || "∞")}</span>
          <span class="meta">Runs: ${esc(usage.runs)} / ${esc(limits.runs_per_day || "∞")}</span>
          <span class="meta">Pipelines: ${esc(usage.pipeline_steps)} / ${esc(limits.pipelines_per_day || "∞")}</span>
        </div>
        <div style="margin-top:10px">
          ${[ ["Agents", counts.agents, limits.agents], ["Projects", counts.projects, limits.projects], ["Schedules", counts.schedules, limits.schedules], ["Scans this month", counts.scans_this_month, limits.scans_per_month], ["Pipelines today", counts.pipelines_today, limits.pipelines_per_day] ].map(([label, cur, lim]) => {
            const pct = (lim && lim > 0) ? Math.min(100, Math.round((cur / lim) * 100)) : 0;
            return `<div style="margin-bottom:8px"><div class="row between"><span class="meta">${esc(label)}</span><span class="meta">${esc(cur)} / ${esc(lim > 0 ? lim : "∞")}</span></div><div style="height:6px;background:var(--border);border-radius:3px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${pct >= 100 ? "var(--danger,#ef4444)" : "var(--accent,#6366f1)"}"></div></div></div>`;
          }).join("")}
        </div>
        <div class="row" style="margin-top:8px" id="billingActions"></div>
      </div>
      <div class="grid cols-3">${planCards}</div>
      <div class="panel flush">
        <div class="panel-head"><h3>Invoices</h3><span class="dim" style="font-size:12px">${invoices.length}</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Plan</th><th>Amount</th><th>Status</th><th>Created</th></tr></thead><tbody>${invRows}</tbody></table></div>
      </div>`;
    // Check Stripe config
    (async () => {
      const r = await api("/api/v1/billing/checkout", { method: "POST", body: { plan: "pro" } });
      const hint = $("#billingHint");
      const actions = $("#billingActions");
      if (r.ok && r.data && r.data.configured) {
        hint.textContent = "Stripe is connected. Use checkout to upgrade.";
        actions.innerHTML = `<button class="btn" id="billingPortal">Manage subscription</button>`;
        const portalBtn = $("#billingPortal");
        if (portalBtn) portalBtn.addEventListener("click", async () => {
          const pr = await api("/api/v1/billing/portal", { method: "POST", body: {} });
          if (pr.ok && pr.data && pr.data.portal_url) window.location.href = pr.data.portal_url;
          else toast((pr.error && pr.error.message) || "Portal not available", "err");
        });
      } else {
        hint.textContent = "Stripe is not configured. Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET to Freebuff Secrets to enable real payments. Plan changes are recorded but no charge is made.";
      }
    })();
    // Wire checkout buttons
    $$("[data-plan]").forEach((b) => b.addEventListener("click", async () => {
      const checkout = await api("/api/v1/billing/checkout", { method: "POST", body: { plan: b.dataset.plan } });
      if (checkout.ok && checkout.data && checkout.data.checkout_url) {
        window.location.href = checkout.data.checkout_url;
        return;
      }
      // Fallback to local plan change
      const r = await api("/api/v1/billing/subscription", { method: "POST", body: { plan: b.dataset.plan } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Plan changed to " + b.dataset.plan, "ok");
      WD.renderers.billing();
    }));
  };
})();
