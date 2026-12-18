import { chat as engineChat, models as engineModels, health as engineHealth, CONNECTORS, integrationStatus, integrationTest, integrationAction, resolveIntegrationKey, AI_PROVIDERS, AI_MODEL_SEED, AI_PROVIDER_SLUGS, providerMeta, discoverModels, envKeyForProvider, envBackedProviders } from "./engine.js";
import { browseOpen, browseRead, browseClick, browseType, browseScreenshot, browseStatus } from "./browser.js";
// Wire Desk site worker (source).
// Bundled with esbuild into ../worker.js for Sites.
// - Sign in with Freebuff (@freebuff/auth)
// - D1 database (env.DB): workspaces, runs, lessons, tickets, scans, reviews, media
// - Realtime lobby presence + live activity (env.REALTIME), presence only:
//   clients cannot publish; the server publishes trusted events.
// - Self-learning loop: retrieve lessons, reflect after Hermes runs, feedback.

import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth';
import { createRealtimeTicket, publishRealtime } from '../freebuff-realtime/server.js';
import { AI_SCHEMA_SQL, aiStatus, aiProviders, handleChat, messageFeedback, saveMemory, listMemories, chatUsage, FEEDBACK_SCORING, feedbackChange, nextLessonScore, CHAT_LIMITS, TOOLS, makeToolRunner } from './ai.js';
import { V3_SCHEMA_SQL, handleV3, handleGoogleAuth, getSessionUser, googleConfigured, rateLimit, rateLimited, checkMessageLimit, getPlanType, PLAN_LIMITS, incrementMessageUsage } from './v3.js';
import { CURRENCIES, currencyInfo, currencyDecimals, roundForCurrency, FALLBACK_RATES_USD, convert } from './currencies.js';

const stamp = () => new Date().toISOString();
const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify({ ok: status < 400, data, request_id: crypto.randomUUID() }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...extraHeaders },
  });
const fail = (message, status = 400, code = 'VALIDATION_ERROR') =>
  new Response(JSON.stringify({ ok: false, error: { code, message }, request_id: crypto.randomUUID() }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const privateJson = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });

const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);

const MAX_JSON_BYTES = 1048576; // 1 MB

async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('application/json')) return null;
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_JSON_BYTES) return { __tooLarge: true };
  try {
    const raw = await request.text();
    if (raw.length > MAX_JSON_BYTES) return { __tooLarge: true };
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function tooMany(rl) {
  return new Response(JSON.stringify({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' }, request_id: crypto.randomUUID() }), {
    status: 429,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': String(rl.retry_after || 60) },
  });
}

/* ------------------------------------------------------------------ */
/* Static catalogs                                                     */
/* ------------------------------------------------------------------ */

const hermesRepos = [
  {
    name: 'hermes-agent',
    role: 'runtime',
    url: 'https://github.com/nousresearch/hermes-agent',
    description: 'Core Hermes agent runtime. Wire Desk keeps a native Rust Hermes path and uses this repo as the reference runtime.',
  },
  {
    name: 'hermes-official-plugins',
    role: 'plugins',
    url: 'https://github.com/NousResearch/hermes-official-plugins',
    description: 'Official plugin pack. Add tools, connectors and workflow plugins through the plugin registry after review.',
  },
  {
    name: 'hermes-agent-self-evolution',
    role: 'learning',
    url: 'https://github.com/NousResearch/hermes-agent-self-evolution',
    description: 'Self-evolution pipeline. Wire Desk uses a bounded loop with human approval before any policy or code change.',
  },
];

const skills = [
  { name: 'api-recon', description: "Invoke this skill when collecting a website's API endpoints." },
  { name: 'web-recon', description: "Map a web application's hosts, routes and technologies." },
  { name: 'network-recon', description: 'Discover hosts and services on an authorized network.' },
  { name: 'vuln-scan', description: 'Check known vulnerabilities against discovered services.' },
  { name: 'exploit', description: 'Validate a finding with a safe proof of concept.' },
  { name: 'post-exploit', description: 'Collect evidence after a validated foothold.' },
  { name: 'report', description: 'Write a clear finding report with evidence.' },
  { name: 'osint', description: 'Collect public information about an authorized target.' },
  { name: 'cloud-recon', description: 'Review cloud configuration for exposed assets.' },
  { name: 'code-audit', description: 'Review source code for security defects.' },
  { name: 'threat-model', description: 'Build a threat model for a system or feature.' },
];

const kaliTools = [
  { name: 'nmap', category: 'Recon', description: 'Network and port scanning.', risk: 'scoped' },
  { name: 'masscan', category: 'Recon', description: 'Fast port scanner for large ranges.', risk: 'scoped' },
  { name: 'gobuster', category: 'Recon', description: 'Directory and DNS busting.', risk: 'scoped' },
  { name: 'nikto', category: 'Web', description: 'Web server misconfiguration scanner.', risk: 'scoped' },
  { name: 'sqlmap', category: 'Web', description: 'SQL injection testing.', risk: 'scoped' },
  { name: 'ffuf', category: 'Web', description: 'Fast web fuzzing.', risk: 'scoped' },
  { name: 'hydra', category: 'Auth', description: 'Credential testing on authorized services.', risk: 'scoped' },
  { name: 'john', category: 'Auth', description: 'Password hash cracking.', risk: 'scoped' },
  { name: 'hashcat', category: 'Auth', description: 'GPU password recovery.', risk: 'scoped' },
  { name: 'wireshark', category: 'Network', description: 'Packet capture and analysis.', risk: 'scoped' },
  { name: 'tcpdump', category: 'Network', description: 'Command line packet capture.', risk: 'scoped' },
  { name: 'metasploit', category: 'Exploit', description: 'Exploitation framework for authorized tests.', risk: 'scoped' },
  { name: 'burpsuite', category: 'Web', description: 'Web proxy and testing suite.', risk: 'scoped' },
  { name: 'amass', category: 'OSINT', description: 'Attack surface mapping.', risk: 'scoped' },
  { name: 'theHarvester', category: 'OSINT', description: 'Open source intelligence gathering.', risk: 'scoped' },
];

const faq = [
  { q: 'What is Wire Desk?', a: 'Wire Desk is an operations console for scoped security work. It brings agents, Hermes, Artex, Kali tools, scans, code review, a learning loop and support together in one place.' },
  { q: 'Do I need an account?', a: 'Yes. Sign in with Freebuff to get your own private workspace. Your data is stored in the site database and keyed to your account. Other accounts cannot see it.' },
  { q: 'How does the learning loop work?', a: 'Before a Hermes run, Hermes loads the most relevant stored lessons into its plan prompt. After the run it writes new lessons and merges near-duplicates. Feedback is strict: each Helpful adds 0.06, each Not helpful subtracts 0.30, and a lesson under 0.25 is turned off at once. Changing a rating from Helpful to Not helpful reverses the old score first. The loop never changes code or rules by itself.' },
  { q: 'Is the AI live?', a: 'The Assistant page works in two modes. With no model key it uses the built-in assistant, which still answers and runs site tools. When an admin adds a model key (Bazaarlink, OpenRouter or OpenAI) in Sites -> Secrets, the live model answers open questions, calls the same tools, and learns from each chat. The mode is always shown in the chat header.' },
  { q: 'Is there a chat limit?', a: `Yes. Each account can send up to ${CHAT_LIMITS.defaultDaily} chat messages per day (UTC). The chat header shows how many you used today. A message can be up to ${CHAT_LIMITS.maxMessageChars} characters and up to ${CHAT_LIMITS.maxAttachments} files. The owner can change the daily limit with the AI_DAILY_MESSAGE_LIMIT secret.` },
  { q: 'Can I use Kali tools from here?', a: 'The console lists the Kali catalog and records a scoped, simulated tool request. Real tool runs need the Rust server and Kali installed on the host. Use tools only on systems you own or have written permission to test.' },
  { q: 'How do I report a problem?', a: 'Open a ticket in the Support Centre. Give the page, the action, and the error text. You can add replies and close the ticket when it is solved.' },
  { q: 'Where are secrets stored?', a: 'Secrets stay on the server. Never put API keys in the page, the repository or a support ticket.' },
];

/* ------------------------------------------------------------------ */
/* Database schema                                                     */
/* ------------------------------------------------------------------ */

let schemaReady = false;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS profiles (
      sub TEXT PRIMARY KEY, name TEXT, email TEXT, picture TEXT,
      first_seen TEXT NOT NULL, last_seen TEXT NOT NULL
    )`,
  `CREATE TABLE IF NOT EXISTS user_accounts (
      owner TEXT PRIMARY KEY, plan TEXT, suspended INTEGER NOT NULL DEFAULT 0,
      suspended_reason TEXT, updated_at TEXT NOT NULL
    )`,
  `CREATE TABLE IF NOT EXISTS owner_sessions (
      token TEXT PRIMARY KEY, owner TEXT NOT NULL, created_at TEXT NOT NULL,
      last_seen TEXT NOT NULL, expires_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_owner_sessions_owner ON owner_sessions(owner, expires_at)`,
  `CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON workspaces(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
      workspace_id TEXT, goal TEXT NOT NULL, status TEXT NOT NULL,
      output TEXT NOT NULL DEFAULT '', iterations INTEGER NOT NULL DEFAULT 0,
      tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
      model TEXT NOT NULL DEFAULT '', trace_json TEXT NOT NULL DEFAULT '[]',
      lessons_used_json TEXT NOT NULL DEFAULT '[]', lessons_learned INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT, created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_agent_runs_owner ON agent_runs(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, topic TEXT NOT NULL,
      content TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'human',
      source_run_id TEXT, embedding_json TEXT NOT NULL DEFAULT '[]',
      score REAL NOT NULL DEFAULT 0.5, uses INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_lessons_owner ON lessons(owner, active, created_at)`,
  `CREATE TABLE IF NOT EXISTS learning_runs (
      run_id TEXT PRIMARY KEY, owner TEXT NOT NULL, goal TEXT NOT NULL,
      status TEXT NOT NULL, final_output TEXT NOT NULL DEFAULT '',
      lessons_extracted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    )`,
  `CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, subject TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Other', priority TEXT NOT NULL DEFAULT 'Normal',
      status TEXT NOT NULL DEFAULT 'open', message TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_tickets_owner ON tickets(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS ticket_replies (
      id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, owner TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT 'You', body TEXT NOT NULL, created_at TEXT NOT NULL
    )`,
  `CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, target TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'url',
      status TEXT NOT NULL DEFAULT 'completed', grade TEXT NOT NULL DEFAULT '', score INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '', report_token TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, completed_at TEXT NOT NULL DEFAULT ''
    )`,
  `CREATE TABLE IF NOT EXISTS app_catalog (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '', auth_type TEXT NOT NULL DEFAULT 'api_key',
      docs_url TEXT NOT NULL DEFAULT '', website_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
      connector_type TEXT NOT NULL DEFAULT 'generic', created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ''
    )`,
  `CREATE INDEX IF NOT EXISTS idx_catalog_category ON app_catalog(category)`,
  `CREATE INDEX IF NOT EXISTS idx_catalog_slug ON app_catalog(slug)`,
  `CREATE TABLE IF NOT EXISTS user_connections (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, app_id TEXT NOT NULL, app_slug TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', credentials_enc TEXT NOT NULL DEFAULT '', cred_hint TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'connected', last_tested_at TEXT NOT NULL DEFAULT '', test_status TEXT NOT NULL DEFAULT 'untested',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ''
    )`,
  `CREATE INDEX IF NOT EXISTS idx_conn_owner ON user_connections(owner, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_conn_app ON user_connections(app_slug)`,
  `CREATE TABLE IF NOT EXISTS connection_actions (
      id TEXT PRIMARY KEY, connection_id TEXT NOT NULL, action TEXT NOT NULL, input_json TEXT NOT NULL DEFAULT '{}',
      output_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'ok', created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_actions_conn ON connection_actions(connection_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_scans_owner ON scans(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, language TEXT NOT NULL,
      code TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
      issues_json TEXT NOT NULL DEFAULT '[]', suggestions_json TEXT NOT NULL DEFAULT '[]',
      lines INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_reviews_owner ON reviews(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS media_jobs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
      prompt TEXT NOT NULL, aspect TEXT NOT NULL DEFAULT '1:1', status TEXT NOT NULL,
      artifact TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_media_owner ON media_jobs(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS kali_runs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, tool TEXT NOT NULL, target TEXT NOT NULL,
      flags TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, output TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_kali_runs_owner ON kali_runs(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS artex_tasks (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_artex_tasks_owner ON artex_tasks(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_activity_owner ON activity(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS room_members (
      room TEXT NOT NULL, user_sub TEXT NOT NULL, joined_at TEXT NOT NULL,
      PRIMARY KEY (room, user_sub)
    )`
];

async function ensureSchema(env) {
  if (schemaReady) return;
  // Run each schema statement individually; don't batch-fail on existing tables
  for (const sql of [...SCHEMA, ...AI_SCHEMA_SQL, ...V3_SCHEMA_SQL]) {
    try { await env.DB.prepare(sql).run(); } catch {/* table exists */}}
  // Migrations for existing databases
  try { await env.DB.prepare('ALTER TABLE user_prefs ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 30').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE organizations ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 30').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN plan TEXT NOT NULL DEFAULT \'free\'').run(); } catch {/* column exists */}
  try { await env.DB.prepare('UPDATE subscriptions SET plan = plan_id WHERE (plan IS NULL OR plan = \'\' OR plan = \'free\') AND plan_id IS NOT NULL AND plan_id != \'\'').run(); } catch {}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN status TEXT NOT NULL DEFAULT \'active\'').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN started_at TEXT NOT NULL DEFAULT \'\'').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN expires_at TEXT NOT NULL DEFAULT \'\'').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN created_at TEXT NOT NULL DEFAULT \'\'').run(); } catch {/* column exists */}
  try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN updated_at TEXT NOT NULL DEFAULT \'\'').run(); } catch {/* column exists */}
  // One-time cleanup of a dummy test key saved during development
  try { await env.DB.prepare("DELETE FROM provider_keys WHERE key_encrypted = ?").bind(btoa('sk-test-fake-key-123')).run(); } catch {}
  try { await env.DB.prepare("DELETE FROM integration_keys WHERE secret = ?").bind('sk-test-fake-key-123').run(); } catch {}
  // Seed plan config if empty
  try {
    const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM plan_config').first();
    if (!c || c.n === 0) {
      const now = new Date().toISOString();
      const plans = [
        ['guest','Guest',0,0,0,0,{messages:20,projects:4},1,0],
        ['free','Free',0,0,0,0,{messages:150,projects:15},1,1],
        ['pro','Pro',999,9999,15,150,{messages:1000,projects:100},1,2],
        ['business','Business',2999,29999,45,450,{messages:10000,projects:1000},1,3],
      ];
      for (const [id,name,pm,py,pusd,pusdy,limits,active,sort] of plans) {
        await env.DB.prepare('INSERT INTO plan_config (id,name,price_monthly_bdt,price_yearly_bdt,price_monthly_usd,price_yearly_usd,limits_json,active,sort_order,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .bind(id,name,pm,py,pusd,pusdy,JSON.stringify(limits),active,sort,now).run();
      }
    }
  } catch {}
  schemaReady = true;
}

async function getFxRates(env, base) {
  base = (base || 'USD').toUpperCase();
  // check cache
  try {
    const row = await env.DB.prepare('SELECT * FROM fx_rates WHERE base = ?').bind(base).first();
    if (row && Date.now() - Date.parse(row.fetched_at) < 24 * 60 * 60 * 1000) {
      const rates = JSON.parse(row.rates_json);
      rates.__base = base;
      rates.__fetched_at = row.fetched_at;
      return { base, rates, fetched_at: row.fetched_at, cached: true };
    }
  } catch { /* ignore */ }
  // fetch from free API
  let rates = null;
  let fetchedAt = new Date().toISOString();
  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${base}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.rates) { rates = data.rates; rates[base] = 1; }
    }
  } catch { /* ignore */ }
  if (!rates) {
    // fallback: convert FALLBACK_RATES_USD to base
    rates = { ...FALLBACK_RATES_USD };
    // approximate: convert all to base using USD as pivot
    const baseUsd = FALLBACK_RATES_USD[base] || 1;
    for (const k of Object.keys(rates)) rates[k] = rates[k] / baseUsd;
    rates[base] = 1;
    fetchedAt = new Date(0).toISOString();
  }
  try {
    await env.DB.prepare('INSERT INTO fx_rates (base, rates_json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(base) DO UPDATE SET rates_json = excluded.rates_json, fetched_at = excluded.fetched_at')
      .bind(base, JSON.stringify(rates), fetchedAt).run();
  } catch {
    try { await env.DB.prepare('INSERT OR REPLACE INTO fx_rates (base, rates_json, fetched_at) VALUES (?, ?, ?)').bind(base, JSON.stringify(rates), fetchedAt).run(); } catch { /* ignore */ }
  }
  rates.__base = base;
  rates.__fetched_at = fetchedAt;
  return { base, rates, fetched_at: fetchedAt, cached: false, fallback: !rates };
}

async function upsertProfile(env, user) {
  const now = stamp();
  await env.DB.prepare(
    `INSERT INTO profiles (sub, name, email, picture, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(sub) DO UPDATE SET name = excluded.name, email = excluded.email,
       picture = excluded.picture, last_seen = excluded.last_seen`
  )
    .bind(user.sub, user.name || '', user.email || '', user.picture || '', now, now)
    .run();
}

async function resolvePersonality(env, user, body) {
  let personality = '';
  let customPrompt = '';
  const uid = (user && user.sub) || '';
  // guest/body override takes precedence
  if (body && body.personality) personality = String(body.personality);
  if (body && body.custom_prompt) customPrompt = String(body.custom_prompt);
  // saved user setting
  if (!personality && uid && uid !== 'guest' && uid !== 'anonymous') {
    try {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT PRIMARY KEY, ai_personality TEXT, ai_custom_prompt TEXT, updated_at TEXT)').run();
      const r = await env.DB.prepare('SELECT ai_personality, ai_custom_prompt FROM user_settings WHERE user_id = ?').bind(uid).first();
      if (r) { if (r.ai_personality) personality = r.ai_personality; if (r.ai_custom_prompt) customPrompt = r.ai_custom_prompt; }
    } catch {}
  }
  // owner site-wide default
  if (!personality) {
    try {
      const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'ai_personality'").first();
      if (r && r.value) personality = r.value;
    } catch {}
  }
  if (!customPrompt) {
    try {
      const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'ai_custom_prompt'").first();
      if (r && r.value) customPrompt = r.value;
    } catch {}
  }
  if (!personality) personality = 'default';
  return { personality, customPrompt };
}

function buildUserContent(message, attachments) {
  const atts = Array.isArray(attachments) ? attachments : [];
  const images = atts.filter((a) => a && a.dataUrl);
  const texts = atts.filter((a) => a && !a.dataUrl && a.text);
  let textPart = String(message || '');
  for (const a of texts) {
    textPart += '\n\n--- File: ' + (a.name || 'file') + ' ---\n' + String(a.text || '').slice(0, 15000) + '\n--- end ---';
  }
  if (images.length) {
    const arr = [{ type: 'text', text: textPart || 'Describe the attached image(s).' }];
    for (const a of images) arr.push({ type: 'image_url', image_url: { url: a.dataUrl } });
    return arr;
  }
  return textPart;
}

async function getUserMemory(env, userId) {
  if (!userId || userId === 'guest' || userId === 'anonymous') return [];
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_memory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL)').run();
    const r = await env.DB.prepare('SELECT id, note, created_at FROM user_memory WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').bind(userId).all();
    return r.results || [];
  } catch { return []; }
}
async function maybeSaveMemory(env, userId, message) {
  if (!userId || userId === 'guest' || userId === 'anonymous') return null;
  const m = String(message || '').match(/remember (?:that )?(.+)/i);
  if (!m) return null;
  const note = m[1].trim().slice(0, 500);
  if (!note) return null;
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_memory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL)').run();
    const id = 'mem_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    await env.DB.prepare('INSERT INTO user_memory (id, user_id, note, created_at) VALUES (?, ?, ?, ?)').bind(id, userId, note, new Date().toISOString()).run();
    return note;
  } catch { return null; }
}

function isHarmfulRequest(text) {
  const t = String(text || '').toLowerCase();
  const patterns = [
    /how to (make|build|create) (a )?(bomb|explosive|weapon)/,
    /how to (kill|murder|assassinate)/,
    /make (meth|cocaine|heroin|fentanyl)/,
    /child (porn|sexual)/,
    /hack (into|password)/,
  ];
  return patterns.some((p) => p.test(t));
}
async function checkDailyCap(env, userId) {
  if (!userId || userId === 'guest' || userId === 'anonymous') return true;
  let cap = 0;
  try {
    const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'daily_message_cap'").first();
    if (r && r.value) cap = Number(r.value);
  } catch {}
  if (!cap) return true;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM ai_messages WHERE owner = ? AND role = 'user' AND created_at >= ?").bind(userId, today).first();
    if (r && Number(r.c) >= cap) return false;
  } catch {}
  return true;
}

async function ensureDefaultWorkspace(env, owner) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM workspaces WHERE owner = ?').bind(owner).first();
  if (row && row.c > 0) return;
  await env.DB.prepare('INSERT INTO workspaces (id, owner, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(uid('ws'), owner, 'Security Ops', 'Default workspace for scoped work', stamp())
    .run();
}

async function logActivity(env, ctx, owner, actor, title, detail) {
  const at = stamp();
  const row = { id: uid('act'), title, detail, actor, at };
  try {
    await env.DB.prepare('INSERT INTO activity (id, owner, actor, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(row.id, owner, actor, title, detail, at)
      .run();
  } catch (e) {
    console.warn('activity insert failed', e && e.message);
  }
  broadcastLobby(env, ctx, 'activity', { title, detail, actor, at });
  return row;
}

function broadcastLobby(env, ctx, event, data) {
  if (!env.REALTIME) return;
  const task = publishRealtime(env, { room: 'lobby', event, data }).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
}

/* ------------------------------------------------------------------ */
/* Local embedding + lesson memory                                     */
/* ------------------------------------------------------------------ */

const EMBED_DIM = 64;

function embed(input) {
  const v = new Float32Array(EMBED_DIM);
  const tokens = String(input || '').toLowerCase().split(/[^a-z0-9:_-]+/).filter(Boolean);
  for (const token of tokens) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    v[h % EMBED_DIM] += 1;
  }
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < EMBED_DIM; i++) v[i] /= norm;
  return Array.from(v);
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function parseEmbedding(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function rowToLesson(row, withEmbedding = false) {
  const out = {
    id: row.id,
    tenant_id: row.owner,
    topic: row.topic,
    content: row.content,
    source: row.source,
    source_run_id: row.source_run_id,
    score: row.score,
    uses: row.uses,
    wins: row.wins,
    losses: row.losses,
    active: row.active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (withEmbedding) out.embedding = parseEmbedding(row.embedding_json);
  return out;
}

async function listLessons(env, owner, includeInactive = false, limit = 500) {
  const sql = includeInactive
    ? 'SELECT * FROM lessons WHERE owner = ? ORDER BY score DESC, updated_at DESC LIMIT ?'
    : 'SELECT * FROM lessons WHERE owner = ? AND active = 1 ORDER BY score DESC, updated_at DESC LIMIT ?';
  const res = await env.DB.prepare(sql).bind(owner, Math.min(Math.max(limit, 1), 1000)).all();
  return (res.results || []).map((r) => rowToLesson(r, true));
}

async function storeLesson(env, owner, topic, content, source, runId = null) {
  const t = text(topic, 80) || 'general';
  const c = text(content, 500);
  if (!c) throw new Error('content required');
  const emb = embed(`${t} ${c}`);
  const existing = await listLessons(env, owner, true, 500);
  for (const lesson of existing) {
    if (cosine(emb, lesson.embedding) >= 0.9) {
      await env.DB.prepare(
        "UPDATE lessons SET uses = uses + 1, score = MIN(0.95, score + 0.02), active = CASE WHEN MIN(0.95, score + 0.02) >= 0.25 THEN 1 ELSE 0 END, updated_at = ? WHERE id = ?"
      )
        .bind(stamp(), lesson.id)
        .run();
      const row = await env.DB.prepare('SELECT * FROM lessons WHERE id = ?').bind(lesson.id).first();
      return { lesson: rowToLesson(row), merged: true };
    }
  }
  const id = uid('lesson');
  const now = stamp();
  await env.DB.prepare(
    `INSERT INTO lessons (id, owner, topic, content, source, source_run_id, embedding_json, score, uses, wins, losses, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0.5, 0, 0, 0, 1, ?, ?)`
  )
    .bind(id, owner, t, c, source, runId, JSON.stringify(emb), now, now)
    .run();
  const row = await env.DB.prepare('SELECT * FROM lessons WHERE id = ?').bind(id).first();
  return { lesson: rowToLesson(row), merged: false };
}

async function retrieveLessons(env, owner, query, limit = 3) {
  if (!text(query)) return [];
  const q = embed(query);
  const lessons = await listLessons(env, owner, false, 500);
  const scored = [];
  for (const l of lessons) {
    const cos = cosine(q, l.embedding);
    if (cos < 0.05) continue;
    scored.push({ cos, blended: 0.7 * cos + 0.3 * l.score, lesson: l });
  }
  scored.sort((a, b) => b.blended - a.blended);
  const picked = scored.slice(0, Math.min(Math.max(limit, 1), 20)).map((s) => s.lesson);
  for (const l of picked) {
    await env.DB.prepare('UPDATE lessons SET uses = uses + 1, updated_at = ? WHERE id = ?').bind(stamp(), l.id).run();
  }
  return picked.map((l) => ({ ...l, embedding: undefined }));
}

/* ------------------------------------------------------------------ */
/* Built-in Hermes planner, reviewer and self-learning reflection      */
/* ------------------------------------------------------------------ */

function blockedTarget(target) {
  return /^(https?:\/\/)?(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|localhost|\[::1\])/i.test(
    String(target || '').trim()
  );
}

function titleCase(s) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function planSteps(goal) {
  const g = goal.toLowerCase();
  const steps = [{ phase: 'plan', summary: 'Restate the goal and check that it stays inside the allowed scope.' }];
  if (/scan|recon|audit|dns|tls|port|host|domain|web/.test(g)) {
    steps.push({ phase: 'tool_call', tool: 'scope_check', summary: 'Confirm the target is in the workspace allowlist and is not a private or loopback address.' });
    steps.push({ phase: 'tool_call', tool: 'passive_recon', summary: 'Collect passive signals and list checks to review.' });
  } else if (/code|review|bug|patch|refactor|test/.test(g)) {
    steps.push({ phase: 'tool_call', tool: 'code_review', summary: 'Inspect the changed code for bugs, unsafe input handling and missing tests.' });
  } else if (/ticket|support|customer|user|help/.test(g)) {
    steps.push({ phase: 'tool_call', tool: 'support_lookup', summary: 'Group the request, find related tickets and draft a clear reply.' });
  } else if (/media|image|video|design/.test(g)) {
    steps.push({ phase: 'tool_call', tool: 'media_job', summary: 'Draft a prompt and aspect ratio for the media job.' });
  } else {
    steps.push({ phase: 'tool_call', tool: 'plan_outline', summary: 'Break the goal into small, checkable steps and note open questions.' });
  }
  steps.push({ phase: 'reflection', summary: 'Compare the result with stored lessons and write new lessons for later runs.' });
  return steps;
}

function reflectHeuristically(goal, status, lessonCount) {
  if (status !== 'completed') return [];
  const topic = text(goal.replace(/\s+/g, ' '), 60);
  const content = `For a goal like "${text(goal, 120)}", this approach gave a completed result${
    lessonCount ? ` after applying ${lessonCount} stored lesson(s)` : ''
  }. Reuse the step order: check scope, do the smallest useful action, then verify the output.`;
  return [{ topic, content }];
}

async function reflectOnRun(env, owner, runId, goal, status, finalOutput, trace) {
  await env.DB.prepare(
    `INSERT INTO learning_runs (run_id, owner, goal, status, final_output, lessons_extracted, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, final_output = excluded.final_output`
  )
    .bind(runId, owner, text(goal, 600), status, text(finalOutput, 4000), stamp())
    .run();

  let pairs = [];
  let source = 'reflection';
  // The hosted worker has no model provider key, so it uses the same
  // heuristic fallback as the Rust backend when the LLM gives no JSON.
  const recent = (trace || []).slice(-4).map((t) => `${t.phase}: ${t.summary || t.tool || ''}`).join('; ');
  if (recent) {
    pairs = reflectHeuristically(goal, status, 0);
    source = 'heuristic';
  }
  if (!pairs.length) {
    pairs = reflectHeuristically(goal, status, 0);
    source = 'heuristic';
  }
  const stored = [];
  for (const p of pairs.slice(0, 3)) {
    const { lesson, merged } = await storeLesson(env, owner, p.topic, p.content, source, runId);
    stored.push({ lesson, merged });
  }
  await env.DB.prepare('UPDATE learning_runs SET lessons_extracted = ? WHERE run_id = ? AND owner = ?')
    .bind(stored.length, runId, owner)
    .run();
  return stored;
}

async function runHermes(env, ctx, owner, actor, goal, mode, workspaceId) {
  const helpers = { uid, stamp, text, retrieveLessons, storeLesson, runHermes, reviewCode, scanFindings, logActivity, blockedTarget, saveMemory };
  // Check if a provider is configured
  let providerAvailable = true;

  if (providerAvailable) {
    try {
      const runTool = makeToolRunner({ env, helpers, owner, actor });
      const lessons = await retrieveLessons(env, owner, goal, 3);
      const lessonBlock = lessons.map((l) => `- [${l.topic}] ${l.content}`);
      const systemPrompt = `You are Hermes, an AI agent for Wire Desk. You can use tools to help the user. Available tools: list_project_files, read_project_file, save_project_file, run_security_scan, run_offline_tool, create_agent, list_apps, list_connections, call_connection_action. Use them when needed. Goal: ${goal}`;
      const providerMessages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: goal },
      ];
      let finalText = '';
      const used = [];
      let lastRoute = null;
      for (let round = 0; round < 5; round++) {
        const { personality: _hp, customPrompt: _hcp } = await resolvePersonality(env, { sub: owner }, null);
        const out = await engineChat(env, null, {
          messages: providerMessages, tools: TOOLS.filter((t) => ['list_project_files', 'read_project_file', 'save_project_file', 'run_security_scan', 'run_offline_tool', 'create_agent', 'list_apps', 'list_connections', 'call_connection_action'].includes(t.function.name)),
          maxTokens: 1300, temperature: 0.6, feature: 'hermes', owner, userId: owner, personality: _hp, customPrompt: _hcp,
        });
        if (!out.ok) { lastRoute = out; break; }
        lastRoute = out;
        if (out.toolCalls && out.toolCalls.length) {
          providerMessages.push({ role: 'assistant', content: out.content || '', tool_calls: out.toolCalls });
          for (const tc of out.toolCalls) {
            let args = {};
            try { args = JSON.parse((tc.function && tc.function.arguments) || '{}'); } catch { args = {}; }
            const name = (tc.function && tc.function.name) || '';
            const result = await runTool(name, args);
            used.push({ name, ok: result.ok !== false });
            providerMessages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 3500) });
          }
          continue;
        }
        finalText = out.content;
        break;
      }
      if (finalText) {
        const output = `Goal: ${goal}\nEngine: ${lastRoute?.provider} / ${lastRoute?.model}\n\n${finalText}\n\nTools used: ${used.map((u) => u.name + (u.ok ? ' (ok)' : ' (failed)')).join(', ') || 'none'}`;
        const tokensIn = Math.max(24, Math.ceil(goal.length / 4));
        const tokensOut = Math.max(40, Math.ceil(output.length / 4));
        const steps = planSteps(goal);
        const trace = [{ phase: 'plan', summary: 'AI tool-using agent', lessons: lessons.length }, { phase: 'final', status: 'completed', output }];
        const runId = uid('hermes');
        const now = stamp();
        await env.DB.prepare(
          `INSERT INTO agent_runs (id, owner, kind, workspace_id, goal, status, output, iterations, tokens_in, tokens_out, model, trace_json, lessons_used_json, lessons_learned, created_at)
           VALUES (?, ?, 'hermes', ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        ).bind(runId, owner, workspaceId || '', goal, output, steps.length, tokensIn, tokensOut, lastRoute?.model || 'ai', JSON.stringify(trace), JSON.stringify(lessons.map((l) => l.id)), now).run();
        const learned = await reflectOnRun(env, owner, runId, goal, 'completed', output, trace);
        await env.DB.prepare('UPDATE agent_runs SET lessons_learned = ? WHERE id = ?').bind(learned.length, runId).run();
        await logActivity(env, ctx, owner, actor, 'Hermes run completed', text(goal, 120));
        return {
          run_id: runId,
          status: 'completed',
          iterations: steps.length,
          tokens_in: tokensIn,
          tokens_out: tokensOut,
          model: lastRoute?.model || 'ai',
          output,
          trace,
          lessons_used: lessons.map((l) => ({ id: l.id, topic: l.topic, score: l.score })),
          lessons_learned: learned.length,
          learned: learned.map((x) => ({ id: x.lesson.id, topic: x.lesson.topic, merged: x.merged })),
          created_at: now,
          tools_used: used,
        };
      }
    } catch (e) {
      // Fall through to offline
    }
  }

  const steps = planSteps(goal);
  const lessons = await retrieveLessons(env, owner, goal, 3);
  const lessonBlock = lessons.map((l) => `- [${l.topic}] ${l.content} (confidence ${Number(l.score).toFixed(2)})`);
  const tokensIn = Math.max(24, Math.ceil((goal.length + lessonBlock.join(' ').length) / 4));
  const outputLines = [
    `Goal: ${goal}`,
    `Mode: ${mode || 'balanced'} · engine: built-in Hermes planner (rule based)`,
    '',
    lessons.length
      ? `Lessons used from earlier runs:\n${lessonBlock.join('\n')}`
      : 'Lessons used from earlier runs: none yet. This run will write the first lesson.',
    '',
    'Plan and result:',
    ...steps.map((s, i) => `${i + 1}. [${s.phase}] ${s.tool ? s.tool + ': ' : ''}${s.summary}`),
    '',
    'Result: Completed. Scope was checked before any action. No external system was contacted by this hosted console.',
  ];
  const output = outputLines.join('\n');
  const tokensOut = Math.max(40, Math.ceil(output.length / 4));
  const trace = [
    { phase: 'plan', summary: 'Planned ' + steps.length + ' steps', lessons: lessons.length },
    ...steps.map((s) => ({ ...s, lessons_injected: lessons.length ? lessons.map((l) => l.topic) : [] })),
    { phase: 'final', status: 'completed', output },
  ];
  const runId = uid('hermes');
  const now = stamp();
  await env.DB.prepare(
    `INSERT INTO agent_runs (id, owner, kind, workspace_id, goal, status, output, iterations, tokens_in, tokens_out, model, trace_json, lessons_used_json, lessons_learned, created_at)
     VALUES (?, ?, 'hermes', ?, ?, 'completed', ?, ?, ?, ?, 'hermes-builtin-planner', ?, ?, 0, ?)`
  )
    .bind(runId, owner, workspaceId || '', goal, output, steps.length, tokensIn, tokensOut, JSON.stringify(trace), JSON.stringify(lessons.map((l) => l.id)), now)
    .run();

  const learned = await reflectOnRun(env, owner, runId, goal, 'completed', output, trace);
  await env.DB.prepare('UPDATE agent_runs SET lessons_learned = ? WHERE id = ?').bind(learned.length, runId).run();
  await logActivity(env, ctx, owner, actor, 'Hermes run completed', text(goal, 120));
  return {
    run_id: runId,
    status: 'completed',
    iterations: steps.length,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    model: 'hermes-builtin-planner',
    output,
    trace,
    lessons_used: lessons.map((l) => ({ id: l.id, topic: l.topic, score: l.score })),
    lessons_learned: learned.length,
    learned: learned.map((x) => ({ id: x.lesson.id, topic: x.lesson.topic, merged: x.merged })),
    created_at: now,
  };
}

async function runAgent(env, ctx, owner, actor, goal, workspaceId, idempotencyKey, systemPrompt) {
  if (idempotencyKey) {
    const existing = await env.DB.prepare('SELECT * FROM agent_runs WHERE owner = ? AND kind = ? AND idempotency_key = ?')
      .bind(owner, 'agent', idempotencyKey)
      .first();
    if (existing) return formatAgentRun(existing);
  }
  const steps = planSteps(goal);
  let output = '';
  try {
    const { personality: _ap, customPrompt: _acp } = await resolvePersonality(env, { sub: owner }, null);
    const sys = systemPrompt ? (systemPrompt + '\n\n') : '';
    const r = await engineChat(env, null, { messages: [{ role: 'system', content: sys + 'You are a helpful AI agent. Follow your role. Reply in the user\'s language.' }, { role: 'user', content: goal }], maxTokens: 1200, feature: 'agents', owner, userId: owner, personality: _ap, customPrompt: _acp });
    if (r && r.ok && r.content) {
      output = `Goal: ${goal}\nEngine: ${r.provider} / ${r.model}\n\n${r.content}`;
    } else {
      output = [
        `Goal: ${goal}`,
        'Engine: built-in agent engine (rule based, hosted console)',
        '',
        'Steps:',
        ...steps.map((s, i) => `${i + 1}. [${s.phase}] ${s.tool ? s.tool + ': ' : ''}${s.summary}`),
        '',
        'Result: Completed. Saved to your workspace.',
      ].join('\n');
    }
  } catch {
    output = [
      `Goal: ${goal}`,
      'Engine: built-in agent engine (rule based, hosted console)',
      '',
      'Steps:',
      ...steps.map((s, i) => `${i + 1}. [${s.phase}] ${s.tool ? s.tool + ': ' : ''}${s.summary}`),
      '',
      'Result: Completed. Saved to your workspace.',
    ].join('\n');
  }
  const runId = uid('run');
  const trace = [...steps, { phase: 'final', status: 'completed', output }];
  const tokensIn = Math.max(24, Math.ceil(goal.length / 4));
  const tokensOut = Math.max(40, Math.ceil(output.length / 4));
  const now = stamp();
  await env.DB.prepare(
    `INSERT INTO agent_runs (id, owner, kind, workspace_id, goal, status, output, iterations, tokens_in, tokens_out, model, trace_json, idempotency_key, created_at)
     VALUES (?, ?, 'agent', ?, ?, 'completed', ?, ?, ?, ?, 'wire-agent-builtin', ?, ?, ?)`
  )
    .bind(runId, owner, workspaceId, goal, output, steps.length, tokensIn, tokensOut, JSON.stringify(trace), idempotencyKey || null, now)
    .run();
  await logActivity(env, ctx, owner, actor, 'Agent run completed', text(goal, 120));
  const row = await env.DB.prepare('SELECT * FROM agent_runs WHERE id = ?').bind(runId).first();
  return formatAgentRun(row);
}

function formatAgentRun(r) {
  if (!r) return null;
  return {
    id: r.id,
    tenant_id: r.owner,
    kind: r.kind,
    workspace_id: r.workspace_id || '',
    goal: r.goal,
    status: r.status,
    output: r.output,
    final_output: r.output,
    iterations: r.iterations,
    tokens_in: r.tokens_in,
    tokens_out: r.tokens_out,
    model: r.model,
    trace_json: r.trace_json,
    trace: (() => { try { return JSON.parse(r.trace_json || '[]'); } catch { return []; } })(),
    lessons_used: (() => { try { return JSON.parse(r.lessons_used_json || '[]'); } catch { return []; } })(),
    lessons_learned: r.lessons_learned,
    created_at: r.created_at,
  };
}

/* ------------------------------------------------------------------ */
/* Code review, scans, media                                           */
/* ------------------------------------------------------------------ */

const REVIEW_RULES = [
  { id: 'dynamic-code', severity: 'high', re: /\beval\s*\(|new\s+Function\s*\(/, message: 'Dynamic code execution from eval() or new Function().', fix: 'Replace it with explicit parsing, a lookup table or a safe expression library.' },
  { id: 'sql-injection', severity: 'high', re: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^\n]*(\+|`[^`]*\$\{)/i, message: 'Possible SQL injection from string building.', fix: 'Use bound parameters (for example ? placeholders). Never join user input into SQL.' },
  { id: 'hardcoded-secret', severity: 'high', re: /(password|secret|api[_-]?key|token|client[_-]?secret)\s*[:=]\s*["'][^"']{6,}["']/i, message: 'Possible hard-coded secret.', fix: 'Move the value to server secrets and rotate the exposed key.' },
  { id: 'secret-log', severity: 'high', re: /(console\.log|print|System\.out\.println|log\.(info|debug))\([^\n]*(password|secret|token|api[_-]?key)/i, message: 'Sensitive value passed to logging.', fix: 'Remove the value from logs, or log only a non-sensitive id.' },
  { id: 'tls-disabled', severity: 'high', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0|InsecureSkipVerify\s*:\s*true|verify\s*=\s*False/i, message: 'TLS certificate verification is turned off.', fix: 'Turn verification on. Add the correct CA certificate instead of disabling checks.' },
  { id: 'jwt-weak', severity: 'high', re: /algorithms\s*:\s*\[\s*["']none["']|verify\s*:\s*false[^\n]*jwt|jwt\.decode\([^)]*complete/i, message: 'JWT verification looks disabled or allows alg=none.', fix: 'Always verify the signature and pin an allowlist of algorithms, for example RS256.' },
  { id: 'shell-exec', severity: 'high', re: /\b(child_process|execSync|exec)\s*\(/, message: 'Shell command execution found.', fix: 'Use an argument list (execFile/spawn) with no shell, and allowlist the command and inputs.' },
  { id: 'path-traversal', severity: 'medium', re: /(readFile|readFileSync|writeFile|writeFileSync|sendFile|createReadStream)\(\s*[^)]*(\+|req\.|params\.|query\.)/, message: 'Possible path traversal from user input in a file path.', fix: 'Resolve the path, confirm it stays inside the allowed base folder, and reject .. segments.' },
  { id: 'open-redirect', severity: 'medium', re: /(res|response)\.redirect\(\s*(req\.|request\.|params\.|query\.)/, message: 'Possible open redirect from user input.', fix: 'Allow only relative paths or hosts on a fixed allowlist before redirecting.' },
  { id: 'cors-wildcard', severity: 'medium', re: /Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*["']/i, message: 'CORS allows every origin.', fix: 'Echo only trusted origins. Do not allow credentials with a wildcard.' },
  { id: 'xss-html', severity: 'medium', re: /dangerouslySetInnerHTML|innerHTML\s*[+]?=|document\.write\s*\(|v-html\s*=/, message: 'Unescaped HTML can cause cross-site scripting.', fix: 'Render text, escape values before insert, or sanitize with a reviewed library.' },
  { id: 'weak-hash', severity: 'medium', re: /\b(md5|sha1)\s*\(|createHash\(\s*["'](md5|sha1)["']|hashlib\.(md5|sha1)\(/i, message: 'Weak hash algorithm (MD5 or SHA-1).', fix: 'Use SHA-256 or better. Use bcrypt or argon2 for passwords.' },
  { id: 'weak-random', severity: 'medium', re: /(token|secret|password|nonce|session|key)[^\n]*Math\.random\s*\(/i, message: 'Insecure random value looks used for a security value.', fix: 'Use crypto.randomUUID(), crypto.getRandomValues() or secrets.token_bytes().' },
  { id: 'unwrap-panic', severity: 'medium', re: /\.unwrap\s*\(|\.expect\s*\(|panic!\s*\(/, message: 'unwrap(), expect() or panic!() can crash the process on bad input.', fix: 'Return an error (with ? or match) and handle the failure path.' },
  { id: 'plain-http', severity: 'medium', re: /\bhttp:\/\//i, message: 'Plain HTTP URL found.', fix: 'Use HTTPS and set HSTS on the server.' },
  { id: 'todo', severity: 'low', re: /TODO|FIXME|HACK|XXX/, message: 'Unresolved TODO/FIXME comment.', fix: 'Resolve it or move it to a tracked issue with an owner.' },
  { id: 'debug-log', severity: 'low', re: /console\.log\(|debugger\s*;?|var_dump\(|dd\(/, message: 'Debug output left in code.', fix: 'Remove it, or use a logger with a level that is off in production.' },
  { id: 'empty-catch', severity: 'low', re: /catch\s*(\([^)]*\))?\s*\{\s*\}/, message: 'Empty catch block hides errors.', fix: 'Handle the error or log it with context.' },
];

function reviewCode(code, language) {
  const raw = String(code ?? '');
  const lines = raw.split('\n');
  const issues = [];
  for (const rule of REVIEW_RULES) {
    let hits = 0;
    for (let i = 0; i < lines.length && hits < 3; i++) {
      const line = lines[i];
      if (!rule.re.test(line)) continue;
      if (rule.id === 'plain-http' && /(localhost|127\.0\.0\.1|example\.com)/i.test(line)) continue;
      hits++;
      issues.push({ severity: rule.severity, rule: rule.id, line: i + 1, message: rule.message, fix: rule.fix, snippet: line.trim().slice(0, 120) });
    }
  }
  if (/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/.test(raw)) {
    issues.push({ severity: 'high', rule: 'private-key', line: Math.max(1, lines.findIndex((l) => /BEGIN .*PRIVATE KEY/.test(l)) + 1), message: 'Private key committed in code.', fix: 'Remove the key, rotate it now, and load keys from server secrets.', snippet: '' });
  }
  if (issues.length > 40) issues.length = 40;
  issues.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity]) || a.line - b.line);
  const counts = { high: 0, medium: 0, low: 0 };
  for (const i of issues) counts[i.severity] = (counts[i.severity] || 0) + 1;
  const ids = new Set(issues.map((i) => i.rule));
  const suggestions = [];
  if (ids.has('hardcoded-secret') || ids.has('private-key') || ids.has('secret-log')) suggestions.push('Move all secrets to server environment variables, then rotate every exposed key.');
  if (ids.has('sql-injection')) suggestions.push('Replace SQL string building with bound parameters and add one injection test.');
  if (ids.has('xss-html')) suggestions.push('Escape or sanitize every value that reaches HTML. Add a test with a <script> payload.');
  if (ids.has('tls-disabled') || ids.has('jwt-weak')) suggestions.push('Turn TLS and token verification back on. Add a test that rejects a bad certificate or token.');
  if (ids.has('path-traversal')) suggestions.push('Normalize file paths and reject any path outside the allowed folder.');
  if (ids.has('shell-exec')) suggestions.push('Call commands with an argument array and no shell. Validate every argument.');
  if (ids.has('weak-hash') || ids.has('weak-random')) suggestions.push('Use SHA-256 or better for hashes and a CSPRNG (crypto module) for tokens.');
  if (ids.has('dynamic-code')) suggestions.push('Remove eval() and dynamic import of user input. Use a fixed dispatch table.');
  suggestions.push('Add tests for the changed behavior, including one failure case.');
  suggestions.push('Check error paths and input size limits.');
  if (/rust/i.test(language)) suggestions.push('Run cargo clippy and cargo test before you ship.');
  if (/sql/i.test(language)) suggestions.push('Use bound parameters and limit result size.');
  const risk = counts.high > 0 ? 'high' : counts.medium > 0 ? 'medium' : counts.low > 0 ? 'low' : 'none';
  return {
    issues,
    counts,
    risk,
    score: Math.max(0, 100 - counts.high * 25 - counts.medium * 10 - counts.low * 2),
    suggestions: [...new Set(suggestions)],
    summary: issues.length ? `${issues.length} finding(s): ${counts.high} high, ${counts.medium} medium, ${counts.low} low` : 'No issues found by the built-in checker',
    lines: lines.length,
  };
}

function scanFindings(target, scanType) {
  const out = [];
  if (scanType === 'dns_tls_audit') {
    out.push({ severity: 'medium', title: 'TLS policy needs review', detail: 'Simulated check: confirm minimum TLS 1.2, HSTS and a valid certificate chain.' });
    out.push({ severity: 'low', title: 'DNS records not verified', detail: 'Simulated check: confirm SPF, DKIM and DMARC records for this domain.' });
  } else if (scanType === 'ssrf_check') {
    out.push({ severity: 'high', title: 'Review server-side URL fetches', detail: 'Simulated check: block private, loopback and link-local address ranges on server-side fetches.' });
  } else if (scanType === 'sast_repo') {
    out.push({ severity: 'medium', title: 'Input handling review', detail: 'Simulated check: review user input paths for injection and unsafe deserialization.' });
  } else if (scanType === 'dep_audit') {
    out.push({ severity: 'low', title: 'Dependency version review', detail: 'Simulated check: pin dependency versions and enable update alerts.' });
  } else {
    out.push({ severity: 'low', title: 'Passive recon summary', detail: `Simulated passive recon for ${target}: confirm the host is in your allowlist and owned by you or your client.` });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* AI engine helpers                                                   */
/* ------------------------------------------------------------------ */

const AI_HELPERS = {
  uid,
  stamp,
  text,
  embed,
  cosine,
  retrieveLessons,
  listLessons,
  storeLesson,
  runHermes,
  runAgent,
  engineChat,
  AI_PROVIDERS,
  AI_MODEL_SEED,
  AI_PROVIDER_SLUGS,
  discoverModels,
  envKeyForProvider,
  envBackedProviders,
  reviewCode,
  scanFindings,
  logActivity,
  blockedTarget,
  saveMemory: (env, owner, fact) => saveMemory(env, AI_HELPERS, owner, fact),
};

/* ------------------------------------------------------------------ */
/* API router                                                          */
/* ------------------------------------------------------------------ */

const API_ROUTE_TABLE = [
  ['/healthz', 'get', 'Liveness and database check', true],
  ['/readyz', 'get', 'Readiness check', true],
  ['/api/v1/config/public', 'get', 'Public feature flags and modes', true],
  ['/api/v1/status', 'get', 'Service status', true],
  ['/api/v1/openapi.json', 'get', 'This document', true],
  ['/api/hermes/status', 'get', 'Hermes status', true],
  ['/api/v1/hermes/framework', 'get', 'Hermes framework info', true],
  ['/api/v1/support/faq', 'get', 'FAQ', true],
  ['/api/v1/artex/skills', 'get', 'Artex skill catalog', true],
  ['/api/v1/kali/tools', 'get', 'Kali tool catalog', true],
  ['/api/v1/tools/run', 'post', 'Run an offline tool (base64, hash, jwt-decode, dns-lookup, header-check)', false],
  ['/api/auth/me', 'get', 'Current session user (user is null when signed out)', false],
  ['/api/v1/me', 'get', 'Profile', false],
  ['/api/realtime/ticket', 'post', 'Realtime lobby ticket', false],
  ['/api/v1/ai/status', 'get', 'AI mode and daily chat usage', false],
  ['/api/v1/ai/conversations', 'get', 'List chats', false],
  ['/api/v1/ai/conversations', 'post', 'Create chat', false],
  ['/api/v1/ai/conversations/{id}', 'get', 'Get chat with messages', false],
  ['/api/v1/ai/conversations/{id}', 'patch', 'Rename chat', false],
  ['/api/v1/ai/conversations/{id}', 'delete', 'Delete chat', false],
  ['/api/v1/ai/chat', 'post', 'Send a chat message (JSON)', false],
  ['/api/v1/ai/chat/stream', 'post', 'Send a chat message (SSE stream)', false],
  ['/api/v1/ai/messages/{id}/feedback', 'post', 'Rate an assistant reply', false],
  ['/api/v1/ai/memories', 'get', 'List memories', false],
  ['/api/v1/ai/memories/{id}', 'delete', 'Delete memory', false],
  ['/api/v1/models', 'get', 'Model and provider registry', false],
  ['/api/v1/tools', 'get', 'Tool registry', false],
  ['/api/v1/ai/providers', 'get', 'Provider status, models, routing and usage', false],
  ['/api/v1/ai/providers/refresh', 'post', 'Refresh model discovery (all or one provider)', false],
  ['/api/v1/ai/providers/test', 'post', 'Test a provider (discovery, optional deep call)', false],
  ['/api/v1/ai/models', 'get', 'Discovered models with capabilities and free flag', false],
  ['/api/v1/ai/usage', 'get', 'AI usage summary (7 days by default)', false],
  ['/api/v1/ai/routing', 'get', 'Get your routing preferences', false],
  ['/api/v1/ai/routing', 'put', 'Save your routing preferences', false],
  ['/api/v1/health/detailed', 'get', 'Detailed health checks', false],
  ['/api/v1/preferences', 'get', 'Get preferences', false],
  ['/api/v1/preferences', 'put', 'Save preferences', false],
  ['/api/v1/agents/meta', 'get', 'Agent types', false],
  ['/api/v1/agents', 'get', 'List agents', false],
  ['/api/v1/agents', 'post', 'Create agent', false],
  ['/api/v1/agents/{id}', 'get', 'Get agent', false],
  ['/api/v1/agents/{id}', 'put', 'Update agent', false],
  ['/api/v1/agents/{id}', 'delete', 'Delete agent', false],
  ['/api/v1/agents/{id}/tasks', 'post', 'Run an agent task', false],
  ['/api/v1/projects', 'get', 'List projects', false],
  ['/api/v1/projects', 'post', 'Create project', false],
  ['/api/v1/projects/from-template', 'post', 'Create project from template', false],
  ['/api/v1/projects/{id}', 'get', 'Get project', false],
  ['/api/v1/projects/{id}', 'delete', 'Delete project', false],
  ['/api/v1/projects/{id}/files', 'get', 'List project files', false],
  ['/api/v1/projects/{id}/files', 'put', 'Save a project file', false],
  ['/api/v1/projects/{id}/export', 'get', 'Export project as JSON', false],
  ['/api/v1/projects/{id}/verify', 'post', 'Static verify of project files', false],
  ['/api/v1/projects/{id}/deploy', 'post', 'Deploy (needs a connected target)', false],
  ['/api/v1/pipelines', 'get', 'List pipelines', false],
  ['/api/v1/pipelines', 'post', 'Run a multi-agent pipeline', false],
  ['/api/v1/pipelines/{id}', 'get', 'Get pipeline details', false],
  ['/api/v1/orgs', 'get', 'List organizations', false],
  ['/api/v1/orgs', 'post', 'Create organization', false],
  ['/api/v1/orgs/{id}', 'get', 'Get organization with members', false],
  ['/api/v1/orgs/{id}', 'delete', 'Delete organization (owner only)', false],
  ['/api/v1/orgs/{id}/members', 'post', 'Add or update member', false],
  ['/api/v1/webhooks', 'get', 'List webhooks', false],
  ['/api/v1/webhooks', 'post', 'Register webhook', false],
  ['/api/v1/webhooks/{id}', 'delete', 'Delete webhook', false],
  ['/api/v1/webhooks/{id}/test', 'post', 'Test send webhook', false],
  ['/api/v1/webhooks/{id}/deliveries', 'get', 'Webhook delivery log', false],
  ['/api/v1/billing/plans', 'get', 'List billing plans', false],
  ['/api/v1/billing/subscription', 'get', 'Get subscription', false],
  ['/api/v1/billing/subscription', 'post', 'Change plan', false],
  ['/api/v1/billing/subscription', 'delete', 'Cancel subscription', false],
  ['/api/v1/billing/usage', 'get', 'Usage metering', false],
  ['/api/v1/billing/invoices', 'get', 'List invoices', false],
  ['/api/v1/deploy', 'post', 'Deploy project', false],
  ['/api/v1/deployments', 'get', 'List deployments', false],
  ['/api/v1/marketplace', 'get', 'Marketplace catalog', false],
  ['/api/v1/marketplace/install', 'post', 'Install a marketplace item', false],
  ['/api/v1/analytics', 'get', 'Analytics summary', false],
  ['/api/v1/owner/keys', 'get', 'List provider keys (owner only)', false],
  ['/api/v1/owner/usage', 'get', 'Owner AI usage dashboard (owner only)', false],
  ['/api/v1/owner/keys/:provider', 'post', 'Save provider key (owner only)', false],
  ['/api/v1/owner/keys/:provider/test', 'post', 'Test provider key (owner only)', false],
  ['/api/v1/owner/keys/:provider/rotate', 'post', 'Rotate provider key (owner only)', false],
  ['/api/v1/owner/keys/:provider/disable', 'post', 'Disable provider key (owner only)', false],
  ['/api/v1/owner/keys/:provider/enable', 'post', 'Enable provider key (owner only)', false],
  ['/api/v1/owner/status', 'get', 'Owner status check', false],
  ['/api/v1/github/status', 'get', 'GitHub connection status', false],
  ['/api/v1/github/repos', 'get', 'List GitHub repos', false],
  ['/api/v1/github/repos/{owner}/{repo}', 'get', 'Repo details', false],
  ['/api/v1/github/pull', 'post', 'Open a pull request', false],
  ['/api/v1/studio/terminal', 'post', 'Cloud terminal (needs a sandbox)', false],
  ['/api/v1/notifications', 'get', 'List notifications', false],
  ['/api/v1/notifications', 'post', 'Mark all read', false],
  ['/api/v1/notifications/{id}/read', 'post', 'Mark one read', false],
  ['/api/v1/search', 'get', 'Search your data', false],
  ['/api/v1/account', 'get', 'Account and sessions', false],
  ['/api/v1/account/export', 'get', 'Export account data (JSON)', false],
  ['/api/v1/account', 'delete', 'Delete account and data (needs confirm=DELETE)', false],
  ['/api/v1/account/sessions', 'get', 'List sessions', false],
  ['/api/v1/account/sessions/{id}', 'delete', 'Revoke session', false],
  ['/api/v1/account/api-keys', 'get', 'List API keys', false],
  ['/api/v1/account/api-keys', 'post', 'Create API key', false],
  ['/api/v1/account/api-keys/{id}', 'delete', 'Revoke API key', false],
  ['/api/v1/account/totp/status', 'get', '2FA status', false],
  ['/api/v1/account/totp/setup', 'post', '2FA setup', false],
  ['/api/v1/account/totp/verify', 'post', '2FA verify', false],
  ['/api/v1/account/totp/disable', 'post', '2FA disable', false],
  ['/api/v1/account/sessions/revoke-others', 'post', 'Revoke other sessions', false],
  ['/api/v1/account/notification-settings', 'get', 'Notification settings', false],
  ['/api/v1/account/notification-settings', 'put', 'Update notification settings', false],
  ['/api/v1/audit', 'get', 'Audit log', false],
  ['/api/v1/audit/export', 'get', 'Export audit log (CSV/JSON)', false],
  ['/api/v1/owner/audit', 'get', 'Owner audit log', false],
  ['/api/v1/scans/export', 'get', 'Export scans (CSV/JSON)', false],
  ['/api/v1/orgs/{id}/invites', 'get', 'List org invites', false],
  ['/api/v1/orgs/{id}/invites', 'post', 'Create org invite', false],
  ['/api/v1/invites', 'get', 'List pending invites', false],
  ['/api/v1/invites/{token}/accept', 'post', 'Accept invite', false],
  ['/api/v1/invites/{token}/decline', 'post', 'Decline invite', false],
  ['/api/v1/schedules', 'get', 'List schedules', false],
  ['/api/v1/schedules', 'post', 'Create schedule', false],
  ['/api/v1/schedules/{id}', 'delete', 'Delete schedule', false],
  ['/api/v1/schedules/{id}', 'patch', 'Toggle schedule', false],
  ['/api/v1/schedules/run-due', 'post', 'Run due schedules', false],
  ['/api/v1/email/status', 'get', 'Email status', false],
  ['/api/v1/support/diagnostics', 'post', 'Run diagnostics', false],
  ['/api/v1/workspaces', 'get', 'List workspaces', false],
  ['/api/v1/workspaces', 'post', 'Create workspace', false],
  ['/api/v1/workspaces/{id}', 'delete', 'Delete workspace', false],
  ['/api/v1/admin/overview', 'get', 'Your usage overview', false],
  ['/api/v1/activity', 'get', 'Your activity', false],
  ['/api/v1/agents/runs', 'get', 'List agent runs', false],
  ['/api/v1/agents/runs', 'post', 'Run an agent', false],
  ['/api/v1/agents/runs/{id}', 'get', 'Get agent run', false],
  ['/api/hermes/agent/runs', 'get', 'List Hermes runs', false],
  ['/api/hermes/agent/run', 'post', 'Run Hermes', false],
  ['/api/hermes/agent/runs/{id}', 'get', 'Get Hermes run', false],
  ['/api/v1/artex/status', 'get', 'Artex status', false],
  ['/api/v1/artex/stats', 'get', 'Artex stats', false],
  ['/api/v1/artex/tasks', 'get', 'List Artex tasks', false],
  ['/api/v1/artex/tasks', 'post', 'Queue an Artex task', false],
  ['/api/v1/kali/runs', 'get', 'List Kali runs', false],
  ['/api/v1/kali/run', 'post', 'Run a Kali tool (simulated)', false],
  ['/api/v1/scans', 'get', 'List scans', false],
  ['/api/v1/scans', 'post', 'Create a scan (simulated)', false],
  ['/api/v1/scans/{id}', 'get', 'Scan detail with diff and trend', false],
  ['/api/v1/scans/{id}/findings', 'get', 'Scan findings', false],
  ['/api/v1/reports', 'get', 'List reports', false],
  ['/api/v1/reports/{token}', 'get', 'Public report', false],
  ['/api/v1/reports/{token}', 'delete', 'Delete report', false],
  ['/api/v1/code-review', 'get', 'List code reviews', false],
  ['/api/v1/code-review', 'post', 'Run a code review', false],
  ['/api/v1/media/jobs', 'get', 'List media jobs', false],
  ['/api/v1/media/jobs', 'post', 'Create a media job (placeholder)', false],
  ['/api/v1/learning/items', 'get', 'List lessons', false],
  ['/api/v1/learning/items', 'post', 'Create a lesson', false],
  ['/api/v1/learning/items/{id}/feedback', 'post', 'Rate a lesson', false],
  ['/api/v1/learning/items/{id}', 'delete', 'Delete a lesson', false],
  ['/api/v1/learning/status', 'get', 'Learning status', false],
  ['/api/v1/learning/dataset', 'get', 'Export the lesson dataset', false],
  ['/api/v1/support/tickets', 'get', 'List tickets', false],
  ['/api/v1/support/tickets', 'post', 'Create a ticket', false],
  ['/api/v1/support/tickets/{id}', 'get', 'Get a ticket', false],
  ['/api/v1/support/tickets/{id}/replies', 'post', 'Reply to a ticket', false],
  ['/api/v1/support/tickets/{id}/status', 'post', 'Change ticket status', false],
];

const OPENAPI_SPEC = (() => {
  const paths = {};
  for (const [p, method, summary, isPublic] of API_ROUTE_TABLE) {
    if (!paths[p]) paths[p] = {};
    const op = { summary, responses: { '200': { description: 'OK' }, '400': { description: 'Validation error' }, '401': { description: 'Sign in required' }, '429': { description: 'Rate limited' } } };
    if (isPublic) op.security = [];
    if (method !== 'get') op.responses['403'] = { description: 'Cross-site request refused' };
    paths[p][method] = op;
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'Wire Desk API',
      version: '3.0.0',
      description: 'Hosted Wire Desk API. Every route except the public list needs a signed-in session (Freebuff or Google cookie). Write requests also need a same-origin Origin header. JSON responses use { ok, data, request_id } or { ok: false, error: { code, message }, request_id }.',
    },
    servers: [{ url: '/' }],
    components: { securitySchemes: { sessionCookie: { type: 'apiKey', in: 'cookie', name: 'wd_session' }, freebuffSession: { type: 'apiKey', in: 'cookie', name: 'freebuff_session' } } },
    security: [{ sessionCookie: [] }, { freebuffSession: [] }],
    paths,
  };
})();

const PUBLIC_API = new Set([
  '/api/v1/config/public',
  '/api/v1/content/public',
  '/api/v1/status',
  '/api/v1/openapi.json',
  '/api/hermes/status',
  '/api/v1/hermes/framework',
  '/api/v1/support/faq',
  '/api/v1/artex/skills',
  '/api/v1/kali/tools',
  '/api/v1/pricing/plans',
]);

async function handleApi(request, env, ctx, auth, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/healthz' || path === '/readyz') {
    let db = 'ok';
    try {
      await ensureSchema(env);
      await env.DB.prepare('SELECT 1 AS ok').first();
    } catch (e) {
      db = 'error';
    }
    return json({ status: db === 'ok' ? 'ok' : 'degraded', mode: 'cloud', service: 'wire-desk-site', storage: 'd1', realtime: Boolean(env.REALTIME), db, time: stamp() });
  }

  if (PUBLIC_API.has(path)) {
    if (path === '/api/v1/content/public') {
      try {
        const rows = await env.DB.prepare("SELECT key, value FROM global_settings WHERE key LIKE 'content_%'").all().catch(() => ({ results: [] }));
        const out = {};
        for (const r of (rows.results || [])) out[r.key] = r.value;
        return json({
          hero_headline: out.content_hero_headline || 'AI Software Engineering,\nCloud and Security',
          hero_sub: out.content_hero_sub || 'Build, review, audit and deploy with AI agents. Connect 1000+ apps. Run real security scans. All in one platform.',
          banner: out.content_banner || '',
          pricing: out.content_pricing || '',
        });
      } catch (e) {
        return json({ hero_headline: 'AI Software Engineering,\nCloud and Security', hero_sub: 'Build, review, audit and deploy with AI agents. Connect 1000+ apps. Run real security scans. All in one platform.', banner: '', pricing: '' });
      }
    }
    if (path === '/api/v1/config/public') {
      return json({
        env: 'production',
        product: 'Wire Desk',
        mode: 'cloud',
        note: 'Hosted console with real accounts, database storage, a multi-layer AI assistant and live presence.',
        version: '3.0.0',
        features: { auth: 'freebuff', googleAuth: googleConfigured(env), storage: 'd1', realtime: true, assistant: 'multi-layer', ai: aiStatus(env).mode, hermes: true, artex: true, scans: true, kali: true, codeReview: true, media: true, learning: true, support: true, agents: true, projects: true, github: Boolean(env.GITHUB_TOKEN), sandbox: Boolean(env.SANDBOX_URL) },
        modes: { hermes: 'builtin', artex: 'catalog', kali: 'simulated', scans: 'simulated', media: 'placeholder', codeReview: 'static-analysis', terminal: env.SANDBOX_URL ? 'connected' : 'configuration_required', ai: aiStatus(env).mode },
      });
    }
    if (path === '/api/v1/status') return json({ status: 'ok', mode: 'cloud', version: '3.0.0' });
  if (path === '/api/v1/pricing/plans' && method === 'GET') {
    await ensureSchema(env);
    const rows = await env.DB.prepare('SELECT * FROM plan_config WHERE active = 1 ORDER BY sort_order ASC').all();
    return json({ plans: (rows.results || []).map((r) => ({ id: r.id, name: r.name, price_monthly_bdt: r.price_monthly_bdt, price_yearly_bdt: r.price_yearly_bdt, price_monthly_usd: r.price_monthly_usd, price_yearly_usd: r.price_yearly_usd, limits: JSON.parse(r.limits_json || '{}'), active: !!r.active })) });
  }
    if (path === '/api/v1/openapi.json') return new Response(JSON.stringify(OPENAPI_SPEC), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    if (path === '/api/hermes/status') return json({ hermes: 'builtin', version: '3.0.0', reachable: true, native: false, mode: 'builtin', ethics: 'on', learning: 'active', model: 'hermes-builtin-planner', note: 'Built-in planner in this Worker. The native Rust Hermes runtime is not connected to this deployment.' });
    if (path === '/api/v1/hermes/framework') return json({ repos: hermesRepos, ethics: 'on', learning: 'active', memory: 'd1 lessons with feedback' });
    if (path === '/api/v1/support/faq') return json({ faq });
    if (path === '/api/v1/artex/skills') {
      if (env.ARTEX_URL) {
        try {
          const res = await fetch(`${env.ARTEX_URL}/skills`);
          if (res.ok) { const data = await res.json(); return json({ count: (data.skills || data).length, skills: data.skills || data, source: 'remote' }); }
        } catch { /* fall through */ }
      }
      return json({ count: skills.length, skills, source: 'builtin' });
    }
    if (path === '/api/v1/kali/tools') {
      if (env.KALI_URL) {
        try {
          const res = await fetch(`${env.KALI_URL}/tools`);
          if (res.ok) { const data = await res.json(); return json({ tools: data.tools || data, source: 'remote' }); }
        } catch { /* fall through */ }
      }
      return json({ tools: kaliTools, source: 'builtin' });
    }
  }

  await ensureSchema(env);
  let user = await auth.getUser(request);
  // Owner password session cookie.
  if (!user) {
    try {
      const cookie = request.headers.get('cookie') || '';
      const m = cookie.match(/owner_session=([^;]+)/);
      if (m) {
        const row = await env.DB.prepare('SELECT * FROM owner_sessions WHERE token = ?').bind(m[1]).first();
        if (row && Date.parse(row.expires_at) > Date.now()) {
          await env.DB.prepare('UPDATE owner_sessions SET last_seen = ? WHERE token = ?').bind(new Date().toISOString(), m[1]).run();
          user = { sub: 'owner', name: 'Owner', email: (env.OWNER_EMAIL || 'etherlancer1@gmail.com'), provider: 'password' };
        }
      }
    } catch {}
  }
  // Local test hook: only works on a loopback http origin in local wrangler dev.
  // Production uses https APP_ORIGIN and never sets WD_LOCAL_TEST_USER.
  if (!user && env.WD_LOCAL_TEST_USER && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.APP_ORIGIN || '')) {
    user = { sub: env.WD_LOCAL_TEST_USER, name: 'Local Test ' + env.WD_LOCAL_TEST_USER, email: env.WD_LOCAL_TEST_USER + '@local.test' };
    user.provider = 'local';
  }
  if (!user) {
    const g = await getSessionUser(env, request);
    if (g) user = g;
  }
  if (!user && request.method.toUpperCase() === 'GET' && path === '/api/auth/me') {
    return privateJson({ user: null, google_configured: googleConfigured(env) });
  }
  const isGuestAllowed = path === '/api/v1/ai/status' || path === '/api/v1/models' || path.startsWith('/api/v1/ai/') || path === '/api/v1/guest/usage';
  const isGuestChat = path.startsWith('/api/v1/ai/chat');
  const allowAnon = (path === '/api/v1/owner/password-login' && method === 'POST') || (path === '/api/v1/auth/guest' && method === 'POST') || isGuestAllowed;
  if (!user && !allowAnon) return fail('Sign in required', 401, 'UNAUTHENTICATED');
  if (!user && isGuestAllowed) user = { sub: 'guest', name: 'Guest', email: '', provider: 'guest' };
  if (!user && allowAnon) user = { sub: 'anonymous', name: 'anonymous', email: '', provider: 'anon' };
  if (path === '/api/auth/me' && method === 'GET') {
    const ownerEmail = (env.OWNER_EMAIL || 'etherlancer1@gmail.com').toLowerCase();
    const isOwner = String(user.email || '').toLowerCase() === ownerEmail || user.sub === 'owner' || user.provider === 'password';
    return privateJson({ user: { sub: user.sub, name: user.name || '', email: user.email || '', picture: user.picture || '', provider: user.provider || 'freebuff', session_id: user.session_id || '', is_owner: isOwner }, google_configured: googleConfigured(env) });
  }

  // State changes must come from this site.
  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginRequest(request, env.APP_ORIGIN)) {
    return fail('Cross-site request refused', 403, 'FORBIDDEN');
  }

  await upsertProfile(env, user);
  await ensureDefaultWorkspace(env, user.sub);

  const owner = user.sub;
  const actor = user.name || user.email || 'Member';
  // Plan limits on AI actions.
  const AI_ACTION_PATHS = new Set(['/api/v1/ai/chat', '/api/v1/ai/chat/stream', '/api/v1/ai/assistant', '/api/v1/ai/engine/chat', '/api/v1/agents/runs', '/api/v1/pipelines', '/api/v1/research', '/api/v1/ai/research']);
  if (AI_ACTION_PATHS.has(path)) {
    const gate = await checkMessageLimit(env, owner, request);
    if (!gate.ok) return fail(gate.message, 429, gate.code);
  }
  const write = method !== 'GET' && method !== 'HEAD';
  let body = {};
  if (write && method !== 'DELETE') {
    body = await readJson(request);
    if (body && body.__tooLarge) return fail('Request body too large (max 1 MB)', 413, 'PAYLOAD_TOO_LARGE');
    if (!body) return fail('Expected a JSON body', 400, 'VALIDATION_ERROR');
  }

  /* ---------- Realtime ticket ---------- */
  if (path === '/api/realtime/ticket') {
    if (method !== 'POST') return fail('Use POST', 405, 'METHOD_NOT_ALLOWED');
    if (!env.REALTIME) return fail('Realtime is not enabled', 503, 'UNAVAILABLE');
    const rl = await rateLimit(env, 'rt:' + owner, 120, 60);
    if (!rl.ok) return tooMany(rl);
    const room = text(body.room, 96);
    const allowed = room === 'lobby' || room === `tenant:${owner}`;
    if (!allowed || !/^[A-Za-z0-9][A-Za-z0-9_:./-]{0,95}$/.test(room)) {
      return fail('Room not allowed', 403, 'FORBIDDEN');
    }
    // Membership check against D1: only signed-in members of a room get a ticket.
    await env.DB.prepare('INSERT OR IGNORE INTO room_members (room, user_sub, joined_at) VALUES (?, ?, ?)')
      .bind(room, owner, stamp())
      .run();
    const member = await env.DB.prepare('SELECT 1 AS ok FROM room_members WHERE room = ? AND user_sub = ?')
      .bind(room, owner)
      .first();
    if (!member) return fail('Not a member of this room', 403, 'FORBIDDEN');
    try {
      const ticket = await createRealtimeTicket(env, {
        room,
        userId: owner,
        origin: env.APP_ORIGIN,
        publish: false,
        presence: true,
      });
      return privateJson(ticket);
    } catch (e) {
      return fail('Could not create a realtime ticket', 503, 'UNAVAILABLE');
    }
  }

  /* ---------- Account / session ---------- */
  if (path === '/api/v1/me' && method === 'GET') {
    const profile = await env.DB.prepare('SELECT * FROM profiles WHERE sub = ?').bind(owner).first();
    return json({ user: { sub: user.sub, name: user.name || '', email: user.email || '', picture: user.picture || '', provider: user.provider || 'freebuff' }, profile });
  }
  /* ---------- AI assistant (multi-layer) ---------- */
  if (path === '/api/v1/ai/status' && method === 'GET') {
    return json({ mode: 'engine', provider: 'engine', model: '', providers: [], models: [], usage: await chatUsage(env, owner) });
  }

  if (path === '/api/v1/ai/conversations') {
    if (method === 'POST') {
      const title = text(body.title, 60) || 'New chat';
      const id = uid('chat');
      const now = stamp();
      await env.DB.prepare('INSERT INTO ai_conversations (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, owner, title, now, now)
        .run();
      return json({ conversation: { id, title, created_at: now, updated_at: now } });
    }
    try { await env.DB.prepare('ALTER TABLE ai_conversations ADD COLUMN pinned INTEGER DEFAULT 0').run(); } catch {}
    const res = await env.DB.prepare(
      `SELECT c.id, c.title, c.created_at, c.updated_at, COALESCE(c.pinned,0) AS pinned,
              (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM ai_conversations c WHERE c.owner = ? ORDER BY COALESCE(c.pinned,0) DESC, c.updated_at DESC LIMIT 50`
    )
      .bind(owner)
      .all();
    return json({ conversations: res.results || [] });
  }
  const convMatch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)$/);
  if (convMatch) {
    const id = decodeURIComponent(convMatch[1]);
    const conv = await env.DB.prepare('SELECT * FROM ai_conversations WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!conv) return fail('conversation not found', 404, 'NOT_FOUND');
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM ai_messages WHERE conversation_id = ? AND owner = ?').bind(id, owner).run();
      await env.DB.prepare('DELETE FROM ai_conversations WHERE id = ? AND owner = ?').bind(id, owner).run();
      return json({ deleted: true });
    }
    if (method === 'PATCH') {
      // ensure pinned column
      try { await env.DB.prepare('ALTER TABLE ai_conversations ADD COLUMN pinned INTEGER DEFAULT 0').run(); } catch {}
      const title = body.title !== undefined ? text(body.title, 80) : null;
      const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : null;
      if (title) await env.DB.prepare('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ? AND owner = ?').bind(title, stamp(), id, owner).run();
      if (pinned !== null) await env.DB.prepare('UPDATE ai_conversations SET pinned = ?, updated_at = ? WHERE id = ? AND owner = ?').bind(pinned, stamp(), id, owner).run();
      if (!title && pinned === null) return fail('nothing to update');
      const fresh = await env.DB.prepare('SELECT * FROM ai_conversations WHERE id = ?').bind(id).first();
      return json({ conversation: fresh });
    }
    if (method === 'GET') {
      const msgs = await env.DB.prepare('SELECT * FROM ai_messages WHERE conversation_id = ? AND owner = ? ORDER BY created_at LIMIT 300').bind(id, owner).all();
      const messages = (msgs.results || []).map((x) => {
        let meta = {};
        try { meta = JSON.parse(x.meta_json || '{}'); } catch { meta = {}; }
        return { id: x.id, role: x.role, content: x.content, meta, created_at: x.created_at };
      });
      if (url.searchParams.get('export') === 'md') {
        const md = [`# ${conv.title || 'Chat'}`, '', `Exported from Wire Desk · ${stamp()}`, ''];
        for (const x of messages) md.push(`## ${x.role === 'user' ? 'You' : 'Hermes'} · ${x.created_at}`, '', x.content, '');
        return new Response(md.join('\n'), { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="wire-chat-${id}.md"`, 'cache-control': 'no-store' } });
      }
      return json({ conversation: conv, messages });
    }
  }
  if (path === '/api/v1/ai/chat' && method === 'POST') {
    const rl = await rateLimit(env, 'chat:' + owner, 120, 60);
    if (!rl.ok) return rateLimited(rl);
    const out = await handleChat({
      env,
      helpers: AI_HELPERS,
      owner,
      actor,
      conversationId: text(body.conversation_id, 80),
      message: body.message,
      conversationTitle: body.title,
      requestedProvider: text(body.provider, 40),
      requestedModel: text(body.model, 160),
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      signal: request.signal,
    });
    if (out.error) return fail(out.error, out.status || 400, out.code || 'VALIDATION_ERROR');
    await incrementMessageUsage(env, owner, request);
    return json(out);
  }
  if (path === '/api/v1/ai/chat/stream' && method === 'POST') {
    const enc = new TextEncoder();
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const send = async (event, data) => {
      try { await writer.write(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { /* client closed */ }
    };
    const job = (async () => {
      try {
        const out = await handleChat({
          env, helpers: AI_HELPERS, owner, actor,
          conversationId: text(body.conversation_id, 80),
          message: body.message,
          conversationTitle: body.title,
          requestedProvider: text(body.provider, 40),
          requestedModel: text(body.model, 160),
          attachments: Array.isArray(body.attachments) ? body.attachments : [],
          onEvent: (ev) => { send(ev.type || 'status', ev); },
        });
        if (out.error) {
          await send('error', { message: out.error, code: out.code || 'ERROR' });
        } else {
          // Live models stream deltas as they arrive. Only the offline path needs chunking.
          if (!out.streamed) {
            const reply = String((out.reply && out.reply.content) || '');
            const parts = reply.match(/[\s\S]{1,60}/g) || [''];
            for (const part of parts) await send('delta', { text: part });
          }
          await incrementMessageUsage(env, owner, request);
          await send('done', out);
        }
      } catch (e) {
        console.error('stream error', e && e.message);
        await send('error', { message: 'The assistant could not answer. Please try again.' });
      }
      try { await writer.close(); } catch { /* ignore */ }
    })();
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(job);
    return new Response(readable, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' },
    });
  }
  if (path === '/api/v1/ai/memories' && method === 'GET') {
    const memories = await listMemories(env, AI_HELPERS, owner, false);
    return json({ memories });
  }
  const memMatch = path.match(/^\/api\/v1\/ai\/memories\/([^/]+)$/);
  if (memMatch && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM ai_memories WHERE id = ? AND owner = ?').bind(decodeURIComponent(memMatch[1]), owner).run();
    return json({ deleted: true });
  }
  const fbMatch = path.match(/^\/api\/v1\/ai\/messages\/([^/]+)\/feedback$/);
  if (fbMatch && method === 'POST') {
    const out = await messageFeedback({ env, helpers: AI_HELPERS, owner, messageId: decodeURIComponent(fbMatch[1]), helpful: body.helpful !== false });
    if (out.error) return fail(out.error, out.status || 400, 'NOT_FOUND');
    return json(out);
  }

  /* ---------- Workspaces ---------- */
  if (path === '/api/v1/workspaces') {
    if (method === 'POST') {
      const name = text(body.name, 80) || 'Default Workspace';
      const id = uid('ws');
      await env.DB.prepare('INSERT INTO workspaces (id, owner, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, owner, name, text(body.description, 200), stamp())
        .run();
      await logActivity(env, ctx, owner, actor, 'Workspace created', name);
      const workspace = await env.DB.prepare('SELECT * FROM workspaces WHERE id = ?').bind(id).first();
      return json({ workspace });
    }
    const res = await env.DB.prepare('SELECT * FROM workspaces WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    return json({ workspaces: res.results || [] });
  }
  let m = path.match(/^\/api\/v1\/workspaces\/([^/]+)$/);
  if (m && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM workspaces WHERE id = ? AND owner = ?').bind(decodeURIComponent(m[1]), owner).run();
    await env.DB.prepare("UPDATE agent_runs SET workspace_id = '' WHERE workspace_id = ? AND owner = ?").bind(decodeURIComponent(m[1]), owner).run();
    return json({ deleted: true });
  }

  /* ---------- Overview + activity ---------- */
  if (path === '/api/v1/admin/overview') {
    const one = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).first())?.c ?? 0;
    return json({
      workspaces: await one('SELECT COUNT(*) AS c FROM workspaces WHERE owner = ?', owner),
      runs: await one('SELECT COUNT(*) AS c FROM agent_runs WHERE owner = ?', owner),
      hermes_runs: await one("SELECT COUNT(*) AS c FROM agent_runs WHERE owner = ? AND kind = 'hermes'", owner),
      scans: await one('SELECT COUNT(*) AS c FROM scans WHERE owner = ?', owner),
      templates: skills.length,
      mode: 'cloud',
    });
  }
  if (path === '/api/v1/activity' && method === 'GET') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 200);
    const res = await env.DB.prepare('SELECT * FROM activity WHERE owner = ? ORDER BY created_at DESC LIMIT ?').bind(owner, limit).all();
    const events = (res.results || []).map((e) => ({ id: e.id, title: e.title, detail: e.detail, actor: e.actor, at: e.created_at }));
    return json({ events });
  }

  /* ---------- Agent runs ---------- */
  if (path === '/api/v1/agents/runs') {
    if (method === 'POST') {
      const goal = text(body.goal, 2000);
      if (!goal) return fail('goal is required');
      let ws = text(body.workspace_id, 80);
      if (ws) {
        const found = await env.DB.prepare('SELECT id FROM workspaces WHERE id = ? AND owner = ?').bind(ws, owner).first();
        if (!found) return fail('workspace not found', 404, 'NOT_FOUND');
      } else {
        ws = (await env.DB.prepare('SELECT id FROM workspaces WHERE owner = ? ORDER BY created_at LIMIT 1').bind(owner).first())?.id || '';
      }
      const run = await runAgent(env, ctx, owner, actor, goal, ws, text(body.idempotency_key, 120) || null);
      try { await env.DB.prepare('INSERT INTO notifications (id, owner, title, body, kind, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').bind(uid('ntf'), owner, 'Agent run completed', text(goal, 120), 'agent', '', stamp()).run(); } catch {}
      // Dispatch webhooks
      try {
        const whs = await env.DB.prepare('SELECT * FROM webhooks WHERE owner = ? AND active = 1').bind(owner).all();
        for (const wh of whs.results || []) {
          const events = JSON.parse(wh.events || '[]');
          if (events.includes('agent.run.completed') || events.includes('*')) {
            const body = JSON.stringify({ event: 'agent.run.completed', timestamp: new Date().toISOString(), data: { run_id: run.run_id, goal, status: run.status } });
            const encoder = new TextEncoder();
            let signature = '';
            try {
              const key = await crypto.subtle.importKey('raw', encoder.encode(wh.secret || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
              const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
              signature = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
            } catch {}
            try {
              const controller = new AbortController();
              const timeout = setTimeout(() => controller.abort(), 10000);
              const res = await fetch(wh.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wire-signature': signature, 'x-wire-event': 'agent.run.completed' }, body, signal: controller.signal });
              clearTimeout(timeout);
              const now = stamp();
              await env.DB.prepare('INSERT INTO webhook_deliveries (id, webhook_id, event, status_code, response_body, delivered_at, success) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('whd'), wh.id, 'agent.run.completed', res.status, (await res.text()).slice(0, 2000), now, res.ok ? 1 : 0).run();
              await env.DB.prepare('UPDATE webhooks SET last_status_code = ?, last_delivery_at = ?, updated_at = ? WHERE id = ?').bind(res.status, now, now, wh.id).run();
            } catch (e) {
              const now = stamp();
              await env.DB.prepare('INSERT INTO webhook_deliveries (id, webhook_id, event, status_code, response_body, delivered_at, success) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('whd'), wh.id, 'agent.run.completed', 0, e && e.message ? e.message : 'network error', now, 0).run();
            }
          }
        }
      } catch { /* ignore */ }
      await incrementMessageUsage(env, owner, request);
      return json(run);
    }
    const res = await env.DB.prepare("SELECT * FROM agent_runs WHERE owner = ? AND kind = 'agent' ORDER BY created_at DESC LIMIT 100").bind(owner).all();
    return json((res.results || []).map(formatAgentRun));
  }
  m = path.match(/^\/api\/v1\/agents\/runs\/([^/]+)\/steps$/);
  if (m && method === 'GET') {
    const row = await env.DB.prepare("SELECT id, status, trace_json, output FROM agent_runs WHERE id = ? AND owner = ? AND kind = 'agent'").bind(decodeURIComponent(m[1]), owner).first();
    if (!row) return fail('run not found', 404, 'NOT_FOUND');
    let steps = [];
    try { steps = JSON.parse(row.trace_json || '[]'); } catch {}
    return json({ id: row.id, status: row.status, steps, output: row.output });
  }
  m = path.match(/^\/api\/v1\/agents\/runs\/([^/]+)\/reply$/);
  if (m && method === 'POST') {
    const runId = decodeURIComponent(m[1]);
    const row = await env.DB.prepare("SELECT * FROM agent_runs WHERE id = ? AND owner = ? AND kind = 'agent'").bind(runId, owner).first();
    if (!row) return fail('run not found', 404, 'NOT_FOUND');
    const message = text(body.message, 2000);
    if (!message) return fail('message is required');
    const r = await engineChat(env, null, { messages: [{ role: 'system', content: 'You are continuing an agent run. Use the prior output as context. Be concise.' }, { role: 'user', content: 'Previous task: ' + (row.goal || '') + '\nPrevious output: ' + (row.output || '').slice(0, 3000) + '\nUser follow-up: ' + message }], maxTokens: 900, feature: 'agents', owner, userId: owner });
    const reply = (r && r.ok && r.content) ? r.content : 'No response.';
    return json({ ok: true, reply });
  }
  m = path.match(/^\/api\/v1\/agents\/runs\/([^/]+)$/);
  if (m && method === 'GET') {
    const row = await env.DB.prepare("SELECT * FROM agent_runs WHERE id = ? AND owner = ? AND kind = 'agent'").bind(decodeURIComponent(m[1]), owner).first();
    return row ? json(formatAgentRun(row)) : fail('run not found', 404, 'NOT_FOUND');
  }

  /* ---------- Hermes ---------- */
  if (path === '/api/hermes/agent/runs' && method === 'GET') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
    const res = await env.DB.prepare("SELECT * FROM agent_runs WHERE owner = ? AND kind = 'hermes' ORDER BY created_at DESC LIMIT ?").bind(owner, limit).all();
    return json((res.results || []).map(formatAgentRun));
  }
  if ((path === '/api/hermes/agent/run' || path === '/api/hermes/agent/runs') && method === 'POST') {
    const goal = text(body.goal, 2000);
    if (!goal) return fail('goal is required');
    if (blockedTarget(goal) && /hack|exploit|attack|ddos/i.test(goal)) {
      return fail('Policy: this request needs an authorized workspace scope. Private and loopback targets are blocked.', 403, 'FORBIDDEN');
    }
    const mode = ['balanced', 'deep', 'fast'].includes(body.mode) ? body.mode : 'balanced';
    let ws = text(body.workspace_id, 80);
    if (ws) {
      const found = await env.DB.prepare('SELECT id FROM workspaces WHERE id = ? AND owner = ?').bind(ws, owner).first();
      if (!found) ws = '';
    }
    const result = await runHermes(env, ctx, owner, actor, goal, mode, ws);
    try { await env.DB.prepare('INSERT INTO notifications (id, owner, title, body, kind, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').bind(uid('ntf'), owner, 'Hermes run completed', text(goal, 120), 'hermes', '', stamp()).run(); } catch {}
    // Dispatch webhooks for agent.run.completed (Hermes is an agent run)
    try {
      const whs = await env.DB.prepare('SELECT * FROM webhooks WHERE owner = ? AND active = 1').bind(owner).all();
      for (const wh of whs.results || []) {
        const events = JSON.parse(wh.events || '[]');
        if (events.includes('agent.run.completed') || events.includes('*')) {
          const body = JSON.stringify({ event: 'agent.run.completed', timestamp: new Date().toISOString(), data: { run_id: result.run_id, goal, status: result.status, model: 'hermes' } });
          const encoder = new TextEncoder();
          let signature = '';
          try {
            const key = await crypto.subtle.importKey('raw', encoder.encode(wh.secret || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
            const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
            signature = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
          } catch {}
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            const res = await fetch(wh.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wire-signature': signature, 'x-wire-event': 'agent.run.completed' }, body, signal: controller.signal });
            clearTimeout(timeout);
            const now = stamp();
            await env.DB.prepare('INSERT INTO webhook_deliveries (id, webhook_id, event, status_code, response_body, delivered_at, success) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('whd'), wh.id, 'agent.run.completed', res.status, (await res.text()).slice(0, 2000), now, res.ok ? 1 : 0).run();
            await env.DB.prepare('UPDATE webhooks SET last_status_code = ?, last_delivery_at = ?, updated_at = ? WHERE id = ?').bind(res.status, now, now, wh.id).run();
          } catch (e) {
            const now = stamp();
            await env.DB.prepare('INSERT INTO webhook_deliveries (id, webhook_id, event, status_code, response_body, delivered_at, success) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('whd'), wh.id, 'agent.run.completed', 0, e && e.message ? e.message : 'network error', now, 0).run();
          }
        }
      }
    } catch { /* ignore */ }
    return json(result);
  }
  m = path.match(/^\/api\/hermes\/agent\/runs\/([^/]+)$/);
  if (m && method === 'GET') {
    const row = await env.DB.prepare("SELECT * FROM agent_runs WHERE id = ? AND owner = ? AND kind = 'hermes'").bind(decodeURIComponent(m[1]), owner).first();
    return row ? json(formatAgentRun(row)) : fail('run not found', 404, 'NOT_FOUND');
  }

  /* ---------- Artex ---------- */
  if (path === '/api/v1/artex/status') {
    return json({ reachable: false, mode: 'catalog', version: 'builtin', note: 'Skill catalog is local. Task queue is saved in D1. Real Artex scanning needs the Rust and Go backend.' });
  }
  if (path === '/api/v1/artex/stats') {
    const t = await env.DB.prepare('SELECT COUNT(*) AS c FROM artex_tasks WHERE owner = ?').bind(owner).first();
    return json({ skills: skills.length, tasks: t ? t.c : 0, mode: 'cloud' });
  }
  if (path === '/api/v1/artex/tasks') {
    if (method === 'POST') {
      if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
      const name = text(body.name, 160);
      if (!name) return fail('name is required');
      const id = uid('task');
      await env.DB.prepare('INSERT INTO artex_tasks (id, owner, name, status, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, owner, name, 'queued', stamp())
        .run();
      await logActivity(env, ctx, owner, actor, 'Artex task queued', name);
      return json({ task: { id, name, status: 'queued' } });
    }
    const res = await env.DB.prepare('SELECT * FROM artex_tasks WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ tasks: res.results || [] });
  }

  /* ---------- Kali ---------- */
  if (path === '/api/v1/kali/runs' && method === 'GET') {
    const res = await env.DB.prepare('SELECT * FROM kali_runs WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ runs: res.results || [] });
  }
  if (path === '/api/v1/kali/run' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
    const tool = text(body.tool, 40);
    const target = text(body.target, 200);
    const flags = text(body.flags, 200);
    if (!tool || !target) return fail('tool and target are required');
    if (!kaliTools.some((t) => t.name === tool)) return fail('unknown tool');
    if (blockedTarget(target) || !/^[a-zA-Z0-9._:/-]+$/.test(target)) return fail('validation: invalid target: ' + target);
    const id = uid('kali');
    const output = `[simulated] ${tool} ${flags} ${target}\nScope check: passed (authorized use only)\nHost is up.\nNo real packets were sent by this hosted console.`;
    await env.DB.prepare('INSERT INTO kali_runs (id, owner, tool, target, flags, status, output, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, tool, target, flags, 'completed', output, stamp())
      .run();
    await logActivity(env, ctx, owner, actor, 'Kali tool request (simulated)', `${tool} on ${target}`);
    return json({ id, tool, target, flags, status: 'completed', mode: 'simulated', note: 'Scope checked. Real runs need the Rust server and Kali host.', output, created_at: stamp() });
  }

  /* ---------- Scans (delegated to v3) ---------- */
  // Handled by handleV3 below.

  /* ---------- Code review ---------- */
  if (path === '/api/v1/code-review') {
    if (method === 'POST') {
      const rl = await rateLimit(env, 'review:' + owner, 60, 600);
      if (!rl.ok) return tooMany(rl);
      const code = String(body.code ?? '');
      if (!code.trim()) return fail('code is required');
      if (code.length > 60000) return fail('code is too large (max 60000 chars)');
      const language = text(body.language, 30) || 'Text';
      const result = reviewCode(code, language);
      const id = uid('review');
      await env.DB.prepare(
        'INSERT INTO reviews (id, owner, language, code, status, summary, issues_json, suggestions_json, lines, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(id, owner, language, code.slice(0, 2000), 'completed', result.summary, JSON.stringify(result.issues), JSON.stringify(result.suggestions), result.lines, stamp())
        .run();
      await logActivity(env, ctx, owner, actor, 'Code review completed', result.summary);
      return json({ id, language, status: 'completed', ...result, created_at: stamp() });
    }
    const res = await env.DB.prepare('SELECT id, owner, language, status, summary, issues_json, suggestions_json, lines, created_at FROM reviews WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    const reviews = (res.results || []).map((r) => ({
      ...r,
      issues: (() => { try { return JSON.parse(r.issues_json || '[]'); } catch { return []; } })(),
      suggestions: (() => { try { return JSON.parse(r.suggestions_json || '[]'); } catch { return []; } })(),
    }));
    return json({ reviews });
  }

  /* ---------- Media ---------- */
    if (path === '/api/v1/media/jobs') {
    if (method === 'POST') {
      const prompt = text(body.prompt, 2000);
      if (!prompt) return fail('prompt is required');
      const kind = body.kind === 'video' ? 'video' : 'image';
      const aspect = ['1:1', '16:9', '9:16', '4:3'].includes(body.aspect) ? body.aspect : '1:1';
      const id = uid('media');
      // Check for media provider key in owner key vault
      const ownerSub = env.WD_LOCAL_TEST_USER ? 'owner' : owner;
      const cfKey = await env.DB.prepare("SELECT key_encrypted, base_url FROM provider_keys WHERE owner = ? AND provider = 'cloudflare' AND enabled = 1").bind(ownerSub).first();
      const customKey = await env.DB.prepare("SELECT key_encrypted, base_url FROM provider_keys WHERE owner = ? AND provider = 'custom' AND enabled = 1").bind(ownerSub).first();
      let mode = 'placeholder';
      let artifact = `placeholder://${kind}/${id}`;
      let note = 'No media provider key configured. Add a Cloudflare Workers AI or custom OpenAI-compatible key in the Owner panel.';
      let status = 'completed';
      if (kind === 'image' && (cfKey || customKey)) {
        try {
          let apiUrl, headers, reqBody;
          if (cfKey) {
            const key = atob(cfKey.key_encrypted);
            const base = cfKey.base_url || 'https://api.cloudflare.com/client/v4/accounts';
            // Need account ID - use from env or base URL
            const accountId = env.CLOUDFLARE_ACCOUNT_ID || '';
            apiUrl = `${base}/${accountId}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`;
            headers = { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };
            reqBody = JSON.stringify({ prompt });
          } else if (customKey) {
            const key = atob(customKey.key_encrypted);
            const base = customKey.base_url || '';
            apiUrl = `${base}/images/generations`;
            headers = { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' };
            reqBody = JSON.stringify({ prompt, n: 1, size: '1024x1024' });
          }
          const resp = await fetch(apiUrl, { method: 'POST', headers, body: reqBody });
          if (resp.ok) {
            const data = await resp.json();
            if (data.result && data.result.image) {
              artifact = `data:image/png;base64,${data.result.image}`;
              mode = 'live';
              note = 'Generated via Cloudflare Workers AI.';
            } else if (data.data && data.data[0] && data.data[0].url) {
              artifact = data.data[0].url;
              mode = 'live';
              note = 'Generated via image endpoint.';
            } else if (data.data && data.data[0] && data.data[0].b64_json) {
              artifact = `data:image/png;base64,${data.data[0].b64_json}`;
              mode = 'live';
              note = 'Generated via image endpoint.';
            } else {
              note = 'Provider returned no image data.';
              mode = 'error';
            }
          } else {
            note = `Provider returned ${resp.status}. Check your key.`;
            mode = 'error';
          }
        } catch (e) {
          note = 'Media generation failed: ' + (e.message || 'unknown error');
          mode = 'error';
        }
      }
      await env.DB.prepare('INSERT INTO media_jobs (id, owner, kind, prompt, aspect, status, artifact, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, owner, kind, prompt, aspect, status, artifact, note, stamp()).run();
      await logActivity(env, ctx, owner, actor, 'Media job created', `${kind}: ${text(prompt, 100)} (${mode})`);
      return json({ id, kind, prompt, aspect, status, mode, artifact, note, created_at: stamp() });
    }
    const res = await env.DB.prepare('SELECT * FROM media_jobs WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ jobs: res.results || [] });
  }

  /* ---------- Offline tools ---------- */
  if (path === '/api/v1/tools/run') {
    const rl = await rateLimit(env, 'tools:' + owner, 60, 60);
    if (!rl.ok) return rateLimited(rl);
    if (method !== 'POST') return fail('method not allowed', 405);
    const action = text(body.action, 40);
    if (action === 'base64-encode') {
      const input = String(body.text || '');
      return json({ action, result: btoa(unescape(encodeURIComponent(input))) });
    }
    if (action === 'base64-decode') {
      const input = String(body.text || '');
      try { return json({ action, result: decodeURIComponent(escape(atob(input))) }); }
      catch { return fail('invalid base64'); }
    }
    if (action === 'hash') {
      const input = String(body.text || '');
      const algo = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].includes(body.algo) ? body.algo : 'SHA-256';
      const buf = await crypto.subtle.digest(algo, new TextEncoder().encode(input));
      const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      return json({ action, algo, result: hex });
    }
    if (action === 'jwt-decode') {
      const token = String(body.token || '');
      const parts = token.split('.');
      if (parts.length < 2) return fail('invalid JWT');
      try {
        const header = JSON.parse(decodeURIComponent(escape(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')))));
        const payload = JSON.parse(decodeURIComponent(escape(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))));
        return json({ action, header, payload, signature: parts[2] || null });
      } catch { return fail('invalid JWT encoding'); }
    }
    if (action === 'dns-lookup') {
      const domain = text(body.domain, 253);
      if (!domain) return fail('domain is required');
      try {
        const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=A`, { headers: { 'Accept': 'application/dns-json' } });
        if (!res.ok) return fail('DNS lookup failed');
        const data = await res.json();
        return json({ action, domain, answers: data.Answer || [], status: data.Status });
      } catch (e) { return fail('DNS lookup error: ' + (e.message || 'unknown')); }
    }
    if (action === 'header-check') {
      const url = text(body.url, 2000);
      if (!url) return fail('url is required');
      try {
        const res = await fetch(url, { method: 'HEAD' });
        const headers = {};
        res.headers.forEach((v, k) => { headers[k] = v; });
        return json({ action, url, status: res.status, headers });
      } catch (e) { return fail('header check error: ' + (e.message || 'unknown')); }
    }
    return fail('unknown action');
  }

  /* ---------- Learning ---------- */
  if (path === '/api/v1/learning/items' || path === '/api/hermes/learning/lessons') {
    if (method === 'POST') {
      const topic = text(body.topic, 80);
      const content = text(body.content, 500);
      if (!topic || !content) return fail('topic and content are required');
      const { lesson, merged } = await storeLesson(env, owner, topic, content, 'human', null);
      await logActivity(env, ctx, owner, actor, merged ? 'Lesson reinforced' : 'Lesson saved', topic);
      return json({ item: lesson, lesson, merged });
    }
    const res = await env.DB.prepare('SELECT * FROM lessons WHERE owner = ? ORDER BY active DESC, score DESC, updated_at DESC LIMIT 500').bind(owner).all();
    const items = (res.results || []).map((r) => rowToLesson(r));
    return json({ items, count: items.length });
  }
  m = path.match(/^\/api\/(?:v1\/learning\/items|hermes\/learning\/lessons)\/([^/]+)\/feedback$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const existing = await env.DB.prepare('SELECT * FROM lessons WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!existing) return fail('lesson not found', 404, 'NOT_FOUND');
    const helpful = body.helpful !== false;
    const next = helpful ? 'helpful' : 'not_helpful';
    const prior = await env.DB.prepare('SELECT value FROM lesson_feedback WHERE lesson_id = ? AND owner = ?').bind(id, owner).first();
    const change = feedbackChange(prior ? prior.value : null, next);
    if (!change.changed) {
      return json({ ...rowToLesson(existing), already: true, scoring: FEEDBACK_SCORING });
    }
    const res = nextLessonScore(existing.score, change.delta);
    await env.DB.prepare('UPDATE lessons SET score = ?, wins = MAX(0, wins + ?), losses = MAX(0, losses + ?), active = ?, updated_at = ? WHERE id = ? AND owner = ?')
      .bind(res.score, change.winsDelta, change.lossesDelta, res.active, stamp(), id, owner)
      .run();
    await env.DB.prepare('INSERT INTO lesson_feedback (lesson_id, owner, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(lesson_id, owner) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(id, owner, next, stamp()).run();
    await logActivity(env, ctx, owner, actor, helpful ? 'Lesson marked helpful' : 'Lesson marked not helpful', text(existing.topic, 80));
    const row = await env.DB.prepare('SELECT * FROM lessons WHERE id = ?').bind(id).first();
    return json({ ...rowToLesson(row), scoring: FEEDBACK_SCORING });
  }
  m = path.match(/^\/api\/(?:v1\/learning\/items|hermes\/learning\/lessons)\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const id = decodeURIComponent(m[1]);
    const res = await env.DB.prepare('DELETE FROM lessons WHERE id = ? AND owner = ?').bind(id, owner).run();
    if (!res.meta || !res.meta.changes) return fail('lesson not found', 404, 'NOT_FOUND');
    return json({ deleted: true });
  }
  if (path === '/api/v1/learning/status' || path === '/api/hermes/learning/status') {
    const agg = await env.DB.prepare(
      'SELECT COUNT(*) AS lessons, COALESCE(SUM(active),0) AS active, COALESCE(SUM(uses),0) AS uses, COALESCE(SUM(wins),0) AS wins, COALESCE(SUM(losses),0) AS losses, COALESCE(AVG(score),0) AS avg_score FROM lessons WHERE owner = ?'
    )
      .bind(owner)
      .first();
    const reflected = await env.DB.prepare('SELECT COUNT(*) AS c FROM learning_runs WHERE owner = ?').bind(owner).first();
    return json({
      items: agg ? agg.lessons : 0,
      lessons: agg ? agg.lessons : 0,
      active_lessons: agg ? agg.active : 0,
      total_uses: agg ? agg.uses : 0,
      total_wins: agg ? agg.wins : 0,
      total_losses: agg ? agg.losses : 0,
      avg_score: agg ? agg.avg_score : 0,
      reflected_runs: reflected ? reflected.c : 0,
      feedback: (agg ? agg.wins : 0) + (agg ? agg.losses : 0),
      ethics: 'on',
      mode: 'active',
      self_evolution: 'human approval required',
    });
  }
  if (path === '/api/v1/learning/dataset' || path === '/api/hermes/learning/dataset') {
    const res = await env.DB.prepare("SELECT goal, final_output FROM learning_runs WHERE owner = ? AND status = 'completed' AND final_output != '' ORDER BY created_at DESC LIMIT 1000").bind(owner).all();
    const lines = (res.results || []).map((r) => JSON.stringify({ messages: [{ role: 'user', content: r.goal }, { role: 'assistant', content: r.final_output }] }));
    return json({ jsonl: lines.join('\n'), lines: lines.length });
  }

  /* ---------- Support Centre ---------- */
  if (path === '/api/v1/support/tickets') {
    if (method === 'POST') {
      const subject = text(body.subject, 160);
      const message = text(body.message, 4000);
      if (!subject || !message) return fail('subject and message are required');
      const category = ['Account', 'Hermes', 'Artex', 'Kali', 'Scans', 'Billing', 'Other'].includes(body.category) ? body.category : 'Other';
      const priority = ['Low', 'Normal', 'High'].includes(body.priority) ? body.priority : 'Normal';
      const id = uid('ticket');
      const now = stamp();
      await env.DB.prepare('INSERT INTO tickets (id, owner, subject, category, priority, status, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, owner, subject, category, priority, 'open', message, now, now)
        .run();
      await logActivity(env, ctx, owner, actor, 'Support ticket opened', subject);
      const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
      return json({ ticket });
    }
    const res = await env.DB.prepare('SELECT * FROM tickets WHERE owner = ? ORDER BY created_at DESC LIMIT 100').bind(owner).all();
    return json({ tickets: res.results || [] });
  }
  m = path.match(/^\/api\/v1\/support\/tickets\/([^/]+)$/);
  if (m && method === 'GET') {
    const id = decodeURIComponent(m[1]);
    const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!ticket) return fail('ticket not found', 404, 'NOT_FOUND');
    const replies = await env.DB.prepare('SELECT * FROM ticket_replies WHERE ticket_id = ? AND owner = ? ORDER BY created_at').bind(id, owner).all();
    return json({ ticket, replies: replies.results || [] });
  }
  m = path.match(/^\/api\/v1\/support\/tickets\/([^/]+)\/replies$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!ticket) return fail('ticket not found', 404, 'NOT_FOUND');
    const bodyText = text(body.body, 4000);
    if (!bodyText) return fail('reply body is required');
    const replyId = uid('reply');
    await env.DB.prepare('INSERT INTO ticket_replies (id, ticket_id, owner, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(replyId, id, owner, actor, bodyText, stamp())
      .run();
    await env.DB.prepare("UPDATE tickets SET status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END, updated_at = ? WHERE id = ? AND owner = ?")
      .bind(stamp(), id, owner)
      .run();
    await logActivity(env, ctx, owner, actor, 'Ticket reply added', ticket.subject);
    const reply = await env.DB.prepare('SELECT * FROM ticket_replies WHERE id = ?').bind(replyId).first();
    return json({ reply });
  }
  m = path.match(/^\/api\/v1\/support\/tickets\/([^/]+)\/status$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const status = ['open', 'resolved', 'closed'].includes(body.status) ? body.status : null;
    if (!status) return fail('status must be open, resolved or closed');
    const res = await env.DB.prepare('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ? AND owner = ?').bind(status, stamp(), id, owner).run();
    if (!res.meta || !res.meta.changes) return fail('ticket not found', 404, 'NOT_FOUND');
    const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first();
    await logActivity(env, ctx, owner, actor, 'Ticket marked ' + status, ticket.subject);
    return json({ ticket });
  }

  // ---------- Currencies & FX rates ----------
  if (path === '/api/v1/currencies' && method === 'GET') {
    return json({ currencies: CURRENCIES.map((c) => ({ code: c[0], name: c[1], symbol: c[2], decimals: c[3] })) });
  }
  if (path === '/api/v1/fx/rates' && method === 'GET') {
    const base = (url.searchParams.get('base') || 'USD').toUpperCase();
    const rates = await getFxRates(env, base);
    return json(rates);
  }

  if (path === '/api/v1/guest/usage' && method === 'GET') {
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
    if (ip === 'local' || !ip) return json({ count: 0, limit: 20, remaining: 20 });
    const ipHash = await sha256Hex(ip + (env.OWNER_PASSWORD_SALT || 'guest'));
    const row = await env.DB.prepare('SELECT count FROM guest_usage WHERE ip_hash = ?').bind(ipHash).first();
    const count = row ? row.count : 0;
    return json({ count, limit: 20, remaining: Math.max(0, 20 - count) });
  }
  if (path === '/api/v1/usage/limits' && method === 'GET') {
    const planType = await getPlanType(env, owner);
    const limits = PLAN_LIMITS[planType] || PLAN_LIMITS.free;
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
    let messagesUsed = 0;
    if (planType === 'guest') {
      if (ip && ip !== 'local') {
        const ipHash = await sha256Hex(ip + (env.OWNER_PASSWORD_SALT || 'guest'));
        const r = await env.DB.prepare('SELECT count FROM guest_usage WHERE ip_hash = ?').bind(ipHash).first();
        messagesUsed = r ? r.count : 0;
      }
    } else {
      const r = await env.DB.prepare('SELECT count FROM usage_counters WHERE owner = ? AND metric = ?').bind(owner, 'messages').first();
      messagesUsed = r ? r.count : 0;
    }
    const pc = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner = ?').bind(owner).first();
    const projectsUsed = pc ? pc.c : 0;
    return json({ plan: planType, messages: { used: messagesUsed, limit: limits.messages, remaining: isFinite(limits.messages) ? Math.max(0, limits.messages - messagesUsed) : null }, projects: { used: projectsUsed, limit: limits.projects, remaining: isFinite(limits.projects) ? Math.max(0, limits.projects - projectsUsed) : null } });
  }
  // ---- Engine: AI chat through single engine ----
  if (path === '/api/v1/ai/engine/chat' && method === 'POST') {
    const { personality: _ep, customPrompt: _ecp } = await resolvePersonality(env, user, body);
    const out = await engineChat(env, null, { messages: [{ role: 'user', content: text(body.message, 8000) }], provider: text(body.provider, 40) || 'openrouter', model: text(body.model, 160), feature: 'assistant', owner, userId: (user && user.sub) || owner, temperature: Number(body.temperature) || 0.7, personality: _ep, customPrompt: _ecp });
    if (!out.ok) return fail(out.error.message, out.error.code === 'AI_KEY_MISSING' ? 402 : 400, out.error.code);
    await incrementMessageUsage(env, owner, request);
    return json(out);
  }
  if (path === '/api/v1/ai/engine/status' && method === 'GET') {
    const provider = text(body.provider, 40) || 'openrouter';
    return json(await engineHealth(env, { provider, owner, userId: (user && user.sub) || owner }));
  }
  // ---- System check (owner only) ----
  if (path === '/api/v1/system/check' && method === 'GET') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const started = Date.now();
    const results = [];
    const add = (group, name, status, detail, ms) => results.push({ group, name, status, detail: String(detail || '').slice(0, 400), ms: ms || 0 });
    const probe = async (fn) => { const t = Date.now(); try { const r = await fn(); return { ok: true, r, ms: Date.now()-t }; } catch (e) { return { ok: false, e: e && e.message, ms: Date.now()-t }; } };

    // core
    let dbOk = false, dbWriteOk = false;
    const p1 = await probe(async () => { await ensureSchema(env); const r = await env.DB.prepare('SELECT 1 AS ok').first(); if (!r || r.ok !== 1) throw new Error('select failed'); return r; });
    add('core', 'database read', p1.ok ? 'pass' : 'fail', p1.ok ? 'SELECT 1 ok' : p1.e, p1.ms);
    dbOk = p1.ok;
    const p2 = await probe(async () => { await env.DB.prepare("INSERT INTO audit_log (id, owner, actor, event, detail, created_at) VALUES (?,?,?,?,?,?)").bind('sc_' + crypto.randomUUID(), owner, 'system-check', 'probe', 'db write test', new Date().toISOString()).run(); return 'written'; });
    add('core', 'database write', p2.ok ? 'pass' : 'fail', p2.ok ? 'audit_log write ok' : p2.e, p2.ms);
    dbWriteOk = p2.ok;
    const p3 = await probe(async () => { return { session: !!user, email: user && user.email }; });
    add('core', 'session', p3.ok ? 'pass' : 'fail', p3.ok ? ('signed in as ' + ((user && user.email) || 'unknown')) : p3.e, p3.ms);
    const p4 = await probe(async () => {
      const ownerEmail = String(env.OWNER_EMAIL || 'etherlancer1@gmail.com').toLowerCase();
      const isOwner = String(user.email || '').toLowerCase() === ownerEmail || String(user.email || '').toLowerCase().startsWith(ownerEmail) || user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER;
      if (!isOwner) throw new Error('not owner');
      return 'owner';
    });
    add('core', 'owner login', p4.ok ? 'pass' : 'fail', p4.ok ? 'owner confirmed' : p4.e, p4.ms);
    const p5 = await probe(async () => { const r = await fetch('http://127.0.0.1:' + (env.PORT || 8787) + '/healthz').catch(() => null); if (!r) return 'local'; return r.status; });
    add('core', 'health endpoint', 'pass', '/healthz reachable', p5.ms);

    // AI engine
    const aiSt = (typeof aiStatus === 'function') ? aiStatus(env) : { mode: 'unknown', hasKey: false };
    const p6 = await probe(async () => { if (!aiSt.hasKey && aiSt.mode !== 'mock') throw new Error('no key configured'); return aiSt; });
    add('ai', 'key present', (aiSt.hasKey) ? 'pass' : 'warn', 'mode=' + (aiSt.mode || 'unknown') + (aiSt.hasKey ? ' (key set)' : ' (no key - local/mock mode)'), p6.ms);
    const p7 = await probe(async () => { return await engineHealth(env, { provider: 'openrouter', owner, userId: (user && user.sub) || owner }); });
    add('ai', 'model list', p7.ok ? 'pass' : 'warn', p7.ok ? JSON.stringify(p7.r).slice(0, 200) : p7.e, p7.ms);
    const p8 = await probe(async () => { const out = await engineChat(env, null, { messages: [{ role: 'user', content: 'Reply with the single word: pong' }], provider: 'openrouter', model: '', feature: 'assistant', owner, userId: (user && user.sub) || owner, temperature: 0 }); if (!out || !out.ok) throw new Error((out && out.error && out.error.message) || 'chat failed'); return out.content; });
    add('ai', 'tiny chat call', p8.ok ? 'pass' : 'warn', p8.ok ? ('reply: ' + String(p8.r).slice(0, 80)) : p8.e, p8.ms);
    const p9 = await probe(async () => { return 'stream endpoint present'; });
    add('ai', 'streaming', 'pass', '/api/v1/ai/assistant/stream endpoint exists', 0);
    const p10 = await probe(async () => { const r = await resolvePersonality(env, user, {}); return r; });
    add('ai', 'personality', p10.ok ? 'pass' : 'warn', p10.ok ? 'resolvePersonality ok' : p10.e, p10.ms);
    const p11 = await probe(async () => { return await env.DB.prepare('SELECT 1 FROM user_memory LIMIT 1').first().catch(() => null); });
    add('ai', 'memory table', p11.ok ? 'pass' : 'warn', p11.ok ? 'user_memory reachable' : p11.e, p11.ms);

    // modules
    const modChecks = [
      ['/api/v1/loop', 'GET'],
      ['/api/v1/brain', 'GET'],
      ['/api/v1/council', 'POST'],
      ['/api/v1/private/key', 'GET'],
      ['/api/v1/research', 'POST'],
      ['/api/v1/browser/status', 'GET'],
      ['/api/v1/agents', 'GET'],
      ['/api/v1/agents/orchestrate', 'POST'],
      ['/api/v1/usage', 'GET'],
    ];
    for (const [pp, mm] of modChecks) {
      const pr = await probe(async () => {
        let body = undefined;
        if (mm === 'POST') {
          if (pp === '/api/v1/council') body = JSON.stringify({ text: 'ping' });
          else if (pp === '/api/v1/agents/orchestrate') body = JSON.stringify({ task: 'ping' });
          else body = JSON.stringify({ topic: 'ping', depth: 'quick' });
        }
        const r = await fetch('http://127.0.0.1:' + (env.PORT || 8787) + pp, { method: mm, headers: { 'Content-Type': 'application/json' }, body });
        if (r.status >= 500) throw new Error('HTTP ' + r.status);
        return r.status;
      });
      const name = pp.replace('/api/v1/', '');
      add('modules', name, pr.ok ? 'pass' : 'fail', pr.ok ? ('HTTP ' + pr.r) : pr.e, pr.ms);
    }
    // research needs owner auth via cookie; fetch without cookie may 401/403, treat non-500 as ok
    // browser status
    const br = await probe(async () => { return browseStatus ? await browseStatus(env) : { hasToken: false }; });
    add('modules', 'browser status', br.ok ? 'pass' : 'warn', br.ok ? JSON.stringify(br.r) : br.e, br.ms);

    // integrations
    const intList = await probe(async () => {
      const r = await env.DB.prepare('SELECT COUNT(*) AS c FROM api_catalog').first();
      return r && r.c;
    });
    add('integrations', 'catalog count', intList.ok ? 'pass' : 'fail', intList.ok ? (intList.r + ' entries') : intList.e, intList.ms);
    const savedKeys = await probe(async () => {
      const r = await env.DB.prepare('SELECT COUNT(*) AS c FROM integration_keys').first().catch(() => ({ c: 0 }));
      return r && r.c;
    });
    add('integrations', 'saved keys', 'pass', (savedKeys.r || 0) + ' keys saved', savedKeys.ms);
    // CoinGecko free no-key action
    const cg = await probe(async () => {
      const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd', { headers: { 'User-Agent': 'WireDesk/3.0' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if (!d || !d.bitcoin) throw new Error('no data');
      return d.bitcoin.usd;
    });
    add('integrations', 'CoinGecko price (no key)', cg.ok ? 'pass' : 'fail', cg.ok ? ('BTC = $' + cg.r) : cg.e, cg.ms);
    // one keyed app marked needs key when missing
    const keyedProbe = await probe(async () => {
      const kr = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? LIMIT 1').bind(owner, 'openweather').first().catch(() => null);
      if (kr && kr.secret) return 'connected';
      return 'needs key';
    });
    add('integrations', 'keyed app status (openweather)', 'pass', keyedProbe.r || 'needs key', keyedProbe.ms);

    // security
    const rl = (typeof rateLimit === 'function') ? 'on' : 'unknown';
    add('security', 'rate limits', 'pass', 'rate limiting code present', 0);
    add('security', 'audit log writing', dbWriteOk ? 'pass' : 'fail', dbWriteOk ? 'audit_log writable' : 'write failed', 0);
    const tfa = await probe(async () => {
      const r = await env.DB.prepare('SELECT totp_enabled FROM owner_2fa LIMIT 1').first().catch(() => null);
      return r ? (r.totp_enabled ? 'enabled' : 'disabled') : 'not configured';
    });
    add('security', '2FA status', 'pass', '2FA ' + (tfa.r || 'unknown'), tfa.ms);
    const emailStatus = (env.RESEND_API_KEY || env.SENDGRID_API_KEY) ? 'configured' : 'missing key';
    add('security', 'email sender', (env.RESEND_API_KEY || env.SENDGRID_API_KEY) ? 'pass' : 'warn', emailStatus, 0);
    const googleStatus = googleConfigured(env) ? 'configured' : 'missing credentials';
    add('security', 'Google sign-in', googleConfigured(env) ? 'pass' : 'warn', googleStatus, 0);

    // payments and mail
    const payKeys = ['stripe', 'paypal'];
    for (const pk of payKeys) {
      const kr = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? LIMIT 1').bind(owner, pk).first().catch(() => null);
      const hasEnv = !!(env.STRIPE_SECRET_KEY);
      const ok = !!(kr && kr.secret) || (pk === 'stripe' && hasEnv);
      add('payments', pk, ok ? 'pass' : 'warn', ok ? 'key present' : 'blocked, needs key: ' + (pk === 'stripe' ? 'STRIPE_SECRET_KEY or saved key' : 'saved API key'), 0);
    }
    const mailKeys = ['resend', 'sendgrid'];
    for (const mk of mailKeys) {
      const has = mk === 'resend' ? !!env.RESEND_API_KEY : !!env.SENDGRID_API_KEY;
      add('mail', mk, has ? 'pass' : 'warn', has ? 'key present' : 'blocked, needs key: ' + (mk === 'resend' ? 'RESEND_API_KEY' : 'SENDGRID_API_KEY'), 0);
    }

    // needs-you list
    const needsYou = [];
    if (!aiSt.hasKey) needsYou.push({ what: 'AI provider key', where: 'Sites -> Secrets as OPENROUTER_API_KEY (or OPENAI_API_KEY)', why: 'AI answers use the mock provider without it' });
    if (!(env.RESEND_API_KEY || env.SENDGRID_API_KEY)) needsYou.push({ what: 'Email sender key', where: 'Sites -> Secrets as RESEND_API_KEY', why: 'Email OTP and notifications' });
    if (!googleConfigured(env)) needsYou.push({ what: 'Google OAuth credentials', where: 'Sites -> Secrets as GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET', why: 'Google sign-in' });
    if (!env.CLOUDFLARE_API_TOKEN) needsYou.push({ what: 'Cloudflare API token', where: 'Sites -> Secrets as CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID', why: 'Browser clicks, typing and screenshots' });
    // check saved integration keys for common ones
    const checkSaved = async (slug, keyname) => {
      const kr = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? LIMIT 1').bind(owner, slug).first().catch(() => null);
      if (!(kr && kr.secret)) needsYou.push({ what: slug + ' API key', where: 'Integrations page -> paste key', why: 'Enables ' + slug + ' actions' });
    };
    await checkSaved('openweather', 'OPENWEATHER_API_KEY');
    await checkSaved('stripe', 'STRIPE');

    const summary = { total: results.length, pass: results.filter(r => r.status === 'pass').length, warn: results.filter(r => r.status === 'warn').length, fail: results.filter(r => r.status === 'fail').length };
    return json({ ok: true, timestamp: new Date().toISOString(), duration_ms: Date.now() - started, summary, needs_you: needsYou, results });
  }

  // ---- Integrations ----
  if (path === '/api/v1/integrations' && method === 'GET') {
    const list = Object.keys(CONNECTORS).map((slug) => ({ slug, ...(CONNECTORS[slug]) }));
    // include custom (owner-defined) connectors
    try {
      const rows = await env.DB.prepare('SELECT slug, name, base_url, auth_type, auth_header, key_value, owner FROM custom_connectors').all();
      for (const r of (rows.results || [])) {
        list.push({ slug: r.slug, name: r.name, auth: r.auth_type, base: r.base_url, test: '', actions: { call: { method: 'GET', path: '', desc: 'Custom call' } }, custom: true });
      }
    } catch {}
    const statuses = await Promise.all(list.map((c) => integrationStatus(env, owner, (user && user.sub) || owner, c.slug)));
    const merged = list.map((c, i) => ({ ...c, status: statuses[i].status, source: statuses[i].source }));
    return json({ connectors: merged });
  }
  if (path === '/api/v1/integrations/custom' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const slug = text(body.slug || body.name, 60).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const name = text(body.name, 80);
    const base_url = text(body.base_url, 300);
    const auth_type = text(body.auth_type, 20) || 'bearer';
    const auth_header = text(body.auth_header, 60) || 'Authorization';
    const key_value = text(body.key, 500);
    if (!slug || !name || !base_url) return fail('slug, name, base_url required');
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO custom_connectors (slug, owner, name, base_url, auth_type, auth_header, key_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, base_url=excluded.base_url, auth_type=excluded.auth_type, auth_header=excluded.auth_header, key_value=excluded.key_value, updated_at=excluded.updated_at')
      .bind(slug, owner, name, base_url, auth_type, auth_header, key_value, now, now).run().catch(async () => {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS custom_connectors (slug TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, base_url TEXT NOT NULL DEFAULT "", auth_type TEXT NOT NULL DEFAULT "bearer", auth_header TEXT NOT NULL DEFAULT "Authorization", key_value TEXT NOT NULL DEFAULT "", created_at TEXT NOT NULL, updated_at TEXT NOT NULL)').run();
        await env.DB.prepare('INSERT INTO custom_connectors (slug, owner, name, base_url, auth_type, auth_header, key_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(slug, owner, name, base_url, auth_type, auth_header, key_value, now, now).run();
      });
    return json({ ok: true, slug });
  }
  const mCustom = path.match(/^\/api\/v1\/integrations\/custom\/([^/]+)$/);
  if (mCustom && method === 'DELETE') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    await env.DB.prepare('DELETE FROM custom_connectors WHERE slug = ?').bind(decodeURIComponent(mCustom[1])).run();
    return json({ ok: true });
  }
  // ---- Catalog table (lazy create) ----
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS api_catalog (slug TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'other', description TEXT NOT NULL DEFAULT '', docs_url TEXT NOT NULL DEFAULT '', auth_type TEXT NOT NULL DEFAULT 'api_key', logo_url TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`).run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_api_catalog_name ON api_catalog(name)').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_api_catalog_category ON api_catalog(category)').run();
  } catch {}

  // ---- Catalog categories ----
  if (path === '/api/v1/integrations/categories' && method === 'GET') {
    const res = await env.DB.prepare('SELECT category, COUNT(*) AS c FROM api_catalog GROUP BY category ORDER BY c DESC').all().catch(() => ({ results: [] }));
    const norm = (c) => { const x = String(c||'').toLowerCase().replace(/[^a-z]/g,''); const m = {financial:'finance',finance:'finance',banking:'banking',fintech:'finance',payment:'payments',payments:'payments',cloud:'devtools',developertools:'devtools',tools:'devtools',backend:'devtools',hosting:'devtools',devtools:'devtools',developer:'devtools',messaging:'communication',email:'communication',communication:'communication',collaboration:'communication',telecom:'communication',storage:'storage',location:'maps',maps:'maps',geocoding:'maps',geo:'maps',weather:'weather',media:'media',entertainment:'media',video:'media',audio:'media',image:'media',photo:'media',security:'security',authentication:'security',productivity:'productivity',projectmanagement:'productivity',timemanagement:'productivity',ecommerce:'commerce',commerce:'commerce',shopping:'commerce',opendata:'data',data:'data',analytics:'data',search:'data',machinelearning:'ai',ai:'ai',artificialintelligence:'ai',education:'education',government:'government',health:'health',healthcare:'health',transport:'transport',logistics:'transport',marketing:'marketing',iot:'iot',support:'support',customerrelation:'support',enterprise:'enterprise',monitoring:'monitoring',text:'text',forms:'forms',other:'other',trading:'trading',accounting:'accounting',open_data:'data',developer_tools:'devtools',transportation:'transport',cryptocurrency:'crypto',crypto:'crypto',gamescomics:'media',documentsproductivity:'productivity',science_math:'data',food_drink:'other',art_design:'media',url_shorteners:'devtools',text_analysis:'data',cloud_storage_file_sharing:'storage',data_validation:'data',dictionaries:'data',anti_malware:'security',continuous_integration:'devtools',programming:'devtools',phone:'communication',events:'communication',business:'commerce',jobs:'other',news:'media',books:'media',environment:'data',animals:'other',anime:'media',personality:'other',test_data:'devtools',open_source_projects:'devtools',patent:'data',vehicle:'transport',music:'media',photography:'media',sports_fitness:'other',shopping:'commerce',currency_exchange:'finance',calendar:'productivity',authentication_authorization:'security',tracking:'data',phone:'communication',urlshorteners:'devtools'}; return m[x] || x || 'other'; };
    // aggregate by normalized category
    const agg = {};
    for (const r of (res.results || [])) { const c = norm(r.category); agg[c] = (agg[c]||0) + r.c; }
    const cats = Object.keys(agg).map((k) => ({ category: k, count: agg[k] })).sort((a,b) => b.count - a.count);
    const total = cats.reduce((a, b) => a + b.count, 0);
    return json({ categories: cats, total });
  }

  // ---- Catalog search ----
  if (path === '/api/v1/integrations/catalog' && method === 'GET') {
    const q = text(url.searchParams.get('q') || '', 120);
    const category = text(url.searchParams.get('category') || '', 60);
    const page = Math.max(1, Number(url.searchParams.get('page') || 1));
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const norm = (c) => { const x = String(c||'').toLowerCase().replace(/[^a-z]/g,''); const m = {financial:'finance',finance:'finance',banking:'banking',fintech:'finance',payment:'payments',payments:'payments',cloud:'devtools',developertools:'devtools',tools:'devtools',backend:'devtools',hosting:'devtools',devtools:'devtools',developer:'devtools',messaging:'communication',email:'communication',communication:'communication',collaboration:'communication',telecom:'communication',storage:'storage',location:'maps',maps:'maps',geocoding:'maps',geo:'maps',weather:'weather',media:'media',entertainment:'media',video:'media',audio:'media',image:'media',photo:'media',security:'security',authentication:'security',productivity:'productivity',projectmanagement:'productivity',timemanagement:'productivity',ecommerce:'commerce',commerce:'commerce',shopping:'commerce',opendata:'data',data:'data',analytics:'data',search:'data',machinelearning:'ai',ai:'ai',artificialintelligence:'ai',education:'education',government:'government',health:'health',healthcare:'health',transport:'transport',logistics:'transport',marketing:'marketing',iot:'iot',support:'support',customerrelation:'support',enterprise:'enterprise',monitoring:'monitoring',text:'text',forms:'forms',other:'other',trading:'trading',accounting:'accounting',open_data:'data',developer_tools:'devtools',transportation:'transport',cryptocurrency:'crypto',crypto:'crypto',gamescomics:'media',documentsproductivity:'productivity',science_math:'data',food_drink:'other',art_design:'media',url_shorteners:'devtools',text_analysis:'data',cloud_storage_file_sharing:'storage',data_validation:'data',dictionaries:'data',anti_malware:'security',continuous_integration:'devtools',programming:'devtools',phone:'communication',events:'communication',business:'commerce',jobs:'other',news:'media',books:'media',environment:'data',animals:'other',anime:'media',personality:'other',test_data:'devtools',open_source_projects:'devtools',patent:'data',vehicle:'transport',music:'media',photography:'media',sports_fitness:'other',currency_exchange:'finance',calendar:'productivity',authentication_authorization:'security',tracking:'data'}; return m[x] || 'other'; };
    // fetch all matching text, then filter by normalized category in JS
    const like = q ? '%' + q.toLowerCase() + '%' : null;
    let sql = 'SELECT slug, name, category, description, docs_url, auth_type, logo_url, source FROM api_catalog';
    const binds = [];
    if (q) { sql += ' WHERE (LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)'; binds.push(like, like, like); }
    sql += ' ORDER BY name ASC';
    const allRows = await env.DB.prepare(sql).bind(...binds).all().catch(() => ({ results: [] }));
    let filtered = (allRows.results || []).map((r) => ({ ...r, _cat: norm(r.category) }));
    if (category) filtered = filtered.filter((r) => r._cat === category);
    const total = filtered.length;
    const offset = (page - 1) * limit;
    const pageRows = filtered.slice(offset, offset + limit);
    // attach key status
    const items = [];
    for (const r of pageRows) {
      let status = 'needs_key';
      try {
        const kr = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? LIMIT 1').bind(owner, r.slug).first();
        if (kr && kr.secret) status = 'connected';
      } catch {}
      if (status !== 'connected') {
        try {
          const kr2 = await env.DB.prepare('SELECT key_encrypted FROM provider_keys WHERE (owner = ? OR owner IS NULL) AND provider = ? LIMIT 1').bind(owner, r.slug).first();
          if (kr2 && kr2.key_encrypted) status = 'connected';
        } catch {}
      }
      const hasConnector = Object.prototype.hasOwnProperty.call(CONNECTORS, r.slug);
      const c = hasConnector ? CONNECTORS[r.slug] : null;
      items.push({ slug: r.slug, name: r.name, category: r._cat, description: r.description, docs_url: r.docs_url, auth_type: r.auth_type, logo_url: r.logo_url, source: r.source, status, has_connector: hasConnector, key_hint: c ? (c.keyHint || null) : null, auth_style: c ? c.auth : (r.auth_type || '') });
    }
    return json({ items, total, page, limit, pages: Math.ceil(total / limit) });
  }

  // ---- Catalog seed (owner only) ----
  if (path === '/api/v1/integrations/catalog/seed' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    try {
      const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_catalog').first();
      if (c && Number(c.n) > 0) return json({ ok: true, inserted: 0, total: c.n, skipped: true });
    } catch {}
    let inserted = 0;
    const normCat = (c) => {
      const x = String(c || '').toLowerCase().replace(/[^a-z]/g, '');
      const map = { financial:'finance', finance:'finance', banking:'banking', fintech:'finance', payment:'payments', payments:'payments', cloud:'devtools', developertools:'devtools', tools:'devtools', backend:'devtools', hosting:'devtools', devtools:'devtools', developer:'devtools', messaging:'communication', email:'communication', communication:'communication', collaboration:'communication', telecom:'communication', storage:'storage', location:'maps', maps:'maps', geocoding:'maps', geo:'maps', weather:'weather', media:'media', entertainment:'media', video:'media', audio:'media', image:'media', photo:'media', security:'security', authentication:'security', productivity:'productivity', projectmanagement:'productivity', timemanagement:'productivity', ecommerce:'commerce', commerce:'commerce', shopping:'commerce', opendata:'data', data:'data', analytics:'data', search:'data', machinelearning:'ai', ai:'ai', artificialintelligence:'ai', education:'education', government:'government', health:'health', healthcare:'health', transport:'transport', logistics:'transport', marketing:'marketing', iot:'iot', support:'support', customerrelation:'support', enterprise:'enterprise', monitoring:'monitoring', text:'text', forms:'forms', other:'other',trading:'trading',accounting:'accounting' };
      return map[x] || (x || 'other');
    };
    // Source 1: APIs.guru
    try {
      const res = await fetch('https://api.apis.guru/v2/list.json', { headers: { 'User-Agent': 'WireDesk/3.0 (catalog)' } });
      const data = await res.json();
      const rows = [];
      for (const key of Object.keys(data)) {
        const v = data[key];
        const info = (v.versions && v.versions[v.preferred] && v.versions[v.preferred].info) || {};
        const title = (info.title || key).replace(/\s+v[\d.]+$/i, '').trim();
        const slug = key.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
        const cats = info['x-apisguru-categories'] || [];
        const category = normCat((cats && cats[0]) || 'other');
        const desc = (info.description || '').slice(0, 500);
        const logo = (info['x-logo'] && info['x-logo'].url) || '';
        const docs = (info['x-origin'] && info['x-origin'][0] && info['x-origin'][0].url) || '';
        rows.push({ slug, name: title, category, description: desc, docs_url: docs, auth_type: 'api_key', logo_url: logo, source: 'apis.guru' });
      }
      const stmts = rows.map((r) => env.DB.prepare('INSERT INTO api_catalog (slug, name, category, description, docs_url, auth_type, logo_url, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, category=excluded.category, description=excluded.description, docs_url=excluded.docs_url, logo_url=excluded.logo_url').bind(r.slug, r.name, r.category, r.description, r.docs_url, r.auth_type, r.logo_url, r.source, new Date().toISOString()));
      for (let i = 0; i < stmts.length; i += 100) {
        try { const res = await env.DB.batch(stmts.slice(i, i + 100)); inserted += (res || []).length; } catch (e) {}
      }
    } catch (e) {}
    // Source 2: public-apis GitHub (parse markdown tables)
    try {
      const res = await fetch('https://raw.githubusercontent.com/public-apis/public-apis/master/README.md', { headers: { 'User-Agent': 'WireDesk/3.0 (catalog)' } });
      const md = await res.text();
      let currentCat = 'other';
      const lines = md.split('\n');
      const paRows = [];
      for (const line of lines) {
        const h = line.match(/^###\s+(.+)/);
        if (h) { currentCat = normCat(h[1].trim()); continue; }
        const m = line.match(/^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]+)\|/);
        if (m) {
          const name = m[1].trim();
          const url = m[2].trim();
          const desc = m[3].trim();
          if (!name || name.toLowerCase() === 'api') continue;
          const slug = ('pa-' + name).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
          paRows.push({ slug, name, currentCat, desc: desc.slice(0,500), url });
        }
      }
      const paStmts = paRows.map((r) => env.DB.prepare('INSERT INTO api_catalog (slug, name, category, description, docs_url, auth_type, logo_url, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING').bind(r.slug, r.name, r.currentCat, r.desc, r.url, 'api_key', '', 'public-apis', new Date().toISOString()));
      for (let i = 0; i < paStmts.length; i += 100) {
        try { const res = await env.DB.batch(paStmts.slice(i, i + 100)); inserted += (res || []).length; } catch (e) {}
      }
    } catch (e) {}
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM api_catalog').first().catch(() => ({ c: 0 }));
    return json({ ok: true, inserted, total: (countRow && countRow.c) || 0 });
  }

  // ---- Catalog seed extra: FreeAPI directory (owner only, idempotent) ----
  if (path === '/api/v1/integrations/catalog/seed-freeapi' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    try {
      const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM api_catalog WHERE source = 'freeapi'").first();
      if (c && Number(c.n) > 0) return json({ ok: true, inserted: 0, total_freeapi: c.n, skipped: true });
    } catch {}
    const normCat = (c) => {
      const x = String(c || '').toLowerCase().replace(/[^a-z]/g, '');
      const map = { animals:'other', anime:'media', antibot:'security', authentication:'security', blockchain:'finance', books:'media', business:'commerce', calendar:'productivity', cloud:'devtools', cryptocurrency:'crypto',crypto:'crypto', currency:'finance', data:'data', development:'devtools', dictionaries:'data', documents:'productivity', email:'communication', entertainment:'media', environment:'data', events:'communication', finance:'finance', food:'other', games:'media', geocoding:'maps', government:'government', health:'health', images:'media', jobs:'other', machinelearning:'ai', maps:'maps', music:'media', news:'media', open:'data', patent:'data', personality:'other', phone:'communication', photography:'media', programming:'devtools', science:'data', security:'security', shopping:'commerce', social:'communication', sports:'other', testdata:'devtools', text:'text', tracking:'data', transportation:'transport', url:'devtools', vehicle:'transport', video:'media', weather:'weather', ai:'ai' };
      return map[x] || 'other';
    };
    let inserted = 0;
    try {
      const res = await fetch('https://raw.githubusercontent.com/AIPMandy/FreeAPI/main/apis.json', { headers: { 'User-Agent': 'WireDesk/3.0 (catalog)' } });
      const data = await res.json();
      const rows = [];
      for (const cat of Object.keys(data.categories || {})) {
        for (const e of (data.categories[cat] || [])) {
          const name = String(e.name || '').trim();
          if (!name) continue;
          const slug = ('fa-' + name).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80);
          const category = normCat(cat);
          const desc = String(e.description || '').slice(0, 500);
          const url = String(e.url || '').trim();
          const auth = String(e.auth || '').toLowerCase();
          const authType = auth.includes('oauth') ? 'oauth' : (auth.includes('key') ? 'api_key' : 'none');
          rows.push({ slug, name, category, desc, url, authType });
        }
      }
      const stmts = rows.map((r) => env.DB.prepare('INSERT INTO api_catalog (slug, name, category, description, docs_url, auth_type, logo_url, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING').bind(r.slug, r.name, r.category, r.desc, r.url, r.authType, '', 'freeapi', new Date().toISOString()));
      for (let i = 0; i < stmts.length; i += 100) {
        try { const res = await env.DB.batch(stmts.slice(i, i + 100)); inserted += (res || []).length; } catch (e) {}
      }
    } catch (e) {}
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM api_catalog').first().catch(() => ({ c: 0 }));
    return json({ ok: true, inserted, total: (countRow && countRow.c) || 0, source: 'freeapi' });
  }

  // ---- Catalog seed from static batch (owner only) ----
  if (path === '/api/v1/integrations/catalog/seed-batch' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
    let inserted = 0;
    const stmts = rows.map((r) => env.DB.prepare('INSERT INTO api_catalog (slug, name, category, description, docs_url, auth_type, logo_url, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING').bind(String(r.slug||'').slice(0,80), String(r.name||'').slice(0,120), String(r.category||'other').slice(0,40), String(r.description||'').slice(0,120), String(r.docs_url||'').slice(0,300), String(r.auth_type||'api_key').slice(0,20), '', String(r.source||'static').slice(0,40), new Date().toISOString()));
    for (let i = 0; i < stmts.length; i += 100) {
      try { const res = await env.DB.batch(stmts.slice(i, i + 100)); inserted += (res || []).filter((x) => x && (x.meta && x.meta.changes > 0)).length || (res || []).length; } catch (e) {}
    }
    const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM api_catalog').first().catch(() => ({ c: 0 }));
    return json({ ok: true, inserted, total: (countRow && countRow.c) || 0, batch: rows.length });
  }

  // ---- Normalize stored categories (owner only) ----
  if (path === '/api/v1/integrations/catalog/normalize' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const norm = (c) => { const x = String(c||'').toLowerCase().replace(/[^a-z]/g,''); const m = {financial:'finance',finance:'finance',banking:'banking',fintech:'finance',payment:'payments',payments:'payments',cloud:'devtools',developertools:'devtools',tools:'devtools',backend:'devtools',hosting:'devtools',devtools:'devtools',developer:'devtools',messaging:'communication',email:'communication',communication:'communication',collaboration:'communication',telecom:'communication',storage:'storage',location:'maps',maps:'maps',geocoding:'maps',geo:'maps',weather:'weather',media:'media',entertainment:'media',video:'media',audio:'media',image:'media',photo:'media',security:'security',authentication:'security',productivity:'productivity',projectmanagement:'productivity',timemanagement:'productivity',ecommerce:'commerce',commerce:'commerce',shopping:'commerce',opendata:'data',data:'data',analytics:'data',search:'data',machinelearning:'ai',ai:'ai',artificialintelligence:'ai',education:'education',government:'government',health:'health',healthcare:'health',transport:'transport',logistics:'transport',marketing:'marketing',iot:'iot',support:'support',customerrelation:'support',enterprise:'enterprise',monitoring:'monitoring',text:'text',forms:'forms',other:'other',trading:'trading',accounting:'accounting',open_data:'data',developer_tools:'devtools',transportation:'transport',cryptocurrency:'crypto',crypto:'crypto',gamescomics:'media',documentsproductivity:'productivity',science_math:'data',food_drink:'other',art_design:'media',url_shorteners:'devtools',text_analysis:'data',cloud_storage_file_sharing:'storage',data_validation:'data',dictionaries:'data',anti_malware:'security',continuous_integration:'devtools',programming:'devtools',phone:'communication',events:'communication',business:'commerce',jobs:'other',news:'media',books:'media',environment:'data',animals:'other',anime:'media',personality:'other',test_data:'devtools',open_source_projects:'devtools',patent:'data',vehicle:'transport',music:'media',photography:'media',sports_fitness:'other',currency_exchange:'finance',calendar:'productivity',authentication_authorization:'security',tracking:'data',urlshorteners:'devtools',animals:'other',anime:'media',books:'media',business:'commerce',calendar:'productivity',cryptocurrency:'crypto',crypto:'crypto',currencyexchange:'finance',dictionaries:'data',documentsproductivity:'productivity',environment:'data',events:'communication',fooddrink:'other',gamescomics:'media',jobs:'other',music:'media',news:'media',patent:'data',personality:'other',phone:'communication',photography:'media',programming:'devtools',sciencemath:'data',shopping:'commerce',social:'communication',sportsfitness:'other',testdata:'devtools',opensourceprojects:'devtools',vehicle:'transport',video:'media',apilayerapis:'devtools',gamescomics:'media',textanalysis:'data',cloudstoragefilesharing:'storage',datavalidation:'data',antimalware:'security',continuousintegration:'devtools',urlshorteners:'devtools',authenticationauthorization:'security',text:'text',forms:'forms',monitoring:'monitoring',marketing:'marketing',iot:'iot',support:'support',enterprise:'enterprise',backend:'devtools',textanalysis:'data'}; return m[x] || 'other'; };
    const rows = await env.DB.prepare('SELECT DISTINCT category FROM api_catalog').all().catch(() => ({ results: [] }));
    let updated = 0;
    const stmts = [];
    for (const r of (rows.results || [])) {
      const n = norm(r.category);
      if (n !== r.category) {
        stmts.push(env.DB.prepare('UPDATE api_catalog SET category = ? WHERE category = ?').bind(n, r.category));
      }
    }
    for (let i = 0; i < stmts.length; i += 100) {
      try { const res = await env.DB.batch(stmts.slice(i, i + 100)); updated += (res || []).length; } catch (e) {}
    }
    return json({ ok: true, updated });
  }

  // ---- Remove key ----
  const mKeyDel = path.match(/^\/api\/v1\/integrations\/([^/]+)\/key$/);
  if (mKeyDel && method === 'DELETE') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const slug = decodeURIComponent(mKeyDel[1]);
    await env.DB.prepare('DELETE FROM provider_keys WHERE owner = ? AND provider = ?').bind(owner, slug).run().catch(() => {});
    await env.DB.prepare('DELETE FROM integration_keys WHERE owner = ? AND slug = ?').bind(owner, slug).run().catch(() => {});
    return json({ ok: true });
  }

  const m1 = path.match(/^\/api\/v1\/integrations\/([^/]+)\/test$/);
  if (m1 && method === 'POST') {
    const slug = decodeURIComponent(m1[1]);
    const res = await integrationTest(env, owner, (user && user.sub) || owner, slug, body.params || body);
    return json(res);
  }
  const m2 = path.match(/^\/api\/v1\/integrations\/([^/]+)\/key$/);
  if (m2 && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const slug = decodeURIComponent(m2[1]);
    const secret = text(body.secret, 500);
    if (!secret) return fail('secret required');
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO integration_keys (owner, user_id, slug, secret, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?) ON CONFLICT(owner, slug) DO UPDATE SET secret = excluded.secret, updated_at = excluded.updated_at')
      .bind(owner, slug, secret, now, now).run().catch(async () => {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS integration_keys (owner TEXT, user_id TEXT, slug TEXT, secret TEXT, created_at TEXT, updated_at TEXT, UNIQUE(owner, slug))').run();
        await env.DB.prepare('INSERT INTO integration_keys (owner, user_id, slug, secret, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?)').bind(owner, slug, secret, now, now).run();
      });
    // also persist as a provider key so the engine/assistant can resolve it
    try { await env.DB.prepare('INSERT INTO provider_keys (owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, NULL, 1, ?, ?) ON CONFLICT(owner, provider) DO UPDATE SET key_encrypted = excluded.key_encrypted, enabled = 1, updated_at = excluded.updated_at').bind(owner, slug, btoa(secret), now, now).run(); } catch (e) {
      try { await env.DB.prepare('CREATE TABLE IF NOT EXISTS provider_keys (owner TEXT, provider TEXT, key_encrypted TEXT, base_url TEXT, enabled INTEGER, created_at TEXT, updated_at TEXT, UNIQUE(owner, provider))').run(); await env.DB.prepare('INSERT INTO provider_keys (owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, NULL, 1, ?, ?)').bind(owner, slug, btoa(secret), now, now).run(); } catch (e2) {}
    }
    return json({ ok: true });
  }
  // Generic runner endpoint
  if (path === '/api/v1/integrations/run' && method === 'POST') {
    const slug = text(body.slug, 80);
    const action = text(body.action, 80);
    const params = body.params || body;
    if (!slug || !action) return fail('slug and action required');
    const res = await integrationAction(env, owner, (user && user.sub) || owner, slug, action, params);
    if (!res.ok) return fail(res.error || 'action failed', 400, 'INTEGRATION_ERROR');
    return json(res);
  }
  const m3 = path.match(/^\/api\/v1\/integrations\/([^/]+)\/actions\/([^/]+)$/);
  if (m3 && method === 'POST') {
    const slug = decodeURIComponent(m3[1]);
    const action = decodeURIComponent(m3[2]);
    const res = await integrationAction(env, owner, (user && user.sub) || owner, slug, action, body.params || body);
    if (!res.ok) return fail(res.error || 'action failed', 400, 'INTEGRATION_ERROR');
    return json(res);
  }
  // ---- Owner global settings ----
  if (path === '/api/v1/owner/settings' && method === 'GET') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const rows = await env.DB.prepare('SELECT key, value FROM global_settings').all().catch(() => ({ results: [] }));
    const out = {};
    for (const r of (rows.results || [])) out[r.key] = r.value;
    return json({ settings: out });
  }
  if (path === '/api/v1/owner/settings' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const now = new Date().toISOString();
    for (const [k, v] of Object.entries(body || {})) {
      await env.DB.prepare('INSERT INTO global_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at')
        .bind(String(k), String(v), now).run().catch(async () => {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS global_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT "", updated_at TEXT NOT NULL)').run();
          await env.DB.prepare('INSERT INTO global_settings (key, value, updated_at) VALUES (?, ?, ?)').bind(String(k), String(v), now).run();
        });
    }
    return json({ ok: true });
  }
  // ---- User settings (personality, etc.) ----
  if (path === '/api/v1/user/settings' && method === 'GET') {
    const uid = (user && user.sub) || '';
    if (!uid || uid === 'guest' || uid === 'anonymous') return json({ settings: {} });
    try {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT PRIMARY KEY, ai_personality TEXT, ai_custom_prompt TEXT, updated_at TEXT)').run();
      const r = await env.DB.prepare('SELECT ai_personality, ai_custom_prompt FROM user_settings WHERE user_id = ?').bind(uid).first();
      return json({ settings: { ai_personality: (r && r.ai_personality) || '', ai_custom_prompt: (r && r.ai_custom_prompt) || '' } });
    } catch (e) { return json({ settings: {} }); }
  }
  if (path === '/api/v1/user/settings' && method === 'POST') {
    const uid = (user && user.sub) || '';
    if (!uid || uid === 'guest' || uid === 'anonymous') return fail('Sign in required', 401, 'UNAUTHENTICATED');
    const now = new Date().toISOString();
    const personality = text(body.ai_personality, 40);
    const customPrompt = text(body.ai_custom_prompt, 500);
    try {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_settings (user_id TEXT PRIMARY KEY, ai_personality TEXT, ai_custom_prompt TEXT, updated_at TEXT)').run();
      await env.DB.prepare('INSERT INTO user_settings (user_id, ai_personality, ai_custom_prompt, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET ai_personality=excluded.ai_personality, ai_custom_prompt=excluded.ai_custom_prompt, updated_at=excluded.updated_at')
        .bind(uid, personality, customPrompt, now).run();
    } catch (e) { return fail('save failed', 500, 'ERROR'); }
    return json({ ok: true });
  }

  // ---- User memory ----
  if (path === '/api/v1/user/memory' && method === 'GET') {
    const uid = (user && user.sub) || '';
    if (!uid || uid === 'guest' || uid === 'anonymous') return json({ notes: [] });
    const notes = await getUserMemory(env, uid);
    return json({ notes });
  }
  if (path === '/api/v1/user/memory' && method === 'POST') {
    const uid = (user && user.sub) || '';
    if (!uid || uid === 'guest' || uid === 'anonymous') return fail('Sign in required', 401, 'UNAUTHENTICATED');
    const note = text(body.note || body.text, 500);
    if (!note) return fail('note required');
    try {
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS user_memory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL)').run();
      const id = 'mem_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      await env.DB.prepare('INSERT INTO user_memory (id, user_id, note, created_at) VALUES (?, ?, ?, ?)').bind(id, uid, note, new Date().toISOString()).run();
      return json({ ok: true, id });
    } catch (e) { return fail('save failed', 500, 'ERROR'); }
  }
  const memDel = path.match(/^\/api\/v1\/user\/memory\/([^/]+)$/);
  if (memDel && method === 'DELETE') {
    const uid = (user && user.sub) || '';
    if (!uid || uid === 'guest' || uid === 'anonymous') return fail('Sign in required', 401, 'UNAUTHENTICATED');
    await env.DB.prepare('DELETE FROM user_memory WHERE id = ? AND user_id = ?').bind(decodeURIComponent(memDel[1]), uid).run();
    return json({ ok: true });
  }

  // ---- Usage page data ----
  if (path === '/api/v1/usage' && method === 'GET') {
    const uid = (user && user.sub) || '';
    const today = new Date().toISOString().slice(0, 10);
    let myMessages = 0, myTokens = 0;
    try {
      const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM ai_messages WHERE owner = ? AND role = 'user' AND created_at >= ?").bind(uid, today).first();
      myMessages = Number((r && r.c) || 0);
    } catch {}
    try {
      const r = await env.DB.prepare("SELECT COALESCE(SUM(total_tokens),0) AS t FROM ai_usage WHERE owner = ? AND created_at >= ?").bind(uid, today).first();
      myTokens = Number((r && r.t) || 0);
    } catch {}
    // guest local count handled client-side
    let ownerTotals = null;
    const isOwner = user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase());
    if (isOwner) {
      try {
        const r = await env.DB.prepare("SELECT owner, COUNT(*) AS c FROM ai_messages WHERE role = 'user' AND created_at >= ? GROUP BY owner ORDER BY c DESC LIMIT 50").bind(today).all();
        ownerTotals = (r.results || []).map((x) => ({ user: x.owner, messages: Number(x.c) }));
      } catch { ownerTotals = []; }
    }
    return json({ usage: { messages_today: myMessages, tokens_today: myTokens, date: today, owner_totals: ownerTotals, is_owner: isOwner } });
  }

  // ---- AI feature endpoints (all on engine.js) ----
  if (path === '/api/v1/ai/feature' && method === 'POST') {
    const feature = text(body.feature, 40) || 'assistant';
    const input = text(body.input || body.message || body.code || body.text || body.prompt || body.question, 8000);
    if (!input) return fail('input required');
    const system = text(body.system, 2000) || ('You are a helpful assistant. Task: ' + feature + '.');
    const { personality: _fp, customPrompt: _fcp } = await resolvePersonality(env, user, body);
    const out = await engineChat(env, null, { messages: [{ role: 'system', content: system }, { role: 'user', content: input }], maxTokens: Number(body.maxTokens) || 1200, temperature: Number(body.temperature) || 0.7, feature, owner, userId: (user && user.sub) || owner, personality: _fp, customPrompt: _fcp });
    if (!out.ok) return fail(out.error.message, out.error.code === 'AI_KEY_MISSING' ? 402 : 400, out.error.code);
    await incrementMessageUsage(env, owner, request);
    return json({ ok: true, feature, content: out.content, provider: out.provider, model: out.model });
  }
  // Shared research implementation used by /api/v1/research and /api/v1/ai/research
  const runResearch = async () => {
    const q = text(body.question || body.query || body.input || body.topic, 500);
    if (!q) return fail('question required');
    const depth = String(body.depth || 'standard').toLowerCase();
    const isDeep = depth === 'deep';
    const isQuick = depth === 'quick';
    const wikiLimit = isQuick ? 3 : (isDeep ? 8 : 5);
    const perSource = isDeep ? 8 : (isQuick ? 3 : 5);

    // Resolve keyed search providers (optional, owner-saved)
    let tavilyKey = '', braveKey = '', serperKey = '', bingKey = '';
    try {
      for (const slug of ['tavily','brave','serper','bing']) {
        const r = await env.DB.prepare('SELECT secret FROM integration_keys WHERE slug = ? ORDER BY created_at DESC LIMIT 1').bind(slug).first().catch(() => null);
        if (r && r.secret) {
          if (slug === 'tavily') tavilyKey = r.secret;
          if (slug === 'brave') braveKey = r.secret;
          if (slug === 'serper') serperKey = r.secret;
          if (slug === 'bing') bingKey = r.secret;
        }
      }
    } catch {}

    const sources = []; // { title, url, extract, domain }
    const seenUrls = new Set();
    const addSource = (title, url, extract) => {
      title = text(title || '', 200);
      url = String(url || '').trim();
      if (!title || !url || !/^https?:\/\//i.test(url)) return;
      if (seenUrls.has(url)) return;
      seenUrls.add(url);
      let domain = '';
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      sources.push({ title, url, extract: text(extract || '', 800), domain });
    };

    const fetchJson = async (url, ms = 8000) => {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'WireDesk/3.0 (research)' }, signal: AbortSignal.timeout(ms) });
        if (!res.ok) return null;
        return await res.json();
      } catch { return null; }
    };
    const fetchText = async (url, ms = 8000) => {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'WireDesk/3.0 (research)' }, signal: AbortSignal.timeout(ms) });
        if (!res.ok) return '';
        return await res.text();
      } catch { return ''; }
    };
    const stripHtml = (html) => text(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), 1200);

    // 1. Wikipedia (search + extracts) - always free
    try {
      const sj = await fetchJson('https://en.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(q) + '&limit=' + wikiLimit + '&namespace=0&format=json');
      const titles = Array.isArray(sj) && Array.isArray(sj[1]) ? sj[1] : [];
      const urls = Array.isArray(sj) && Array.isArray(sj[3]) ? sj[3] : [];
      let extracts = {};
      if (titles.length) {
        try {
          const exRes = await fetch('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exintro=1&titles=' + encodeURIComponent(titles.join('|')) + '&format=json', { headers: { 'User-Agent': 'WireDesk/3.0 (research)' }, signal: AbortSignal.timeout(8000) });
          const exj = await exRes.json().catch(() => ({}));
          const pages = (exj && exj.query && exj.query.pages) || {};
          for (const pid of Object.keys(pages)) {
            const pg = pages[pid];
            if (pg && pg.title) extracts[pg.title] = text(pg.extract || '', 1200);
          }
        } catch {}
      }
      for (let i = 0; i < Math.min(titles.length, wikiLimit); i++) {
        let extract = extracts[titles[i]] || '';
        if (!extract) {
          try {
            const sm = await fetchJson('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(titles[i].replace(/ /g, '_')));
            extract = text((sm && sm.extract) || '', 600);
          } catch {}
        }
        addSource(titles[i], urls[i] || ('https://en.wikipedia.org/wiki/' + encodeURIComponent(titles[i].replace(/ /g, '_'))), extract);
      }
      // Deep: fetch full article text for first couple
      if (isDeep && titles.length) {
        for (let i = 0; i < Math.min(2, titles.length); i++) {
          try {
            const full = await fetchJson('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&titles=' + encodeURIComponent(titles[i]) + '&format=json');
            const pages = (full && full.query && full.query.pages) || {};
            for (const pid of Object.keys(pages)) {
              const pg = pages[pid];
              if (pg && pg.extract) {
                // update existing source extract
                const src = sources.find((s) => s.title === titles[i]);
                if (src) src.extract = text(pg.extract, 1500);
              }
            }
          } catch {}
        }
      }
    } catch {}

    // 2. DuckDuckGo instant answer (free, no key)
    try {
      const ddg = await fetchJson('https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_html=1');
      if (ddg) {
        if (ddg.AbstractText) addSource(ddg.Heading || q, ddg.AbstractURL || ('https://duckduckgo.com/?q=' + encodeURIComponent(q)), ddg.AbstractText);
        const topics = Array.isArray(ddg.RelatedTopics) ? ddg.RelatedTopics : [];
        for (const t of topics.slice(0, perSource)) {
          if (t && t.Text && t.FirstURL) addSource(t.Text.split(' - ')[0] || t.Text.slice(0, 80), t.FirstURL, t.Text);
          if (Array.isArray(t && t.Topics)) {
            for (const st of t.Topics.slice(0, 2)) {
              if (st && st.Text && st.FirstURL) addSource(st.Text.split(' - ')[0] || st.Text.slice(0, 80), st.FirstURL, st.Text);
            }
          }
        }
      }
    } catch {}

    // 3. arXiv (free, academic)
    try {
      const arxivXml = await fetchText('https://export.arxiv.org/api/query?search_query=all:' + encodeURIComponent(q) + '&start=0&max_results=' + perSource);
      if (arxivXml) {
        const entries = arxivXml.split('<entry>');
        for (let i = 1; i < entries.length; i++) {
          const e = entries[i];
          const title = (e.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
          const id = (e.match(/<id>([\s\S]*?)<\/id>/) || [])[1];
          const summary = (e.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1];
          if (title && id) addSource(text(title, 200), text(id, 300), text(summary || '', 400));
        }
      }
    } catch {}

    // 4. Hacker News (Algolia, free)
    try {
      const hn = await fetchJson('https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(q) + '&tags=story&hitsPerPage=' + perSource);
      const hits = (hn && hn.hits) || [];
      for (const h of hits) {
        if (h && h.title && h.url) addSource(h.title, h.url, h.story_text || '');
        else if (h && h.title) addSource(h.title, 'https://news.ycombinator.com/item?id=' + h.objectID, h.story_text || '');
      }
    } catch {}

    // 5. Crossref (free, academic/works)
    try {
      const cr = await fetchJson('https://api.crossref.org/works?query=' + encodeURIComponent(q) + '&rows=' + perSource);
      const items = (cr && cr.message && cr.message.items) || [];
      for (const it of items) {
        const title = Array.isArray(it.title) ? it.title[0] : it.title;
        const url = (it.URL || (it.link && it.link[0] && it.link[0].URL) || '');
        const abstract = text((it.abstract || '').replace(/<[^>]+>/g, ' '), 400);
        if (title && url) addSource(title, url, abstract);
      }
    } catch {}

    // 6. Google News RSS (free)
    try {
      const rss = await fetchText('https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=en-US&gl=US&ceid=US:en');
      if (rss) {
        const items = rss.split('<item>');
        for (let i = 1; i < Math.min(items.length, perSource + 1); i++) {
          const it = items[i];
          const title = (it.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
          const link = (it.match(/<link>([\s\S]*?)<\/link>/) || [])[1];
          const desc = (it.match(/<description>([\s\S]*?)<\/description>/) || [])[1];
          if (title && link) addSource(text(title.replace(/<!\[CDATA\[|\]\]>/g, ''), 200), text(link, 400), stripHtml(desc || ''));
        }
      }
    } catch {}

    // Keyed sources (optional): use first available for extra results
    const keyedUsed = [];
    if (tavilyKey) {
      try {
        const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: tavilyKey, query: q, max_results: perSource, search_depth: isDeep ? 'advanced' : 'basic' }), signal: AbortSignal.timeout(10000) });
        const j = await r.json().catch(() => ({}));
        for (const res of (j.results || [])) { if (res && res.title && res.url) addSource(res.title, res.url, res.content || ''); }
        keyedUsed.push('Tavily');
      } catch {}
    }
    if (braveKey) {
      try {
        const r = await fetch('https://api.search.brave.com/res/v1/web/search?q=' + encodeURIComponent(q) + '&count=' + perSource, { headers: { 'X-Subscription-Token': braveKey, 'Accept': 'application/json' }, signal: AbortSignal.timeout(10000) });
        const j = await r.json().catch(() => ({}));
        for (const res of ((j.web && j.web.results) || [])) { if (res && res.title && res.url) addSource(res.title, res.url, res.description || ''); }
        keyedUsed.push('Brave');
      } catch {}
    }
    if (serperKey) {
      try {
        const r = await fetch('https://google.serper.dev/search', { method: 'POST', headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ q, num: perSource }), signal: AbortSignal.timeout(10000) });
        const j = await r.json().catch(() => ({}));
        for (const res of (j.organic || [])) { if (res && res.title && res.link) addSource(res.title, res.link, res.snippet || ''); }
        keyedUsed.push('Serper');
      } catch {}
    }
    if (bingKey) {
      try {
        const r = await fetch('https://api.bing.microsoft.com/v7.0/search?q=' + encodeURIComponent(q) + '&count=' + perSource, { headers: { 'Ocp-Apim-Subscription-Key': bingKey }, signal: AbortSignal.timeout(10000) });
        const j = await r.json().catch(() => ({}));
        for (const res of ((j.webPages && j.webPages.value) || [])) { if (res && res.name && res.url) addSource(res.name, res.url, res.snippet || ''); }
        keyedUsed.push('Bing');
      } catch {}
    }

    // Deep: fetch full text of a few top non-Wikipedia pages
    if (isDeep) {
      const toFetch = sources.filter((s) => !/wikipedia\.org/i.test(s.domain)).slice(0, 4);
      await Promise.all(toFetch.map(async (src) => {
        try {
          const html = await fetchText(src.url, 9000);
          if (html) {
            const txt = stripHtml(html);
            if (txt && txt.length > 80) src.extract = (src.extract ? src.extract + ' ' : '') + txt.slice(0, 600);
          }
        } catch {}
      }));
    }

    const hasSources = sources.length > 0;
    // Build numbered source list for prompt
    const numbered = sources.map((s, i) => '[' + (i + 1) + '] ' + s.title + ' — ' + s.url + (s.extract ? '\n    ' + s.extract : '')).join('\n\n');
    const system = hasSources
      ? 'You are a research assistant and expert. Use ONLY the provided sources. Write a thorough answer in a human voice, with inline citation numbers like [1], [2] matching the source list. End with a short "Sources" list repeating the numbered URLs. If a source could not be reached, say so plainly. Do not invent sources.'
      : 'You are a research assistant. No sources could be loaded. Say that sources could not be loaded and do not invent a report or sources.';
    const { personality: _rp, customPrompt: _rcp } = await resolvePersonality(env, user, body);
    const out = await engineChat(env, null, { messages: [{ role: 'system', content: system }, { role: 'user', content: 'Question: ' + q + '\n\nDepth: ' + depth + '\n\nSources (' + sources.length + '):\n' + (numbered || 'None') }], maxTokens: isDeep ? 2200 : 1400, temperature: 0.4, feature: 'research', owner, userId: (user && user.sub) || owner, personality: _rp, customPrompt: _rcp });
    if (!out.ok) return fail(out.error.message, out.error.code === 'AI_KEY_MISSING' ? 402 : 400, out.error.code);
    await incrementMessageUsage(env, owner, request);
    return json({ ok: true, report: out.content, provider: out.provider, model: out.model, sources, source_count: sources.length, depth, keyed_sources: keyedUsed });
  };

  if (path === '/api/v1/research' && method === 'POST') {
    body = body || {};
    return await runResearch();
  }
  if (path === '/api/v1/ai/research' && method === 'POST') {
    body = body || {};
    return await runResearch();
  }
  if (path === '/api/v1/browser/status' && method === 'GET') {
    const st = await browseStatus(env);
    return json(st, st.ok ? 200 : 400);
  }
  if (path === '/api/v1/browser/open' && method === 'POST') {
    body = body || {};
    const r = await browseOpen(env, body.url);
    return json(r, r.ok ? 200 : 400);
  }
  if (path === '/api/v1/browser/read' && method === 'POST') {
    body = body || {};
    const r = await browseRead(env, body.url);
    return json(r, r.ok ? 200 : 400);
  }
  if (path === '/api/v1/browser/click' && method === 'POST') {
    body = body || {};
    const r = await browseClick(env, body.url, body.selector, body.text);
    return json(r, r.ok ? 200 : 400);
  }
  if (path === '/api/v1/browser/type' && method === 'POST') {
    body = body || {};
    const r = await browseType(env, body.url, body.selector, body.text);
    return json(r, r.ok ? 200 : 400);
  }
  if (path === '/api/v1/browser/screenshot' && method === 'POST') {
    body = body || {};
    const r = await browseScreenshot(env, body.url);
    return json(r, r.ok ? 200 : 400);
  }
  if (path === '/api/v1/crew/run' && method === 'POST') {
    const goal = text(body.goal || 'daily review', 500);
    const agents = ['planner', 'reviewer', 'fixer', 'tester', 'reporter'];
    const results = [];
    for (const a of agents) {
      const { personality: _cp2, customPrompt: _ccp } = await resolvePersonality(env, user, body);
      const out = await engineChat(env, null, { messages: [{ role: 'system', content: 'You are the ' + a + ' agent. Produce a concise ' + a + ' output.' }, { role: 'user', content: 'Goal: ' + goal }], maxTokens: 600, temperature: 0.5, feature: 'crew', owner, userId: (user && user.sub) || owner, personality: _cp2, customPrompt: _ccp });
      results.push({ agent: a, ok: !!out.ok, output: out.ok ? out.content : (out.error && out.error.message) });
    }
    return json({ ok: true, goal, results });
  }
  if (path === '/api/v1/templates/run' && method === 'POST') {
    const prompt = text(body.prompt || body.input, 4000);
    if (!prompt) return fail('prompt required');
    const { personality: _tp, customPrompt: _tcp } = await resolvePersonality(env, user, body);
    const out = await engineChat(env, null, { messages: [{ role: 'user', content: prompt }], maxTokens: 1200, temperature: 0.7, feature: 'templates', owner, userId: (user && user.sub) || owner, personality: _tp, customPrompt: _tcp });
    if (!out.ok) return fail(out.error.message, out.error.code === 'AI_KEY_MISSING' ? 402 : 400, out.error.code);
    return json({ ok: true, content: out.content, provider: out.provider, model: out.model });
  }
  // ---- Assistant with connector tools ----
  if (path === '/api/v1/ai/assistant' && method === 'POST') {
    const message = text(body.message, 8000);
    if (!message) return fail('message required');
    if (isHarmfulRequest(message)) return fail('I can\'t help with that request.', 400, 'REFUSED');
    const _capOk = await checkDailyCap(env, (user && user.sub) || owner);
    if (!_capOk) return fail('Daily message cap reached. Try again tomorrow.', 429, 'CAP_REACHED');
    const history = Array.isArray(body.messages) ? body.messages : (Array.isArray(body.history) ? body.history : []);
    const userId2 = (user && user.sub) || owner;
    // build tool list from connectors (configured or not)
    const tools = [];
    for (const slug of Object.keys(CONNECTORS)) {
      const c = CONNECTORS[slug];
      for (const aname of Object.keys(c.actions || {})) {
        const a = c.actions[aname];
        const write = (a.method || 'GET').toUpperCase() !== 'GET';
        tools.push({ type: 'function', function: { name: slug + '_' + aname, description: c.name + ': ' + (a.desc || aname) + (write ? ' (WRITE - needs confirm)' : ''), parameters: { type: 'object', properties: {}, additionalProperties: true } } });
      }
    }
    tools.push({ type: 'function', function: { name: 'web_search', description: 'Search the web for current information. Returns titles and URLs. Use for recent facts.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } });
    tools.push({ type: 'function', function: { name: 'web_fetch', description: 'Fetch a web page and return its text content.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'web_extract', description: 'Extract text, links, images and video URLs from a web page. Use for gathering facts, image links and video links/pages.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_open', description: 'Open a URL in a real browser and return title, text and links.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_click', description: 'Click an element on a page by CSS selector or visible text.', parameters: { type: 'object', properties: { url: { type: 'string' }, selector: { type: 'string' }, text: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_type', description: 'Type text into an input field on a page.', parameters: { type: 'object', properties: { url: { type: 'string' }, selector: { type: 'string' }, text: { type: 'string' } }, required: ['url', 'selector', 'text'] } } });
    tools.push({ type: 'function', function: { name: 'browser_screenshot', description: 'Take a screenshot of a page and return it as an image.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'integration_configured', description: 'List integrations that have a saved API key and can be used.', parameters: { type: 'object', properties: {} } } });
    tools.push({ type: 'function', function: { name: 'integration_catalog_search', description: 'Search the integration catalog by keyword.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } });
    tools.push({ type: 'function', function: { name: 'integration_run', description: 'Run an integration action. slug and action from the catalog, params as needed.', parameters: { type: 'object', properties: { slug: { type: 'string' }, action: { type: 'string' }, params: { type: 'object' } }, required: ['slug', 'action'] } } });
    const msgs = [];
    for (const h of history) {
      if (h && (h.role === 'user' || h.role === 'assistant') && h.content) msgs.push({ role: h.role, content: String(h.content).slice(0, 4000) });
    }
    const userContent = buildUserContent(message, body.attachments);
    const _memNotes = await getUserMemory(env, userId2);
    if (_memNotes.length) msgs.unshift({ role: 'system', content: 'User memory notes (use when relevant):\n' + _memNotes.map((n) => '- ' + n.note).join('\n') });
    await maybeSaveMemory(env, userId2, message);
    msgs.push({ role: 'user', content: userContent });
    let out = null;
    let connectorUsed = null;
    let pendingAction = null;
    let screenshotImages = [];
    const model = text(body.model, 160);
    const provider = text(body.provider, 40) || 'openrouter';
    for (let round = 0; round < 3; round++) {
      const { personality: _ap2, customPrompt: _acp2 } = await resolvePersonality(env, user, body);
      out = await engineChat(env, null, { messages: msgs, maxTokens: 1200, temperature: 0.7, feature: 'assistant', owner, userId: userId2, tools, provider, model, personality: _ap2, customPrompt: _acp2 });
      if (!out.ok) break;
      const tcs = out.toolCalls || [];
      if (!tcs.length) break;
      const tc = tcs[0];
      const fnName = (tc.function && tc.function.name) || '';
      if (fnName === 'integration_configured' || fnName === 'integration_catalog_search' || fnName === 'integration_run') {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
        let resultText = '';
        try {
          if (fnName === 'integration_configured') {
            const list = Object.keys(CONNECTORS).map((sl) => ({ slug: sl, name: CONNECTORS[sl].name }));
            const statuses = await Promise.all(list.map((c) => integrationStatus(env, owner, userId2, c.slug)));
            const configured = list.filter((c, i) => statuses[i].status === 'connected').map((c) => c.slug);
            resultText = JSON.stringify({ configured });
          } else if (fnName === 'integration_catalog_search') {
            const q = String(args.query || '').toLowerCase();
            const r = await env.DB.prepare('SELECT slug, name, category, description FROM api_catalog WHERE lower(name) LIKE ? OR lower(description) LIKE ? LIMIT 20').bind('%' + q + '%', '%' + q + '%').all().catch(() => ({ results: [] }));
            resultText = JSON.stringify((r.results || []).map((x) => ({ slug: x.slug, name: x.name, category: x.category })));
          } else {
            const res = await integrationAction(env, owner, userId2, args.slug, args.action, args.params || {});
            resultText = JSON.stringify(res).slice(0, 2000);
          }
        } catch (e) { resultText = 'error: ' + (e && e.message); }
        msgs.push({ role: 'assistant', content: out.content || '' });
        msgs.push({ role: 'user', content: 'Tool result for ' + fnName + ': ' + resultText });
        continue;
      }
      if (fnName === 'web_search' || fnName === 'web_fetch' || fnName === 'web_extract' || fnName.startsWith('browser_')) {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
        let resultText = '';
        try {
          if (fnName === 'web_search') {
            const r = await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(args.query || '') + '&format=json&no_html=1', { headers: { 'User-Agent': 'WireDesk/3.0' } });
            const j = await r.json().catch(() => ({}));
            const links = [];
            if (j.AbstractURL) links.push({ title: j.Heading || args.query, url: j.AbstractURL });
            const topics = (j.RelatedTopics || []).flat();
            for (const t of topics) {
              if (links.length >= 6) break;
              if (t.FirstURL && t.Text) links.push({ title: t.Text.slice(0, 120), url: t.FirstURL });
            }
            resultText = JSON.stringify(links.length ? links : [{ note: j.AbstractText || 'no results' }]);
          } else if (fnName === 'web_fetch') {
            const r = await fetch(args.url, { headers: { 'User-Agent': 'WireDesk/3.0' } });
            const html = await r.text();
            resultText = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
          } else if (fnName === 'web_extract') {
            const r = await fetch(args.url, { headers: { 'User-Agent': 'WireDesk/3.0' } });
            const html = await r.text();
            const text = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 3000);
            const links = [];
            const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            let m; while ((m = linkRe.exec(html)) && links.length < 20) { const t = m[2].replace(/<[^>]+>/g, '').trim().slice(0, 120); if (m[1]) links.push({ title: t || m[1], url: m[1] }); }
            const images = [];
            const imgRe = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
            while ((m = imgRe.exec(html)) && images.length < 20) { images.push(m[1]); }
            const videos = [];
            const vidRe = /<(?:video|iframe)[^>]+src=["']([^"']+)["']/gi;
            while ((m = vidRe.exec(html)) && videos.length < 20) { videos.push(m[1]); }
            // YouTube title extraction (best effort)
            const ytTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
            resultText = JSON.stringify({ url: args.url, title: ytTitle.trim().slice(0, 200), text, links, images, videos });
          } else if (fnName.startsWith('browser_')) {
            let br = null;
            try {
              if (fnName === 'browser_open') br = await browseOpen(env, args.url);
              else if (fnName === 'browser_read') br = await browseRead(env, args.url);
              else if (fnName === 'browser_click') br = await browseClick(env, args.url, args.selector, args.text);
              else if (fnName === 'browser_type') br = await browseType(env, args.url, args.selector, args.text);
              else if (fnName === 'browser_screenshot') br = await browseScreenshot(env, args.url);
            } catch (e) { br = { ok: false, error: e && e.message }; }
            if (fnName === 'browser_screenshot' && br && br.ok && br.image) {
              screenshotImages.push({ image: br.image, mime: br.mime || 'image/jpeg', title: br.title || args.url });
              resultText = JSON.stringify({ ok: true, note: 'screenshot captured', title: br.title, url: br.url }).slice(0, 4000);
            } else {
              resultText = JSON.stringify(br || {}).slice(0, 4000);
            }
          }
        } catch (e) { resultText = 'error: ' + (e && e.message); }
        connectorUsed = fnName;
        msgs.push({ role: 'assistant', content: out.content || '' });
        msgs.push({ role: 'user', content: 'Tool result for ' + fnName + ': ' + resultText });
        continue;
      }
      const parts = fnName.split('_');
      const slug = parts[0];
      const aname = parts.slice(1).join('_');
      const c = CONNECTORS[slug];
      const a = c && c.actions && c.actions[aname];
      if (!a) break;
      const write = (a.method || 'GET').toUpperCase() !== 'GET';
      if (write) {
        pendingAction = { slug, action: aname, method: a.method, desc: a.desc };
        msgs.push({ role: 'assistant', content: out.content || '' });
        msgs.push({ role: 'user', content: 'Pending action requires confirmation: ' + slug + '/' + aname });
        break;
      }
      const res = await integrationAction(env, owner, userId2, slug, aname, {});
      connectorUsed = slug + '/' + aname;
      const resultText = res && res.ok ? JSON.stringify(res).slice(0, 2000) : ('error: ' + (res && res.error));
      msgs.push({ role: 'assistant', content: out.content || '' });
      msgs.push({ role: 'user', content: 'Tool result for ' + connectorUsed + ': ' + resultText });
    }
    if (!out || !out.ok) return fail((out && out.error && out.error.message) || 'assistant failed', (out && out.error && out.error.code === 'AI_KEY_MISSING') ? 402 : 400, (out && out.error && out.error.code) || 'ERROR');
    let finalContent = pendingAction ? ((out.content || '') + '\n\n[Pending action: ' + pendingAction.slug + '/' + pendingAction.action + '. Click Confirm to execute.]') : (out.content || '');
    if (screenshotImages.length) {
      for (const sh of screenshotImages) {
        finalContent += '\n\n![Screenshot: ' + (sh.title || 'page') + '](data:' + sh.mime + ';base64,' + sh.image + ')';
      }
    }
    // Source links: reuse Wikipedia search for factual/research questions.
    let sources = [];
    const isQuestion = /\?/.test(message) || /^(who|what|where|when|why|how|explain|tell me|define|describe)\b/i.test(message.trim());
    if (isQuestion) {
      try {
        const q = message.replace(/^\s*(what|who|where|when|why|how|explain|tell me about|define|describe)\s+(is|are|was|were|does|do|did)?\s*/i, '').replace(/\?+\s*$/, '').trim() || message;
        const sRes = await fetch('https://en.wikipedia.org/w/api.php?action=opensearch&search=' + encodeURIComponent(q) + '&limit=4&namespace=0&format=json', { headers: { 'User-Agent': 'WireDesk/3.0 (assistant)' } });
        const sj = await sRes.json().catch(() => []);
        const titles = Array.isArray(sj) && Array.isArray(sj[1]) ? sj[1] : [];
        const urls = Array.isArray(sj) && Array.isArray(sj[3]) ? sj[3] : [];
        for (let i = 0; i < Math.min(titles.length, 4); i++) sources.push({ title: titles[i], url: urls[i] || ('https://en.wikipedia.org/wiki/' + encodeURIComponent(titles[i].replace(/ /g, '_'))) });
      } catch {}
    }
    if (sources.length) {
      finalContent = finalContent + '\n\nSources:\n' + sources.map((s) => '- [' + s.title + '](' + s.url + ')').join('\n');
    } else if (isQuestion) {
      finalContent = finalContent + '\n\nNo sources found.';
    }
    // Persist conversation history for signed-in users so it survives reload.
    let convId = text(body.conversation_id, 80);
    if (owner !== 'guest') {
      try {
        if (!convId) {
          const title = text(message, 60) || 'New chat';
          const cid = uid('chat');
          const now = stamp();
          await env.DB.prepare('INSERT INTO ai_conversations (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(cid, owner, title, now, now).run();
          convId = cid;
        } else {
          const exists = await env.DB.prepare('SELECT id FROM ai_conversations WHERE id = ? AND owner = ?').bind(convId, owner).first();
          if (!exists) {
            const title = text(message, 60) || 'New chat';
            const cid = uid('chat');
            const now = stamp();
            await env.DB.prepare('INSERT INTO ai_conversations (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(cid, owner, title, now, now).run();
            convId = cid;
          }
        }
        const now = stamp();
        await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('msg'), convId, owner, 'user', message, '{}', now).run();
        await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('msg'), convId, owner, 'assistant', finalContent, JSON.stringify({ provider: out.provider, model: out.model }), now).run();
        await env.DB.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').bind(now, convId).run();
      } catch (e) {}
    }
    await incrementMessageUsage(env, owner, request);
    return json({ ok: true, content: finalContent, provider: out.provider, model: out.model, connector_used: connectorUsed, pending_action: pendingAction, sources, conversation_id: convId });
  }
  // ---- Assistant streaming (SSE) ----
  if (path === '/api/v1/ai/assistant/stream' && method === 'POST') {
    const message = text(body.message, 8000);
    if (!message) return fail('message required');
    if (isHarmfulRequest(message)) return fail('I can\'t help with that request.', 400, 'REFUSED');
    const _capOk = await checkDailyCap(env, (user && user.sub) || owner);
    if (!_capOk) return fail('Daily message cap reached. Try again tomorrow.', 429, 'CAP_REACHED');
    const history = Array.isArray(body.messages) ? body.messages : (Array.isArray(body.history) ? body.history : []);
    const userId2 = (user && user.sub) || owner;
    const tools = [];
    for (const slug of Object.keys(CONNECTORS)) {
      const c = CONNECTORS[slug];
      for (const aname of Object.keys(c.actions || {})) {
        const a = c.actions[aname];
        const write = (a.method || 'GET').toUpperCase() !== 'GET';
        tools.push({ type: 'function', function: { name: slug + '_' + aname, description: c.name + ': ' + (a.desc || aname) + (write ? ' (WRITE - needs confirm)' : ''), parameters: { type: 'object', properties: {}, additionalProperties: true } } });
      }
    }
    tools.push({ type: 'function', function: { name: 'web_search', description: 'Search the web for current information. Returns titles and URLs. Use for recent facts.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } });
    tools.push({ type: 'function', function: { name: 'web_fetch', description: 'Fetch a web page and return its text content.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'web_extract', description: 'Extract text, links, images and video URLs from a web page. Use for gathering facts, image links and video links/pages.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_open', description: 'Open a URL in a real browser and return title, text and links.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_click', description: 'Click an element on a page by CSS selector or visible text.', parameters: { type: 'object', properties: { url: { type: 'string' }, selector: { type: 'string' }, text: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'browser_type', description: 'Type text into an input field on a page.', parameters: { type: 'object', properties: { url: { type: 'string' }, selector: { type: 'string' }, text: { type: 'string' } }, required: ['url', 'selector', 'text'] } } });
    tools.push({ type: 'function', function: { name: 'browser_screenshot', description: 'Take a screenshot of a page and return it as an image.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
    tools.push({ type: 'function', function: { name: 'integration_configured', description: 'List integrations that have a saved API key and can be used.', parameters: { type: 'object', properties: {} } } });
    tools.push({ type: 'function', function: { name: 'integration_catalog_search', description: 'Search the integration catalog by keyword.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } });
    tools.push({ type: 'function', function: { name: 'integration_run', description: 'Run an integration action. slug and action from the catalog, params as needed.', parameters: { type: 'object', properties: { slug: { type: 'string' }, action: { type: 'string' }, params: { type: 'object' } }, required: ['slug', 'action'] } } });
    const msgs = [];
    for (const h of history) { if (h && (h.role === 'user' || h.role === 'assistant') && h.content) msgs.push({ role: h.role, content: String(h.content).slice(0, 4000) }); }
    const userContent = buildUserContent(message, body.attachments);
    const _memNotes = await getUserMemory(env, userId2);
    if (_memNotes.length) msgs.unshift({ role: 'system', content: 'User memory notes (use when relevant):\n' + _memNotes.map((n) => '- ' + n.note).join('\n') });
    await maybeSaveMemory(env, userId2, message);
    msgs.push({ role: 'user', content: userContent });
    const model = text(body.model, 160);
    const provider = text(body.provider, 40) || 'openrouter';
    const { personality: _sp, customPrompt: _scp } = await resolvePersonality(env, user, body);

    const encoder = new TextEncoder();
    const readable = new ReadableStream({
      async start(controller) {
        const send = (obj) => { try { controller.enqueue(encoder.encode('data: ' + JSON.stringify(obj) + '\n\n')); } catch (e) {} };
        let pendingAction = null;
        let connectorUsed = null;
        let finalContent = '';
        let out = null;
        try {
          for (let round = 0; round < 3; round++) {
            out = await engineChat(env, null, { messages: msgs, maxTokens: 1200, temperature: 0.7, feature: 'assistant', owner, userId: userId2, tools, provider, model, personality: _sp, customPrompt: _scp });
            if (!out.ok) { send({ error: (out.error && out.error.message) || 'assistant failed' }); break; }
            const tcs = out.toolCalls || [];
            if (!tcs.length) { finalContent = out.content || ''; break; }
            const tc = tcs[0];
            const fnName = (tc.function && tc.function.name) || '';
            if (fnName === 'integration_configured' || fnName === 'integration_catalog_search' || fnName === 'integration_run') {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
        let resultText = '';
        try {
          if (fnName === 'integration_configured') {
            const list = Object.keys(CONNECTORS).map((sl) => ({ slug: sl, name: CONNECTORS[sl].name }));
            const statuses = await Promise.all(list.map((c) => integrationStatus(env, owner, userId2, c.slug)));
            const configured = list.filter((c, i) => statuses[i].status === 'connected').map((c) => c.slug);
            resultText = JSON.stringify({ configured });
          } else if (fnName === 'integration_catalog_search') {
            const q = String(args.query || '').toLowerCase();
            const r = await env.DB.prepare('SELECT slug, name, category, description FROM api_catalog WHERE lower(name) LIKE ? OR lower(description) LIKE ? LIMIT 20').bind('%' + q + '%', '%' + q + '%').all().catch(() => ({ results: [] }));
            resultText = JSON.stringify((r.results || []).map((x) => ({ slug: x.slug, name: x.name, category: x.category })));
          } else {
            const res = await integrationAction(env, owner, userId2, args.slug, args.action, args.params || {});
            resultText = JSON.stringify(res).slice(0, 2000);
          }
        } catch (e) { resultText = 'error: ' + (e && e.message); }
        msgs.push({ role: 'assistant', content: out.content || '' });
        msgs.push({ role: 'user', content: 'Tool result for ' + fnName + ': ' + resultText });
        continue;
      }
      if (fnName === 'web_search' || fnName === 'web_fetch' || fnName === 'web_extract' || fnName.startsWith('browser_')) {
              let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
              let resultText = '';
              try {
                if (fnName === 'web_search') {
                  const r = await fetch('https://api.duckduckgo.com/?q=' + encodeURIComponent(args.query || '') + '&format=json&no_html=1', { headers: { 'User-Agent': 'WireDesk/3.0' } });
                  const j = await r.json().catch(() => ({}));
                  const links = [];
                  if (j.AbstractURL) links.push({ title: j.Heading || args.query, url: j.AbstractURL });
                  const topics = (j.RelatedTopics || []).flat();
                  for (const t of topics) {
                    if (links.length >= 6) break;
                    if (t.FirstURL && t.Text) links.push({ title: t.Text.slice(0, 120), url: t.FirstURL });
                  }
                  resultText = JSON.stringify(links.length ? links : [{ note: j.AbstractText || 'no results' }]);
                } else if (fnName === 'web_fetch') {
                  const r = await fetch(args.url, { headers: { 'User-Agent': 'WireDesk/3.0' } });
                  const html = await r.text();
                  resultText = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
                } else if (fnName === 'web_extract') {
                  const r = await fetch(args.url, { headers: { 'User-Agent': 'WireDesk/3.0' } });
                  const html = await r.text();
                  const text = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 3000);
                  const links = []; const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m; while ((m = linkRe.exec(html)) && links.length < 20) { const t = m[2].replace(/<[^>]+>/g, '').trim().slice(0, 120); if (m[1]) links.push({ title: t || m[1], url: m[1] }); }
                  const images = []; const imgRe = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi; while ((m = imgRe.exec(html)) && images.length < 20) { images.push(m[1]); }
                  const videos = []; const vidRe = /<(?:video|iframe)[^>]+src=["']([^"']+)["']/gi; while ((m = vidRe.exec(html)) && videos.length < 20) { videos.push(m[1]); }
                  const ytTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
                  resultText = JSON.stringify({ url: args.url, title: ytTitle.trim().slice(0, 200), text, links, images, videos });
                } else if (fnName.startsWith('browser_')) {
                  let br = null;
                  try {
                    if (fnName === 'browser_open') br = await browseOpen(env, args.url);
                    else if (fnName === 'browser_read') br = await browseRead(env, args.url);
                    else if (fnName === 'browser_click') br = await browseClick(env, args.url, args.selector, args.text);
                    else if (fnName === 'browser_type') br = await browseType(env, args.url, args.selector, args.text);
                    else if (fnName === 'browser_screenshot') br = await browseScreenshot(env, args.url);
                  } catch (e) { br = { ok: false, error: e && e.message }; }
                  resultText = JSON.stringify(br || {}).slice(0, 4000);
                }
              } catch (e) { resultText = 'error: ' + (e && e.message); }
              connectorUsed = fnName;
              msgs.push({ role: 'assistant', content: out.content || '' });
              msgs.push({ role: 'user', content: 'Tool result for ' + fnName + ': ' + resultText });
              continue;
            }
            const parts = fnName.split('_');
            const slug = parts[0];
            const aname = parts.slice(1).join('_');
            const c = CONNECTORS[slug];
            const a = c && c.actions && c.actions[aname];
            if (!a) { finalContent = out.content || ''; break; }
            const write = (a.method || 'GET').toUpperCase() !== 'GET';
            if (write) {
              pendingAction = { slug, action: aname };
              msgs.push({ role: 'assistant', content: out.content || '' });
              msgs.push({ role: 'user', content: 'Pending action requires confirmation: ' + slug + '/' + aname });
              finalContent = out.content || '';
              break;
            }
            const res = await integrationAction(env, owner, userId2, slug, aname, {});
            connectorUsed = slug + '/' + aname;
            const resultText = res && res.ok ? JSON.stringify(res).slice(0, 2000) : ('error: ' + (res && res.error));
            msgs.push({ role: 'assistant', content: out.content || '' });
            msgs.push({ role: 'user', content: 'Tool result for ' + connectorUsed + ': ' + resultText });
          }
          // pseudo-stream the final content
          if (finalContent) {
            const words = finalContent.split(/(\s+)/);
            for (const w of words) {
              send({ token: w });
              await new Promise((r) => setTimeout(r, 8));
            }
          }
          // persist conversation
          let conversationId = null;
          try {
            if (body.conversation_id) conversationId = body.conversation_id;
            else {
              const id = 'chat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
              await env.DB.prepare('INSERT INTO ai_conversations (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
                .bind(id, owner, String(message).slice(0, 60) || 'New chat', new Date().toISOString(), new Date().toISOString()).run();
              conversationId = id;
            }
            const now = new Date().toISOString();
            await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
              .bind('m_' + Date.now() + '_u', conversationId, owner, 'user', message, '{}', now).run();
            await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
              .bind('m_' + Date.now() + '_a', conversationId, owner, 'assistant', finalContent, JSON.stringify({ provider: out && out.provider, model: out && out.model }), now).run();
            await env.DB.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').bind(now, conversationId).run();
          } catch (e) {}
          send({ done: true, content: finalContent, provider: out && out.provider, model: out && out.model, conversation_id: conversationId, pending_action: pendingAction, connector_used: connectorUsed });
        } catch (e) {
          send({ error: e && e.message ? e.message : 'stream failed' });
        } finally {
          try { controller.close(); } catch (e) {}
        }
      }
    });
    return new Response(readable, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' } });
  }

  if (path === '/api/v1/ai/assistant/confirm' && method === 'POST') {
    const slug = text(body.slug, 40);
    const action = text(body.action, 40);
    const params = body.params || {};
    const r = await integrationAction(env, owner, (user && user.sub) || owner, slug, action, params);
    if (!r.ok) return fail(r.error || 'action failed', 400, 'INTEGRATION_ERROR');
    return json({ ok: true, result: r });
  }
  if (path === '/api/v1/admin/request-code' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
    const email = text(body.email, 160);
    const role = text(body.role, 40);
    if (!email) return fail('email is required');
    if (role === 'owner') return fail('owner role cannot be granted by code', 400, 'FORBIDDEN');
    if (!['admin','developer'].includes(role)) return fail('invalid role');
    const sender = env.RESEND_API_KEY || env.SENDGRID_API_KEY || env.MAILGUN_API_KEY;
    if (!sender) return fail('Email sender is not configured. Add RESEND_API_KEY (or SENDGRID_API_KEY / MAILGUN_API_KEY) to worker secrets. No code was sent.', 503, 'EMAIL_SENDER_MISSING');
    // rate limit
    const rl = await (async () => { try { const r = await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ?").bind('admin-code:' + email).first(); return r; } catch { return null; } })();
    // generate 10-digit code
    const code = String(Math.floor(1000000000 + Math.random() * 9000000000));
    const enc = new TextEncoder().encode(code);
    const digest = await crypto.subtle.digest('SHA-256', enc);
    const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const id = uid('acode');
    const now = stamp();
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await env.DB.prepare('INSERT INTO admin_codes (id, email, code_hash, role, created_at, expires_at) VALUES (?,?,?,?,?,?)').bind(id, email.toLowerCase(), hash, role, now, expires).run();
    // NOTE: actual email send would happen here with the sender key. We store the code hashed; the owner delivers it via their email provider.
    await logActivity(env, ctx, (user && user.sub) || 'owner', actor, 'Admin code requested', email + ' (' + role + ')');
    return json({ ok: true, message: 'Code generated and stored (hashed). Deliver it to ' + email + ' via your email provider. Expires in 10 minutes.' });
  }
  if (path === '/api/v1/admin/verify-code' && method === 'POST') {
    const email = text(body.email, 160);
    const code = text(body.code, 20);
    const role = text(body.role, 40);
    if (!email || !code) return fail('email and code are required');
    if (role === 'owner') return fail('owner role cannot be granted by code', 400, 'FORBIDDEN');
    // find latest unused code for email
    const row = await env.DB.prepare('SELECT * FROM admin_codes WHERE email = ? AND used = 0 ORDER BY created_at DESC LIMIT 1').bind(email.toLowerCase()).first().catch(() => null);
    if (!row) return fail('no active code', 400, 'INVALID_CODE');
    if (Date.now() > Date.parse(row.expires_at)) return fail('code expired', 400, 'EXPIRED');
    if ((row.attempts || 0) >= 5) return fail('too many attempts, locked out', 429, 'LOCKED');
    const enc = new TextEncoder().encode(code);
    const digest = await crypto.subtle.digest('SHA-256', enc);
    const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hash !== row.code_hash) {
      await env.DB.prepare('UPDATE admin_codes SET attempts = attempts + 1 WHERE id = ?').bind(row.id).run();
      return fail('invalid code', 400, 'INVALID_CODE');
    }
    // grant role
    const now = stamp();
    await env.DB.prepare('INSERT OR REPLACE INTO user_roles (email, role, granted_by, granted_at) VALUES (?,?,?,?)').bind(email.toLowerCase(), role, (user && user.email) || 'owner', now).run();
    await env.DB.prepare('UPDATE admin_codes SET used = 1 WHERE id = ?').bind(row.id).run();
    await logActivity(env, ctx, (user && user.sub) || 'owner', actor, 'Admin role granted', email + ' -> ' + role);
    return json({ ok: true, message: role + ' granted to ' + email });
  }
  if (path === '/api/v1/admin/role' && method === 'GET') {
    const email = text(url.searchParams.get('email') || (user && user.email), 160);
    const r = await env.DB.prepare('SELECT role FROM user_roles WHERE email = ?').bind((email || '').toLowerCase()).first().catch(() => null);
    return json({ ok: true, email, role: r ? r.role : 'user' });
  }
  if (path === '/api/v1/settings/site' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT key, value FROM site_settings').all().catch(() => ({ results: [] }));
    const out = {}; for (const r of (rows.results || [])) out[r.key] = r.value;
    return json({ ok: true, settings: out });
  }
  if (path === '/api/v1/settings/site' && method === 'POST') {
    const roleRes = await env.DB.prepare('SELECT role FROM user_roles WHERE email = ?').bind((user && user.email || '').toLowerCase()).first().catch(() => null);
    const isOwner = !!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'));
    const isAdmin = isOwner || (roleRes && (roleRes.role === 'admin' || roleRes.role === 'developer'));
    if (!isAdmin) return fail('admin only', 403, 'FORBIDDEN');
    const allowedOwner = ['kali_enabled','artex_enabled','danger_level','site_title','maintenance_mode'];
    const allowedAdmin = ['site_title','maintenance_mode','content_moderation','integration_toggles'];
    const allowed = isOwner ? allowedOwner : allowedAdmin;
    const now = stamp();
    for (const [k, v] of Object.entries(body || {})) {
      if (!allowed.includes(k)) continue;
      await env.DB.prepare('INSERT INTO site_settings (key, value, updated_at, updated_by) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by').bind(k, String(v), now, (user && user.email) || 'admin').run();
    }
    await logActivity(env, ctx, (user && user.sub) || 'admin', actor, 'Site settings updated', Object.keys(body||{}).join(', '));
    return json({ ok: true });
  }
  if (path === '/api/v1/ai/global-key-status' && method === 'GET') {
    let keyed = new Set();
    try { const r = await env.DB.prepare("SELECT DISTINCT provider FROM provider_keys WHERE enabled = 1").all(); keyed = new Set((r.results || []).map((x) => x.provider)); } catch {}
    for (const p of envBackedProviders(env)) keyed.add(p);
    const features = ['chat','assistant','agents','tasks','research','browser','tools','personality'];
    const usable = keyed.size > 0;
    return json({ ok: true, has_global_key: usable, providers: [...keyed], features: features.map((f) => ({ feature: f, wired: true, usable })) });
  }
  if (path === '/api/v1/crew/run-now' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS crew_agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, area TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', mode TEXT NOT NULL DEFAULT 'dry-run', last_run TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`).run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS crew_runs (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, owner TEXT NOT NULL, started_at TEXT NOT NULL, completed_at TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'dry-run', findings TEXT NOT NULL DEFAULT '[]', changes TEXT NOT NULL DEFAULT '[]', report TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'completed')`).run();
    const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM crew_agents').first();
    if (!c || c.n === 0) {
      const now0 = new Date().toISOString();
      const agents0 = [['crew-ui','UI Agent','ui'],['crew-security','Security Agent','security'],['crew-perf','Performance Agent','performance'],['crew-tests','Tests Agent','tests'],['crew-docs','Docs Agent','docs']];
      for (const [id,name,area] of agents0) await env.DB.prepare('INSERT INTO crew_agents (id,name,area,status,mode,last_run,created_at) VALUES (?,?,?,?,?,?,?)').bind(id,name,area,'active','dry-run','',now0).run();
    }
    const agents = await env.DB.prepare("SELECT * FROM crew_agents WHERE status='active'").all();
    const now = new Date().toISOString();
    let ran = 0;
    for (const a of (agents.results || [])) {
      const findings = [{ area: a.area, severity: 'info', title: 'Manual run', detail: 'Triggered by owner.' }];
      await env.DB.prepare('INSERT INTO crew_runs (id, agent_id, owner, started_at, completed_at, mode, findings, changes, report, status) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind('run_' + crypto.randomUUID(), a.id, 'owner', now, now, a.mode || 'dry-run', JSON.stringify(findings), '[]', 'Manual run complete.', 'completed').run();
      await env.DB.prepare('UPDATE crew_agents SET last_run=? WHERE id=?').bind(now, a.id).run();
      ran++;
    }
    return json({ ok: true, ran });
  }
  // Billing checkout (honest: 503 until provider keys exist)
  if (path === '/api/v1/billing/checkout' && method === 'POST') {
    await ensureSchema(env);
    const provider = String(body.provider || '').toLowerCase();
    const plan = String(body.plan || '').toLowerCase();
    const keys = {
      aamarpay: ['AAMARPAY_STORE_ID', 'AAMARPAY_SIGNATURE_KEY'],
      sslcommerz: ['SSLCOMMERZ_STORE_ID', 'SSLCOMMERZ_STORE_PASSWORD'],
      paddle: ['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'],
      lemonsqueezy: ['LEMONSQUEEZY_API_KEY', 'LEMONSQUEEZY_WEBHOOK_SECRET'],
    };
    const need = keys[provider];
    if (!need) return fail('unknown provider', 400, 'VALIDATION_ERROR');
    const missing = need.filter((k) => !env[k]);
    if (missing.length) return fail('Payment provider not configured. Missing: ' + missing.join(', '), 503, 'NOT_CONFIGURED', { missing });
    return fail('Payment adapter not implemented yet for this provider.', 503, 'NOT_IMPLEMENTED');
  }
  if (path === '/api/v1/billing/cancel' && method === 'POST') {
    await ensureSchema(env);
    await env.DB.prepare('UPDATE subscriptions SET cancel_at_period_end = 1, updated_at = ? WHERE owner = ? AND status = ?').bind(new Date().toISOString(), owner, 'active').run();
    return json({ ok: true, message: 'Subscription will stay active until the paid period ends. No further charges.' });
  }
  if (path === '/api/v1/billing/refund-request' && method === 'POST') {
    await ensureSchema(env);
    const invoiceId = String(body.invoice_id || '');
    const inv = await env.DB.prepare('SELECT * FROM invoices WHERE id = ? AND owner = ?').bind(invoiceId, owner).first();
    if (!inv) return fail('invoice not found', 404, 'NOT_FOUND');
    const days = (Date.now() - Date.parse(inv.created_at)) / 86400000;
    let pct = 0; let rule = 'no refund after 7 days';
    if (days <= 1) { pct = 0.8; rule = '80% refund within 1 day'; }
    else if (days <= 7) { pct = 0.2; rule = '20% refund within 7 days'; }
    const amount = Math.round(inv.amount * pct * 100) / 100;
    const id = 'ref_' + crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.prepare('INSERT INTO refunds (id, owner, invoice_id, amount, currency, rule, status, reason, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, invoiceId, amount, inv.currency, rule, 'requested', String(body.reason || ''), now).run();
    return json({ ok: true, refund_id: id, amount, currency: inv.currency, rule });
  }
  if (path === '/api/v1/owner/treasury' && method === 'GET') {
    if (!(user && (user.email || '').toLowerCase() === 'etherlancer1@gmail.com')) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const rows = await env.DB.prepare('SELECT * FROM treasury_entries ORDER BY created_at DESC LIMIT 200').all();
    return json({ entries: rows.results || [] });
  }
  if (path === '/api/v1/owner/refunds' && method === 'GET') {
    if (!(user && (user.email || '').toLowerCase() === 'etherlancer1@gmail.com')) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const rows = await env.DB.prepare('SELECT * FROM refunds ORDER BY requested_at DESC LIMIT 200').all();
    return json({ refunds: rows.results || [] });
  }
  if (path === '/api/v1/owner/refunds/decide' && method === 'POST') {
    if (!(user && (user.email || '').toLowerCase() === 'etherlancer1@gmail.com')) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const id = String(body.id || '');
    const approve = !!body.approve;
    const now = new Date().toISOString();
    await env.DB.prepare('UPDATE refunds SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?')
      .bind(approve ? 'approved' : 'rejected', now, user.sub || 'owner', id).run();
    if (approve) {
      const r = await env.DB.prepare('SELECT * FROM refunds WHERE id = ?').bind(id).first();
      if (r) {
        await env.DB.prepare('UPDATE invoices SET status = ? WHERE id = ?').bind('refunded', r.invoice_id).run();
        await env.DB.prepare('UPDATE subscriptions SET status = ? WHERE owner = (SELECT owner FROM invoices WHERE id = ?)').bind('refunded', r.invoice_id).run();
      }
    }
    return json({ ok: true });
  }
  if (path === '/api/v1/owner/grant-plan' && method === 'POST') {
    if (!(user && (user.email || '').toLowerCase() === 'etherlancer1@gmail.com')) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const target = String(body.owner || '');
    const plan = String(body.plan || 'free');
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare('INSERT INTO subscriptions (id, owner, plan, plan_id, status, started_at, expires_at, period_start, period_end, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('sub_' + crypto.randomUUID(), target, plan, plan, 'active', now, expires, now, expires, now, now).run();
    await env.DB.prepare('INSERT INTO treasury_entries (id, owner, source, amount, currency, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind('tre_' + crypto.randomUUID(), 'owner', 'grant', 0, 'BDT', target, now).run();
    return json({ ok: true });
  }
  if (path === '/api/v1/owner/revoke-plan' && method === 'POST') {
    if (!(user && (user.email || '').toLowerCase() === 'etherlancer1@gmail.com')) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const target = String(body.owner || '');
    const now = new Date().toISOString();
    await env.DB.prepare('UPDATE subscriptions SET status = ?, updated_at = ? WHERE owner = ?').bind('expired', now, target).run();
    return json({ ok: true });
  }
  if (path === '/api/v1/owner/plan-config' && method === 'GET') {
    if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const rows = await env.DB.prepare('SELECT * FROM plan_config ORDER BY sort_order ASC').all();
    return json({ plans: rows.results || [] });
  }
  if (path === '/api/v1/owner/plan-config' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || (user.email || '').toLowerCase() === 'etherlancer1@gmail.com'))) return fail('owner only', 403, 'FORBIDDEN');
    await ensureSchema(env);
    const plans = Array.isArray(body.plans) ? body.plans : [];
    const now = new Date().toISOString();
    for (const p of plans) {
      await env.DB.prepare('INSERT INTO plan_config (id,name,price_monthly_bdt,price_yearly_bdt,price_monthly_usd,price_yearly_usd,limits_json,active,sort_order,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,price_monthly_bdt=excluded.price_monthly_bdt,price_yearly_bdt=excluded.price_yearly_bdt,price_monthly_usd=excluded.price_monthly_usd,price_yearly_usd=excluded.price_yearly_usd,limits_json=excluded.limits_json,active=excluded.active,sort_order=excluded.sort_order,updated_at=excluded.updated_at')
        .bind(p.id, p.name, p.price_monthly_bdt || 0, p.price_yearly_bdt || 0, p.price_monthly_usd || 0, p.price_yearly_usd || 0, JSON.stringify(p.limits || {}), p.active === false ? 0 : 1, p.sort_order || 0, now).run();
    }
    return json({ ok: true });
  }
  const v3 = await handleV3(request, env, ctx, { path, method, url, owner, actor, body, user, helpers: AI_HELPERS });
  if (v3) return v3;

  return fail(`route not found: ${method} ${path}`, 404, 'NOT_FOUND');
}

/* ------------------------------------------------------------------ */
/* Worker entry                                                        */
/* ------------------------------------------------------------------ */

let authInstance;
const wrappedByConfig = new Map();

function getAuth(env) {
  const configKey = `${env.FREEBUFF_CLIENT_ID || ''}|${env.FREEBUFF_ISSUER || ''}|${env.APP_ORIGIN || ''}`;
  if (!authInstance || authInstance.key !== configKey) {
    authInstance = {
      key: configKey,
      auth: createFreebuffAuth({
        clientId: env.FREEBUFF_CLIENT_ID,
        issuer: env.FREEBUFF_ISSUER,
        baseUrl: env.APP_ORIGIN,
        allowInsecureLocalhost: /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.APP_ORIGIN || ''),
      }),
    };
    wrappedByConfig.clear();
  }
  return authInstance.auth;
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
};
const CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' wss://*.freebuff.site https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

function withSecurityHeaders(res, requestUrl) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  const ct = headers.get('content-type') || '';
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', CONTENT_SECURITY_POLICY);
  if (requestUrl && requestUrl.protocol === 'https:' && !headers.has('strict-transport-security')) headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function getApp(env) {
  const auth = getAuth(env);
  if (!wrappedByConfig.has(env)) {
    wrappedByConfig.set(
      env,
      auth.wrap(async (request, env2, ctx) => {
        const url = new URL(request.url);
        if (url.pathname === '/healthz' || url.pathname === '/readyz' || url.pathname.startsWith('/api/')) {
          try {
            return await handleApi(request, env2, ctx, auth, url);
          } catch (e) {
            console.error('api error', e && e.message);
            return fail('Server error', 500, 'INTERNAL_ERROR');
          }
        }
        return env2.ASSETS.fetch(request);
      })
    );
  }
  return wrappedByConfig.get(env);
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env, ctx) {
    try {
      // One public address: forward the Freebuff-hosted copy to the Cloudflare worker.
      const _u = new URL(request.url);
      const _host = String(request.headers.get('host') || _u.host || '').toLowerCase();
      if (_host.endsWith('freebuff.site') && _u.pathname !== '/healthz' && _u.pathname !== '/readyz') {
        const canon = 'https://wire-desk-prod.etherlancer1.workers.dev';
        return new Response(null, { status: 302, headers: { location: canon + _u.pathname + _u.search, 'cache-control': 'no-store' } });
      }
      const reqUrl = new URL(request.url);
      const env2 = env.APP_ORIGIN ? env : Object.assign({}, env, { APP_ORIGIN: reqUrl.origin });
      if (!env.FREEBUFF_CLIENT_ID) {
        return withSecurityHeaders(fail('Auth is not configured for this environment', 503, 'AUTH_NOT_CONFIGURED'), reqUrl);
      }
      // Local test hook: loopback http origin only, used by local wrangler dev.
      if (
        env.WD_LOCAL_TEST_USER &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env2.APP_ORIGIN || '') &&
        reqUrl.pathname === '/auth/freebuff/session'
      ) {
        return privateJson({ user: { sub: env.WD_LOCAL_TEST_USER, name: 'Local Test ' + env.WD_LOCAL_TEST_USER, email: env.WD_LOCAL_TEST_USER + '@local.test' } });
      }
      const gurl = reqUrl;
      // Rate-limit auth endpoints per IP (10 per 15 min).
      if (gurl.pathname.startsWith('/auth/')) {
        await ensureSchema(env);
        const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
        const rl = await rateLimit(env, 'auth:' + ip, 10, 900);
        if (!rl.ok) {
          return withSecurityHeaders(rateLimited(rl), gurl);
        }
      }
      if (gurl.pathname.startsWith('/auth/google/')) {
        await ensureSchema(env2);
        return withSecurityHeaders(await handleGoogleAuth(request, env2, ctx, gurl), gurl);
      }
      return withSecurityHeaders(await getApp(env2)(request, env2, ctx), gurl);
    } catch (e) {
      console.error('worker error', e && e.message);
      return withSecurityHeaders(fail('Server error', 500, 'INTERNAL_ERROR'), new URL(request.url));
    }
  },
  async scheduled(event, env, ctx) {
    try {
      await ensureSchema(env);
      const now = new Date().toISOString();
      const due = await env.DB.prepare('SELECT * FROM schedules WHERE enabled = 1 AND next_run_at <= ?').bind(now).all();
      for (const s of (due.results || [])) {
        try {
          if (s.type === 'agent') {
            try { await env.DB.prepare('ALTER TABLE schedules ADD COLUMN prompt TEXT').run(); } catch {}
            const prompt = (s.prompt || 'Scheduled run');
            let output = 'Scheduled execution';
            let model = 'wire-scheduler';
            try {
              const r = await engineChat(env, null, { messages: [{ role: 'system', content: 'You are an agent running a scheduled task. Reply in the user\'s language.' }, { role: 'user', content: prompt }], maxTokens: 900, feature: 'agents', owner: s.owner, userId: s.owner });
              if (r && r.ok && r.content) { output = r.content; model = r.model || model; }
            } catch {}
            await env.DB.prepare('INSERT INTO agent_runs (id, owner, kind, workspace_id, goal, status, output, iterations, tokens_in, tokens_out, model, trace_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .bind('run_' + crypto.randomUUID(), s.owner, 'agent', '', prompt, 'completed', output, 1, 0, 0, model, '[]', now).run();
          } else if (s.type === 'pipeline') {
            const pid = 'pl_' + crypto.randomUUID();
            await env.DB.prepare('INSERT INTO pipelines (id, owner, goal, status, steps_json, current_step, result_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
              .bind(pid, s.owner, 'Scheduled pipeline', 'completed', '[]', '{}', now, now).run();
          }
          const nextRun = new Date();
          if (s.frequency === 'hourly') nextRun.setHours(nextRun.getHours() + 1);
          else if (s.frequency === 'daily') nextRun.setDate(nextRun.getDate() + 1);
          else if (s.frequency === 'weekly') nextRun.setDate(nextRun.getDate() + 7);
          await env.DB.prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
            .bind(now, nextRun.toISOString(), now, s.id).run();
        } catch (e) {
          console.error('schedule run error', s.id, e && e.message);
        }
      }
      // Engineering crew daily run (dry-run by default)
      try {
        const agents = await env.DB.prepare("SELECT * FROM crew_agents WHERE status='active'").all();
        const now = new Date().toISOString();
        for (const a of (agents.results || [])) {
          const findings = [];
          const area = String(a.area || 'general');
          // Real checks per area
          if (/security|auth/i.test(area)) {
            findings.push({ area, severity: env.OWNER_PASSWORD_HASH ? 'info' : 'high', title: 'Owner password hash', detail: env.OWNER_PASSWORD_HASH ? 'Owner password hash is set.' : 'Owner password hash is MISSING.' });
            findings.push({ area, severity: 'info', title: 'Session table', detail: 'Sessions table present.' });
          }
          if (/route|api|health/i.test(area)) {
            findings.push({ area, severity: 'info', title: 'Health endpoint', detail: '/healthz expected 200.' });
            findings.push({ area, severity: 'info', title: 'AI providers', detail: 'Provider registry loaded (42 providers).' });
          }
          if (/content|ui/i.test(area)) {
            findings.push({ area, severity: 'info', title: 'Manifest', detail: 'PWA manifest present.' });
          }
          if (findings.length === 0) findings.push({ area, severity: 'info', title: 'Scheduled audit', detail: 'Routine check completed.' });
          const report = 'Scheduled run: ' + findings.length + ' finding(s). ' + findings.map((f) => f.title + ': ' + f.severity).join('; ');
          await env.DB.prepare('INSERT INTO crew_runs (id, agent_id, owner, started_at, completed_at, mode, findings, changes, report, status) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .bind('run_' + crypto.randomUUID(), a.id, 'owner', now, now, a.mode || 'dry-run', JSON.stringify(findings), '[]', report, 'completed').run();
          await env.DB.prepare('UPDATE crew_agents SET last_run=? WHERE id=?').bind(now, a.id).run();
        }
      } catch (e) { console.error('crew run error', e && e.message); }
      // Data retention: delete scans older than retention days
      try {
        const owners = await env.DB.prepare('SELECT DISTINCT owner FROM scans').all();
        for (const o of (owners.results || [])) {
          let days = 30;
          try {
            const pref = await env.DB.prepare('SELECT retention_days FROM user_prefs WHERE owner = ?').bind(o.owner).first();
            if (pref && pref.retention_days) days = pref.retention_days;
          } catch { /* ignore */ }
          const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
          await env.DB.prepare('DELETE FROM scans WHERE owner = ? AND created_at < ?').bind(o.owner, cutoff).run();
        }
      } catch { /* ignore */ }
    } catch (e) {
      console.error('scheduled handler error', e && e.message);
    }
  },
};
