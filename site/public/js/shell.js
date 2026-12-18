// Wire Desk 3.0 — shell: sidebar, topbar, notifications, realtime, command palette, router.
(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, icon, api, toast, state, PAGES, LAYERS, LAYER_MAP, viewKeys } = WD;

  /* ---------------- Router ---------------- */
  function readHash() {
    const h = (location.hash || "").replace(/^#\/?/, "");
    const parts = h.split("/").filter(Boolean);
    const view = parts[0] && PAGES[parts[0]] ? parts[0] : "assistant";
    let param = "";
    try { param = parts.slice(1).map((p) => decodeURIComponent(p)).join("/"); } catch { param = parts.slice(1).join("/"); }
    return { view, param };
  }
  WD.navigate = function (view, param) {
    if (!PAGES[view]) view = "assistant";
    const hash = "#/" + view + (param ? "/" + String(param).split("/").map(encodeURIComponent).join("/") : "");
    if (location.hash === hash) applyRoute();
    else location.hash = hash;
  };

  async function applyRoute(initial) {
    const r = readHash();
    const prev = state.view;
    state.view = r.view;
    state.param = r.param;
    if (!initial && prev !== r.view) {
      const recent = [r.view, ...(state.prefs.recent || []).filter((v) => v !== r.view)].slice(0, 6);
      WD.savePrefs({ recent }, { server: false });
    }
    await render();
  }
  window.addEventListener("hashchange", () => applyRoute());

  /* ---------------- Sidebar ---------------- */
  function navItemHtml(v, pinned) {
    const p = PAGES[v];
    if (!p) return "";
    return `<div class="nav-item ${state.view === v ? "active" : ""}" role="button" tabindex="0" data-view="${esc(v)}" title="${esc(p.title)}">
      <span class="ico">${icon(p.icon)}</span><span class="lbl">${esc(p.title)}</span>
      <button type="button" class="pinstar ${pinned ? "on" : ""}" data-pin="${esc(v)}" title="${pinned ? "Unpin from favorites" : "Pin to favorites"}" aria-label="${pinned ? "Unpin" : "Pin"} ${esc(p.title)}">${pinned ? "★" : "☆"}</button>
    </div>`;
  }

  function renderSidebar() {
    const sel = $("#wsSelect");
    const p = state.prefs;
    const ws = LAYER_MAP[p.ws] ? p.ws : "all";
    if (sel) {
      sel.innerHTML = `<option value="all">All workspaces</option>` + LAYERS.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
      sel.value = ws;
    }
    const pinned = (p.pinned || []).filter((v) => PAGES[v]);
    const recents = (p.recent || []).filter((v) => PAGES[v] && v !== state.view).slice(0, 5);
    let html = "";
    if (pinned.length) html += `<div class="side-section pin-list"><div class="side-label">Favorites</div>${pinned.map((v) => navItemHtml(v, true)).join("")}</div>`;
    if (ws === "all") {
      for (const l of LAYERS) { const pages = l.pages.filter((v) => (v !== 'finance' && v !== 'crew') || (state.user && (state.user.sub === 'owner' || state.user.is_owner))); html += `<div class="side-section"><div class="side-label">${esc(l.name)}</div>${pages.map((v) => navItemHtml(v, pinned.includes(v))).join("")}</div>`; }
    } else {
      const l = LAYER_MAP[ws];
      const pages2 = l.pages.filter((v) => (v !== 'finance' && v !== 'crew') || (state.user && (state.user.sub === 'owner' || state.user.is_owner))); html += `<div class="side-section"><div class="side-label">${esc(l.name)}</div>${pages2.map((v) => navItemHtml(v, pinned.includes(v))).join("")}</div>`;
    }
    if (recents.length) html += `<div class="side-section"><div class="side-label">Recent</div>${recents.map((v) => navItemHtml(v, pinned.includes(v))).join("")}</div>`;
    const nav = $("#sideNav");
    if (nav) nav.innerHTML = html;
  }

  function renderSidebarActive() {
    $$("#sideNav .nav-item").forEach((el) => el.classList.toggle("active", el.dataset.view === state.view));
  }

  function renderCrumbs() {
    const p = PAGES[state.view] || PAGES.assistant;
    const layer = LAYER_MAP[p.layer];
    const el = $("#crumbs");
    if (!el) return;
    el.innerHTML = `<span class="crumb-layer">${esc(layer ? layer.name : "Wire Desk")}</span><span class="sep">/</span><strong>${esc(p.title)}</strong> ${state.user || state.isGuest ? WD.usageBadge() : ""}`;
    const styles = $("#crumbsStyle");
    if (!styles) {
      const st = document.createElement("style");
      st.id = "crumbsStyle";
      st.textContent = "";
      document.head.appendChild(st);
    }
  }

  WD.updateAuthUI = function () {
    const el = $("#sideUser");
    if (!el) return;
    const u = state.user;
    if (u) {
      const name = u.name || u.email || "Member";
      el.innerHTML = `<span class="avatar">${u.picture ? `<img src="${esc(u.picture)}" alt="">` : esc(String(name).slice(0, 1).toUpperCase())}</span>
        <div class="who"><strong>${esc(name)}</strong><span>${esc(u.email || (u.provider === "google" ? "Google account" : "Signed in"))}</span></div>
        <button class="icon-btn" id="sideSignOut" title="Sign out" aria-label="Sign out" style="width:28px;height:28px">${icon("logout", 14)}</button>`;
      $("#sideSignOut").addEventListener("click", () => WD.signOut());
    } else {
      el.innerHTML = `<span class="avatar">?</span><div class="who"><strong>Not signed in</strong><span>Sign in to save work</span></div>`;
    }
  };

  WD.signOut = async function () {
    const u = state.user;
    if (!u) return;
    if (u.provider === "google" || u.provider === "local") {
      try { await fetch(WD.API + "/auth/google/logout", { method: "POST", credentials: "same-origin" }); } catch { /* ignore */ }
      location.href = "/";
      return;
    }
    const form = document.createElement("form");
    form.method = "POST"; form.action = "/auth/freebuff/signout";
    const inp = document.createElement("input");
    inp.type = "hidden"; inp.name = "returnTo"; inp.value = "/";
    form.appendChild(inp); document.body.appendChild(form); form.submit();
  };

  /* ---------------- Notifications ---------------- */
  function paintBell() {
    const count = $("#notifCount");
    if (count) {
      count.textContent = state.unread > 9 ? "9+" : String(state.unread);
      count.classList.toggle("hidden", !state.unread);
    }
    const panel = $("#notifPanel");
    if (panel && !panel.classList.contains("hidden")) paintNotifPanel();
  }
  function paintNotifPanel() {
    const panel = $("#notifPanel");
    if (!panel) return;
    const items = state.notifications || [];
    panel.innerHTML = `<div class="popover-head"><span>Notifications ${state.unread ? `<span class="badge accent">${esc(state.unread)} new</span>` : ""}</span><button class="btn ghost sm" id="notifReadAll" ${state.unread ? "" : "disabled"}>Mark all read</button></div>
      <div class="popover-body">${items.map((n) => `<button class="cmd-item" data-notif="${esc(n.id)}" data-link="${esc(n.link || "")}" style="align-items:flex-start"><span class="ci" style="margin-top:2px">${icon(n.kind === "success" ? "check" : "bell", 15)}</span><span style="text-align:left;flex:1"><strong style="font-size:13px">${esc(n.title)}</strong><span style="display:block;color:var(--text-2);font-size:12px;margin-top:2px">${esc(n.body || "")}</span><span style="display:block;color:var(--muted);font-size:11px;margin-top:3px">${esc(WD.ago(n.created_at))}</span></span>${n.read ? "" : `<span class="dot ok" style="margin-top:6px"></span>`}</button>`).join("") || `<div class="empty" style="padding:20px">No notifications yet.</div>`}</div>`;
    const allBtn = $("#notifReadAll");
    if (allBtn) allBtn.addEventListener("click", async () => {
      const r = await api("/api/v1/notifications", { method: "POST", body: { all: true } });
      if (r.ok) { state.notifications.forEach((n) => { n.read = true; }); state.unread = 0; paintBell(); }
    });
    panel.querySelectorAll("[data-notif]").forEach((b) => b.addEventListener("click", async () => {
      const id = b.dataset.notif;
      const n = state.notifications.find((x) => x.id === id);
      if (n && !n.read) {
        n.read = true; state.unread = Math.max(0, state.unread - 1);
        api("/api/v1/notifications/" + encodeURIComponent(id) + "/read", { method: "POST", body: {} }).catch(() => {});
      }
      panel.classList.add("hidden"); paintBell();
      if (b.dataset.link && PAGES[b.dataset.link]) WD.navigate(b.dataset.link);
    }));
  }
  WD.refreshNotifications = async function () {
    if (!state.user) { state.notifications = []; state.unread = 0; paintBell(); return; }
    const r = await api("/api/v1/notifications");
    if (r.ok && r.data) {
      state.notifications = r.data.notifications || [];
      state.unread = r.data.unread || 0;
    }
    paintBell();
  };

  /* ---------------- Health ---------------- */
  WD.checkHealth = async function () {
    const dot = $("#healthDot"), txt = $("#healthText");
    try {
      const res = await fetch(WD.API + "/healthz", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      const ok = res.ok && body && body.ok !== false && (!body.data || body.data.status !== "degraded");
      if (dot) dot.className = "dot " + (ok ? "ok" : "warn");
      if (txt) txt.textContent = ok ? "Online" : "Degraded";
    } catch {
      if (dot) dot.className = "dot bad";
      if (txt) txt.textContent = "Offline";
    }
  };

  /* ---------------- Realtime lobby ---------------- */
  function connectRealtime({ ticketUrl = "/api/realtime/ticket", room, onMessage = () => {}, onStatus = () => {}, websocketUrl = (url) => url }) {
    const endpoint = new URL(ticketUrl, window.location.href);
    let socket, timer, renewal, stopped = false, retry = 0, pending;
    const members = new Map(), encoder = new TextEncoder();
    function send(message) {
      if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 64 * 1024) return false;
      try {
        if (message.type === "presence" && encoder.encode(JSON.stringify(message.data)).length > 1024) return false;
        const payload = JSON.stringify(message);
        if (encoder.encode(payload).length > 16 * 1024) return false;
        socket.send(payload); return true;
      } catch { return false; }
    }
    const retire = (connection) => {
      clearTimeout(renewal); renewal = undefined;
      if (!connection) return;
      connection.onmessage = connection.onclose = connection.onerror = null;
      if (socket === connection) socket = undefined;
      try { connection.close(1000, "Authorization renewal"); } catch { /* ignore */ }
    };
    const schedule = () => {
      clearTimeout(timer);
      if (stopped) return;
      const delay = Math.min(30_000, 500 * 2 ** Math.min(retry++, 6)) * (0.5 + Math.random());
      timer = setTimeout(() => { timer = undefined; open(); }, delay);
    };
    async function open() {
      if (stopped || pending) return;
      onStatus("connecting");
      const controller = new AbortController(); pending = controller;
      const timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room }), signal: controller.signal });
        if (stopped) return;
        if (response.status === 401 || response.status === 403) { stopped = true; onStatus("unauthorized"); return; }
        if (!response.ok) throw new Error("Ticket request failed.");
        const ticket = await response.json();
        if (stopped) return;
        const connection = new WebSocket(websocketUrl(ticket.websocketUrl));
        socket = connection;
        connection.onmessage = ({ data }) => {
          if (stopped || socket !== connection) return;
          let message; try { message = JSON.parse(data); } catch { return; }
          if (message.type === "ready") {
            retry = 0; members.clear(); clearTimeout(renewal);
            const expiresInMs = Number.isFinite(message.expiresInMs) ? Math.max(1_000, Math.min(300_000, message.expiresInMs)) : 300_000;
            const delay = Math.max(250, expiresInMs - 500 - Math.random() * 500);
            renewal = setTimeout(() => { if (stopped || socket !== connection) return; retire(connection); open(); }, delay);
            onStatus("connected");
          }
          if (message.type === "presence") { members.clear(); for (const member of message.members) members.set(member.connectionId, member); }
          if (message.type === "presence_update") { members.set(message.member.connectionId, message.member); onMessage({ type: "presence", members: [...members.values()] }); return; }
          onMessage(message);
        };
        connection.onclose = () => { if (stopped || socket !== connection) return; retire(connection); onStatus("disconnected"); schedule(); };
        connection.onerror = () => { if (stopped || socket !== connection) return; retire(connection); onStatus("disconnected"); schedule(); };
      } catch { if (!stopped) { onStatus("disconnected"); schedule(); } }
      finally { clearTimeout(timeout); if (pending === controller) pending = undefined; }
    }
    open();
    return {
      broadcast(event, data) { return send({ type: "broadcast", event, data }); },
      presence(data) { return send({ type: "presence", data }); },
      close() { stopped = true; clearTimeout(timer); pending?.abort(); retire(socket); onStatus("closed"); },
    };
  }

  WD.renderOps = function () {
    const feed = $("#opsFeed");
    if (feed) feed.innerHTML = (state.opsEvents || []).slice(0, 12).map((e) => `<div class="item"><div><div class="item-title">${esc(e.title)}</div><div class="meta">${esc(e.detail || "")}${e.actor ? " · " + esc(e.actor) : ""}</div></div><span class="meta" style="white-space:nowrap">${esc(WD.time(e.at))}</span></div>`).join("") || `<div class="muted" style="font-size:12px">No live events yet. Actions you take appear here for everyone signed in to the lobby.</div>`;
    const mem = $("#opsMembers");
    if (mem) mem.innerHTML = state.onlineMembers.length ? state.onlineMembers.map((m) => `<span class="badge ok">${esc(m.data && m.data.name ? m.data.name : "Member")}${m.data && m.data.page ? " · " + esc(m.data.page) : ""}</span>`).join(" ") : `<span class="muted" style="font-size:12px">No one online right now.</span>`;
    const lt = $("#liveText"), ld = $("#liveDot");
    if (lt) lt.textContent = state.rtStatus === "connected" ? `Lobby · ${state.onlineMembers.length} online` : (!state.user || ["unauthorized", "closed", "offline"].includes(state.rtStatus) ? "Lobby" : "Lobby · " + state.rtStatus);
    if (ld) ld.className = "dot" + (state.rtStatus === "connected" ? " ok" : "");
  };

  function connectLive() {
    if (state.rt || !state.user) return;
    state.rt = connectRealtime({
      room: "lobby",
      onStatus(status) {
        state.rtStatus = status;
        if (status === "connected" && state.rt) state.rt.presence({ name: state.user.name || state.user.email || "Member", page: state.view });
        WD.renderOps();
      },
      onMessage(msg) {
        if (msg.type === "presence") { state.onlineMembers = msg.members || []; WD.renderOps(); }
        if (msg.type === "broadcast" && msg.event === "activity" && msg.data) {
          state.opsEvents.unshift(msg.data);
          state.opsEvents = state.opsEvents.slice(0, 40);
          WD.renderOps();
        }
      },
    });
  }

  /* ---------------- Render ---------------- */
  async function render() {
    const app = $("#app");
    if (app) app.classList.remove("drawer-open");
    renderSidebar();
    renderCrumbs();
    if (state.view === "settings" || state.view === "integrations" || state.view === "tools") {
      // nothing special; renderer handles data
    }
    const isOwner = !!(state.user && (state.user.is_owner || state.user.sub === 'owner' || (state.user.email || '').toLowerCase() === 'etherlancer1@gmail.com'));
    const OWNER_ONLY = ['owner'];
    if (OWNER_ONLY.includes(state.view) && !isOwner) { state.view = 'assistant'; }
    const fn = WD.renderers[state.view];
    if (fn) {
      try { await fn(state.param); }
      catch (e) { console.error(e); const c = $("#content"); if (c) c.innerHTML = `<div class="panel"><h3>Something went wrong</h3><p class="hint">${esc(String(e && e.message ? e.message : e))}</p><button class="btn sm" id="retryRender">Try again</button></div>`; const b = $("#retryRender"); if (b) b.addEventListener("click", () => render()); }
    }
    WD.renderOps();
    if (state.rt && state.rtStatus === "connected" && state.user) state.rt.presence({ name: state.user.name || state.user.email || "Member", page: state.view });
    WD.checkHealth();
  }
  WD.render = render;

  /* ---------------- Command palette ---------------- */
  let paletteQuery = "", paletteResults = [], paletteSel = 0, paletteFlat = [], searchSeq = 0, searchTimer;
  let cmdHistory = [];
  try { cmdHistory = JSON.parse(localStorage.getItem("wd_cmd_history") || "[]"); } catch { cmdHistory = []; }

  function actions() {
    const list = [
      { key: "new-chat", label: "New chat", sub: "Assistant", icon: "plus", run: () => WD.navigate("assistant") },
      { key: "new-project", label: "New project", sub: "Development Studio", icon: "folder", run: () => WD.navigate("projects") },
      { key: "new-agent", label: "Create an agent", sub: "AI Intelligence", icon: "users", run: () => WD.navigate("agents") },
      { key: "new-scan", label: "New scan", sub: "Specialized Tools", icon: "radar", run: () => WD.navigate("scans") },
      { key: "new-ticket", label: "Open a support ticket", sub: "Support Centre", icon: "support", run: () => WD.navigate("support") },
      { key: "toggle-sidebar", label: "Toggle sidebar", sub: "Layout", icon: "menu", run: () => { WD.savePrefs({ sidebar: state.prefs.sidebar === "collapsed" ? "expanded" : "collapsed" }); renderSidebar(); } },
      { key: "cycle-theme", label: "Switch theme", sub: "Appearance", icon: "sliders", run: () => { const ids = WD.THEMES.map((t) => t.id); const next = ids[(ids.indexOf(state.prefs.theme) + 1) % ids.length]; WD.savePrefs({ theme: next }); toast("Theme: " + next.replace("-", " "), "info"); if (state.view === "settings") render(); } },
      { key: "refresh", label: "Refresh current page", sub: "Reload data", icon: "refresh", run: () => render() },
      { key: "diagnostics", label: "Run diagnostics", sub: "Support Centre", icon: "heart", run: () => WD.navigate("support") },
      { key: "open-health", label: "Open system health", sub: "Administration", icon: "heart", run: () => WD.navigate("health") },
      { key: "open-settings", label: "Open settings", sub: "Administration", icon: "settings", run: () => WD.navigate("settings") },
    ];
    if (state.user) list.push({ key: "sign-out", label: "Sign out", sub: "Account", icon: "logout", run: () => WD.signOut() });
    return list;
  }
  const ACTIONS = actions;

  function paletteItems() {
    const q = paletteQuery.trim().toLowerCase();
    const items = [];
    const acts = ACTIONS();
    if (!q) {
      for (const key of cmdHistory.slice(0, 5)) {
        const a = acts.find((x) => x.key === key);
        if (a) items.push(Object.assign({ group: "Recent commands" }, a));
      }
    }
    for (const a of acts) {
      if (!q || (a.label + " " + (a.sub || "")).toLowerCase().includes(q)) items.push(Object.assign({ group: "Actions" }, a));
    }
    for (const v of viewKeys) {
      const p = PAGES[v];
      if (!q || (p.title + " " + p.desc).toLowerCase().includes(q)) items.push({ group: "Pages", label: p.title, sub: (LAYER_MAP[p.layer] || {}).name || "", icon: p.icon, run: () => WD.navigate(v) });
    }
    for (const r of paletteResults) {
      items.push({
        group: "Your data", label: r.title, sub: r.sub + " · " + r.type,
        icon: r.type === "chat" ? "message" : r.type === "project" ? "folder" : r.type === "agent" ? "users" : r.type === "ticket" ? "support" : r.type === "lesson" ? "brain" : r.type === "scan" ? "radar" : "file",
        run: () => {
          if (r.type === "chat") WD.navigate("assistant", r.id);
          else if (r.type === "project") WD.navigate("projects", r.id);
          else if (r.type === "ticket") WD.navigate("support", r.id);
          else WD.navigate(r.view);
        },
      });
    }
    return items;
  }

  function renderPalette() {
    const box = $("#cmdList");
    paletteFlat = paletteItems();
    if (paletteSel >= paletteFlat.length) paletteSel = Math.max(0, paletteFlat.length - 1);
    if (!paletteFlat.length) {
      box.innerHTML = `<div class="empty">${paletteQuery.trim().length >= 2 ? "No match. Try a page name, an action or a word from your data." : "Type to search pages, actions and your data."}</div>`;
      return;
    }
    let html = "", lastGroup = "", idx = 0;
    for (const it of paletteFlat) {
      if (it.group !== lastGroup) { html += `<div class="cmd-group">${esc(it.group)}</div>`; lastGroup = it.group; }
      html += `<button class="cmd-item ${idx === paletteSel ? "sel" : ""}" data-idx="${idx}" type="button"><span class="ci">${icon(it.icon || "file", 16)}</span><span>${esc(it.label)}</span><span class="sub">${esc(it.sub || "")}</span></button>`;
      idx++;
    }
    box.innerHTML = html;
    box.querySelectorAll("[data-idx]").forEach((b) => b.addEventListener("click", () => runPaletteItem(Number(b.dataset.idx))));
    const selEl = box.querySelector(".cmd-item.sel");
    if (selEl && selEl.scrollIntoView) selEl.scrollIntoView({ block: "nearest" });
  }

  function runPaletteItem(idx) {
    const it = paletteFlat[idx];
    if (!it) return;
    if (!String(it.group).includes("Pages") && !String(it.group).includes("Your data") && it.key) {
      cmdHistory = [it.key, ...cmdHistory.filter((k) => k !== it.key)].slice(0, 6);
      try { localStorage.setItem("wd_cmd_history", JSON.stringify(cmdHistory)); } catch { /* ignore */ }
    }
    closePalette();
    it.run();
  }

  WD.openPalette = function () {
    const ov = $("#cmdPalette");
    ov.classList.add("open");
    paletteQuery = ""; paletteResults = []; paletteSel = 0;
    const inp = $("#cmdSearch");
    inp.value = "";
    renderPalette();
    setTimeout(() => inp.focus(), 20);
  };
  function closePalette() { $("#cmdPalette").classList.remove("open"); }
  WD.closePalette = closePalette;

  function onPaletteInput() {
    paletteQuery = $("#cmdSearch").value;
    paletteSel = 0;
    renderPalette();
    clearTimeout(searchTimer);
    const q = paletteQuery.trim();
    if (q.length < 2 || !state.user) { paletteResults = []; return; }
    searchTimer = setTimeout(async () => {
      const seq = ++searchSeq;
      const r = await api("/api/v1/search?q=" + encodeURIComponent(q));
      if (seq !== searchSeq) return;
      paletteResults = (r.ok && r.data && r.data.results) || [];
      renderPalette();
    }, 220);
  }

  /* ---------------- Init ---------------- */
  function bindShell() {
    const wsSel = $("#wsSelect");
    if (wsSel) wsSel.addEventListener("change", (e) => { WD.savePrefs({ ws: e.target.value }); renderSidebar(); });
    const nav = $("#sideNav");
    const handleNav = (e) => {
      const pin = e.target.closest("[data-pin]");
      if (pin) {
        e.stopPropagation();
        const v = pin.dataset.pin;
        const pinned = state.prefs.pinned || [];
        const next = pinned.includes(v) ? pinned.filter((x) => x !== v) : [...pinned, v].slice(0, 12);
        WD.savePrefs({ pinned: next });
        renderSidebar();
        return;
      }
      const item = e.target.closest("[data-view]");
      if (item) WD.navigate(item.dataset.view);
    };
    nav.addEventListener("click", handleNav);
    nav.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("[data-view]") && !e.target.closest("[data-pin]")) { e.preventDefault(); WD.navigate(e.target.closest("[data-view]").dataset.view); } });

    const collapse = $("#collapseBtn");
    if (collapse) collapse.addEventListener("click", () => { WD.savePrefs({ sidebar: state.prefs.sidebar === "collapsed" ? "expanded" : "collapsed" }); renderSidebar(); });
    const menuBtn = $("#menuBtn");
    if (menuBtn) menuBtn.addEventListener("click", () => $("#app").classList.toggle("drawer-open"));
    const scrim = $("#sidebarScrim");
    if (scrim) scrim.addEventListener("click", () => $("#app").classList.remove("drawer-open"));

    $("#searchTrigger").addEventListener("click", () => WD.openPalette());
    $("#mobileCmd").addEventListener("click", () => WD.openPalette());
    $("#askAiBtn").addEventListener("click", () => WD.navigate("assistant"));
    $("#cmdSearch").addEventListener("input", onPaletteInput);
    $("#cmdSearch").addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); paletteSel = Math.min(paletteFlat.length - 1, paletteSel + 1); renderPalette(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); paletteSel = Math.max(0, paletteSel - 1); renderPalette(); }
      else if (e.key === "Enter") { e.preventDefault(); runPaletteItem(paletteSel); }
      else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
    });
    $("#cmdPalette").addEventListener("click", (e) => { if (e.target.id === "cmdPalette") closePalette(); });

    const notifBtn = $("#notifBtn");
    const notifPanel = $("#notifPanel");
    if (notifBtn) notifBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const opening = notifPanel.classList.contains("hidden");
      notifPanel.classList.toggle("hidden", !opening);
      if (opening) { paintNotifPanel(); if (state.user) WD.refreshNotifications(); }
    });
    if (notifPanel) notifPanel.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => { if (notifPanel) notifPanel.classList.add("hidden"); });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); WD.openPalette(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        if (WD.saveActiveFile && document.activeElement && document.activeElement.id === "editor") { e.preventDefault(); WD.saveActiveFile(); }
        return;
      }
      if (e.key === "Escape") {
        closePalette();
        if (notifPanel) notifPanel.classList.add("hidden");
        const app = $("#app"); if (app) app.classList.remove("drawer-open");
      }
    });
  }

  async function init() {
    const q = new URLSearchParams(location.search);
    const oauth = q.get("oauth");
    if (oauth) {
      const reason = q.get("reason");
      if (oauth === "config_required") toast("Google sign-in needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Sites → Secrets.", "info");
      else if (oauth === "error") toast("Google sign-in failed: " + (reason || "unknown error").replace(/_/g, " "), "err");
      history.replaceState(null, "", location.pathname + (location.hash || "#/assistant"));
    }
    bindShell();
    WD.applyPrefs();
    await WD.loadSession();
    await WD.loadPrefs();
    WD.updateAuthUI();
    if (!location.hash) history.replaceState(null, "", location.pathname + "#/assistant");
    await applyRoute(true);
    connectLive();
    if (state.user) WD.refreshNotifications();
    setInterval(() => {
      if (state.user) WD.refreshNotifications();
      WD.checkHealth();
    }, 60000);
  }
  init();
})();
