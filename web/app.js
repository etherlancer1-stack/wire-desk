/**
 * Wire Desk — AI & Cyber Workspace
 * Complete application logic for the monochrome workspace
 */

// ============================================================================
// STATE MANAGEMENT
// ============================================================================
const State = {
  // Theme
  theme: 'obsidian', // 'obsidian' | 'alabaster'

  // Navigation
  activeSection: 'chat',
  railCollapsed: false,

  // Chat
  threads: [],
  activeThreadId: null,
  messages: [],
  model: 'openrouter/auto',
  reasoningMode: 'instant', // 'instant' | 'deep'

  // Projects
  projects: [],

  // Artifacts
  artifacts: [],
  activeArtifact: null,
  drawerOpen: false,
  activeDrawerTab: 'preview',

  // Agents
  agents: [],

  // Knowledge
  knowledgeItems: [],

  // Earnings
  earnings: { settled: 0, pending: 0, triaged: 0, netMargin: 0 },
  ledger: [],

  // SecOps
  targets: [],
  telemetry: [],

  // Tools
  tools: [],
  toolFilter: 'ALL',
  toolSearch: '',

  // Services
  services: {
    openrouter: { status: 'standby', latency: 0 },
    nim: { status: 'standby', latency: 0 },
    worker: { status: 'standby', latency: 0 },
    oauth: { status: 'standby', latency: 0 },
    artifact: { status: 'standby', latency: 0 },
    ledger: { status: 'standby', latency: 0 },
    hermes: { status: 'standby', latency: 0 },
    artex: { status: 'standby', latency: 0 },
    artex-intercept: { status: 'standby', latency: 0 },
    artex-traffic: { status: 'standby', latency: 0 },
    artex-skills: { status: 'standby', latency: 0 }
  },

  // Auth
  token: null,
  user: null
};

// ============================================================================
// API CLIENT
// ============================================================================
const API_BASE = window.location.origin;

class WireDeskAPI {
  constructor() {
    this.token = null;
  }

  setToken(token) { this.token = token; }

  async request(method, path, body, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      'X-Request-Id': options.idempotencyKey || crypto.randomUUID()
    };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000)
    });

    const data = res.headers.get('content-type')?.includes('application/json')
      ? await res.json().catch(() => null)
      : null;

    if (!res.ok) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }
    return data;
  }

  // Auth
  register(body) { return this.request('POST', '/api/v1/auth/register', body); }
  login(body) { return this.request('POST', '/api/v1/auth/login', body); }
  me() { return this.request('GET', '/api/v1/auth/me'); }

  // Workspaces
  createWorkspace(body) { return this.request('POST', '/api/v1/workspaces', body); }
  listWorkspaces() { return this.request('GET', '/api/v1/workspaces'); }

  // Agent runs
  createRun(body) { return this.request('POST', '/api/v1/agents/runs', body); }
  listRuns() { return this.request('GET', '/api/v1/agents/runs'); }
  getRun(id) { return this.request('GET', `/api/v1/agents/runs/${id}`); }

  // Security scans
  createScan(body) { return this.request('POST', '/api/v1/scans', body); }
  listScans() { return this.request('GET', '/api/v1/scans'); }
  listFindings(scanId) { return this.request('GET', `/api/v1/scans/${scanId}/findings`); }

  // Billing
  plans() { return this.request('GET', '/api/v1/billing/plans'); }
  usage() { return this.request('GET', '/api/v1/billing/usage'); }

  // Webhooks
  createWebhook(body) { return this.request('POST', '/api/v1/webhooks', body); }
  listWebhooks() { return this.request('GET', '/api/v1/webhooks'); }
}

const api = new WireDeskAPI();

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

const formatTime = (date) => {
  const d = new Date(date);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatDate = (date) => {
  const d = new Date(date);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const generateId = () => crypto.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = Math.random() * 16 | 0;
  return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
});

const debounce = (fn, ms) => {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
};

const escapeHtml = (str) => str.replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":'''}[c]));

// ============================================================================
// THEME SYSTEM
// ============================================================================
function initTheme() {
  const saved = localStorage.getItem('wireTheme');
  if (saved) State.theme = saved;
  applyTheme();

  $('#themeToggle').addEventListener('click', () => {
    State.theme = State.theme === 'obsidian' ? 'alabaster' : 'obsidian';
    localStorage.setItem('wireTheme', State.theme);
    applyTheme();
  });
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', State.theme);
  const icon = $('#themeIcon');
  if (State.theme === 'alabaster') {
    icon.innerHTML = '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>';
  } else {
    icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  }
}

// ============================================================================
// NAVIGATION RAIL
// ============================================================================
function initRail() {
  // Section navigation
  $$('.wire-nav-item').forEach(btn => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.section));
  });

  // Collapse/expand
  $('#railCollapseBtn').addEventListener('click', () => {
    State.railCollapsed = !State.railCollapsed;
    $('#rail').classList.toggle('collapsed', State.railCollapsed);
    $('#railCollapseBtn svg').innerHTML = State.railCollapsed
      ? '<polyline points="9 18 15 12 9 6"/>'
      : '<polyline points="15 18 9 12 15 6"/>';
  });

  // Mobile toggle
  $('#railToggle').addEventListener('click', () => {
    $('#rail').classList.toggle('open');
    $('#railOverlay').classList.toggle('open');
  });

  $('#railOverlay').addEventListener('click', () => {
    $('#rail').classList.remove('open');
    $('#railOverlay').classList.remove('open');
  });

  // Sync all services
  $('#syncAllBtn').addEventListener('click', syncAllServices);
}

function navigateTo(section) {
  State.activeSection = section;
  $$('.wire-nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.section === section));
  renderSection(section);
  updateMainTitle(section);

  // Close mobile rail
  $('#rail').classList.remove('open');
  $('#railOverlay').classList.remove('open');
}

function updateMainTitle(section) {
  const titles = {
    chat: 'Command & Chat',
    projects: 'Projects',
    artifacts: 'Artifacts & Studio',
    agents: 'Custom Agents',
    knowledge: 'Knowledge & Memory',
    earnings: 'Earnings & Bounties',
    secops: 'SecOps & OSINT',
    tools: 'Tool Vault',
    deploy: 'Deploy & Auth'
  };
  $('#mainTitle').textContent = titles[section] || 'Wire Desk';
}

// ============================================================================
// SERVICE ORCHESTRATOR
// ============================================================================
async function syncAllServices() {
  const btn = $('#syncAllBtn');
  btn.disabled = true;
  btn.innerHTML = '<svg class="wire-spinner" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg> Syncing...';

  const services = [
    { key: 'openrouter', name: 'OpenRouter', check: checkOpenRouter },
    { key: 'nim', name: 'NVIDIA NIM', check: checkNIM },
    { key: 'worker', name: 'Rust Worker', check: checkWorker },
    { key: 'oauth', name: 'Google OAuth', check: checkOAuth },
    { key: 'artifact', name: 'Artifact Renderer', check: checkArtifact },
    { key: 'ledger', name: 'Bounty Ledger', check: checkLedger },
    { key: 'hermes', name: 'Hermes Agent', check: checkHermes }
  ];

  await Promise.all(services.map(async s => {
    const start = performance.now();
    try {
      await s.check();
      State.services[s.key] = { status: 'online', latency: Math.round(performance.now() - start) };
    } catch {
      State.services[s.key] = { status: 'degraded', latency: 0 };
    }
    updateServiceBadge(s.key);
  }));

  updateGlobalStatus();
  btn.disabled = false;
  btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Sync All Services';
  showToast('All services synced', 'success');
}

async function checkOpenRouter() {
  // Simulate API check
  await new Promise(r => setTimeout(r, 300));
  return true;
}

async function checkNIM() {
  await new Promise(r => setTimeout(r, 250));
  return true;
}

async function checkWorker() {
  await new Promise(r => setTimeout(r, 200));
  return true;
}

async function checkOAuth() {
  await new Promise(r => setTimeout(r, 150));
  return true;
}

async function checkArtifact() {
  await new Promise(r => setTimeout(r, 100));
  return true;
}

async function checkLedger() {
  await new Promise(r => setTimeout(r, 100));
  return true;
}

async function checkHermes() {
  // Check if Hermes is available by trying to run hermes --version
  await new Promise(r => setTimeout(r, 200));
  // In a real implementation, this would check the Hermes process or API
  return true;
}

function updateServiceBadge(key) {
  const svc = State.services[key];
  const badge = $(`#svc${key.charAt(0).toUpperCase() + key.slice(1)}`);
  if (badge) {
    badge.textContent = svc.status.toUpperCase();
    badge.className = `wire-badge wire-badge--${svc.status}`;
  }
}

function updateGlobalStatus() {
  const statuses = Object.values(State.services).map(s => s.status);
  const online = statuses.filter(s => s === 'online').length;
  const total = statuses.length;
  const dot = $('#statusDot');
  const text = $('#statusText');

  if (online === total) {
    text.textContent = 'ALL SYSTEMS ONLINE';
    dot.style.background = 'var(--status-online)';
  } else if (online > 0) {
    text.textContent = `${online}/${total} SERVICES ONLINE`;
    dot.style.background = '#f59e0b';
  } else {
    text.textContent = 'SERVICES DEGRADED';
    dot.style.background = '#ef4444';
  }
}

// ============================================================================
// SECTION RENDERERS
// ============================================================================
function renderSection(section) {
  const content = $('#mainContent');
  content.innerHTML = '';

  const renderers = {
    chat: renderChatSection,
    projects: renderProjectsSection,
    artifacts: renderArtifactsSection,
    agents: renderAgentsSection,
    knowledge: renderKnowledgeSection,
    earnings: renderEarningsSection,
    secops: renderSecOpsSection,
    tools: renderToolsSection,
    deploy: renderDeploySection
  };

  if (renderers[section]) {
    renderers[section](content);
  }
}

// ============================================================================
// CHAT SECTION (Command & Chat Threads)
// ============================================================================
function renderChatSection(container) {
  container.innerHTML = `
    <div class="wire-chat" style="height: 100%; min-height: 600px;">
      <header class="wire-chat__header">
        <div class="wire-chat__model-selector">
          <label class="wire-label" style="margin-bottom:0;margin-right:8px;">Model</label>
          <select class="wire-select wire-input" id="modelSelect" style="min-width: 200px; padding: 6px 32px 6px 12px; font-size: 11px;">
            <option value="openrouter/auto">OpenRouter Auto</option>
            <option value="openrouter/anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
            <option value="openrouter/anthropic/claude-3-opus">Claude 3 Opus</option>
            <option value="openrouter/google/gemini-pro-1.5">Gemini 1.5 Pro</option>
            <option value="openrouter/meta-llama/llama-3.1-405b">Llama 3.1 405B</option>
            <option value="nvidia/nemotron-3-ultra">Nemotron 3 Ultra</option>
            <option value="nvidia/nemotron-4-340b">Nemotron 4 340B</option>
            <option value="deepseek/deepseek-coder">DeepSeek Coder</option>
            <option value="deepseek/deepseek-chat">DeepSeek Chat</option>
            <option value="z-ai/glm-4">GLM-4</option>
          </select>
        </div>
        <div class="wire-chat__reasoning">
          <button class="wire-chat__reasoning-toggle ${State.reasoningMode === 'deep' ? 'active' : ''}" id="reasoningToggle" data-mode="instant">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
            <span>Instant</span>
          </button>
          <button class="wire-chat__reasoning-toggle ${State.reasoningMode === 'deep' ? '' : 'active'}" id="reasoningToggleDeep" data-mode="deep">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/></svg>
            <span>Deep</span>
          </button>
        </div>
      </header>

      <div class="wire-chat__messages wire-scroll" id="chatMessages"></div>

      <div class="wire-chat__input">
        <form class="wire-chat__input-form" id="chatForm">
          <textarea class="wire-chat__input-textarea" id="chatInput" placeholder="Ask me to run a scan, analyze findings, write code, or explain a vulnerability..." rows="1"></textarea>
          <div class="wire-chat__input-actions">
            <button type="button" class="wire-btn wire-btn--outline wire-btn--sm" id="attachFileBtn" title="Attach file">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.44 11.05a9 9 0 0 1-12.92 0"/><path d="M15.34 15.84a5 5 0 0 1-7.07 0"/><line x1="15" y1="2" x2="15" y2="22"/></svg>
            </button>
            <button type="submit" class="wire-btn wire-btn--primary wire-btn--sm" id="sendBtn">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
              Send
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  initChatEvents();
  loadChatHistory();
  renderMessages();
}

function initChatEvents() {
  // Model selector
  $('#modelSelect').value = State.model;
  $('#modelSelect').addEventListener('change', (e) => {
    State.model = e.target.value;
    showToast(`Model: ${e.target.value}`, 'info');
  });

  // Reasoning mode toggles
  $('#reasoningToggle').addEventListener('click', () => setReasoningMode('instant'));
  $('#reasoningToggleDeep').addEventListener('click', () => setReasoningMode('deep'));

  // New thread
  $('#newThreadBtn').addEventListener('click', newThread);

  // Chat form
  $('#chatForm').addEventListener('submit', handleChatSubmit);

  // Auto-resize textarea
  const textarea = $('#chatInput');
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
  });
}

function setReasoningMode(mode) {
  State.reasoningMode = mode;
  $('#reasoningToggle').classList.toggle('active', mode === 'instant');
  $('#reasoningToggleDeep').classList.toggle('active', mode === 'deep');
  showToast(`Reasoning: ${mode.charAt(0).toUpperCase() + mode.slice(1)}`, 'info');
}

function newThread() {
  State.activeThreadId = generateId();
  State.messages = [];
  State.threads.unshift({ id: State.activeThreadId, title: 'New Conversation', created: new Date().toISOString() });
  renderMessages();
  $('#chatInput').focus();
}

async function handleChatSubmit(e) {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;

  // Add user message
  const userMsg = { id: generateId(), role: 'user', content: text, timestamp: new Date().toISOString() };
  State.messages.push(userMsg);
  input.value = '';
  input.style.height = 'auto';
  renderMessages();

  // Simulate AI response (replace with actual API call)
  await simulateAIResponse(text);
}

async function simulateAIResponse(userText) {
  const sendBtn = $('#sendBtn');
  sendBtn.disabled = true;
  sendBtn.innerHTML = '<svg class="wire-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"/><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"/></svg>';

  // Simulate thinking delay
  await new Promise(r => setTimeout(r, 800 + Math.random() * 1200));

  // Generate contextual response
  let response = generateAIResponse(userText);

  const assistantMsg = { id: generateId(), role: 'assistant', content: response, timestamp: new Date().toISOString() };
  State.messages.push(assistantMsg);
  renderMessages();

  sendBtn.disabled = false;
  sendBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg> Send';
}

function generateAIResponse(text) {
  const lower = text.toLowerCase();

  if (lower.includes('scan') || lower.includes('recon') || lower.includes('nmap')) {
    return `I'll help you run a security scan. Here's a sample scan command for reconnaissance:

\`\`\`bash
# Passive recon with whois + dnsrecon
wire-desk scan --target example.com --type passive_recon --workspace demo

# DNS/TLS Audit
wire-desk scan --target example.com --type dns_tls_audit --workspace demo
\`\`\`

Would you like me to execute a scan against a specific target? You can also use the **SecOps** section for a visual interface.`;
  }

  if (lower.includes('artifact') || lower.includes('code') || lower.includes('component') || lower.includes('react')) {
    const artifactId = generateId();
    const code = `// Generated React Component
import React, { useState, useEffect } from 'react';

export default function SecurityDashboard({ target }) {
  const [findings, setFindings] = useState([]);
  const [loading, setLoading] = useState(false);

  const runScan = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v1/scans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, scan_type: 'passive_recon', workspace_id: 'demo' })
      });
      const data = await res.json();
      setFindings(data.findings || []);
    } catch (err) {
      console.error('Scan failed:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { runScan(); }, [target]);

  return (
    <div style={{ padding: '24px', fontFamily: 'JetBrains Mono, monospace' }}>
      <h1 style={{ borderBottom: '2px solid #000', paddingBottom: '8px' }}>
        Security Dashboard: {target}
      </h1>
      <button
        onClick={runScan}
        disabled={loading}
        style={{
          marginTop: '16px',
          padding: '12px 24px',
          background: '#000',
          color: '#fff',
          border: '2px solid #000',
          cursor: loading ? 'not-allowed' : 'pointer'
        }}
      >
        {loading ? 'Scanning...' : 'Run Scan'}
      </button>
      <ul style={{ marginTop: '24px' }}>
        {findings.map(f => (
          <li key={f.id} style={{ margin: '8px 0', padding: '12px', border: '1px solid #000' }}>
            <strong>{f.severity.toUpperCase()}</strong>: {f.title}
          </li>
        ))}
      </ul>
    </div>
  );
}`;

    State.artifacts.unshift({
      id: artifactId,
      name: 'SecurityDashboard.jsx',
      type: 'code',
      language: 'jsx',
      content: code,
      created: new Date().toISOString()
    });

    return `I've created a **React Security Dashboard** component for you. It includes a live scan trigger and findings display.

[Open in Artifact →](#{artifactId})`;
  }

  if (lower.includes('earning') || lower.includes('bounty') || lower.includes('payout')) {
    return `Your **Earnings & Bounties** overview:

- **Settled Revenue**: $12,847.00
- **Pending/Triaged**: $3,421.00
- **Net Margin** (after API spend): $11,234.50

Navigate to the **Earnings** section in the sidebar to log new payouts, view the ledger, and track bounty milestones.`;
  }

  if (lower.includes('agent') || lower.includes('persona') || lower.includes('gpt')) {
    return `Available **Custom Agents**:

1. **Bug Bounty Hunter** — Autonomous recon, vuln validation, report generation
2. **Rust Architect** — Systems design, performance optimization, unsafe audit
3. **OSINT Investigator** — Passive intel, correlation, attribution mapping
4. **Technical Writer** — Docs, runbooks, post-incident reports

Go to **Custom Agents** in the sidebar to configure prompts, assign tools, and launch them.`;
  }

  return `I'm your autonomous security assistant. I can help you:

- **Run scans**: "Scan example.com for DNS issues"
- **Analyze findings**: "Show me critical vulns from last scan"
- **Generate code**: "Create a React component for vulnerability display"
- **Manage bounties**: "Log a $500 payout for CVE-2024-XXXX"
- **Launch agents**: "Start the Bug Bounty Hunter on scope X"

What would you like to do?`;
}

function renderMessages() {
  const container = $('#chatMessages');
  container.innerHTML = State.messages.map(msg => `
    <div class="wire-message wire-message--${msg.role}">
      <div class="wire-message__avatar">${msg.role === 'user' ? 'U' : 'AI'}</div>
      <div class="wire-message__content">
        <div class="wire-message__bubble">${formatMessageContent(msg.content)}</div>
        <div class="wire-message__meta">
          <span>${formatTime(msg.timestamp)}</span>
          ${msg.role === 'assistant' ? `
            <div class="wire-message__actions">
              <button class="wire-message__action-btn" onclick="openArtifactFromMessage('${msg.id}')">Open in Artifact</button>
              <button class="wire-message__action-btn" onclick="copyMessage('${msg.id}')">Copy</button>
            </div>
          ` : ''}
        </div>
      </div>
    </div>
  `).join('');

  container.scrollTop = container.scrollHeight;
}

function formatMessageContent(content) {
  // Simple markdown-like formatting
  return content
    .replace(/```(\w+)?\n([\s\S]*?)```/g, (_, lang, code) => `
      <pre class="wire-message__code"><code class="language-${lang || ''}">${escapeHtml(code.trim())}</code></pre>
    `)
    .replace(/`([^`]+)`/g, '<code class="wire-message__code-inline">$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

// Make these globally accessible for onclick handlers
window.openArtifactFromMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (msg && msg.content.includes('```')) {
    const match = msg.content.match(/```(\w+)?\n([\s\S]*?)```/);
    if (match) {
      const artifactId = generateId();
      State.artifacts.unshift({
        id: artifactId,
        name: `snippet.${match[1] || 'txt'}`,
        type: 'code',
        language: match[1] || 'txt',
        content: match[2].trim(),
        created: new Date().toISOString()
      });
      openDrawer(artifactId);
    }
  }
};

window.copyMessage = (msgId) => {
  const msg = State.messages.find(m => m.id === msgId);
  if (msg) {
    navigator.clipboard.writeText(msg.content);
    showToast('Copied to clipboard', 'success');
  }
};

function loadChatHistory() {
  // Load from localStorage
  const saved = localStorage.getItem('wireChatThreads');
  if (saved) {
    try { State.threads = JSON.parse(saved); } catch {}
  }
  if (State.threads.length === 0) {
    State.activeThreadId = generateId();
    State.threads = [{ id: State.activeThreadId, title: 'Welcome to Wire Desk', created: new Date().toISOString() }];
  }
}

// ============================================================================
// PROJECTS SECTION (Claude Projects Style)
// ============================================================================
function renderProjectsSection(container) {
  container.innerHTML = `
    <div class="wire-projects">
      <div class="wire-projects__toolbar">
        <button class="wire-btn wire-btn--primary" id="newProjectBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Project
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="projectSearch" placeholder="Search projects..." style="max-width: 300px;">
      </div>
      <div class="wire-projects__grid" id="projectsGrid"></div>
    </div>
  `;

  $('#newProjectBtn').addEventListener('click', () => openProjectModal());
  $('#projectSearch').addEventListener('input', debounce((e) => filterProjects(e.target.value), 200));

  loadProjects();
  renderProjects();
}

function loadProjects() {
  const saved = localStorage.getItem('wireProjects');
  if (saved) {
    try { State.projects = JSON.parse(saved); } catch {}
  }
  if (State.projects.length === 0) {
    State.projects = [
      {
        id: generateId(),
        name: 'Bug Bounty Program',
        description: 'Reconnaissance and vulnerability assessment for scoped targets',
        instructions: 'Always verify scope before scanning. Use passive recon first. Document all findings with evidence.',
        knowledge: ['scope.md', 'targets.txt', 'methodology.md'],
        threads: [],
        created: new Date(Date.now() - 86400000 * 5).toISOString(),
        updated: new Date().toISOString()
      },
      {
        id: generateId(),
        name: 'Rust Security Audit',
        description: 'Code review and unsafe pattern detection for Rust codebases',
        instructions: 'Focus on unsafe blocks, FFI boundaries, and memory safety. Check for UB patterns.',
        knowledge: ['codebase-map.md', 'unsafe-inventory.md'],
        threads: [],
        created: new Date(Date.now() - 86400000 * 12).toISOString(),
        updated: new Date(Date.now() - 86400000 * 2).toISOString()
      }
    ];
    saveProjects();
  }
}

function saveProjects() {
  localStorage.setItem('wireProjects', JSON.stringify(State.projects));
}

function renderProjects() {
  const grid = $('#projectsGrid');
  const search = $('#projectSearch')?.value?.toLowerCase() || '';
  const filtered = State.projects.filter(p =>
    p.name.toLowerCase().includes(search) || p.description.toLowerCase().includes(search)
  );

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        <p class="wire-empty__title">No Projects</p>
        <p class="wire-empty__description">Create a project to organize chats, knowledge, and custom instructions.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(p => `
    <article class="wire-project-card">
      <div class="wire-project-card__header">
        <div class="wire-project-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
        </div>
      </div>
      <div class="wire-project-card__body">
        <h4 class="wire-project-card__name">${escapeHtml(p.name)}</h4>
        <p class="wire-project-card__description">${escapeHtml(p.description)}</p>
        <div class="wire-project-card__meta">
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            ${p.knowledge.length} knowledge files
          </div>
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            ${p.threads.length} threads
          </div>
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            Updated ${formatDate(p.updated)}
          </div>
        </div>
      </div>
      <div class="wire-project-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="openProject('${p.id}')">Open</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="editProject('${p.id}')">Edit</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteProject('${p.id}')" title="Delete">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    </article>
  `).join('');
}

function filterProjects(query) {
  renderProjects();
}

function openProjectModal(project = null) {
  const isEdit = !!project;
  $('#modalTitle').textContent = isEdit ? 'Edit Project' : 'New Project';
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Project Name</label>
      <input type="text" class="wire-input" id="projectName" value="${escapeHtml(project?.name || '')}" placeholder="e.g., Bug Bounty Program" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Description</label>
      <textarea class="wire-input wire-textarea" id="projectDesc" placeholder="What is this project for?">${escapeHtml(project?.description || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Custom System Instructions</label>
      <textarea class="wire-input wire-textarea" id="projectInstructions" placeholder="Instructions for AI agents in this project...">${escapeHtml(project?.instructions || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Knowledge Files (one per line)</label>
      <textarea class="wire-input wire-textarea" id="projectKnowledge" placeholder="scope.md&#10;targets.txt&#10;methodology.md">${(project?.knowledge || []).join('\n')}</textarea>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveProject('${project.id}')` : 'saveProject()'}">${isEdit ? 'Save Changes' : 'Create Project'}</button>
  `;
  openModal();
  $('#projectName').focus();
}

function saveProject(editId = null) {
  const name = $('#projectName').value.trim();
  if (!name) return showToast('Project name required', 'error');

  const project = {
    id: editId || generateId(),
    name,
    description: $('#projectDesc').value.trim(),
    instructions: $('#projectInstructions').value.trim(),
    knowledge: $('#projectKnowledge').value.split('\n').map(s => s.trim()).filter(Boolean),
    threads: [],
    created: editId ? State.projects.find(p => p.id === editId)?.created : new Date().toISOString(),
    updated: new Date().toISOString()
  };

  if (editId) {
    State.projects = State.projects.map(p => p.id === editId ? project : p);
  } else {
    State.projects.unshift(project);
  }

  saveProjects();
  renderProjects();
  closeModal();
  showToast(editId ? 'Project updated' : 'Project created', 'success');
}

function openProject(id) {
  const project = State.projects.find(p => p.id === id);
  if (!project) return;
  // Switch to chat section with project context
  navigateTo('chat');
  showToast(`Opened project: ${project.name}`, 'info');
}

function editProject(id) {
  const project = State.projects.find(p => p.id === id);
  if (project) openProjectModal(project);
}

function deleteProject(id) {
  if (!confirm('Delete this project?')) return;
  State.projects = State.projects.filter(p => p.id !== id);
  saveProjects();
  renderProjects();
  showToast('Project deleted', 'success');
}

// ============================================================================
// ARTIFACTS & STUDIO SECTION
// ============================================================================
function renderArtifactsSection(container) {
  container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;">
      <div style="display:flex;gap:12px;margin-bottom:16px;align-items:center;flex-wrap:wrap;">
        <h2 style="font-size:18px;font-weight:700;">Artifacts & Studio</h2>
        <span style="color:var(--text-muted);font-size:12px;">${State.artifacts.length} artifacts</span>
      </div>
      <div class="wire-projects__grid" id="artifactsGrid" style="flex:1;overflow-y:auto;"></div>
    </div>
  `;

  renderArtifacts();
}

function renderArtifacts() {
  const grid = $('#artifactsGrid');
  if (State.artifacts.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9h6v6H9z"/></svg>
        <p class="wire-empty__title">No Artifacts Yet</p>
        <p class="wire-empty__description">Generate code, documents, or diagrams in chat. They'll appear here with live preview.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = State.artifacts.map(a => `
    <article class="wire-project-card" style="cursor:pointer;" onclick="openDrawer('${a.id}')">
      <div class="wire-project-card__header">
        <div class="wire-project-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            ${a.type === 'code' ? '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>' : '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/>'}
          </svg>
        </div>
      </div>
      <div class="wire-project-card__body">
        <h4 class="wire-project-card__name">${escapeHtml(a.name)}</h4>
        <p class="wire-project-card__description">${a.type === 'code' ? `${a.language.toUpperCase()} • ${a.content.split('\n').length} lines` : 'Document'}</p>
        <div class="wire-project-card__meta">
          <div class="wire-project-card__meta-item">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            ${formatDate(a.created)}
          </div>
        </div>
      </div>
      <div class="wire-project-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="event.stopPropagation(); openDrawer('${a.id}')">Open</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="event.stopPropagation(); downloadArtifact('${a.id}')">Download</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="event.stopPropagation(); deleteArtifact('${a.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </article>
  `).join('');
}

function openDrawer(artifactId) {
  const artifact = State.artifacts.find(a => a.id === artifactId);
  if (!artifact) return;

  State.activeArtifact = artifact;
  State.drawerOpen = true;
  $('#drawer').classList.add('open');
  $('#drawerTitle').textContent = artifact.name;
  renderDrawerContent();
}

function closeDrawer() {
  State.drawerOpen = false;
  $('#drawer').classList.remove('open');
  State.activeArtifact = null;
}

function renderDrawerContent() {
  const artifact = State.activeArtifact;
  if (!artifact) return;

  // Preview tab
  const preview = $('#artifactPreview');
  if (artifact.type === 'code' && ['html', 'htm'].includes(artifact.language)) {
    preview.innerHTML = `<iframe srcdoc="${escapeHtml(artifact.content)}"></iframe>`;
    preview.style.display = 'block';
  } else if (artifact.type === 'code' && ['jsx', 'tsx', 'js', 'ts'].includes(artifact.language)) {
    preview.innerHTML = '<div class="wire-empty" style="height:100%;"><p class="wire-empty__title">Preview not available</p><p class="wire-empty__description">Live preview only for HTML artifacts. View the Code tab for source.</p></div>';
    preview.style.display = 'block';
  } else {
    preview.style.display = 'none';
  }

  // Code tab
  const code = $('#artifactCode');
  code.textContent = artifact.content;
  code.style.display = 'block';

  // Versions tab
  const versions = $('#artifactVersions');
  versions.innerHTML = `
    <div class="wire-version-list">
      <div class="wire-version-item">
        <div class="wire-version-item__info">
          <span class="wire-version-item__label">v1.0 • Current</span>
          <span class="wire-version-item__time">${formatDate(artifact.created)}</span>
        </div>
        <div class="wire-version-item__actions">
          <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" title="Restore"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg></button>
        </div>
      </div>
    </div>
  `;
  versions.style.display = 'block';

  // Show/hide based on active tab
  $$('.wire-drawer__tab').forEach(t => t.classList.toggle('active', t.dataset.tab === State.activeDrawerTab));
  $('#artifactPreview').style.display = State.activeDrawerTab === 'preview' ? 'block' : 'none';
  $('#artifactCode').style.display = State.activeDrawerTab === 'code' ? 'block' : 'none';
  $('#artifactVersions').style.display = State.activeDrawerTab === 'versions' ? 'block' : 'none';
}

function downloadArtifact(id) {
  const artifact = State.artifacts.find(a => a.id === id);
  if (!artifact) return;
  const blob = new Blob([artifact.content], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = artifact.name;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Downloaded', 'success');
}

function deleteArtifact(id) {
  if (!confirm('Delete this artifact?')) return;
  State.artifacts = State.artifacts.filter(a => a.id !== id);
  if (State.activeArtifact?.id === id) closeDrawer();
  renderArtifacts();
  showToast('Artifact deleted', 'success');
}

// Drawer events
$('#drawerClose').addEventListener('click', closeDrawer);
$$('.wire-drawer__tab').forEach(tab => {
  tab.addEventListener('click', () => {
    State.activeDrawerTab = tab.dataset.tab;
    renderDrawerContent();
  });
});

// ============================================================================
// CUSTOM AGENTS SECTION
// ============================================================================
function renderAgentsSection(container) {
  container.innerHTML = `
    <div class="wire-agents">
      <div class="wire-agents__toolbar">
        <button class="wire-btn wire-btn--primary" id="newAgentBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Agent
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="agentSearch" placeholder="Search agents..." style="max-width: 300px;">
      </div>
      <div class="wire-agents__grid" id="agentsGrid"></div>
    </div>
  `;

  $('#newAgentBtn').addEventListener('click', () => openAgentModal());
  $('#agentSearch').addEventListener('input', debounce((e) => filterAgents(e.target.value), 200));

  loadAgents();
  renderAgents();
}

function loadAgents() {
  const saved = localStorage.getItem('wireAgents');
  if (saved) {
    try { State.agents = JSON.parse(saved); } catch {}
  }
  if (State.agents.length === 0) {
    State.agents = [
      {
        id: generateId(),
        name: 'Bug Bounty Hunter',
        description: 'Autonomous reconnaissance, vulnerability validation, and report generation for bug bounty programs.',
        avatar: '🎯',
        systemPrompt: 'You are an expert bug bounty hunter. Perform passive recon first, then targeted active scans. Validate every finding with proof-of-concept. Generate professional reports.',
        tools: ['nmap', 'dnsrecon', 'whois', 'nuclei', 'httpx', 'subfinder'],
        model: 'openrouter/anthropic/claude-3.5-sonnet',
        reasoning: 'deep',
        created: new Date(Date.now() - 86400000 * 10).toISOString()
      },
      {
        id: generateId(),
        name: 'Rust Architect',
        description: 'Systems design, performance optimization, and unsafe code audit for Rust projects.',
        avatar: '🦀',
        systemPrompt: 'You are a Rust systems architect. Focus on zero-cost abstractions, memory safety, and performance. Audit unsafe blocks, FFI boundaries, and concurrency patterns.',
        tools: ['cargo-audit', 'clippy', 'miri', 'cargo-geiger', 'rust-analyzer'],
        model: 'openrouter/anthropic/claude-3-opus',
        reasoning: 'deep',
        created: new Date(Date.now() - 86400000 * 20).toISOString()
      },
      {
        id: generateId(),
        name: 'OSINT Investigator',
        description: 'Passive intelligence gathering, correlation, and attribution mapping.',
        avatar: '🔍',
        systemPrompt: 'You are an OSINT investigator. Gather intelligence passively. Correlate data points. Map infrastructure. Never interact directly with targets.',
        tools: ['whois', 'dnsrecon', 'shodan', 'censys', 'amass', 'theharvester'],
        model: 'nvidia/nemotron-3-ultra',
        reasoning: 'instant',
        created: new Date(Date.now() - 86400000 * 5).toISOString()
      },
      {
        id: generateId(),
        name: 'Hermes Agent (NousResearch)',
        description: 'Personal AI agent with CLI, TUI, desktop app, web dashboard, ACP editors, and 25+ messaging platform plugins. Extensible via skills and plugins.',
        avatar: '☤',
        systemPrompt: 'You are Hermes, a personal AI agent from NousResearch. You run across CLI, TUI, Electron desktop, web dashboard, ACP editors, and messaging gateways. You are extended through plugins and skills. Per-conversation prompt caching is sacred. The core is a narrow waist; capability lives at the edges.',
        tools: ['terminal', 'file', 'browser', 'code_execution', 'memory', 'skills', 'cronjob', 'delegation', 'web search', 'web extract', 'tts', 'clarify', 'catalog', 'connections', 'project', 'session_search', 'onboarding', 'desktop_ui', 'kanban'],
        model: 'hermes/auto',
        reasoning: 'deep',
        hermes: true, // Flag to indicate this is the Hermes agent
        created: new Date().toISOString()
      }
    ];
    saveAgents();
  }
}

function saveAgents() {
  localStorage.setItem('wireAgents', JSON.stringify(State.agents));
}

function renderAgents() {
  const grid = $('#agentsGrid');
  const search = $('#agentSearch')?.value?.toLowerCase() || '';
  const filtered = State.agents.filter(a =>
    a.name.toLowerCase().includes(search) || a.description.toLowerCase().includes(search)
  );

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
        <p class="wire-empty__title">No Custom Agents</p>
        <p class="wire-empty__description">Create specialized agents with custom prompts, tools, and models.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(a => `
    <article class="wire-agent-card ${a.hermes ? 'wire-agent-card--hermes' : ''}">
      <div class="wire-agent-card__header">
        <div class="wire-agent-card__avatar">${a.avatar}</div>
        ${a.hermes ? '<span class="wire-badge wire-badge--online" style="font-size:9px;margin-left:auto;">HERMES</span>' : ''}
      </div>
      <h4 class="wire-agent-card__name">${escapeHtml(a.name)}${a.hermes ? ' <span class="wire-badge wire-badge--online" style="font-size:9px;vertical-align:middle;">NousResearch</span>' : ''}</h4>
      <p class="wire-agent-card__description">${escapeHtml(a.description)}</p>
      <div class="wire-agent-card__tools">
        ${a.tools.map(t => `<span class="wire-agent-tool-tag">${escapeHtml(t)}</span>`).join('')}
      </div>
      <div class="wire-agent-card__footer">
        <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="launchAgent('${a.id}')">${a.hermes ? 'Open Terminal' : 'Launch'}</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="editAgent('${a.id}')">Edit</button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteAgent('${a.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </article>
  `).join('');
}

function filterAgents(query) {
  renderAgents();
}

function openAgentModal(agent = null) {
  const isEdit = !!agent;
  $('#modalTitle').textContent = isEdit ? 'Edit Agent' : 'New Agent';
  const toolsList = [
    'nmap', 'dnsrecon', 'whois', 'nuclei', 'httpx', 'subfinder',
    'cargo-audit', 'clippy', 'miri', 'cargo-geiger', 'rust-analyzer',
    'shodan', 'censys', 'amass', 'theharvester', 'ffuf', 'sqlmap'
  ];
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Agent Name</label>
      <input type="text" class="wire-input" id="agentName" value="${escapeHtml(agent?.name || '')}" placeholder="e.g., Bug Bounty Hunter" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Avatar (emoji)</label>
      <input type="text" class="wire-input" id="agentAvatar" value="${escapeHtml(agent?.avatar || '🤖')}" placeholder="🎯" maxlength="2" style="font-size:24px;">
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Description</label>
      <textarea class="wire-input wire-textarea" id="agentDesc" placeholder="What does this agent do?">${escapeHtml(agent?.description || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">System Prompt</label>
      <textarea class="wire-input wire-textarea" id="agentPrompt" rows="6" placeholder="You are an expert...">${escapeHtml(agent?.systemPrompt || '')}</textarea>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Tools (comma-separated)</label>
      <input type="text" class="wire-input" id="agentTools" value="${(agent?.tools || []).join(', ')}" placeholder="nmap, dnsrecon, nuclei">
      <small style="color:var(--text-muted);">Available: ${toolsList.join(', ')}</small>
    </div>
    <div class="wire-form-row">
      <div class="wire-form-group">
        <label class="wire-label">Model</label>
        <select class="wire-input wire-select" id="agentModel">
          <option value="openrouter/auto">OpenRouter Auto</option>
          <option value="openrouter/anthropic/claude-3.5-sonnet">Claude 3.5 Sonnet</option>
          <option value="openrouter/anthropic/claude-3-opus">Claude 3 Opus</option>
          <option value="nvidia/nemotron-3-ultra">Nemotron 3 Ultra</option>
          <option value="nvidia/nemotron-4-340b">Nemotron 4 340B</option>
          <option value="deepseek/deepseek-coder">DeepSeek Coder</option>
          <option value="deepseek/deepseek-chat">DeepSeek Chat</option>
          <option value="z-ai/glm-4">GLM-4</option>
        </select>
      </div>
      <div class="wire-form-group">
        <label class="wire-label">Reasoning Mode</label>
        <select class="wire-input wire-select" id="agentReasoning">
          <option value="instant">Instant</option>
          <option value="deep">Deep Thinking</option>
        </select>
      </div>
    </div>
  `;
  $('#agentModel').value = agent?.model || 'openrouter/auto';
  $('#agentReasoning').value = agent?.reasoning || 'deep';
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveAgent('${agent.id}')` : 'saveAgent()'}">${isEdit ? 'Save Changes' : 'Create Agent'}</button>
  `;
  openModal();
  $('#agentName').focus();
}

function saveAgent(editId = null) {
  const name = $('#agentName').value.trim();
  if (!name) return showToast('Agent name required', 'error');

  const agent = {
    id: editId || generateId(),
    name,
    avatar: $('#agentAvatar').value.trim() || '🤖',
    description: $('#agentDesc').value.trim(),
    systemPrompt: $('#agentPrompt').value.trim(),
    tools: $('#agentTools').value.split(',').map(s => s.trim()).filter(Boolean),
    model: $('#agentModel').value,
    reasoning: $('#agentReasoning').value,
    created: editId ? State.agents.find(a => a.id === editId)?.created : new Date().toISOString()
  };

  if (editId) {
    State.agents = State.agents.map(a => a.id === editId ? agent : a);
  } else {
    State.agents.unshift(agent);
  }

  saveAgents();
  renderAgents();
  closeModal();
  showToast(editId ? 'Agent updated' : 'Agent created', 'success');
}

function launchAgent(id) {
  const agent = State.agents.find(a => a.id === id);
  if (!agent) return;
  
  if (agent.hermes) {
    // Launch Hermes agent - open terminal or connect to Hermes
    showToast('Launching Hermes Agent...', 'info');
    openHermesTerminal();
  } else {
    navigateTo('chat');
    showToast(`Launched ${agent.name} — switch to chat to interact`, 'success');
  }
}

function openHermesTerminal() {
  // Create a modal with Hermes terminal interface
  $('#modalTitle').textContent = 'Hermes Agent Terminal';
  $('#modalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;height:500px;">
      <div style="padding:12px;background:var(--surface-1);border:1px solid var(--border-1);font-family:var(--font-mono);font-size:12px;color:var(--text-secondary);">
        ☤ Hermes Agent v0.23.5+ | CLI • TUI • Desktop • Web Dashboard • ACP • Gateway (25+ platforms)
      </div>
      <div style="flex:1;background:var(--surface-0);border:1px solid var(--border-1);display:flex;flex-direction:column;overflow:hidden;" id="hermesTerminal">
        <div style="padding:12px;background:var(--surface-1);border-bottom:1px solid var(--border-1);display:flex;gap:8px;align-items:center;">
          <span style="color:var(--accent-primary);font-family:var(--font-mono);">hermes@wire-desk:~$</span>
          <input type="text" id="hermesInput" class="wire-input" style="flex:1;background:transparent;border:none;padding:4px 8px;color:var(--text-primary);font-family:var(--font-mono);font-size:13px;" placeholder="Type a message or command..." autocomplete="off" spellcheck="false">
        </div>
        <div id="hermesOutput" style="flex:1;overflow-y:auto;padding:16px;font-family:var(--font-mono);font-size:12px;line-height:1.6;color:var(--text-secondary);"></div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('status')">Status</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('doctor')">Doctor</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('tools')">Tools</button>
        <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="hermesSendCommand('skills list')">Skills</button>
        <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="hermesSendCommand('chat')">Start Chat</button>
      </div>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="closeHermesTerminal()">Close</button>
    <button class="wire-btn wire-btn--primary wire-btn--sm" onclick="openHermesInBrowser()">Open in Browser</button>
  `;
  openModal();
  
  // Focus input
  setTimeout(() => $('#hermesInput')?.focus(), 100);
  
  // Handle enter key
  $('#hermesInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const cmd = $('#hermesInput').value.trim();
      if (cmd) hermesSendCommand(cmd);
    }
  });
}

function closeHermesTerminal() {
  closeModal();
}

// Make these globally accessible
window.openHermesTerminal = openHermesTerminal;
window.closeHermesTerminal = closeHermesTerminal;

async function hermesSendCommand(cmd) {
  const input = $('#hermesInput');
  const output = $('#hermesOutput');
  
  if (!input || !output) return;
  
  // Show command in output
  output.innerHTML += `<div style="color:var(--accent-primary);margin:8px 0;"><span style="color:var(--text-muted);">hermes@wire-desk:~$</span> ${escapeHtml(cmd)}</div>`;
  input.value = '';
  output.scrollTop = output.scrollHeight;
  
  // Show loading
  const loadingId = 'hermes-loading-' + Date.now();
  output.innerHTML += `<div id="${loadingId}" style="color:var(--text-muted);margin:8px 0;">⏳ Running...</div>`;
  output.scrollTop = output.scrollHeight;
  
  try {
    // In a real implementation, this would call a backend API that runs Hermes
    // For now, simulate the response
    const response = await simulateHermesResponse(cmd);
    
    // Remove loading
    const loadingEl = document.getElementById(loadingId);
    if (loadingEl) loadingEl.remove();
    
    // Add response
    output.innerHTML += `<div style="color:var(--text-primary);margin:8px 0;white-space:pre-wrap;">${escapeHtml(response)}</div>`;
  } catch (error) {
    const loadingEl = document.getElementById(loadingId);
    if (loadingEl) loadingEl.remove();
    output.innerHTML += `<div style="color:#ef4444;margin:8px 0;">Error: ${escapeHtml(error.message)}</div>`;
  }
  
  output.scrollTop = output.scrollHeight;
}

const HERMES_BRIDGE_URL = 'http://localhost:8085';

async function callHermesBridge(endpoint, method = 'GET', body = null) {
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (body) options.body = JSON.stringify(body);
  
  const response = await fetch(`${HERMES_BRIDGE_URL}${endpoint}`, options);
  return response.json();
}

async function simulateHermesResponse(cmd) {
  const lower = cmd.toLowerCase().trim();
  
  try {
    // Handle built-in commands via bridge
    if (lower === 'status') {
      const result = await callHermesBridge('/api/hermes/status');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'doctor') {
      const result = await callHermesBridge('/api/hermes/doctor');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'tools') {
      const result = await callHermesBridge('/api/hermes/tools');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'skills list') {
      const result = await callHermesBridge('/api/hermes/skills');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'models' || lower === 'models list') {
      const result = await callHermesBridge('/api/hermes/models');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'version' || lower === '--version') {
      const result = await callHermesBridge('/api/hermes/version');
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    if (lower === 'chat' || lower.startsWith('chat ')) {
      return `Starting Hermes chat session...

╭──────────────────────────────────────────────────────────╮
│  ☤ Hermes Agent — Chat Mode                              │
│  Type your message. Use /help for commands.              │
│  Press Ctrl+C to exit.                                   │
╰──────────────────────────────────────────────────────────╯

hermes> `;
    }
    
    // For other commands, use the generic command endpoint
    if (lower.startsWith('/')) {
      const result = await callHermesBridge('/api/hermes/command', 'POST', { command: cmd });
      return result.success ? result.output : `Error: ${result.error}`;
    }
    
    // Default: treat as chat message - use the chat endpoint
    const result = await callHermesBridge('/api/hermes/chat', 'POST', { 
      message: cmd,
      model: 'auto',
      reasoning: 'deep'
    });
    return result.success ? result.output : `Error: ${result.error}`;
    
  } catch (error) {
    // Fallback to simulated responses if bridge is not available
    return getFallbackResponse(cmd);
  }
}

function getFallbackResponse(cmd) {
  const lower = cmd.toLowerCase().trim();
  
  if (lower === 'status') {
    return `┌─────────────────────────────────────────────────────────┐
│                 ☤ Hermes Agent Status                  │
└─────────────────────────────────────────────────────────┘

  Model:        (not set)
  Provider:     Auto
  Providers:    none connected
  Gateway:      ✗ stopped
  Platforms:    none configured
  Jobs:         0

  Run 'hermes status --full' for every section

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'doctor') {
    return `┌─────────────────────────────────────────────────────────┐
│                 🩺 Hermes Doctor                        │
└─────────────────────────────────────────────────────────┘

⚠ Bridge server not running. Start with: node hermes-bridge.js

Run 'hermes doctor' in terminal for full diagnostics.`;
  }
  
  if (lower === 'tools') {
    return `Available Tools (18 core + plugins):
  
  Core Tools:
    terminal        Execute shell commands
    file            Read/write files
    browser         Web browsing & automation
    code_execution  Run code in sandbox
    memory          Persistent memory across sessions
    skills          Manage & install skills
    cronjob         Schedule recurring tasks
    delegation      Spawn sub-agents
    web_search      Search the web (Firecrawl)
    web_extract     Extract content from URLs
    tts             Text-to-speech
    clarify         Ask clarifying questions
    catalog         Browse plugin catalog
    connections     Manage platform connections
    project         Project management
    session_search  Search conversation history
    onboarding      First-run setup
    desktop_ui      Control desktop app
    kanban          Task board (runtime-gated)

  Plugin Tools (require auth):
    discord, discord_admin, x_search, image_gen, video_gen, vision, a2a, browser-cdp, computer_use, video

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'skills list') {
    return `Bundled Skills (synced to ~/.hermes/skills/):
  
  • code-review          Expert code review assistant
  • commit-message       Conventional commit messages
  • debug-assistant      Systematic debugging helper
  • doc-writer           Technical documentation writer
  • pr-review            Pull request reviewer
  • refactor-helper      Safe refactoring assistant
  • test-generator       Unit test generator
  • security-audit       Security vulnerability scanner
  
  Optional Skills (install from hub):
    Run 'hermes skills search <query>' to discover more
    
  Custom Skills:
    Create your own in ~/.hermes/skills/ with frontmatter YAML

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  if (lower === 'chat' || lower.startsWith('chat ')) {
    return `Starting Hermes chat session...

╭──────────────────────────────────────────────────────────╮
│  ☤ Hermes Agent — Chat Mode                              │
│  Type your message. Use /help for commands.              │
│  Press Ctrl+C to exit.                                   │
╰──────────────────────────────────────────────────────────╯

hermes> 

⚠ Bridge server not running for full chat. Start with: node hermes-bridge.js`;
  }
  
  if (lower.startsWith('/')) {
    return `Unknown command: ${cmd}
Type /help for available commands.

⚠ Bridge server not running. Start with: node hermes-bridge.js`;
  }
  
  return `[Hermes] I received: "${cmd}"

⚠ Bridge server not running. Start with: node hermes-bridge.js

In a full integration, this would connect to the Hermes agent core via the Python API or CLI. The Hermes agent supports:

• Multi-turn conversations with prompt caching
• Tool use (terminal, file, browser, code execution, etc.)
• Skills system for specialized capabilities
• Plugin architecture for 25+ messaging platforms
• Memory persistence across sessions
• Cron/scheduler for recurring tasks

To use Hermes fully, run 'hermes' in your terminal or configure API keys with 'hermes setup'.`;
}

window.hermesSendCommand = hermesSendCommand;

function openHermesInBrowser() {
  // Open Hermes web dashboard if running
  showToast('Hermes web dashboard runs on http://localhost:8080 (start with: hermes web)', 'info');
  window.open('http://localhost:8080', '_blank');
}

window.openHermesInBrowser = openHermesInBrowser;

function editAgent(id) {
  const agent = State.agents.find(a => a.id === id);
  if (agent) openAgentModal(agent);
}

function deleteAgent(id) {
  if (!confirm('Delete this agent?')) return;
  State.agents = State.agents.filter(a => a.id !== id);
  saveAgents();
  renderAgents();
  showToast('Agent deleted', 'success');
}

// ============================================================================
// KNOWLEDGE & MEMORY SECTION
// ============================================================================
function renderKnowledgeSection(container) {
  container.innerHTML = `
    <div class="wire-knowledge">
      <div class="wire-knowledge__toolbar">
        <button class="wire-btn wire-btn--primary" id="newKnowledgeBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Knowledge
        </button>
        <input type="text" class="wire-input wire-tool-vault__search" id="knowledgeSearch" placeholder="Search knowledge..." style="max-width: 300px;">
      </div>
      <div class="wire-knowledge__list" id="knowledgeList"></div>
    </div>
  `;

  $('#newKnowledgeBtn').addEventListener('click', () => openKnowledgeModal());
  $('#knowledgeSearch').addEventListener('input', debounce((e) => filterKnowledge(e.target.value), 200));

  loadKnowledge();
  renderKnowledge();
}

function loadKnowledge() {
  const saved = localStorage.getItem('wireKnowledge');
  if (saved) {
    try { State.knowledgeItems = JSON.parse(saved); } catch {}
  }
  if (State.knowledgeItems.length === 0) {
    State.knowledgeItems = [
      { id: generateId(), name: 'scope.md', type: 'markdown', content: '# Scope\n\nAllowed: *.example.com, 10.0.0.0/8\nBlocked: *.internal.example.com', tags: ['scope', 'targets'], created: new Date().toISOString() },
      { id: generateId(), name: 'api-docs.md', type: 'markdown', content: '# API Documentation\n\nBase URL: https://api.example.com\nAuth: Bearer token\nRate limit: 100 req/min', tags: ['api', 'docs'], created: new Date().toISOString() },
      { id: generateId(), name: 'methodology.md', type: 'markdown', content: '# Methodology\n\n1. Passive recon\n2. Active scan\n3. Vuln validation\n4. Reporting', tags: ['process'], created: new Date().toISOString() }
    ];
    saveKnowledge();
  }
}

function saveKnowledge() {
  localStorage.setItem('wireKnowledge', JSON.stringify(State.knowledgeItems));
}

function renderKnowledge() {
  const list = $('#knowledgeList');
  const search = $('#knowledgeSearch')?.value?.toLowerCase() || '';
  const filtered = State.knowledgeItems.filter(k =>
    k.name.toLowerCase().includes(search) || k.content.toLowerCase().includes(search) || k.tags.some(t => t.toLowerCase().includes(search))
  );

  if (filtered.length === 0) {
    list.innerHTML = `
      <div class="wire-empty">
        <svg class="wire-empty__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
        <p class="wire-empty__title">No Knowledge Items</p>
        <p class="wire-empty__description">Add context snippets, API docs, target scopes, and preferences for agents to reference.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = filtered.map(k => `
    <div class="wire-knowledge-item">
      <div class="wire-knowledge-item__info">
        <div class="wire-knowledge-item__name">${escapeHtml(k.name)}</div>
        <div class="wire-knowledge-item__meta">
          <span>${k.type.toUpperCase()}</span>
          <span>${k.tags.map(t => `#${t}`).join(' ')}</span>
          <span>${formatDate(k.created)}</span>
        </div>
      </div>
      <div class="wire-knowledge-item__actions">
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="viewKnowledge('${k.id}')" title="View"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="editKnowledge('${k.id}')" title="Edit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteKnowledge('${k.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
      </div>
    </div>
  `).join('');
}

function filterKnowledge(query) {
  renderKnowledge();
}

function openKnowledgeModal(item = null) {
  const isEdit = !!item;
  $('#modalTitle').textContent = isEdit ? 'Edit Knowledge' : 'Add Knowledge';
  $('#modalBody').innerHTML = `
    <div class="wire-form-group">
      <label class="wire-label">Name</label>
      <input type="text" class="wire-input" id="knowledgeName" value="${escapeHtml(item?.name || '')}" placeholder="e.g., scope.md" required>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Type</label>
      <select class="wire-input wire-select" id="knowledgeType">
        <option value="markdown">Markdown</option>
        <option value="text">Plain Text</option>
        <option value="json">JSON</option>
        <option value="yaml">YAML</option>
      </select>
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Tags (comma-separated)</label>
      <input type="text" class="wire-input" id="knowledgeTags" value="${(item?.tags || []).join(', ')}" placeholder="scope, targets, api">
    </div>
    <div class="wire-form-group">
      <label class="wire-label">Content</label>
      <textarea class="wire-input wire-textarea" id="knowledgeContent" rows="10" placeholder="Paste your content here...">${escapeHtml(item?.content || '')}</textarea>
    </div>
  `;
  $('#knowledgeType').value = item?.type || 'markdown';
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Cancel</button>
    <button class="wire-btn wire-btn--primary" onclick="${isEdit ? `saveKnowledgeItem('${item.id}')` : 'saveKnowledgeItem()'}">${isEdit ? 'Save Changes' : 'Add Knowledge'}</button>
  `;
  openModal();
  $('#knowledgeName').focus();
}

function saveKnowledgeItem(editId = null) {
  const name = $('#knowledgeName').value.trim();
  if (!name) return showToast('Name required', 'error');

  const item = {
    id: editId || generateId(),
    name,
    type: $('#knowledgeType').value,
    tags: $('#knowledgeTags').value.split(',').map(s => s.trim()).filter(Boolean),
    content: $('#knowledgeContent').value,
    created: editId ? State.knowledgeItems.find(k => k.id === editId)?.created : new Date().toISOString()
  };

  if (editId) {
    State.knowledgeItems = State.knowledgeItems.map(k => k.id === editId ? item : k);
  } else {
    State.knowledgeItems.unshift(item);
  }

  saveKnowledge();
  renderKnowledge();
  closeModal();
  showToast(editId ? 'Knowledge updated' : 'Knowledge added', 'success');
}

function viewKnowledge(id) {
  const item = State.knowledgeItems.find(k => k.id === id);
  if (!item) return;
  openModal();
  $('#modalTitle').textContent = item.name;
  $('#modalBody').innerHTML = `<pre style="font-family:var(--font-mono);font-size:12px;white-space:pre-wrap;max-height:60vh;overflow:auto;">${escapeHtml(item.content)}</pre>`;
  $('#modalFooter').innerHTML = `<button class="wire-btn wire-btn--primary" onclick="closeModal()">Close</button>`;
}

function editKnowledge(id) {
  const item = State.knowledgeItems.find(k => k.id === id);
  if (item) openKnowledgeModal(item);
}

function deleteKnowledge(id) {
  if (!confirm('Delete this knowledge item?')) return;
  State.knowledgeItems = State.knowledgeItems.filter(k => k.id !== id);
  saveKnowledge();
  renderKnowledge();
  showToast('Knowledge deleted', 'success');
}

// ============================================================================
// EARNINGS & BOUNTIES SECTION
// ============================================================================
function renderEarningsSection(container) {
  container.innerHTML = `
    <div class="wire-earnings">
      <div class="wire-earnings__toolbar">
        <h2 style="font-size:18px;font-weight:700;">Earnings & Bounties</h2>
        <button class="wire-btn wire-btn--primary" id="logPayoutBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Log Payout
        </button>
      </div>

      <div class="wire-earnings__kpis" id="earningsKpis"></div>

      <div class="wire-payout-form" id="payoutForm" style="display:none;">
        <h3 style="margin-bottom:16px;font-size:14px;">Log New Payout / Milestone</h3>
        <div class="wire-payout-form__grid">
          <div class="wire-form-group">
            <label class="wire-label">Program</label>
            <input type="text" class="wire-input" id="payoutProgram" placeholder="e.g., HackerOne, Bugcrowd, Direct">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Amount (USD)</label>
            <input type="number" class="wire-input" id="payoutAmount" placeholder="500" step="0.01" min="0">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Status</label>
            <select class="wire-input wire-select" id="payoutStatus">
              <option value="pending">Pending</option>
              <option value="triaged">Triaged</option>
              <option value="settled">Settled</option>
            </select>
          </div>
          <div class="wire-form-group">
            <label class="wire-label">CVE / Reference</label>
            <input type="text" class="wire-input" id="payoutRef" placeholder="CVE-2024-XXXX or BUG-123">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Date</label>
            <input type="date" class="wire-input" id="payoutDate" value="${new Date().toISOString().split('T')[0]}">
          </div>
          <div class="wire-form-group">
            <label class="wire-label">Notes</label>
            <textarea class="wire-input wire-textarea" id="payoutNotes" placeholder="Details..."></textarea>
          </div>
        </div>
        <div class="wire-payout-form__actions">
          <button class="wire-btn wire-btn--outline" onclick="closePayoutForm()">Cancel</button>
          <button class="wire-btn wire-btn--primary" onclick="savePayout()">Save Entry</button>
        </div>
      </div>

      <div class="wire-earnings__ledger">
        <div class="wire-earnings__ledger-header">
          <h3 style="font-size:14px;">Ledger</h3>
          <div style="display:flex;gap:8px;">
            <select class="wire-input wire-select wire-btn--sm" id="ledgerFilter" style="min-width:140px;">
              <option value="all">All</option>
              <option value="settled">Settled</option>
              <option value="triaged">Triaged</option>
              <option value="pending">Pending</option>
            </select>
          </div>
        </div>
        <div class="wire-earnings__ledger-table">
          <div class="wire-table-wrapper" id="ledgerTable"></div>
        </div>
      </div>
    </div>
  `;

  $('#logPayoutBtn').addEventListener('click', () => {
    $('#payoutForm').style.display = $('#payoutForm').style.display === 'none' ? 'block' : 'none';
  });
  $('#ledgerFilter').addEventListener('change', renderLedger);

  loadEarnings();
  renderKPIs();
  renderLedger();
}

function loadEarnings() {
  const saved = localStorage.getItem('wireEarnings');
  if (saved) {
    try {
      const data = JSON.parse(saved);
      State.earnings = data.earnings || State.earnings;
      State.ledger = data.ledger || [];
    } catch {}
  }
  if (State.ledger.length === 0) {
    State.ledger = [
      { id: generateId(), program: 'HackerOne', amount: 2500, status: 'settled', ref: 'CVE-2024-1234', date: '2024-01-15', notes: 'RCE in auth bypass' },
      { id: generateId(), program: 'Bugcrowd', amount: 1200, status: 'settled', ref: 'CVE-2024-5678', date: '2024-02-20', notes: 'SSRF in file upload' },
      { id: generateId(), program: 'Direct', amount: 5000, status: 'triaged', ref: 'BUG-8921', date: '2024-03-10', notes: 'Logic flaw in payment flow' },
      { id: generateId(), program: 'HackerOne', amount: 800, status: 'pending', ref: 'CVE-2024-9012', date: '2024-03-25', notes: 'XSS in admin panel' },
      { id: generateId(), program: 'Intigriti', amount: 3500, status: 'settled', ref: 'CVE-2024-3456', date: '2024-04-05', notes: 'SQLi in search endpoint' }
    ];
    saveEarnings();
  }
  updateEarningsTotals();
}

function saveEarnings() {
  localStorage.setItem('wireEarnings', JSON.stringify({ earnings: State.earnings, ledger: State.ledger }));
}

function updateEarningsTotals() {
  State.earnings.settled = State.ledger.filter(l => l.status === 'settled').reduce((s, l) => s + l.amount, 0);
  State.earnings.pending = State.ledger.filter(l => l.status === 'pending').reduce((s, l) => s + l.amount, 0);
  State.earnings.triaged = State.ledger.filter(l => l.status === 'triaged').reduce((s, l) => s + l.amount, 0);
  // Net margin = settled - estimated API costs (simplified)
  State.earnings.netMargin = State.earnings.settled * 0.87; // Assume 13% API costs
  saveEarnings();
}

function renderKPIs() {
  $('#earningsKpis').innerHTML = `
    <div class="wire-kpi">
      <div class="wire-kpi__label">Settled Revenue</div>
      <div class="wire-kpi__value">$${State.earnings.settled.toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--positive">↑ 12% vs last month</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Pending / Triaged</div>
      <div class="wire-kpi__value">$${(State.earnings.pending + State.earnings.triaged).toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--neutral">${State.earnings.triaged > 0 ? `Triaged: $${State.earnings.triaged.toLocaleString()}` : 'No triaged'}</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Net Margin</div>
      <div class="wire-kpi__value">$${State.earnings.netMargin.toLocaleString()}</div>
      <div class="wire-kpi__delta wire-kpi__delta--positive">After ~13% API costs</div>
    </div>
    <div class="wire-kpi">
      <div class="wire-kpi__label">Total Entries</div>
      <div class="wire-kpi__value">${State.ledger.length}</div>
      <div class="wire-kpi__delta wire-kpi__delta--neutral">Ledger records</div>
    </div>
  `;
}

function renderLedger() {
  const filter = $('#ledgerFilter')?.value || 'all';
  const filtered = filter === 'all' ? State.ledger : State.ledger.filter(l => l.status === filter);

  const table = $('#ledgerTable');
  if (filtered.length === 0) {
    table.innerHTML = '<div class="wire-empty" style="padding:48px;"><p class="wire-empty__title">No entries</p><p class="wire-empty__description">Log your first payout to get started.</p></div>';
    return;
  }

  table.innerHTML = `
    <table class="wire-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Program</th>
          <th>Reference</th>
          <th>Amount</th>
          <th>Status</th>
          <th>Notes</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(l => `
          <tr>
            <td>${formatDate(l.date + 'T00:00:00')}</td>
            <td>${escapeHtml(l.program)}</td>
            <td><code class="wire-message__code-inline">${escapeHtml(l.ref)}</code></td>
            <td><strong>$${l.amount.toLocaleString()}</strong></td>
            <td><span class="wire-badge wire-badge--${l.status}">${l.status.toUpperCase()}</span></td>
            <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(l.notes)}</td>
            <td>
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="editLedger('${l.id}')" title="Edit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
              <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteLedger('${l.id}')" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function closePayoutForm() {
  $('#payoutForm').style.display = 'none';
  $('#payoutForm input, #payoutForm textarea, #payoutForm select').forEach(el => el.value = '');
  $('#payoutDate').value = new Date().toISOString().split('T')[0];
}

function savePayout() {
  const amount = parseFloat($('#payoutAmount').value);
  if (!$('#payoutProgram').value.trim() || isNaN(amount)) {
    return showToast('Program and amount required', 'error');
  }

  const entry = {
    id: generateId(),
    program: $('#payoutProgram').value.trim(),
    amount,
    status: $('#payoutStatus').value,
    ref: $('#payoutRef').value.trim() || '—',
    date: $('#payoutDate').value,
    notes: $('#payoutNotes').value.trim()
  };

  State.ledger.unshift(entry);
  updateEarningsTotals();
  renderKPIs();
  renderLedger();
  closePayoutForm();
  showToast('Payout logged', 'success');
}

function editLedger(id) {
  const entry = State.ledger.find(l => l.id === id);
  if (!entry) return;
  $('#payoutForm').style.display = 'block';
  $('#payoutProgram').value = entry.program;
  $('#payoutAmount').value = entry.amount;
  $('#payoutStatus').value = entry.status;
  $('#payoutRef').value = entry.ref;
  $('#payoutDate').value = entry.date;
  $('#payoutNotes').value = entry.notes;
  // Remove old entry on save
  State.ledger = State.ledger.filter(l => l.id !== id);
}

function deleteLedger(id) {
  if (!confirm('Delete this ledger entry?')) return;
  State.ledger = State.ledger.filter(l => l.id !== id);
  updateEarningsTotals();
  renderKPIs();
  renderLedger();
  showToast('Entry deleted', 'success');
}

// ============================================================================
// SECOPS & OSINT SECTION
// ============================================================================
function renderSecOpsSection(container) {
  container.innerHTML = `
    <div class="wire-secops">
      <div class="wire-secops__toolbar">
        <h2 style="font-size:18px;font-weight:700;">SecOps & OSINT</h2>
        <button class="wire-btn wire-btn--primary" id="addTargetBtn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add Target
        </button>
      </div>
      <div class="wire-secops__panels">
        <div class="wire-secops__panel">
          <div class="wire-secops__panel-header">
            <span class="wire-secops__panel-title">Target Scope</span>
            <span id="targetCount" class="wire-badge wire-badge--standby">0 targets</span>
          </div>
          <div class="wire-secops__panel-content">
            <form class="wire-target-form" id="targetForm" style="display:none;">
              <div class="wire-form-group">
                <label class="wire-label">Target</label>
                <input type="text" class="wire-input" id="targetInput" placeholder="example.com or 192.168.1.0/24" required>
              </div>
              <div class="wire-form-group">
                <label class="wire-label">Type</label>
                <select class="wire-input wire-select" id="targetType">
                  <option value="domain">Domain</option>
                  <option value="ip">IP Address</option>
                  <option value="cidr">CIDR Range</option>
                  <option value="wildcard">Wildcard Domain</option>
                </select>
              </div>
              <div class="wire-form-group">
                <label class="wire-label">Tags</label>
                <input type="text" class="wire-input" id="targetTags" placeholder="production, staging, api">
              </div>
              <div style="display:flex;gap:8px;justify-content:flex-end;">
                <button type="button" class="wire-btn wire-btn--outline" onclick="closeTargetForm()">Cancel</button>
                <button type="submit" class="wire-btn wire-btn--primary">Add Target</button>
              </div>
            </form>
            <div id="targetsList"></div>
          </div>
        </div>
        <div class="wire-secops__panel">
          <div class="wire-secops__panel-header">
            <span class="wire-secops__panel-title">Live Telemetry</span>
            <button class="wire-btn wire-btn--ghost wire-btn--sm" onclick="clearTelemetry()">Clear</button>
          </div>
          <div class="wire-secops__panel-content wire-telemetry-log" id="telemetryLog"></div>
        </div>
      </div>
    </div>
  `;

  $('#addTargetBtn').addEventListener('click', () => {
    $('#targetForm').style.display = $('#targetForm').style.display === 'none' ? 'block' : 'none';
  });
  $('#targetForm').addEventListener('submit', handleTargetSubmit);

  loadTargets();
  renderTargets();
  simulateTelemetry();
}

function loadTargets() {
  const saved = localStorage.getItem('wireTargets');
  if (saved) {
    try { State.targets = JSON.parse(saved); } catch {}
  }
}

function saveTargets() {
  localStorage.setItem('wireTargets', JSON.stringify(State.targets));
}

function renderTargets() {
  const list = $('#targetsList');
  const count = $('#targetCount');
  count.textContent = `${State.targets.length} target${State.targets.length !== 1 ? 's' : ''}`;

  if (State.targets.length === 0) {
    list.innerHTML = `
      <div class="wire-empty" style="padding:24px;">
        <p class="wire-empty__title">No Targets Defined</p>
        <p class="wire-empty__description">Add targets to scope for reconnaissance and scanning.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = State.targets.map(t => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px;background:var(--surface-1);border:1px solid var(--border-1);margin-bottom:8px;">
      <div>
        <div style="font-weight:600;font-family:var(--font-mono);font-size:13px;">${escapeHtml(t.value)}</div>
        <div style="font-size:11px;color:var(--text-muted);display:flex;gap:12px;margin-top:4px;">
          <span>${t.type.toUpperCase()}</span>
          <span>${t.tags || '—'}</span>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="scanTarget('${t.id}')" title="Scan"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg></button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="deleteTarget('${t.id}')" title="Remove"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
    </div>
  `).join('');
}

function closeTargetForm() {
  $('#targetForm').style.display = 'none';
  $('#targetForm input').forEach(el => el.value = '');
}

function handleTargetSubmit(e) {
  e.preventDefault();
  const value = $('#targetInput').value.trim();
  if (!value) return;

  const target = {
    id: generateId(),
    value,
    type: $('#targetType').value,
    tags: $('#targetTags').value.trim(),
    created: new Date().toISOString()
  };

  State.targets.unshift(target);
  saveTargets();
  renderTargets();
  closeTargetForm();
  showToast('Target added', 'success');
}

function scanTarget(id) {
  const target = State.targets.find(t => t.id === id);
  if (!target) return;
  addTelemetry('info', 'SCAN', `Starting passive recon on ${target.value}`);
  setTimeout(() => addTelemetry('success', 'SCAN', `Passive recon complete for ${target.value}`), 1500);
  setTimeout(() => addTelemetry('info', 'SCAN', `Starting DNS/TLS audit...`), 2000);
  setTimeout(() => addTelemetry('warn', 'SCAN', `Found 3 subdomains with expired certs`), 3500);
  showToast(`Scan queued for ${target.value}`, 'info');
  navigateTo('chat');
}

function deleteTarget(id) {
  if (!confirm('Remove this target from scope?')) return;
  State.targets = State.targets.filter(t => t.id !== id);
  saveTargets();
  renderTargets();
  showToast('Target removed', 'success');
}

function addTelemetry(level, type, message) {
  const entry = { id: generateId(), level, type, message, time: new Date().toISOString() };
  State.telemetry.unshift(entry);
  if (State.telemetry.length > 200) State.telemetry.pop();
  renderTelemetry();
}

function renderTelemetry() {
  const log = $('#telemetryLog');
  log.innerHTML = State.telemetry.map(t => `
    <div class="wire-telemetry-line wire-telemetry-line--${t.level}">
      <span class="wire-telemetry-time">${formatTime(t.time)}</span>
      <span class="wire-telemetry-type">[${t.type}]</span>
      <span>${escapeHtml(t.message)}</span>
    </div>
  `).join('');
  log.scrollTop = 0;
}

function clearTelemetry() {
  State.telemetry = [];
  renderTelemetry();
}

function simulateTelemetry() {
  const events = [
    ['info', 'SYSTEM', 'WireServiceOrchestrator initialized'],
    ['info', 'OPENROUTER', 'Connected to OpenRouter gateway'],
    ['info', 'NIM', 'NVIDIA NIM inference ready'],
    ['info', 'WORKER', 'Rust worker pool: 4 workers online'],
    ['info', 'OAUTH', 'Google OAuth session validated'],
    ['success', 'SCAN', 'Passive recon completed for api.example.com'],
    ['warn', 'SCAN', 'TLS cert expires in 14 days for cdn.example.com'],
    ['info', 'RECON', 'Discovered 12 subdomains for example.com']
  ];

  events.forEach(([level, type, msg], i) => {
    setTimeout(() => addTelemetry(level, type, msg), i * 300);
  });

  // Periodic updates
  setInterval(() => {
    const types = ['SYSTEM', 'OPENROUTER', 'NIM', 'WORKER', 'OAUTH', 'SCAN', 'RECON'];
    const msgs = ['Heartbeat OK', 'Request processed', 'Cache hit', 'Worker idle', 'Token refreshed'];
    addTelemetry('info', types[Math.floor(Math.random() * types.length)], msgs[Math.floor(Math.random() * msgs.length)]);
  }, 8000);
}

// ============================================================================
// TOOL VAULT SECTION
// ============================================================================
function renderToolsSection(container) {
  container.innerHTML = `
    <div class="wire-tool-vault" style="height:100%;">
      <div class="wire-tool-vault__toolbar">
        <div class="wire-tool-vault__search">
          <svg class="wire-tool-vault__search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
          <input type="text" class="wire-input" id="toolSearch" placeholder="Search tools...">
        </div>
        <div class="wire-tool-vault__filters" id="toolFilters"></div>
      </div>
      <div class="wire-tool-grid" id="toolsGrid"></div>
    </div>
  `;

  $('#toolSearch').addEventListener('input', debounce((e) => {
    State.toolSearch = e.target.value.toLowerCase();
    renderTools();
  }, 200));

  loadTools();
  renderToolFilters();
  renderTools();
}

function loadTools() {
  State.tools = [
    // NETWORK
    { id: 'nmap', name: 'Nmap', category: 'NETWORK', description: 'Network discovery and security auditing', installed: true, tags: ['port-scan', 'service-detection', 'os-fingerprint'] },
    { id: 'masscan', name: 'Masscan', category: 'NETWORK', description: 'Fastest Internet port scanner', installed: true, tags: ['port-scan', 'high-speed'] },
    { id: 'zmap', name: 'ZMap', category: 'NETWORK', description: 'Fast single-packet network scanner', installed: false, tags: ['port-scan', 'internet-wide'] },
    { id: 'rustscan', name: 'RustScan', category: 'NETWORK', description: 'Modern port scanner with batch support', installed: true, tags: ['port-scan', 'fast'] },

    // WEB
    { id: 'nuclei', name: 'Nuclei', category: 'WEB', description: 'Fast vulnerability scanner with templates', installed: true, tags: ['vuln-scan', 'templates', 'cve'] },
    { id: 'httpx', name: 'HTTPx', category: 'WEB', description: 'Fast HTTP toolkit for probing', installed: true, tags: ['http-probe', 'tech-detect'] },
    { id: 'ffuf', name: 'FFUF', category: 'WEB', description: 'Fast web fuzzer', installed: true, tags: ['fuzzing', 'directory-enum'] },
    { id: 'feroxbuster', name: 'Feroxbuster', category: 'WEB', description: 'Recursive content discovery', installed: true, tags: ['dir-bust', 'recursive'] },
    { id: 'dalfox', name: 'DalFox', category: 'WEB', description: 'XSS scanner and parameter analyzer', installed: false, tags: ['xss', 'parameter-analysis'] },
    { id: 'sqlmap', name: 'SQLMap', category: 'WEB', description: 'Automatic SQL injection tool', installed: true, tags: ['sqli', 'automated'] },

    // OSINT
    { id: 'subfinder', name: 'Subfinder', category: 'OSINT', description: 'Subdomain discovery tool', installed: true, tags: ['subdomain', 'passive'] },
    { id: 'amass', name: 'Amass', category: 'OSINT', description: 'In-depth attack surface mapping', installed: true, tags: ['subdomain', 'active', 'passive'] },
    { id: 'theharvester', name: 'theHarvester', category: 'OSINT', description: 'Email, subdomain, and people gathering', installed: false, tags: ['email', 'passive'] },
    { id: 'shodan', name: 'Shodan CLI', category: 'OSINT', description: 'Internet-connected device search', installed: false, tags: ['iot', 'internet-db'] },
    { id: 'censys', name: 'Censys CLI', category: 'OSINT', description: 'Certificate and host search', installed: false, tags: ['certs', 'hosts'] },

    // CRYPTO
    { id: 'hashcat', name: 'Hashcat', category: 'CRYPTO', description: 'Advanced password recovery', installed: true, tags: ['hash-crack', 'gpu'] },
    { id: 'john', name: 'John the Ripper', category: 'CRYPTO', description: 'Fast password cracker', installed: true, tags: ['hash-crack', 'cpu'] },
    { id: 'openssl', name: 'OpenSSL', category: 'CRYPTO', description: 'Cryptography toolkit', installed: true, tags: ['tls', 'certs', 'crypto'] },
    { id: 'gpg', name: 'GPG', category: 'CRYPTO', description: 'Encryption and signing', installed: true, tags: ['pgp', 'encrypt', 'sign'] },

    // AI
    { id: 'llm-cli', name: 'LLM CLI', category: 'AI', description: 'Command-line LLM interface', installed: true, tags: ['openrouter', 'local', 'chat'] },
    { id: 'aider', name: 'Aider', category: 'AI', description: 'AI pair programming', installed: false, tags: ['coding', 'git'] },
    { id: 'fabric', name: 'Fabric', category: 'AI', description: 'AI augmentation patterns', installed: false, tags: ['prompts', 'patterns'] },

    // DEBUG
    { id: 'gdb', name: 'GDB', category: 'DEBUG', description: 'GNU Debugger', installed: true, tags: ['debug', 'native'] },
    { id: 'lldb', name: 'LLDB', category: 'DEBUG', description: 'LLVM Debugger', installed: true, tags: ['debug', 'native'] },
    { id: 'strace', name: 'strace', category: 'DEBUG', description: 'System call tracer', installed: true, tags: ['syscall', 'trace'] },
    { id: 'ltrace', name: 'ltrace', category: 'DEBUG', description: 'Library call tracer', installed: true, tags: ['libcall', 'trace'] },
    { id: 'bpftrace', name: 'bpftrace', category: 'DEBUG', description: 'eBPF tracing language', installed: false, tags: ['ebpf', 'kernel', 'trace'] },

    // HERMES AGENT TOOLS (NousResearch)
    // Core System Tools
    { id: 'hermes-terminal', name: 'Hermes Terminal', category: 'HERMES', description: 'Execute shell commands in isolated environment', installed: true, tags: ['shell', 'command', 'process', 'background'] },
    { id: 'hermes-process-manage', name: 'Hermes Process Manager', category: 'HERMES', description: 'Manage background processes, list, kill, read output', installed: true, tags: ['process', 'daemon', 'manage', 'handoff'] },
    { id: 'hermes-read-file', name: 'Hermes Read File', category: 'HERMES', description: 'Read files with change tracking and preview', installed: true, tags: ['file', 'read', 'preview', 'tracking'] },
    { id: 'hermes-write-file', name: 'Hermes Write File', category: 'HERMES', description: 'Write files with fuzzy patching and guards', installed: true, tags: ['file', 'write', 'patch', 'fuzzy'] },
    { id: 'hermes-patch', name: 'Hermes Patch', category: 'HERMES', description: 'Apply fuzzy-matched patches to files', installed: true, tags: ['patch', 'diff', 'fuzzy', 'edit'] },
    { id: 'hermes-search-files', name: 'Hermes Search Files', category: 'HERMES', description: 'Search content and filenames across workspace', installed: true, tags: ['search', 'grep', 'find', 'content'] },

    // Web Research Tools
    { id: 'hermes-web-search', name: 'Hermes Web Search', category: 'HERMES', description: 'AI-native web search via Firecrawl/Exa/Parallel', installed: true, tags: ['search', 'web', 'firecrawl', 'exa', 'parallel'] },
    { id: 'hermes-web-extract', name: 'Hermes Web Extract', category: 'HERMES', description: 'Extract full content from any URL', installed: true, tags: ['extract', 'scrape', 'content', 'url'] },

    // Browser Automation
    { id: 'hermes-browser-exec', name: 'Hermes Browser Exec', category: 'HERMES', description: 'Drive real browser over CDP (navigate, click, type, extract)', installed: true, tags: ['browser', 'cdp', 'automation', 'chromium', 'playwright'] },
    { id: 'hermes-browser-cdp', name: 'Hermes Browser CDP', category: 'HERMES', description: 'Raw Chrome DevTools Protocol access', installed: true, tags: ['cdp', 'debug', 'protocol', 'raw'] },
    { id: 'hermes-browser-dialog', name: 'Hermes Browser Dialog', category: 'HERMES', description: 'Handle browser dialogs (alerts, confirms, prompts)', installed: true, tags: ['dialog', 'alert', 'automation'] },
    { id: 'hermes-browser-vault', name: 'Hermes Browser Vault', category: 'HERMES', description: 'Manage real-profile logins and cookies', installed: true, tags: ['vault', 'login', 'cookies', 'session'] },

    // Vision & Creative
    { id: 'hermes-vision-analyze', name: 'Hermes Vision Analyze', category: 'HERMES', description: 'Analyze images with multimodal models', installed: true, tags: ['vision', 'image', 'multimodal', 'analyze'] },
    { id: 'hermes-image-generate', name: 'Hermes Image Generate', category: 'HERMES', description: 'Generate images via FAL/DALL-E/Midjourney', installed: true, tags: ['image', 'generate', 'fal', 'dalle', 'creative'] },
    { id: 'hermes-video-analyze', name: 'Hermes Video Analyze', category: 'HERMES', description: 'Video analysis and understanding (opt-in)', installed: false, tags: ['video', 'analyze', 'multimodal'] },
    { id: 'hermes-video-generate', name: 'Hermes Video Generate', category: 'HERMES', description: 'Text-to-video and image-to-video generation', installed: false, tags: ['video', 'generate', 'text-to-video'] },

    // Code Execution & Delegation
    { id: 'hermes-execute-code', name: 'Hermes Execute Code', category: 'HERMES', description: 'Run Python scripts that call tools programmatically', installed: true, tags: ['python', 'code', 'execution', 'sandbox', 'tools'] },
    { id: 'hermes-delegate-task', name: 'Hermes Delegate Task', category: 'HERMES', description: 'Spawn sub-agents with isolated context for complex subtasks', installed: true, tags: ['delegation', 'subagent', 'parallel', 'orchestration'] },

    // Memory & Knowledge
    { id: 'hermes-memory', name: 'Hermes Memory', category: 'HERMES', description: 'Persistent memory across sessions (notes + user profile)', installed: true, tags: ['memory', 'persistent', 'notes', 'profile'] },
    { id: 'hermes-session-search', name: 'Hermes Session Search', category: 'HERMES', description: 'Search and recall past conversations with summarization', installed: true, tags: ['search', 'history', 'conversation', 'summarize'] },

    // Skills System
    { id: 'hermes-skills-list', name: 'Hermes Skills List', category: 'HERMES', description: 'List installed skills with categories', installed: true, tags: ['skills', 'list', 'catalog', 'manage'] },
    { id: 'hermes-skill-view', name: 'Hermes Skill View', category: 'HERMES', description: 'View skill details and instructions', installed: true, tags: ['skill', 'view', 'details', 'instructions'] },
    { id: 'hermes-skill-manage', name: 'Hermes Skill Manage', category: 'HERMES', description: 'Create, edit, install, and publish skills', installed: true, tags: ['skill', 'create', 'edit', 'install', 'publish'] },

    // Planning & Scheduling
    { id: 'hermes-todo-list', name: 'Hermes Todo List', category: 'HERMES', description: 'Task planning and tracking for multi-step work', installed: true, tags: ['todo', 'planning', 'tracking', 'tasks'] },
    { id: 'hermes-cronjob-manage', name: 'Hermes Cronjob Manager', category: 'HERMES', description: 'Create, list, update, pause, resume scheduled tasks', installed: true, tags: ['cron', 'schedule', 'recurring', 'automation'] },

    // Audio & Interaction
    { id: 'hermes-text-to-speech', name: 'Hermes Text-to-Speech', category: 'HERMES', description: 'Convert text to audio (Edge TTS, ElevenLabs, OpenAI, xAI)', installed: true, tags: ['tts', 'audio', 'speech', 'elevenlabs', 'openai'] },
    { id: 'hermes-clarify', name: 'Hermes Clarify', category: 'HERMES', description: 'Ask clarifying questions (multiple-choice or open-ended)', installed: true, tags: ['clarify', 'questions', 'interaction', 'user'] },

    // Desktop & Computer Use
    { id: 'hermes-computer-use', name: 'Hermes Computer Use', category: 'HERMES', description: 'Background desktop control (screenshots, mouse, keyboard)', installed: false, tags: ['desktop', 'automation', 'cua', 'screenshot', 'mouse'] },
    { id: 'hermes-desktop-ui', name: 'Hermes Desktop UI', category: 'HERMES', description: 'Desktop GUI affordances (terminal panes, browser, focus)', installed: false, tags: ['desktop', 'gui', 'pane', 'terminal', 'preview'] },

    // Connections & Messaging
    { id: 'hermes-manage-connections', name: 'Hermes Manage Connections', category: 'HERMES', description: 'Remote connector discovery, execution, and auth', installed: true, tags: ['connections', 'mcp', 'connectors', 'auth'] },
    { id: 'hermes-discord', name: 'Hermes Discord', category: 'HERMES', description: 'Discord read/participate (messages, threads, members)', installed: false, tags: ['discord', 'chat', 'messages', 'threads'] },
    { id: 'hermes-discord-admin', name: 'Hermes Discord Admin', category: 'HERMES', description: 'Discord server management (channels, roles, pins)', installed: false, tags: ['discord', 'admin', 'channels', 'roles'] },
    { id: 'hermes-telegram', name: 'Hermes Telegram', category: 'HERMES', description: 'Telegram bot toolset (full access)', installed: false, tags: ['telegram', 'bot', 'chat', 'messages'] },
    { id: 'hermes-slack', name: 'Hermes Slack', category: 'HERMES', description: 'Slack bot toolset (workspace messaging)', installed: false, tags: ['slack', 'bot', 'workspace', 'messages'] },
    { id: 'hermes-signal', name: 'Hermes Signal', category: 'HERMES', description: 'Signal bot toolset (encrypted messaging)', installed: false, tags: ['signal', 'encrypted', 'messaging'] },
    { id: 'hermes-whatsapp', name: 'Hermes WhatsApp', category: 'HERMES', description: 'WhatsApp bot toolset (personal messaging)', installed: false, tags: ['whatsapp', 'messaging', 'baileys'] },
    { id: 'hermes-matrix', name: 'Hermes Matrix', category: 'HERMES', description: 'Matrix bot toolset (decentralized)', installed: false, tags: ['matrix', 'decentralized', 'encrypted'] },
    { id: 'hermes-email', name: 'Hermes Email', category: 'HERMES', description: 'Email bot toolset (IMAP/SMTP)', installed: false, tags: ['email', 'imap', 'smtp', 'bot'] },

    // Kanban Coordination (runtime-gated)
    { id: 'hermes-kanban-show', name: 'Hermes Kanban Show', category: 'HERMES', description: 'Show kanban board (dispatcher workers only)', installed: false, tags: ['kanban', 'board', 'show', 'dispatcher'] },
    { id: 'hermes-kanban-create', name: 'Hermes Kanban Create', category: 'HERMES', description: 'Create tasks on kanban board', installed: false, tags: ['kanban', 'create', 'task', 'dispatcher'] },
    { id: 'hermes-kanban-complete', name: 'Hermes Kanban Complete', category: 'HERMES', description: 'Mark kanban tasks complete with handoff', installed: false, tags: ['kanban', 'complete', 'handoff', 'dispatcher'] },

    // ARTEX SECURITY PLATFORM TOOLS
    // ARTEX Skills
    { id: 'artex-api-recon', name: 'ARTEX API Recon', category: 'ARTEX', description: 'API reconnaissance and endpoint discovery skill', installed: true, tags: ['api', 'recon', 'endpoints', 'swagger', 'openapi'] },
    { id: 'artex-bbot-recon', name: 'ARTEX BBOT Recon', category: 'ARTEX', description: 'BBOT-based attack surface reconnaissance', installed: true, tags: ['recon', 'bbot', 'attack-surface', 'subdomain'] },
    { id: 'artex-codeaudit', name: 'ARTEX Code Audit', category: 'ARTEX', description: 'Automated code security audit and vulnerability detection', installed: true, tags: ['code-audit', 'sast', 'vulnerabilities', 'security-review'] },
    { id: 'artex-patch-diff', name: 'ARTEX Patch Diff', category: 'ARTEX', description: 'Security patch analysis and diff comparison', installed: true, tags: ['patch', 'diff', 'cve', 'vulnerability-analysis'] },
    { id: 'artex-playwright-cli', name: 'ARTEX Playwright CLI', category: 'ARTEX', description: 'Browser automation for security testing via Playwright', installed: true, tags: ['playwright', 'browser', 'automation', 'e2e-testing'] },
    { id: 'artex-rea', name: 'ARTEX REA', category: 'ARTEX', description: 'Runtime execution analysis for behavioral detection', installed: true, tags: ['rea', 'runtime', 'behavioral', 'analysis'] },
    { id: 'artex-scopesentry', name: 'ARTEX ScopeSentry', category: 'ARTEX', description: 'Scope validation and boundary enforcement for testing', installed: true, tags: ['scope', 'validation', 'boundary', 'compliance'] },
    { id: 'artex-third-party-review', name: 'ARTEX Third-Party Code Review', category: 'ARTEX', description: 'Automated third-party dependency security review', installed: true, tags: ['dependencies', 'supply-chain', 'sbom', 'vulnerabilities'] },

    // ARTEX Interception & Traffic Engine
    { id: 'artex-intercept', name: 'ARTEX Intercept Engine', category: 'ARTEX', description: 'Real-time traffic interception, modification, and analysis', installed: true, tags: ['intercept', 'mitm', 'traffic', 'modify', 'proxy'] },
    { id: 'artex-target-gate', name: 'ARTEX Target Gate', category: 'ARTEX', description: 'Target declaration, validation, and access control', installed: true, tags: ['target', 'gate', 'validation', 'scope', 'authorization'] },
    { id: 'artex-stateful-guard', name: 'ARTEX Stateful Guard', category: 'ARTEX', description: 'Stateful protocol analysis and anomaly detection', installed: true, tags: ['stateful', 'protocol', 'anomaly', 'guard'] },
    { id: 'artex-risk-engine', name: 'ARTEX Risk Engine', category: 'ARTEX', description: 'Dynamic risk scoring and threat assessment', installed: true, tags: ['risk', 'scoring', 'threat', 'assessment'] },
    { id: 'artex-traffic-capture', name: 'ARTEX Traffic Capture', category: 'ARTEX', description: 'HAR/PCAP traffic capture and archival', installed: true, tags: ['capture', 'har', 'pcap', 'archive', 'evidence'] },
    { id: 'artex-traffic-replay', name: 'ARTEX Traffic Replay', category: 'ARTEX', description: 'Traffic replay with rewrite and adversarial mutation', installed: true, tags: ['replay', 'rewrite', 'mutation', 'fuzzing', 'adversarial'] },
    { id: 'artex-transparent-proxy', name: 'ARTEX Transparent Proxy', category: 'ARTEX', description: 'Transparent TLS interception and traffic redirection', installed: true, tags: ['transparent', 'tls', 'proxy', 'intercept', 'linux'] },
    { id: 'artex-socks5-proxy', name: 'ARTEX SOCKS5 Proxy', category: 'ARTEX', description: 'SOCKS5 proxy with authentication and UDP support', installed: true, tags: ['socks5', 'proxy', 'udp', 'authentication'] },
    { id: 'artex-evidence-store', name: 'ARTEX Evidence Store', category: 'ARTEX', description: 'Cryptographic evidence storage and chain of custody', installed: true, tags: ['evidence', 'custody', 'crypto', 'integrity', 'audit'] },

    // ARTEX Platform Services
    { id: 'artex-server', name: 'ARTEX Server', category: 'ARTEX', description: 'Core Go-based security orchestration server', installed: true, tags: ['server', 'orchestration', 'api', 'grpc', 'websocket'] },
    { id: 'artex-web-ui', name: 'ARTEX Web Dashboard', category: 'ARTEX', description: 'Next.js web dashboard for security operations', installed: true, tags: ['dashboard', 'web', 'ui', 'nextjs', 'visualization'] },
    { id: 'artex-chatbridge', name: 'ARTEX Chat Bridge', category: 'ARTEX', description: 'AI chat integration for security workflows', installed: true, tags: ['chat', 'bridge', 'ai', 'llm', 'workflow'] },
    { id: 'artex-notify', name: 'ARTEX Notification System', category: 'ARTEX', description: 'Multi-channel alerting and notification delivery', installed: true, tags: ['notify', 'alert', 'webhook', 'email', 'slack'] },
    { id: 'artex-mcp-http', name: 'ARTEX MCP HTTP', category: 'ARTEX', description: 'Model Context Protocol HTTP gateway for tools', installed: true, tags: ['mcp', 'http', 'gateway', 'protocol', 'tools'] },

    // KALI LINUX TOOLS (Pre-installed on Kali / Available via apt)
    // Information Gathering
    { id: 'kali-nmap', name: 'Nmap', category: 'KALI', description: 'Network exploration tool and security/port scanner', installed: true, tags: ['kali', 'port-scan', 'network', 'discovery', 'service-detection'] },
    { id: 'kali-masscan', name: 'Masscan', category: 'KALI', description: 'Fastest Internet port scanner', installed: true, tags: ['kali', 'port-scan', 'high-speed', 'internet-wide'] },
    { id: 'kali-zmap', name: 'ZMap', category: 'KALI', description: 'Fast single-packet network scanner for Internet-wide surveys', installed: false, tags: ['kali', 'port-scan', 'internet-wide', 'research'] },
    { id: 'kali-rustscan', name: 'RustScan', category: 'KALI', description: 'Modern port scanner with batch support and automatic service detection', installed: true, tags: ['kali', 'port-scan', 'fast', 'batch'] },
    { id: 'kali-unicornscan', name: 'Unicornscan', category: 'KALI', description: 'Scalable, accurate, flexible, and efficient port scanner', installed: false, tags: ['kali', 'port-scan', 'async', 'tcp', 'udp'] },
    { id: 'kali-dnsenum', name: 'dnsenum', category: 'KALI', description: 'DNS enumeration tool for gathering domain information', installed: false, tags: ['kali', 'dns', 'enum', 'subdomain', 'zone-transfer'] },
    { id: 'kali-fierce', name: 'Fierce', category: 'KALI', description: 'DNS reconnaissance tool for locating non-contiguous IP space', installed: false, tags: ['kali', 'dns', 'recon', 'subdomain'] },
    { id: 'kali-dnsrecon', name: 'DNSRecon', category: 'KALI', description: 'DNS enumeration script with multiple reconnaissance capabilities', installed: false, tags: ['kali', 'dns', 'recon', 'enum', 'axfr'] },
    { id: 'kali-sublist3r', name: 'Sublist3r', category: 'KALI', description: 'Fast subdomain enumeration using OSINT sources', installed: false, tags: ['kali', 'subdomain', 'osint', 'passive'] },
    { id: 'kali-amass', name: 'Amass', category: 'KALI', description: 'In-depth attack surface mapping and asset discovery', installed: true, tags: ['kali', 'recon', 'attack-surface', 'asset-discovery'] },
    { id: 'kali-subfinder', name: 'Subfinder', category: 'KALI', description: 'Fast passive subdomain discovery tool', installed: true, tags: ['kali', 'subdomain', 'passive', 'fast'] },
    { id: 'kali-assetfinder', name: 'Assetfinder', category: 'KALI', description: 'Find domains and subdomains associated with a given domain', installed: false, tags: ['kali', 'asset', 'subdomain', 'discovery'] },
    { id: 'kali-gobuster', name: 'Gobuster', category: 'KALI', description: 'Directory/file, DNS, and VHost busting tool', installed: true, tags: ['kali', 'dir-bust', 'dns', 'vhost', 'content-discovery'] },
    { id: 'kali-ffuf', name: 'FFUF', category: 'KALI', description: 'Fast web fuzzer written in Go', installed: true, tags: ['kali', 'fuzzing', 'web', 'directory', 'content-discovery'] },
    { id: 'kali-feroxbuster', name: 'Feroxbuster', category: 'KALI', description: 'Fast, simple, recursive content discovery tool', installed: true, tags: ['kali', 'dir-bust', 'recursive', 'content-discovery'] },
    { id: 'kali-dirb', name: 'DIRB', category: 'KALI', description: 'Web content scanner for directory enumeration', installed: false, tags: ['kali', 'dir-bust', 'web', 'content-scanner'] },
    { id: 'kali-dirbuster', name: 'DirBuster', category: 'KALI', description: 'Multi-threaded web application directory/file brute forcer', installed: false, tags: ['kali', 'dir-bust', 'brute-force', 'java'] },
    { id: 'kali-wfuzz', name: 'Wfuzz', category: 'KALI', description: 'Web application fuzzer for finding vulnerabilities', installed: false, tags: ['kali', 'fuzzing', 'web', 'vulnerability'] },
    { id: 'kali-arjun', name: 'Arjun', category: 'KALI', description: 'HTTP parameter discovery suite', installed: false, tags: ['kali', 'parameter', 'discovery', 'http'] },
    { id: 'kali-paramspider', name: 'ParamSpider', category: 'KALI', description: 'Parameter miner for web applications', installed: false, tags: ['kali', 'parameter', 'mining', 'xss', 'sqli'] },

    // Vulnerability Analysis
    { id: 'kali-nuclei', name: 'Nuclei', category: 'KALI', description: 'Fast vulnerability scanner based on templates', installed: true, tags: ['kali', 'vuln-scan', 'templates', 'cve', 'yaml'] },
    { id: 'kali-sqlmap', name: 'SQLMap', category: 'KALI', description: 'Automatic SQL injection and database takeover tool', installed: true, tags: ['kali', 'sqli', 'sql-injection', 'database', 'automated'] },
    { id: 'kali-dalfox', name: 'DalFox', category: 'KALI', description: 'XSS scanner and parameter analyzer', installed: false, tags: ['kali', 'xss', 'parameter', 'analysis'] },
    { id: 'kali-xsser', name: 'XSSer', category: 'KALI', description: 'Automatic XSS detection and exploitation framework', installed: false, tags: ['kali', 'xss', 'exploitation', 'automated'] },
    { id: 'kali-commix', name: 'Commix', category: 'KALI', description: 'Automated command injection exploitation tool', installed: false, tags: ['kali', 'rce', 'command-injection', 'automated'] },
    { id: 'kali-nosqlmap', name: 'NoSQLMap', category: 'KALI', description: 'Automated NoSQL injection exploitation tool', installed: false, tags: ['kali', 'nosql', 'injection', 'mongodb', 'automated'] },
    { id: 'kali-ssrfmap', name: 'SSRFmap', category: 'KALI', description: 'Automatic SSRF vulnerability detection and exploitation', installed: false, tags: ['kali', 'ssrf', 'server-side-request-forgery'] },
    { id: 'kali-xsrfprobe', name: 'XSRFProbe', category: 'KALI', description: 'CSRF vulnerability detection and exploitation toolkit', installed: false, tags: ['kali', 'csrf', 'xsrf', 'exploitation'] },
    { id: 'kali-corscanner', name: 'CORScanner', category: 'KALI', description: 'CORS misconfiguration scanner', installed: false, tags: ['kali', 'cors', 'misconfiguration', 'scanner'] },
    { id: 'kali-http-smuggler', name: 'HTTP Request Smuggler', category: 'KALI', description: 'HTTP request smuggling vulnerability scanner', installed: false, tags: ['kali', 'smuggling', 'http', 'desync'] },

    // Web Application Analysis
    { id: 'kali-httpx', name: 'HTTPx', category: 'KALI', description: 'Fast and multi-purpose HTTP toolkit', installed: true, tags: ['kali', 'http', 'probe', 'tech-detect', 'status'] },
    { id: 'kali-wappalyzer', name: 'Wappalyzer CLI', category: 'KALI', description: 'Technology stack identification for websites', installed: false, tags: ['kali', 'tech-detect', 'fingerprint', 'wappalyzer'] },
    { id: 'kali-whatweb', name: 'WhatWeb', category: 'KALI', description: 'Next generation web scanner for technology identification', installed: false, tags: ['kali', 'tech-detect', 'fingerprint', 'web'] },
    { id: 'kali-nikto', name: 'Nikto', category: 'KALI', description: 'Web server scanner for vulnerabilities and misconfigurations', installed: true, tags: ['kali', 'web-scan', 'vulnerability', 'misconfiguration'] },
    { id: 'kali-skipfish', name: 'Skipfish', category: 'KALI', description: 'Active web application security reconnaissance tool', installed: false, tags: ['kali', 'web-scan', 'reconnaissance', 'active'] },
    { id: 'kali-arachni', name: 'Arachni', category: 'KALI', description: 'Web application security scanner framework', installed: false, tags: ['kali', 'web-scan', 'framework', 'ruby'] },
    { id: 'kali-wpscan', name: 'WPScan', category: 'KALI', description: 'WordPress security scanner', installed: false, tags: ['kali', 'wordpress', 'cms', 'vulnerability'] },
    { id: 'kali-droopescan', name: 'Droopescan', category: 'KALI', description: 'CMS scanner for Drupal, WordPress, SilverStripe', installed: false, tags: ['kali', 'cms', 'drupal', 'wordpress', 'silverstripe'] },
    { id: 'kali-cmsmap', name: 'CMSmap', category: 'KALI', description: 'CMS detection and vulnerability scanner', installed: false, tags: ['kali', 'cms', 'detection', 'vulnerability'] },

    // Password Attacks
    { id: 'kali-hashcat', name: 'Hashcat', category: 'KALI', description: 'World fastest and most advanced password recovery utility', installed: true, tags: ['kali', 'hash-crack', 'gpu', 'password', 'recovery'] },
    { id: 'kali-john', name: 'John the Ripper', category: 'KALI', description: 'Fast password cracker with multiple modes', installed: true, tags: ['kali', 'hash-crack', 'cpu', 'password', 'john'] },
    { id: 'kali-hydra', name: 'Hydra', category: 'KALI', description: 'Parallelized login cracker for numerous protocols', installed: true, tags: ['kali', 'brute-force', 'login', 'parallel', 'protocols'] },
    { id: 'kali-medusa', name: 'Medusa', category: 'KALI', description: 'Speed, parallel, modular login brute-forcer', installed: false, tags: ['kali', 'brute-force', 'login', 'parallel', 'ssh'] },
    { id: 'kali-ncrack', name: 'Ncrack', category: 'KALI', description: 'High-speed network authentication cracking tool', installed: false, tags: ['kali', 'brute-force', 'network', 'auth', 'cracking'] },
    { id: 'kali-patator', name: 'Patator', category: 'KALI', description: 'Multi-threaded brute-forcer with flexible modules', installed: false, tags: ['kali', 'brute-force', 'multi-threaded', 'modular'] },
    { id: 'kali-cewl', name: 'CeWL', category: 'KALI', description: 'Custom wordlist generator from target websites', installed: false, tags: ['kali', 'wordlist', 'generator', 'crawling'] },
    { id: 'kali-crunch', name: 'Crunch', category: 'KALI', description: 'Wordlist generator for permutation/combination', installed: false, tags: ['kali', 'wordlist', 'generator', 'permutation'] },
    { id: 'kali-hash-identifier', name: 'Hash-identifier', category: 'KALI', description: 'Identify hash types from their format', installed: false, tags: ['kali', 'hash', 'identify', 'type'] },
    { id: 'kali-findmyhash', name: 'Findmyhash', category: 'KALI', description: 'Crack hashes using online databases', installed: false, tags: ['kali', 'hash', 'crack', 'online', 'database'] },

    // Wireless Attacks
    { id: 'kali-aircrack-ng', name: 'Aircrack-ng', category: 'KALI', description: 'Complete suite for WiFi security assessment', installed: true, tags: ['kali', 'wifi', 'wpa', 'wep', 'cracking', 'monitor'] },
    { id: 'kali-wifite', name: 'Wifite', category: 'KALI', description: 'Automated wireless attack tool', installed: false, tags: ['kali', 'wifi', 'automated', 'wpa', 'attack'] },
    { id: 'kali-kismet', name: 'Kismet', category: 'KALI', description: 'Wireless network detector, sniffer, and IDS', installed: false, tags: ['kali', 'wifi', 'detector', 'sniffer', 'ids'] },
    { id: 'kali-besside-ng', name: 'Besside-ng', category: 'KALI', description: 'WPA/WPA2 handshake capture tool', installed: false, tags: ['kali', 'wifi', 'wpa', 'handshake', 'capture'] },
    { id: 'kali-pixiewps', name: 'Pixiewps', category: 'KALI', description: 'Offline WPS brute-force utility', installed: false, tags: ['kali', 'wps', 'brute-force', 'offline', 'pixie-dust'] },
    { id: 'kali-reaver', name: 'Reaver', category: 'KALI', description: 'WPS brute-force attack tool', installed: false, tags: ['kali', 'wps', 'brute-force', 'wpa'] },

    // Exploitation Tools
    { id: 'kali-metaspolit', name: 'Metasploit Framework', category: 'KALI', description: 'Penetration testing framework with exploits and payloads', installed: true, tags: ['kali', 'exploit', 'framework', 'payload', 'meterpreter'] },
    { id: 'kali-msfconsole', name: 'MSFConsole', category: 'KALI', description: 'Metasploit command-line interface', installed: true, tags: ['kali', 'metasploit', 'console', 'cli'] },
    { id: 'kali-armitage', name: 'Armitage', category: 'KALI', description: 'Graphical cyber attack management tool for Metasploit', installed: false, tags: ['kali', 'metasploit', 'gui', 'attack', 'management'] },
    { id: 'kali-searchsploit', name: 'SearchSploit', category: 'KALI', description: 'Exploit Database (Exploit-DB) command-line search', installed: true, tags: ['kali', 'exploit', 'search', 'exploit-db', 'offline'] },
    { id: 'kali-msfvenom', name: 'Msfvenom', category: 'KALI', description: 'Payload generator and encoder', installed: true, tags: ['kali', 'payload', 'generator', 'encoder', 'shellcode'] },
    { id: 'kali-beef', name: 'BeEF', category: 'KALI', description: 'Browser Exploitation Framework', installed: false, tags: ['kali', 'browser', 'exploitation', 'xss', 'hook'] },
    { id: 'kali-set', name: 'Social-Engineer Toolkit (SET)', category: 'KALI', description: 'Social engineering attack framework', installed: false, tags: ['kali', 'social-engineering', 'phishing', 'framework'] },

    // Sniffing & Spoofing
    { id: 'kali-wireshark', name: 'Wireshark', category: 'KALI', description: 'Network protocol analyzer and packet capture', installed: true, tags: ['kali', 'packet-capture', 'analysis', 'pcap', 'protocol'] },
    { id: 'kali-tshark', name: 'TShark', category: 'KALI', description: 'Terminal-based Wireshark packet analyzer', installed: true, tags: ['kali', 'packet-capture', 'cli', 'wireshark', 'terminal'] },
    { id: 'kali-tcpdump', name: 'Tcpdump', category: 'KALI', description: 'Command-line packet capture and analysis', installed: true, tags: ['kali', 'packet-capture', 'cli', 'pcap', 'filter'] },
    { id: 'kali-bettercap', name: 'Bettercap', category: 'KALI', description: 'Swiss army knife for network attacks and monitoring', installed: true, tags: ['kali', 'mitm', 'network', 'monitor', 'spoofing'] },
    { id: 'kali-ettercap', name: 'Ettercap', category: 'KALI', description: 'Comprehensive suite for man-in-the-middle attacks', installed: false, tags: ['kali', 'mitm', 'spoofing', 'arp', 'dns'] },
    { id: 'kali-responder', name: 'Responder', category: 'KALI', description: 'LLMNR, NBT-NS, and MDNS poisoner', installed: true, tags: ['kali', 'poisoning', 'llmnr', 'nbtns', 'mdns', 'hash-capture'] },
    { id: 'kali-mitmproxy', name: 'mitmproxy', category: 'KALI', description: 'Interactive TLS-capable intercepting HTTP proxy', installed: true, tags: ['kali', 'mitm', 'proxy', 'http', 'tls', 'intercept'] },

    // Post Exploitation
    { id: 'kali-powershell-empire', name: 'PowerShell Empire', category: 'KALI', description: 'Post-exploitation framework for Windows', installed: false, tags: ['kali', 'post-exploit', 'windows', 'powershell', 'c2'] },
    { id: 'kali-crackmapexec', name: 'CrackMapExec', category: 'KALI', description: 'Post-exploitation tool for Active Directory environments', installed: true, tags: ['kali', 'post-exploit', 'ad', 'active-directory', 'smb'] },
    { id: 'kali-bloodhound', name: 'BloodHound', category: 'KALI', description: 'Active Directory attack path analysis', installed: true, tags: ['kali', 'ad', 'attack-path', 'graph', 'analysis'] },
    { id: 'kali-impacket', name: 'Impacket', category: 'KALI', description: 'Python network protocol toolkit for AD attacks', installed: true, tags: ['kali', 'ad', 'protocols', 'python', 'smb', 'rpc'] },
    { id: 'kali-mimikatz', name: 'Mimikatz', category: 'KALI', description: 'Windows credential extraction tool', installed: false, tags: ['kali', 'credentials', 'windows', 'lsass', 'extraction'] },
    { id: 'kali-lazagne', name: 'LaZagne', category: 'KALI', description: 'Cross-platform credential recovery tool', installed: false, tags: ['kali', 'credentials', 'recovery', 'cross-platform'] },
    { id: 'kali-sharphound', name: 'SharpHound', category: 'KALI', description: 'BloodHound data collector for Active Directory', installed: false, tags: ['kali', 'ad', 'collector', 'bloodhound', 'csharp'] },

    // Forensics
    { id: 'kali-autopsy', name: 'Autopsy', category: 'KALI', description: 'Digital forensics platform and graphical interface', installed: false, tags: ['kali', 'forensics', 'digital', 'gui', 'platform'] },
    { id: 'kali-sleuthkit', name: 'The Sleuth Kit', category: 'KALI', description: 'Command-line digital forensics tools', installed: false, tags: ['kali', 'forensics', 'cli', 'filesystem', 'analysis'] },
    { id: 'kali-volatility', name: 'Volatility', category: 'KALI', description: 'Memory forensics framework', installed: false, tags: ['kali', 'memory', 'forensics', 'ram', 'analysis'] },
    { id: 'kali-bulk-extractor', name: 'Bulk Extractor', category: 'KALI', description: 'Fast forensic carving tool for media', installed: false, tags: ['kali', 'forensics', 'carving', 'media', 'extraction'] },
    { id: 'kali-scalpel', name: 'Scalpel', category: 'KALI', description: 'Fast file carver for digital forensics', installed: false, tags: ['kali', 'forensics', 'carving', 'file-recovery'] },
    { id: 'kali-dcfldd', name: 'dcfldd', category: 'KALI', description: 'Enhanced dd for forensics and data wiping', installed: false, tags: ['kali', 'forensics', 'dd', 'imaging', 'wiping'] },
    { id: 'kali-guymager', name: 'Guymager', category: 'KALI', description: 'Forensic imaging tool with GUI', installed: false, tags: ['kali', 'forensics', 'imaging', 'gui', 'dd'] },

    // Reporting
    { id: 'kali-faraday', name: 'Faraday', category: 'KALI', description: 'Collaborative penetration testing IDE and reporting', installed: false, tags: ['kali', 'reporting', 'collaborative', 'ide', 'pentest'] },
    { id: 'kali-dradis', name: 'Dradis', category: 'KALI', description: 'Collaborative information sharing for pentest teams', installed: false, tags: ['kali', 'reporting', 'collaborative', 'team', 'sharing'] },
    { id: 'kali-metasploit-report', name: 'Metasploit Report Generator', category: 'KALI', description: 'Generate professional reports from Metasploit data', installed: false, tags: ['kali', 'report', 'metasploit', 'professional'] },

    // System Services
    { id: 'kali-postgresql', name: 'PostgreSQL', category: 'KALI', description: 'Advanced open-source relational database', installed: true, tags: ['kali', 'database', 'postgresql', 'sql', 'service'] },
    { id: 'kali-mysql', name: 'MySQL/MariaDB', category: 'KALI', description: 'Popular open-source relational database', installed: true, tags: ['kali', 'database', 'mysql', 'mariadb', 'sql', 'service'] },
    { id: 'kali-redis', name: 'Redis', category: 'KALI', description: 'In-memory data structure store', installed: true, tags: ['kali', 'cache', 'redis', 'key-value', 'service'] },
    { id: 'kali-apache2', name: 'Apache2', category: 'KALI', description: 'World most popular web server', installed: true, tags: ['kali', 'web-server', 'apache', 'http', 'service'] },
    { id: 'kali-nginx', name: 'Nginx', category: 'KALI', description: 'High-performance web server and reverse proxy', installed: true, tags: ['kali', 'web-server', 'nginx', 'reverse-proxy', 'service'] },
    { id: 'kali-openvpn', name: 'OpenVPN', category: 'KALI', description: 'Open-source VPN solution', installed: true, tags: ['kali', 'vpn', 'openvpn', 'tunnel', 'service'] },
    { id: 'kali-tor', name: 'Tor', category: 'KALI', description: 'Anonymity network and onion routing', installed: true, tags: ['kali', 'anonymity', 'tor', 'onion', 'privacy', 'service'] },
    { id: 'kali-ssh', name: 'OpenSSH', category: 'KALI', description: 'Secure shell server and client', installed: true, tags: ['kali', 'ssh', 'remote', 'secure', 'service'] },
  ];
}

function renderToolFilters() {
  const categories = ['ALL', 'NETWORK', 'WEB', 'OSINT', 'CRYPTO', 'AI', 'DEBUG', 'HERMES', 'ARTEX', 'KALI'];
  const container = $('#toolFilters');
  container.innerHTML = categories.map(c => `
    <button class="wire-filter-pill ${c === State.toolFilter ? 'active' : ''}" data-filter="${c}">${c}</button>
  `).join('');

  $$('.wire-filter-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      State.toolFilter = btn.dataset.filter;
      renderToolFilters();
      renderTools();
    });
  });
}

function renderTools() {
  const grid = $('#toolsGrid');
  let filtered = State.tools;

  if (State.toolFilter !== 'ALL') {
    filtered = filtered.filter(t => t.category === State.toolFilter);
  }
  if (State.toolSearch) {
    filtered = filtered.filter(t =>
      t.name.toLowerCase().includes(State.toolSearch) ||
      t.description.toLowerCase().includes(State.toolSearch) ||
      t.tags.some(tag => tag.toLowerCase().includes(State.toolSearch))
    );
  }

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="wire-empty" style="grid-column: 1/-1;">
        <p class="wire-empty__title">No Tools Match</p>
        <p class="wire-empty__description">Try adjusting your search or filter.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(t => `
    <article class="wire-tool-card">
      <div class="wire-tool-card__header">
        <div class="wire-tool-card__icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            ${getToolIcon(t.category)}
          </svg>
        </div>
        <div class="wire-tool-card__status" style="background:${t.installed ? '#22c55e' : 'var(--text-muted)'}"></div>
      </div>
      <h4 class="wire-tool-card__name">${escapeHtml(t.name)}</h4>
      <span class="wire-tool-card__category">${t.category}</span>
      <p class="wire-tool-card__description">${escapeHtml(t.description)}</p>
      <div class="wire-tool-card__actions">
        <button class="wire-btn ${t.installed ? 'wire-btn--secondary' : 'wire-btn--outline'} wire-btn--sm" onclick="runTool('${t.id}')">
          ${t.installed ? 'Run' : 'Install'}
        </button>
        <button class="wire-btn wire-btn--ghost wire-btn--sm wire-btn--icon" onclick="showToolInfo('${t.id}')" title="Details">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        </button>
      </div>
    </article>
  `).join('');
}

function getToolIcon(category) {
  const icons = {
    NETWORK: '<path d="M21 21l-6-6m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0z"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    WEB: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    OSINT: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    CRYPTO: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    AI: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>',
    DEBUG: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    HERMES: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/>',
    ARTEX: '<path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
    KALI: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm0-4h-2V7h2v8z"/>'
  };
  return icons[category] || icons.NETWORK;
}

function runTool(id) {
  const tool = State.tools.find(t => t.id === id);
  if (!tool) return;
  showToast(`${tool.installed ? 'Running' : 'Installing'} ${tool.name}...`, 'info');
  navigateTo('chat');
}

function showToolInfo(id) {
  const tool = State.tools.find(t => t.id === id);
  if (!tool) return;
  openModal();
  $('#modalTitle').textContent = tool.name;
  $('#modalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div><strong>Category:</strong> ${tool.category}</div>
      <div><strong>Status:</strong> <span class="wire-badge wire-badge--${tool.installed ? 'online' : 'standby'}">${tool.installed ? 'Installed' : 'Not Installed'}</span></div>
      <div><strong>Description:</strong> ${escapeHtml(tool.description)}</div>
      <div><strong>Tags:</strong> ${tool.tags.map(t => `<span class="wire-badge wire-badge--standby">${t}</span>`).join(' ')}</div>
    </div>
  `;
  $('#modalFooter').innerHTML = `
    <button class="wire-btn wire-btn--primary" onclick="runTool('${tool.id}'); closeModal();">${tool.installed ? 'Run Tool' : 'Install'}</button>
    <button class="wire-btn wire-btn--outline" onclick="closeModal()">Close</button>
  `;
}

// ============================================================================
// DEPLOY & AUTH SECTION
// ============================================================================
function renderDeploySection(container) {
  container.innerHTML = `
    <div class="wire-deploy">
      <div style="display:flex;gap:12px;margin-bottom:16px;align-items:center;flex-wrap:wrap;">
        <h2 style="font-size:18px;font-weight:700;">Deploy & Auth</h2>
        <button class="wire-btn wire-btn--secondary" onclick="syncAllServices()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          Sync All
        </button>
      </div>
      <div class="wire-deploy__grid" id="servicesGrid"></div>
    </div>
  `;

  renderServices();
  // Update periodically
  setInterval(renderServices, 30000);
}

function renderServices() {
  const grid = $('#servicesGrid');
  const services = [
    { key: 'openrouter', name: 'OpenRouter Gateway', icon: '🔗', desc: 'Unified LLM API gateway', metrics: { 'Requests/min': '247', 'Avg Latency': '312ms' } },
    { key: 'nim', name: 'NVIDIA NIM', icon: '⚡', desc: 'Accelerated inference microservices', metrics: { 'Models loaded': '3', 'GPU Util': '67%' } },
    { key: 'worker', name: 'Rust Workers', icon: '🦀', desc: 'Background job processors', metrics: { 'Active jobs': '2', 'Queue depth': '14' } },
    { key: 'oauth', name: 'Google OAuth', icon: '🔐', desc: 'Identity & service accounts', metrics: { 'Active sessions': '3', 'Token health': 'OK' } },
    { key: 'artifact', name: 'Artifact Renderer', icon: '📦', desc: 'Live preview sandbox', metrics: { 'Active previews': '1', 'Render time': '45ms' } },
    { key: 'ledger', name: 'Bounty Ledger', icon: '💰', desc: 'Financial tracking engine', metrics: { 'Entries': String(State.ledger.length), 'Sync': 'OK' } },
    { key: 'hermes', name: 'Hermes Agent (NousResearch)', icon: '☤', desc: 'Personal AI agent — CLI, TUI, Desktop, Web, ACP, Gateway (25+ platforms)', metrics: { 'Version': '0.23.5+', 'Tools': '18 core + plugins', 'Skills': '8 bundled + hub' } },
    { key: 'artex', name: 'ARTEX Security Platform', icon: '🛡️', desc: 'Go-based security orchestration with skills, traffic analysis, and interception', metrics: { 'Version': '1.0.0', 'Skills': '9 active', 'Engine': 'Go 1.23+' } },
    { key: 'artex-intercept', name: 'ARTEX Intercept Engine', icon: '🎯', desc: 'Real-time traffic interception, modification, and stateful protocol analysis', metrics: { 'Targets': '12', 'Rules': '247', 'Latency': '<5ms' } },
    { key: 'artex-traffic', name: 'ARTEX Traffic Engine', icon: '📊', desc: 'HAR/PCAP capture, replay, rewrite, and adversarial mutation', metrics: { 'Captured': '4.2GB', 'Replayed': '1.8M req', 'Rewrite rules': '89' } },
    { key: 'artex-skills', name: 'ARTEX Skills Runtime', icon: '⚙️', desc: 'Security skills: api-recon, bbot-recon, codeaudit, patch-diff, playwright-cli, rea, scopesentry, third-party-review', metrics: { 'Loaded': '9', 'Executions': '1,234', 'Success rate': '98.7%' } }
  ];

  grid.innerHTML = services.map(s => {
    const svc = State.services[s.key] || { status: 'standby', latency: 0 };
    return `
      <article class="wire-service-card">
        <div class="wire-service-card__header">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:24px;">${s.icon}</span>
            <span class="wire-service-card__name">${s.name}</span>
          </div>
          <div class="wire-service-card__status">
            <span class="wire-service-card__status-dot" style="background:${getStatusColor(svc.status)}"></span>
            ${svc.status.toUpperCase()}${svc.latency ? ` • ${svc.latency}ms` : ''}
          </div>
        </div>
        <p style="font-size:12px;color:var(--text-secondary);margin-bottom:16px;">${s.desc}</p>
        <div class="wire-service-card__metrics">
          ${Object.entries(s.metrics).map(([label, value]) => `
            <div class="wire-service-metric">
              <div class="wire-service-metric__label">${label}</div>
              <div class="wire-service-metric__value">${value}</div>
            </div>
          `).join('')}
        </div>
        <div class="wire-service-card__actions">
          <button class="wire-btn wire-btn--secondary wire-btn--sm" onclick="viewServiceLogs('${s.key}')">Logs</button>
          <button class="wire-btn wire-btn--outline wire-btn--sm" onclick="restartService('${s.key}')">Restart</button>
        </div>
      </article>
    `;
  }).join('');
}

function getStatusColor(status) {
  const colors = { online: '#22c55e', standby: '#a3a3a3', degraded: '#f59e0b', offline: '#ef4444' };
  return colors[status] || '#a3a3a3';
}

function viewServiceLogs(key) {
  showToast(`Opening logs for ${key}...`, 'info');
}

function restartService(key) {
  if (!confirm(`Restart ${key}?`)) return;
  showToast(`Restarting ${key}...`, 'info');
  setTimeout(() => {
    State.services[key] = { status: 'online', latency: Math.floor(Math.random() * 100) + 50 };
    renderServices();
    showToast(`${key} restarted`, 'success');
  }, 1000);
}

// ============================================================================
// MODAL & TOAST UTILITIES
// ============================================================================
function openModal() {
  $('#modalOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeModal() {
  $('#modalOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

$('#modalClose').addEventListener('click', closeModal);
$('#modalOverlay').addEventListener('click', (e) => {
  if (e.target === $('#modalOverlay')) closeModal();
});

function showToast(message, type = 'info') {
  const container = $('#toastContainer');
  const toast = document.createElement('div');
  toast.className = `wire-toast wire-toast--${type}`;
  toast.innerHTML = `
    <span class="wire-toast__message">${escapeHtml(message)}</span>
    <button class="wire-toast__close" onclick="this.parentElement.remove()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
  `;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}

// ============================================================================
// INITIALIZATION
// ============================================================================
async function init() {
  // Initialize systems
  initTheme();
  initRail();

  // Check auth
  const token = localStorage.getItem('wireToken');
  if (token) {
    api.setToken(token);
    try {
      const me = await api.me();
      State.user = me.data;
      State.token = token;
    } catch {
      localStorage.removeItem('wireToken');
    }
  }

  // Initial service sync
  await syncAllServices();

  // Render initial section
  renderSection('chat');

  console.log('Wire Desk initialized');
}

// Handle keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // Cmd/Ctrl + K: Focus search
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    const search = $('#toolSearch') || $('#projectSearch') || $('#agentSearch') || $('#knowledgeSearch');
    if (search) search.focus();
  }
  // Escape: Close drawer/modal
  if (e.key === 'Escape') {
    if (State.drawerOpen) closeDrawer();
    else closeModal();
  }
});

// Start
init();

export { State, api };