// Wire Desk — lightweight dashboard client (specs #216-218).
// Framework-free vanilla JS, works on mobile and desktop.

(function () {
  const BASE = window.location.origin;
  let token = null;
  let isSignup = false;
  let currentChatId = null;

  const els = {
    login: document.getElementById("btnLogin"),
    signup: document.getElementById("btnSignup"),
    grade: document.getElementById("btnGrade"),
    docs: document.getElementById("btnDocs"),
    chat: document.getElementById("btnChat"),
    dashboard: document.getElementById("dashboard"),
    grader: document.getElementById("grader"),
    auth: document.getElementById("auth"),
    hacking: document.getElementById("hacking"),
    chatSection: document.getElementById("chat"),
    authForm: document.getElementById("authForm"),
    authTitle: document.getElementById("authTitle"),
    authSubmit: document.getElementById("authSubmit"),
    authToggle: document.getElementById("authToggle"),
    userInfo: document.getElementById("userInfo"),
    agentRunsList: document.getElementById("agentRunsList"),
    findingsList: document.getElementById("findingsList"),
    usageInfo: document.getElementById("usageInfo"),
    graderTarget: document.getElementById("graderTarget"),
    btnRunGrade: document.getElementById("btnRunGrade"),
    graderResult: document.getElementById("graderResult"),
    btnNewRun: document.getElementById("btnNewRun"),
    btnNewScan: document.getElementById("btnNewScan"),
    btnPlans: document.getElementById("btnPlans"),
    // Hacking section
    btnSyncKali: document.getElementById("btnSyncKali"),
    btnRefreshTools: document.getElementById("btnRefreshTools"),
    kaliToolsGrid: document.getElementById("kaliToolsGrid"),
    scanTarget: document.getElementById("scanTarget"),
    scanType: document.getElementById("scanType"),
    scanWorkspace: document.getElementById("scanWorkspace"),
    scanTenant: document.getElementById("scanTenant"),
    btnRunScan: document.getElementById("btnRunScan"),
    scanResult: document.getElementById("scanResult"),
    // Chat section
    btnCloseChat: document.getElementById("btnCloseChat"),
    chatMessages: document.getElementById("chatMessages"),
    chatForm: document.getElementById("chatForm"),
    chatInput: document.getElementById("chatInput"),
    chatSidebarList: document.getElementById("chatSidebarList"),
    // OAuth buttons
    btnOAuthGithub: document.getElementById("btnOAuthGithub"),
    btnOAuthGoogle: document.getElementById("btnOAuthGoogle"),
  };

  function show(section) {
    [els.dashboard, els.grader, els.auth, els.hacking, els.chatSection].forEach((s) => (s.style.display = "none"));
    section.style.display = "block";
  }

  async function api(method, path, body) {
    const headers = { "Content-Type": "application/json", "X-Request-Id": crypto.randomUUID() };
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let json = null;
    try { json = await res.json(); } catch (_) {}
    if (!res.ok) throw new Error((json && json.error && json.error.message) || "HTTP " + res.status);
    return json;
  }

  async function loadDashboard() {
    try {
      token = localStorage.getItem("wd_token") || null;
      if (!token) { show(els.auth); return; }
      const profile = await api("GET", "/api/v1/auth/me");
      els.userInfo.textContent = (profile.data && profile.data.email) || "user";
      const runs = await api("GET", "/api/v1/agents/runs");
      els.agentRunsList.textContent = JSON.stringify(runs.data || [], null, 2) || "no runs";
      const findings = await api("GET", "/api/v1/scans/:id/findings".replace(":id", ""));
      els.findingsList.textContent = JSON.stringify(findings.data || [], null, 2) || "no findings";
      const usage = await api("GET", "/api/v1/billing/usage");
      els.usageInfo.textContent = JSON.stringify(usage.data || {}, null, 2) || "no usage";
      show(els.dashboard);
    } catch (e) {
      show(els.auth);
    }
  }

  /* ---------- Auth ---------- */
  els.login.onclick = () => { isSignup = false; els.authTitle.textContent = "Sign in"; els.authToggle.textContent = "Need an account? Sign up"; show(els.auth); };
  els.signup.onclick = () => { isSignup = true; els.authTitle.textContent = "Create account"; els.authToggle.textContent = "Already have an account? Sign in"; show(els.auth); };
  els.authToggle.onclick = () => { isSignup = !isSignup; els.authTitle.textContent = isSignup ? "Create account" : "Sign in"; els.authToggle.textContent = isSignup ? "Already have an account? Sign in" : "Need an account? Sign up"; };

  els.authForm.onsubmit = async (e) => {
    e.preventDefault();
    const email = document.getElementById("authEmail").value;
    const password = document.getElementById("authPassword").value;
    const tenant = document.getElementById("authTenant").value;
    try {
      if (isSignup) {
        await api("POST", "/api/v1/auth/register", { email, password, tenant_name: tenant || email, tenant_slug: tenant });
      }
      const res = await api("POST", "/api/v1/auth/login", { email, password });
      token = res.data && res.data.token;
      if (token) { localStorage.setItem("wd_token", token); loadDashboard(); }
      else { alert("login returned no token"); }
    } catch (err) { alert(err.message); }
  };

  /* ---------- OAuth ---------- */
  els.btnOAuthGithub.onclick = (e) => {
    e.preventDefault();
    window.location.href = BASE + "/api/v1/auth/oauth/start/github?redirect_after=" + encodeURIComponent(window.location.pathname);
  };

  els.btnOAuthGoogle.onclick = (e) => {
    e.preventDefault();
    window.location.href = BASE + "/api/v1/auth/oauth/start/google?redirect_after=" + encodeURIComponent(window.location.pathname);
  };

  /* ---------- Navigation ---------- */
  els.grade.onclick = () => show(els.grader);
  els.docs.onclick = () => alert("See API.md for the full endpoint reference.");
  els.chat.onclick = () => { currentChatId = null; renderChatSidebar(); show(els.chatSection); };
  els.btnCloseChat.onclick = () => show(els.dashboard);

  /* ---------- Security Grader ---------- */
  els.btnRunGrade.onclick = async () => {
    const target = els.graderTarget.value;
    if (!target) return alert("enter a target");
    try {
      const res = await api("POST", "/api/v1/public/security-grade", { target });
      els.graderResult.textContent = JSON.stringify(res.data || res, null, 2);
      els.graderResult.classList.remove("hidden");
    } catch (err) { alert(err.message); }
  };

  /* ---------- Agent / Scan ---------- */
  els.btnNewRun.onclick = () => {
    const goal = prompt("Enter agent goal:");
    if (!goal) return;
    fetch(BASE + "/api/v1/agents/runs", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-Request-Id": crypto.randomUUID() },
      body: JSON.stringify({ goal, workspace_id: "demo" }),
    }).then(r => r.json()).then(j => alert(JSON.stringify(j))).catch(e => alert(e));
  };

  els.btnNewScan.onclick = () => {
    const target = prompt("Enter scan target:");
    if (!target) return;
    fetch(BASE + "/api/v1/scans", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-Request-Id": crypto.randomUUID() },
      body: JSON.stringify({ target, workspace_id: "demo", scan_type: "passive_recon" }),
    }).then(r => r.json()).then(j => alert(JSON.stringify(j))).catch(e => alert(e));
  };

  els.btnPlans.onclick = () => {
    api("GET", "/api/v1/billing/plans").then(j => alert(JSON.stringify(j.data || j, null, 2))).catch(e => alert(e));
  };

  /* ---------- Kali / Hacking Section ---------- */
  async function loadKaliTools() {
    try {
      // Try Kali sync endpoint first
      const res = await api("POST", "/api/v1/kali/sync", { action: "sync" });
      const tools = res.data && res.data.tools ? res.data.tools : [];
      renderKaliTools(tools);
    } catch (e) {
      // Fallback: show built-in tool list
      const builtIn = [
        { name: "whois", category: "information_gathering", installed: false },
        { name: "dnsrecon", category: "information_gathering", installed: false },
        { name: "nmap", category: "vulnerability_analysis", installed: false },
        { name: "theharvester", category: "information_gathering", installed: false },
        { name: "recon-ng", category: "information_gathering", installed: false },
        { name: "metasploit", category: "exploitation_tools", installed: false },
        { name: "burpsuite", category: "web_application_analysis", installed: false },
        { name: "owasp-zap", category: "web_application_analysis", installed: false },
        { name: "sqlmap", category: "web_application_analysis", installed: false },
        { name: "hydra", category: "password_attacks", installed: false },
        { name: "john", category: "password_attacks", installed: false },
        { name: "hashcat", category: "password_attacks", installed: false },
        { name: "aircrack-ng", category: "wireless_attacks", installed: false },
        { name: "wireshark", category: "sniffing_spoofing", installed: false },
        { name: "tcpdump", category: "sniffing_spoofing", installed: false },
      ];
      renderKaliTools(builtIn);
    }
  }

  function renderKaliTools(tools) {
    els.kaliToolsGrid.innerHTML = "";
    tools.forEach(tool => {
      const card = document.createElement("div");
      card.className = "kali-tool-card " + (tool.installed ? "installed" : "");
      card.innerHTML = `
        <div class="kali-tool-name">${escapeHtml(tool.name)}</div>
        <div class="kali-tool-category">${escapeHtml(tool.category || "misc")}</div>
        <div class="kali-tool-status ${tool.installed ? "installed" : "not-installed"}">${tool.installed ? "INSTALLED" : "NOT INSTALLED"}</div>
        <button class="btn btn-sm kali-action-btn" onclick="runKaliTool('${escapeHtml(tool.name)}')">${tool.installed ? "Run" : "Install"}</button>
      `;
      els.kaliToolsGrid.appendChild(card);
    });
  }

  window.runKaliTool = async function(toolName) {
    try {
      const res = await api("POST", "/api/v1/kali/install", { tool: toolName });
      alert(toolName + " " + (res.data && res.data.status ? res.data.status : "processed"));
      loadKaliTools();
    } catch (e) {
      alert("Error: " + e.message);
    }
  };

  els.btnSyncKali.onclick = loadKaliTools;
  els.btnRefreshTools.onclick = loadKaliTools;

  els.btnRunScan.onclick = async () => {
    const target = els.scanTarget.value;
    const scanType = els.scanType.value;
    const workspaceId = els.scanWorkspace.value || "demo";
    const tenantId = els.scanTenant.value || "demo";
    if (!target) return alert("enter a target");
    try {
      const res = await api("POST", "/api/v1/scans", {
        target, workspace_id: workspaceId, tenant_id: tenantId, scan_type: scanType
      });
      els.scanResult.textContent = JSON.stringify(res.data || res, null, 2);
      els.scanResult.classList.remove("hidden");
    } catch (err) {
      els.scanResult.textContent = "Error: " + err.message;
      els.scanResult.classList.remove("hidden");
    }
  };

  /* ---------- AI Chat (ChatGPT-like) ---------- */
  function addChatMessage(role, text, time) {
    const div = document.createElement("div");
    div.className = "chat-message " + role;
    const timeStr = time || new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    div.innerHTML = `
      <div class="chat-avatar">${role === "user" ? "YOU" : "AI"}</div>
      <div>
        <div class="chat-bubble">${escapeHtml(text)}</div>
        <div class="chat-message-time">${timeStr}</div>
      </div>
    `;
    els.chatMessages.appendChild(div);
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  }

  function renderChatSidebar() {
    els.chatSidebarList.innerHTML = `
      <div class="chat-sidebar-item active" id="chatNewConv">New conversation</div>
    `;
  }

  async function sendChatMessage(text) {
    addChatMessage("user", text);
    els.chatInput.value = "";
    // Show typing indicator
    const typing = document.createElement("div");
    typing.className = "chat-message bot";
    typing.id = "chatTyping";
    typing.innerHTML = `
      <div class="chat-avatar">AI</div>
      <div><div class="chat-bubble" style="opacity:0.7;">Thinking...</div></div>
    `;
    els.chatMessages.appendChild(typing);
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;

    try {
      const res = await api("POST", "/api/v1/agents/runs", {
        goal: text,
        workspace_id: "demo",
        idempotency_key: crypto.randomUUID()
      });
      document.getElementById("chatTyping")?.remove();
      const reply = res.data && res.data.message ? res.data.message : JSON.stringify(res.data || res, null, 2);
      addChatMessage("bot", reply);
    } catch (err) {
      document.getElementById("chatTyping")?.remove();
      addChatMessage("bot", "Sorry, I couldn't process that. Error: " + err.message);
    }
  }

  els.chatForm.onsubmit = async (e) => {
    e.preventDefault();
    const text = els.chatInput.value.trim();
    if (!text) return;
    await sendChatMessage(text);
  };

  /* ---------- Helpers ---------- */
  function escapeHtml(text) {
    if (!text) return "";
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  /* ---------- OAuth Callback Handler ---------- */
  function handleOAuthCallback() {
    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get("token");
    const oauthError = urlParams.get("oauth_error");
    if (oauthError) {
      alert("OAuth error: " + decodeURIComponent(oauthError));
      // Clean URL
      window.history.replaceState({}, document.title, window.location.pathname);
      return true;
    }
    if (token) {
      localStorage.setItem("wd_token", token);
      // Clean URL
      window.history.replaceState({}, document.title, window.location.pathname);
      return true;
    }
    return false;
  }

  // Boot
  if (handleOAuthCallback() || localStorage.getItem("wd_token")) { token = localStorage.getItem("wd_token"); loadDashboard(); }
  else { show(els.auth); }
})();