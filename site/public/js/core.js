// Wire Desk 3.0 — core utilities, design tokens application, state and API.
(() => {
  "use strict";
  const WD = (window.WD = window.WD || {});
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const escCode = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const fmt = (v) => { try { return JSON.stringify(v, null, 2); } catch { return String(v); } };
  const time = (s) => { if (!s) return "—"; const d = new Date(s); return isNaN(d) ? s : d.toLocaleString(); };
  const ago = (s) => {
    if (!s) return "—";
    const t = Date.parse(s);
    if (isNaN(t)) return s;
    const sec = Math.max(1, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return sec + "s ago";
    if (sec < 3600) return Math.floor(sec / 60) + "m ago";
    if (sec < 86400) return Math.floor(sec / 3600) + "h ago";
    return Math.floor(sec / 86400) + "d ago";
  };
  const ICONS = {
    sparkles: '<path d="M12 3l1.8 4.7L18.5 9l-4.7 1.8L12 15.5l-1.8-4.7L5.5 9l4.7-1.3L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    activity: '<path d="M3 12h4l2.5-7 5 14L17 12h4"/>',
    bot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 8V4M9 13h.01M15 13h.01M9 16.5h6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0113 0"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.5a5.5 5.5 0 013.5 5.5"/>',
    brain: '<path d="M9.5 4a3 3 0 00-3 3 3 3 0 00-1 5.8A3 3 0 008 18a3 3 0 005.5 1.5V5A3 3 0 009.5 4z"/><path d="M14.5 4a3 3 0 013 3 3 3 0 011 5.8A3 3 0 0116 18"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l5-5"/>',
    code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>',
    support: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M5.5 5.5l3.7 3.7M18.5 5.5l-3.7 3.7M5.5 18.5l3.7-3.7M18.5 18.5l-3.7-3.7"/>',
    folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
    github: '<path d="M9 19c-4 1.5-4-2-6-2.5M15 21v-3.5a3 3 0 00-.9-2.4c3-.3 5.9-1.5 5.9-6.4a4.7 4.7 0 00-1.3-3.3 4.4 4.4 0 00-.1-3.2s-1.2-.4-3.7 1.4a12.3 12.3 0 00-6 0C6.4 1.8 5.2 2.2 5.2 2.2a4.4 4.4 0 00-.1 3.2A4.7 4.7 0 003.8 8.7c0 4.9 2.9 6.1 5.9 6.4a3 3 0 00-.9 2.3V21"/>',
    terminal: '<path d="M4 17l6-5-6-5M12 19h8"/>',
    wrench: '<path d="M14.5 6.5a4 4 0 105.5 4L14 16.5 11 19l-3-3 2.5-3L17 6.5z"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M20 12a8 8 0 01-.1 1.3l2 1.6-2 3.4-2.4-1a8 8 0 01-2.2 1.3L15 21H9l-.3-2.4a8 8 0 01-2.2-1.3l-2.4 1-2-3.4 2-1.6A8 8 0 014 12a8 8 0 01.1-1.3l-2-1.6 2-3.4 2.4 1a8 8 0 012.2-1.3L9 3h6l.3 2.4a8 8 0 012.2 1.3l2.4-1 2 3.4-2 1.6A8 8 0 0120 12z"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 01-12 0V8zM12 17v5"/>',
    heart: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    bell: '<path d="M6 9a6 6 0 1112 0c0 5 2 6 2 6H4s2-1 2-6z"/><path d="M10 20a2 2 0 004 0"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
    refresh: '<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>',
    send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    paperclip: '<path d="M21 12l-8.5 8.5a5 5 0 01-7-7L14 5a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7"/>',
    download: '<path d="M12 3v12M7 11l5 5 5-5M4 21h16"/>',
    play: '<path d="M6 4l14 8-14 8V4z"/>',
    pause: '<path d="M7 4v16M17 4v16"/>',
    check: '<path d="M4 12l5 5L20 6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.4 6.4 20.3l1.1-6.2L3 9.7l6.2-.9L12 3z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    logout: '<path d="M10 4H5a2 2 0 00-2 2v12a2 2 0 002 2h5M15 16l5-4-5-4M20 12H9"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    alert: '<path d="M12 3l10 18H2L12 3zM12 9v5M12 17.5h.01"/>',
    file: '<path d="M6 3h8l5 5v13H6V3z"/><path d="M14 3v5h5"/>',
    save: '<path d="M5 3h11l4 4v14H5V3z"/><path d="M8 3v6h8M8 21v-8h8v8"/>',
    rocket: '<path d="M5 15c-1 2-1 5-1 5s3 0 5-1M14 4c3-1 6 0 6 0s1 3 0 6c-2 5-7 8-7 8l-4-4s3-5 5-10z"/><circle cx="15" cy="9" r="1.5"/>',
    message: '<path d="M4 5h16v11H9l-5 4V5z"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    google: '<path d="M21 12.2c0-.7-.1-1.4-.2-2H12v3.9h5a4.4 4.4 0 01-1.9 2.9v2.4h3.1c1.8-1.7 2.8-4.1 2.8-7.2z" fill="#4285F4" stroke="none"/><path d="M12 21c2.6 0 4.8-.9 6.3-2.6l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.4-3.9H3.4v2.5A9.6 9.6 0 0012 21z" fill="#34A853" stroke="none"/><path d="M6.6 13c-.2-.6-.3-1.2-.3-2s.1-1.4.3-2V6.5H3.4a9.6 9.6 0 000 9z" fill="#FBBC05" stroke="none"/><path d="M12 5.4c1.4 0 2.7.5 3.7 1.4l2.8-2.8A9.6 9.6 0 003.4 6.5L6.6 9c.8-2.2 2.9-3.6 5.4-3.6z" fill="#EA4335" stroke="none"/>',
  };
  const icon = (name, size = 17) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  const LAYERS = [
    { id: "command", name: "Command Centre", icon: "grid", pages: ["dashboard", "activity", "analytics", "usage"] },
    { id: "ai", name: "AI Intelligence", icon: "sparkles", pages: ["assistant", "tasks", "hermes", "agents", "learning", "pipelines", "loop", "brain", "council", "private"] },
    { id: "tools", name: "Specialized Tools", icon: "wrench", pages: ["artex", "kali", "scans", "code", "media", "support", "research", "marketplace"] },
    { id: "studio", name: "Development Studio", icon: "terminal", pages: ["projects", "github", "terminal"] },
    { id: "admin", name: "Administration", icon: "settings", pages: ["tools", "models", "health", "integrations", "settings", "organizations", "billing", "owner", "finance", "crew", "scans", "apps", "connections", "templates", "docs", "pricing", "onboarding", "reports", "webhooks", "browse"] },
  ];
  const PAGES = {
    dashboard: { title: "Dashboard", icon: "grid", layer: "command", desc: "Global command centre for your AI workspace." },
    activity: { title: "Activity", icon: "activity", layer: "command", desc: "Everything that happened in your account." },
    analytics: { title: "Analytics", icon: "activity", layer: "command", desc: "Usage, cost and productivity metrics." },
    usage: { title: "Usage", icon: "activity", layer: "command", desc: "Messages and tokens used today." },
    loop: { title: "WIRE Loop", icon: "sparkles", layer: "ai", desc: "Your daily morning brief." },
    brain: { title: "WIRE Brain", icon: "brain", layer: "ai", desc: "Company memory the AI uses." },
    council: { title: "WIRE Council", icon: "users", layer: "ai", desc: "Multi-reviewer verdict." },
    private: { title: "WIRE Private", icon: "key", layer: "ai", desc: "Your own AI API key." },
    assistant: { title: "AI Assistant", icon: "sparkles", layer: "ai", desc: "Talk or act. Policy, memory, tools, model and learning layers work together." },
    tasks: { title: "Tasks", icon: "list-checks", layer: "ai", desc: "Give a task. A team of agents plans and works step by step, then reports back." },
    hermes: { title: "Hermes", icon: "bot", layer: "ai", desc: "Task orchestrator: plan, decompose, run tools and verify results." },
    agents: { title: "Agents", icon: "users", layer: "ai", desc: "Create, configure and run autonomous agents with scoped permissions." },
    pipelines: { title: "Pipelines", icon: "layers", layer: "ai", desc: "Multi-agent pipelines: plan, research, code, test, review." },
    learning: { title: "Learning", icon: "brain", layer: "ai", desc: "Lessons, memory and feedback that make the AI better over time." },
    artex: { title: "Artex", icon: "layers", layer: "tools", desc: "Skill catalog and task queue for authorized security work." },
    kali: { title: "Kali", icon: "shield", layer: "tools", desc: "Authorized security tools with scope checks." },
    scans: { title: "Scans", icon: "radar", layer: "tools", desc: "Scan profiles, findings, evidence and reports." },
    code: { title: "Code Review", icon: "code", layer: "tools", desc: "Static review for bugs, secrets, injection and missing tests." },
    research: { title: "Research", icon: "search", layer: "tools", desc: "Research a question with real sources." },
    media: { title: "Media Studio", icon: "image", layer: "tools", desc: "Image and video job workspace." },
    support: { title: "Support Centre", icon: "support", layer: "tools", desc: "Help, tickets, replies and diagnostics." },
    marketplace: { title: "Marketplace", icon: "star", layer: "tools", desc: "Agent templates, skill packs and workflows." },
    projects: { title: "Projects", icon: "folder", layer: "studio", desc: "Cloud projects with a file explorer, editor, checks and AI help." },
    github: { title: "GitHub", icon: "github", layer: "studio", desc: "Repositories, branches, commits, issues and pull requests." },
    terminal: { title: "Cloud Terminal", icon: "terminal", layer: "studio", desc: "Isolated command execution environment." },
    tools: { title: "Tool Registry", icon: "wrench", layer: "admin", desc: "Every registered tool, its handler, permissions and real health." },
    models: { title: "Models & Providers", icon: "cpu", layer: "admin", desc: "Provider registry, model catalog, fallback and setup." },
    health: { title: "System Health", icon: "heart", layer: "admin", desc: "Real checks for database, AI, realtime and integrations." },
    system: { title: "System check", icon: "heart", layer: "admin", desc: "Honest pass/warn/fail for every subsystem." },
    integrations: { title: "Integrations", icon: "plug", layer: "admin", desc: "OAuth, accounts, API keys, database and monitoring." },
    settings: { title: "Settings", icon: "settings", layer: "admin", desc: "Appearance, profile, sessions and data." },
    account: { title: "Account", icon: "key", layer: "admin", desc: "Profile, API keys, 2FA, sessions and notifications." },
    organizations: { title: "Organizations", icon: "users", layer: "admin", desc: "Manage organizations, members and roles." },
    billing: { title: "Billing", icon: "sliders", layer: "admin", desc: "Plans, subscriptions, usage and invoices." },
    owner: { title: "Owner", icon: "key", layer: "admin", desc: "Provider keys and platform configuration (owner only)." },
    finance: { title: "Finance", icon: "sliders", layer: "admin", desc: "Treasury, payments and withdrawals (owner only)." },
    crew: { title: "Engineering Crew", icon: "users", layer: "admin", desc: "Daily engineering agents: audit, fix, deploy (owner only)." },
    scans: { title: "Security scans", icon: "shield", layer: "admin", desc: "Run security audits on URLs or code." },
    apps: { title: "App directory", icon: "grid", layer: "admin", desc: "Browse and connect 1000+ apps and services." },
    connections: { title: "My connections", icon: "plug", layer: "admin", desc: "Manage your connected apps." },
    templates: { title: "Templates", icon: "layout", layer: "admin", desc: "Ready-to-use templates for common jobs." },
    onboarding: { title: "Get started", icon: "sparkles", layer: "admin", desc: "Guided start for new users." },
    docs: { title: "Docs", icon: "book", layer: "admin", desc: "Getting started and reference." },
    api: { title: "API reference", icon: "code", layer: "admin", desc: "Every endpoint, grouped by area." },
    pricing: { title: "Pricing", icon: "tag", layer: "admin", desc: "Plans and pricing." },
    reports: { title: "Reports", icon: "file-text", layer: "admin", desc: "All generated scan reports." },
    webhooks: { title: "Webhooks", icon: "plug", layer: "admin", desc: "Webhook subscriptions and delivery log." },
    browse: { title: "Browse", icon: "external", layer: "admin", desc: "Test the AI browser tool: open, read, click, screenshot." },
    invite: { title: "Invite", icon: "users", layer: "admin", desc: "Accept or decline an organization invite." },
  };
  const LAYER_MAP = Object.fromEntries(LAYERS.map((l) => [l.id, l]));
  const viewKeys = Object.keys(PAGES);
  const THEMES = [
    { id: "aether-dark", name: "Aether Dark", sub: "Default · deep navy", prev: ["#0D1118", "#121722", "#FFFFFF"] },
    { id: "aether-light", name: "Aether Light", sub: "Bright · soft gray", prev: ["#ECEFF6", "#FFFFFF", "#5457E5"] },
    { id: "midnight", name: "Midnight", sub: "Violet · deep space", prev: ["#0B0820", "#120D2C", "#FFFFFF"] },
    { id: "graphite", name: "Graphite", sub: "Neutral · mono", prev: ["#131314", "#18181A", "#E5E5EA"] },
    { id: "high-contrast", name: "High Contrast", sub: "Maximum legibility", prev: ["#000000", "#0B0B0B", "#FFE14D"] },
    { id: "custom", name: "Custom", sub: "Your accent + dark base", prev: ["#0D1118", "#121722", "#FFFFFF"] },
  ];

  const DEFAULT_PREFS = { theme: "aether-dark", accent: "#FFFFFF", density: "comfortable", font: "md", animation: true, sidebar: "expanded", layout: "comfortable", ws: "all", pinned: ["assistant"], recent: [], model: "" };
  let localPrefs = {};
  try { localPrefs = JSON.parse(localStorage.getItem("wd_prefs") || "{}"); } catch { localPrefs = {}; }

  const state = {
    user: null,
    googleConfigured: false,
    view: "assistant",
    param: "",
    prefs: Object.assign({}, DEFAULT_PREFS, localPrefs),
    rt: null, rtStatus: "offline", onlineMembers: [], opsEvents: [],
    notifications: [], unread: 0,
    oauthNotice: "",
    handlers: {},
    usage: null,
  };
  WD.API = location.origin;
  WD.state = state;
  WD.$ = $; WD.$$ = $$; WD.esc = esc; WD.escCode = escCode; WD.fmt = fmt; WD.time = time; WD.ago = ago;
  WD.icon = icon; WD.ICONS = ICONS; WD.LAYERS = LAYERS; WD.PAGES = PAGES; WD.LAYER_MAP = LAYER_MAP; WD.THEMES = THEMES; WD.viewKeys = viewKeys;
  WD.renderers = {};

  /* ---------------- Toast ---------------- */
  WD.toast = function (msg, kind = "") {
    const box = $("#toasts");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast " + kind;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 4600);
  };

  /* ---------------- Preferences ---------------- */
  function mapServerPrefs(p) {
    if (!p) return {};
    return { theme: p.theme, accent: p.accent, density: p.density, font: p.font_size, animation: p.animation !== false, sidebar: p.sidebar, layout: p.layout, pinned: Array.isArray(p.pinned) ? p.pinned : [], recent: Array.isArray(p.recent) ? p.recent : [] };
  }
  WD.applyPrefs = function () {
    const p = state.prefs;
    const root = document.documentElement;
    root.setAttribute("data-theme", THEMES.some((t) => t.id === p.theme) ? p.theme : "aether-dark");
    root.setAttribute("data-density", p.density || "comfortable");
    root.setAttribute("data-font", p.font || "md");
    root.setAttribute("data-anim", p.animation === false ? "off" : "on");
    root.setAttribute("data-layout", p.layout || "comfortable");
    let accent = /^#[0-9a-fA-F]{6}$/.test(p.accent || "") ? p.accent : "#FFFFFF";
    if (accent.toLowerCase() === "#8b8cff" || accent.toLowerCase() === "#55c8f2" || accent.toLowerCase() === "#a78bfa") accent = "#FFFFFF";
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--ring", accent + "73");
    const app = $("#app");
    if (app) app.classList.toggle("collapsed", p.sidebar === "collapsed");
  };
  let prefsTimer;
  WD.savePrefs = function (partial, opts = {}) {
    Object.assign(state.prefs, partial);
    try { localStorage.setItem("wd_prefs", JSON.stringify(state.prefs)); } catch { /* ignore */ }
    WD.applyPrefs();
    if (opts.server === false || !state.user) return;
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(async () => {
      const p = state.prefs;
      await WD.api("/api/v1/preferences", { method: "PUT", body: { theme: p.theme, accent: p.accent, density: p.density, font_size: p.font, animation: p.animation !== false, sidebar: p.sidebar, layout: p.layout, pinned: p.pinned, recent: p.recent } });
    }, 350);
  };
  WD.loadPrefs = async function () {
    if (!state.user) { WD.applyPrefs(); return; }
    const r = await WD.api("/api/v1/preferences");
    if (r.ok && r.data && r.data.preferences) {
      Object.assign(state.prefs, mapServerPrefs(r.data.preferences));
      try { localStorage.setItem("wd_prefs", JSON.stringify(state.prefs)); } catch { /* ignore */ }
    } else {
      // First sign-in on this device: push local look to the account.
      WD.savePrefs({});
    }
    WD.applyPrefs();
  };

  /* ---------------- API + session ---------------- */
  WD.api = async function (path, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    let res;
    try {
      res = await fetch(WD.API + path, Object.assign({}, opts, { credentials: "same-origin", headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }));
    } catch (e) {
      return { ok: false, status: 0, error: { message: "Network error: " + e.message } };
    }
    const ct = res.headers.get("content-type") || "";
    let body = null;
    if (ct.includes("application/json")) { try { body = await res.json(); } catch { body = null; } }
    if (res.status === 401 && state.user) WD.onSignedOut();
    if (body && body.ok === true) return { ok: true, status: res.status, data: body.data };
    if (body && body.user !== undefined) return { ok: res.ok, status: res.status, data: body };
    const msg = (body && body.error && body.error.message) || ("HTTP " + res.status);
    return { ok: false, status: res.status, error: { message: msg, code: body && body.error && body.error.code, details: body && body.error && body.error.details } };
  };
  WD.onSignedOut = function () {
    state.user = null;
    if (state.rt) { try { state.rt.close(); } catch { /* ignore */ } state.rt = null; }
    state.rtStatus = "offline"; state.onlineMembers = [];
    if (WD.updateAuthUI) WD.updateAuthUI();
    if (WD.render) WD.render();
  };
  WD.loadSession = async function () {
    try {
      const res = await fetch(WD.API + "/api/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (res.ok) {
        const body = await res.json();
        state.user = body && body.user ? body.user : null;
        state.googleConfigured = Boolean(body && body.google_configured);
        state.isGuest = !state.user;
        WD.refreshUsage();
      } else { state.user = null; state.isGuest = true; WD.refreshUsage(); }
    } catch { state.user = null; state.isGuest = true; }
  };
  WD.refreshUsage = async function () {
    try {
      const r = await WD.api("/api/v1/usage/limits");
      if (r.ok && r.data) state.usage = r.data;
    } catch { /* ignore */ }
  };
  WD.usageBadge = function () {
    const u = state.usage;
    if (!u) return "";
    const m = u.messages || {}; const p = u.projects || {};
    return `<span class="badge" title="Plan: ${esc(u.plan||'')}">Msgs ${esc(m.remaining ?? m.used ?? 0)}/${esc(m.limit ?? 0)} · Proj ${esc(p.remaining ?? p.used ?? 0)}/${esc(p.limit ?? 0)}</span>`;
  };
  WD.signInPanel = function (desc) {
    const ret = encodeURIComponent("/");
    return `<div class="panel signin-card">
             <img class="brand-mark" src="/img/logo-mono-w.jpg" alt="W">
      <h2>Sign in to continue</h2>
      <p>${esc(desc || "Use your Freebuff account or a Google account. Each account gets private workspaces, chats, agents and projects. No password is stored in this page.")}</p>
      <a class="btn" href="/auth/freebuff/signin?returnTo=${ret}">Sign in with Freebuff</a>
      <a class="btn ghost" href="/auth/google/start?returnTo=${ret}">${icon("google", 16)} Continue with Google</a>
      <a class="btn ghost" href="/auth/github/start?returnTo=${ret}">${icon("github", 16)} Continue with GitHub</a>
      <button class="btn ghost" type="button" id="guestLoginBtn">Continue as guest</button>
      <p class="dim" style="margin-top:8px;font-size:12px">Guest: 20 messages and 4 projects. Clearing cookies does not reset the limit.</p>
      ${state.googleConfigured ? "" : `<p class="dim" style="margin-top:10px;font-size:12px">Google sign-in needs server keys. <a href="/auth/google/setup" target="_blank" rel="noopener">Open the setup guide</a>.</p>`}
      <div class="divider" style="margin:14px 0"></div>
      <details style="text-align:left">
        <summary style="cursor:pointer;font-size:12px;color:var(--muted)">Sign in with password</summary>
        <div class="stack" id="ownerPwForm" style="margin-top:8px">
          <label class="field">Email <input id="ownerEmail" type="email" required value="" autocomplete="username"></label>
          <label class="field">Password <input id="ownerPassword" type="password" required minlength="8" autocomplete="current-password"></label>
          <div class="row"><button class="btn" type="button" id="ownerLoginBtn">Sign in</button></div>
          <p class="hint" id="ownerPwMsg"></p>
        </div>
      </details>
    </div>`;
  };
  WD.needAuth = function (desc) {
    if (state.user) return true;
    const c = $("#content");
    if (c) c.innerHTML = WD.signInPanel(desc);
    return false;
  };
  WD.authBanner = function () {
    const u = state.user;
    if (!u) return "";
    const name = esc(u.name || u.email || "Member");
    return "";
  };
  WD.badge = function (status) {
    const s = String(status || "").toLowerCase();
    const cls = ["completed", "ok", "online", "active", "done", "resolved", "open", "success"].includes(s) ? "ok" : ["failed", "offline", "blocked", "closed", "error", "cancelled", "stopped"].includes(s) ? "bad" : ["configuration_required", "paused", "queued", "warn", "warning", "simulated", "placeholder", "catalog", "degraded"].includes(s) ? "warn" : "info";
    const label = s === "configuration_required" ? "configuration required" : (status || "—");
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  };

  /* ---------------- Markdown + code ---------------- */
  const KW = "const|let|var|function|return|if|else|for|while|class|import|export|from|async|await|new|try|catch|finally|throw|typeof|instanceof|switch|case|break|continue|default|interface|type|enum|extends|implements|public|private|static|fn|pub|struct|impl|use|mut|match|package|func|go|defer|chan|def|elif|pass|None|True|False|self|lambda|with|as|in|of|not|and|or|int|string|bool|void|null|undefined|true|false";
  WD.highlight = function (escaped) {
    try {
      const re = new RegExp("(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/|#[^\\n]*)|(&quot;(?:[^&]|&(?!quot;))*?&quot;|'(?:[^'\\\\]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`)|\\b(" + KW + ")\\b|\\b(\\d+(?:\\.\\d+)?)\\b", "g");
      return String(escaped).replace(re, (m, com, str, k, num) => com ? `<span class="tok-com">${com}</span>` : str ? `<span class="tok-str">${str}</span>` : k ? `<span class="tok-kw">${k}</span>` : `<span class="tok-num">${num}</span>`);
    } catch { return escaped; }
  };
  WD.md = function (raw) {
    const blocks = [];
    let s = String(raw ?? "");
    s = s.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const clean = code.replace(/\n$/, "");
      blocks.push(`<div class="codeblock">${lang ? `<span class="lang">${esc(lang)}</span>` : ""}<button class="copy-code" type="button" data-copy-code>Copy</button><pre class="code"><code>${WD.highlight(escCode(clean))}</code></pre></div>`);
      return "\u0000" + (blocks.length - 1) + "\u0000";
    });
    s = esc(s);
    s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    // tables
    s = s.replace(/(^|\n)((?:\|[^\n]*\|\n){2,})/g, (_, pre, table) => {
      const rows = table.trim().split("\n").map((r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      if (rows.length < 2) return pre + table;
      const head = rows[0];
      const body = rows.slice(2);
      const th = head.map((c) => `<th>${c}</th>`).join("");
      const trs = body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
      return pre + `<table class="md-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|\n)#{1,3}\s+([^\n]+)/g, "$1<h4>$2</h4>");
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/(^|\n)[-*]\s+([^\n]+)/g, "$1• $2");
    s = s.replace(/\n/g, "<br>");
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)] || "");
    return s;
  };
  WD.copyText = async function (txt) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(txt); return true; }
    } catch { /* fall through */ }
    try {
      const ta = document.createElement("textarea");
      ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch { return false; }
  };
  WD.pageHead = function (view, actions = "") {
    const p = PAGES[view] || { title: view, desc: "" };
    return `<div class="view-head"><div><div class="eyebrow">${esc((LAYER_MAP[p.layer] || {}).name || "Wire Desk")}</div><h2>${esc(p.title)}</h2><p>${esc(p.desc || "")}</p></div>${actions ? `<div class="row">${actions}</div>` : ""}</div>`;
  };
  WD.loading = function (label = "Loading…") {
    const c = $("#content");
    if (c) c.innerHTML = `<div class="panel"><div class="row"><span class="spinner"></span><span class="muted">${esc(label)}</span></div></div>`;
  };
  WD.ownerLogin = async function (totpCode) {
    const email = (document.getElementById("ownerEmail") || {}).value || "";
    const password = (document.getElementById("ownerPassword") || {}).value || "";
    const msg = document.getElementById("ownerPwMsg");
    const body = { email, password };
    if (totpCode) body.totp_code = totpCode;
    const r = await WD.api("/api/v1/owner/password-login", { method: "POST", body });
    if (msg) {
      if (r.data && r.data.totp_required) {
        const code = window.prompt("Enter your 6-digit authenticator code (or a recovery code):");
        if (code) { WD.ownerLogin(code.trim()); }
        return;
      }
      if (!r.ok) { msg.textContent = (r.error && r.error.message) || "Login failed"; msg.style.color = "var(--error)"; return; }
      msg.textContent = "Signed in. Reloading…"; msg.style.color = "var(--success)";
    }
    try { await WD.loadSession(); } catch { /* ignore */ }
    setTimeout(() => { if (WD.navigate) WD.navigate("owner"); else location.reload(); }, 400);
  };
  WD.guestLogin = async function () {
    const r = await WD.api("/api/v1/auth/guest", { method: "POST", body: {} });
    if (!r.ok) { if (WD.toast) WD.toast((r.error && r.error.message) || "Guest login failed", "err"); return; }
    try { await WD.loadSession(); } catch { /* ignore */ }
    location.reload();
  };
  document.addEventListener("click", (e) => {
    if (e.target && e.target.id === "ownerLoginBtn") WD.ownerLogin();
    if (e.target && e.target.id === "guestLoginBtn") WD.guestLogin();
  });
// Global error boundary: never leave a blank page on an uncaught error.
window.addEventListener("error", (e) => { try { if (window.WD && WD.toast) WD.toast("Something went wrong: " + (e.message || "unknown error"), "err"); } catch {} });
window.addEventListener("unhandledrejection", (e) => { try { if (window.WD && WD.toast) WD.toast("Request failed: " + (e.reason && e.reason.message ? e.reason.message : "unknown"), "err"); } catch {} });
})();
