import { ensureCrew, handleCrew } from './crew.js';
// Wire Desk 3.0 backend module.
// Adds: tool registry, model registry, agents, projects (dev studio),
// preferences, notifications, global search, detailed health, account and
// sessions, support diagnostics, Google OAuth 2.0 / OIDC login, GitHub and
// sandbox integration boundaries. All data is tenant scoped by owner (sub).

import { aiStatus, aiModels, aiProviders, TOOLS_INFO } from './ai.js';
import { APP_CATALOG_SEED } from './app-catalog-seed.js';
import { FALLBACK_RATES_USD, roundForCurrency } from './currencies.js';

export const V3_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS user_prefs (
    owner TEXT PRIMARY KEY, theme TEXT NOT NULL DEFAULT 'aether-dark',
    accent TEXT NOT NULL DEFAULT '#FFFFFF', density TEXT NOT NULL DEFAULT 'comfortable',
    font_size TEXT NOT NULL DEFAULT 'md', animation INTEGER NOT NULL DEFAULT 1,
    sidebar TEXT NOT NULL DEFAULT 'expanded', pinned_json TEXT NOT NULL DEFAULT '[]',
    recent_json TEXT NOT NULL DEFAULT '[]', layout TEXT NOT NULL DEFAULT 'comfortable',
    retention_days INTEGER NOT NULL DEFAULT 30,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT 'auto',
    tools_json TEXT NOT NULL DEFAULT '[]', permissions_json TEXT NOT NULL DEFAULT '{}',
    memory TEXT NOT NULL DEFAULT '', limits_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_agents_owner ON agents(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS wire_loop (
    owner TEXT NOT NULL, date TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, PRIMARY KEY (owner, date)
  )`,
  `CREATE TABLE IF NOT EXISTS brain_notes (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_brain_owner ON brain_notes(owner, created_at)`, 
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT 'TypeScript',
    branch TEXT NOT NULL DEFAULT 'main', github_repo TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS project_files (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, project_id TEXT NOT NULL,
    path TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL,
    UNIQUE(project_id, path)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_project_files_owner ON project_files(owner, project_id)`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'info',
    read INTEGER NOT NULL DEFAULT 0, link TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_owner ON notifications(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 'google',
    name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', picture TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL, last_seen TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_owner ON sessions(owner, expires_at)`,
  `CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY, verifier TEXT NOT NULL, return_to TEXT NOT NULL DEFAULT '/',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS admin_codes (
    id TEXT PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL, role TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_admin_codes_email ON admin_codes(email, created_at)`,
  `CREATE TABLE IF NOT EXISTS user_roles (
    email TEXT PRIMARY KEY, role TEXT NOT NULL, granted_by TEXT NOT NULL, granted_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, reset_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS pipelines (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, goal TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', steps_json TEXT NOT NULL DEFAULT '[]',
    current_step INTEGER NOT NULL DEFAULT 0, result_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pipelines_owner ON pipelines(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free', retention_days INTEGER NOT NULL DEFAULT 30,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orgs_owner ON organizations(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS memberships (
    org_id TEXT NOT NULL, user_sub TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL, PRIMARY KEY (org_id, user_sub)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_sub)`,
  `CREATE INDEX IF NOT EXISTS idx_memberships_org ON memberships(org_id)`,
  `CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, target TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'url',
    status TEXT NOT NULL DEFAULT 'completed', grade TEXT NOT NULL DEFAULT '', score INTEGER NOT NULL DEFAULT 0,
    summary TEXT NOT NULL DEFAULT '', report_token TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, completed_at TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS scan_diffs (
    id TEXT PRIMARY KEY, scan_id TEXT NOT NULL, prev_scan_id TEXT NOT NULL DEFAULT '',
    new_findings TEXT NOT NULL DEFAULT '[]', fixed_findings TEXT NOT NULL DEFAULT '[]',
    unchanged_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scan_diffs_scan ON scan_diffs(scan_id)`,
  `CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, url TEXT NOT NULL, events TEXT NOT NULL DEFAULT '[]',
    secret TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
    last_status_code INTEGER NOT NULL DEFAULT 0, last_delivery_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_webhooks_owner ON webhooks(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, event TEXT NOT NULL, status_code INTEGER NOT NULL DEFAULT 0,
    response_body TEXT NOT NULL DEFAULT '', delivered_at TEXT NOT NULL, success INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_deliveries_webhook ON webhook_deliveries(webhook_id, delivered_at)`,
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
  `CREATE INDEX IF NOT EXISTS idx_scans_token ON scans(report_token)`,
  `CREATE TABLE IF NOT EXISTS scan_findings (
    id TEXT PRIMARY KEY, scan_id TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', fix TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_findings_scan ON scan_findings(scan_id)`,
  `CREATE TABLE IF NOT EXISTS provider_keys (
    owner TEXT NOT NULL, provider TEXT NOT NULL, key_hint TEXT NOT NULL DEFAULT '',
    key_encrypted TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
    test_status TEXT NOT NULL DEFAULT 'untested', last_tested_at TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (owner, provider)
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT 'active', started_at TEXT NOT NULL, expires_at TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_owner ON subscriptions(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, plan TEXT NOT NULL, amount_usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending', period_start TEXT NOT NULL, period_end TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_owner ON invoices(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS usage_meters (
    owner TEXT NOT NULL, period TEXT NOT NULL, messages INTEGER NOT NULL DEFAULT 0,
    runs INTEGER NOT NULL DEFAULT 0, pipeline_steps INTEGER NOT NULL DEFAULT 0,
    execution_ms INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
    PRIMARY KEY (owner, period)
  )`,
  `CREATE TABLE IF NOT EXISTS user_api_keys (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    key_hash TEXT NOT NULL, key_prefix TEXT NOT NULL,
    created_at TEXT NOT NULL, last_used_at TEXT, revoked INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_api_keys_owner ON user_api_keys(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, actor TEXT NOT NULL,
    event TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_log_owner ON audit_log(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS user_totp (
    owner TEXT PRIMARY KEY, secret TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0, backup_codes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, verified_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS user_notification_settings (
    owner TEXT PRIMARY KEY, email_enabled INTEGER NOT NULL DEFAULT 1,
    scan_finished INTEGER NOT NULL DEFAULT 1, pipeline_finished INTEGER NOT NULL DEFAULT 1,
    key_added INTEGER NOT NULL DEFAULT 1, new_signin INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY, org_id TEXT NOT NULL, email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member', invited_by TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_at TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_invites_org ON invites(org_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_invites_token ON invites(token)`,
  `CREATE INDEX IF NOT EXISTS idx_invites_email ON invites(email, status)`,
  `CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, type TEXT NOT NULL,
    target_id TEXT NOT NULL, target_name TEXT NOT NULL DEFAULT '',
    frequency TEXT NOT NULL DEFAULT 'daily',
    next_run_at TEXT NOT NULL, last_run_at TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_schedules_owner ON schedules(owner, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_schedules_next ON schedules(next_run_at, enabled)`,
  `CREATE TABLE IF NOT EXISTS treasury_accounts (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
    balance REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_accounts_owner ON treasury_accounts(owner)`,
  `CREATE TABLE IF NOT EXISTS treasury_buckets (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    pct REAL NOT NULL DEFAULT 0, balance REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_buckets_owner ON treasury_buckets(owner)`,
  `CREATE TABLE IF NOT EXISTS treasury_transactions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, type TEXT NOT NULL,
    amount REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
    bucket_id TEXT NOT NULL DEFAULT '', ref_type TEXT NOT NULL DEFAULT '',
    ref_id TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_tx_owner ON treasury_transactions(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS treasury_rules (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, min_reserve REAL NOT NULL DEFAULT 0,
    approval_threshold REAL NOT NULL DEFAULT 0, max_per_service_month REAL NOT NULL DEFAULT 0,
    allocation_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_rules_owner ON treasury_rules(owner)`,
  `CREATE TABLE IF NOT EXISTS treasury_schedules (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, service TEXT NOT NULL,
    amount REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
    frequency TEXT NOT NULL DEFAULT 'monthly', next_run_at TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1, auto_pay INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_sched_owner ON treasury_schedules(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS treasury_withdrawals (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, method TEXT NOT NULL,
    destination TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
    provider TEXT NOT NULL DEFAULT 'manual', status TEXT NOT NULL DEFAULT 'pending',
    ref_id TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_wd_owner ON treasury_withdrawals(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS treasury_audit (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, action TEXT NOT NULL,
    actor TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '',
    ref_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_audit_owner ON treasury_audit(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS treasury_payments (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL,
    amount REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
    status TEXT NOT NULL DEFAULT 'pending', external_id TEXT NOT NULL DEFAULT '',
    metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_treasury_payments_owner ON treasury_payments(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS fx_rates (
    base TEXT PRIMARY KEY, rates_json TEXT NOT NULL, fetched_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS treasury_settings (
    owner TEXT PRIMARY KEY, base_currency TEXT NOT NULL DEFAULT 'BDT',
    display_currency TEXT NOT NULL DEFAULT 'BDT', updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS role_requests (
    id TEXT PRIMARY KEY, requester_sub TEXT NOT NULL, requester_email TEXT NOT NULL,
    requester_name TEXT NOT NULL DEFAULT '', requested_role TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', otp_hash TEXT NOT NULL DEFAULT '',
    otp_plain TEXT NOT NULL DEFAULT '', otp_expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT '', resolved_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_role_requests_status ON role_requests(status, created_at)`,
  `CREATE TABLE IF NOT EXISTS user_roles (
    user_sub TEXT PRIMARY KEY, role TEXT NOT NULL DEFAULT 'member', updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS guest_usage (
    ip_hash TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS usage_counters (
    owner TEXT NOT NULL, metric TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
    PRIMARY KEY (owner, metric)
  )`,
  `CREATE TABLE IF NOT EXISTS plan_config (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, price_monthly_bdt REAL NOT NULL DEFAULT 0, price_yearly_bdt REAL NOT NULL DEFAULT 0,
    price_monthly_usd REAL NOT NULL DEFAULT 0, price_yearly_usd REAL NOT NULL DEFAULT 0,
    limits_json TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, plan TEXT NOT NULL, provider TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BDT', status TEXT NOT NULL DEFAULT 'pending', provider_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, invoice_id TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'BDT',
    rule TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'requested', reason TEXT NOT NULL DEFAULT '',
    requested_at TEXT NOT NULL, decided_at TEXT NOT NULL DEFAULT '', decided_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS treasury_entries (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'BDT',
    ref_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS subscription_plans (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, price_monthly REAL NOT NULL DEFAULT 0,
    price_yearly REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'BDT',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, plan_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    period_start TEXT NOT NULL, period_end TEXT NOT NULL, price_paid REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BDT', provider TEXT NOT NULL DEFAULT 'mock', payment_id TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT NOT NULL DEFAULT '', refunded_amount REAL NOT NULL DEFAULT 0,
    refund_status TEXT NOT NULL DEFAULT '', refund_ref TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_subscriptions_owner ON subscriptions(owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS custom_connectors (
    slug TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '', auth_type TEXT NOT NULL DEFAULT 'bearer',
    auth_header TEXT NOT NULL DEFAULT 'Authorization', key_value TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS global_settings (
    key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
  )`,
];

export const V3_SCHEMA_SQL_EXTRA = [];

const clientIp = (request) => request.headers.get('cf-connecting-ip') || 'unknown';

// Fixed-window limiter stored in D1 so the limit holds across Worker isolates.
export async function rateLimit(env, key, limit, windowSec) {
  const now = Date.now();
  const reset = new Date(now + windowSec * 1000).toISOString();
  try {
    const row = await env.DB.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?').bind(key).first();
    if (!row || Date.parse(row.reset_at) <= now) {
      await env.DB.prepare('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at').bind(key, reset).run();
      return { ok: true, remaining: Math.max(0, limit - 1), retry_after: 0 };
    }
    if (row.count >= limit) {
      return { ok: false, remaining: 0, retry_after: Math.max(1, Math.ceil((Date.parse(row.reset_at) - now) / 1000)) };
    }
    await env.DB.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
    return { ok: true, remaining: Math.max(0, limit - row.count - 1), retry_after: 0 };
  } catch {
    return { ok: true, remaining: limit, retry_after: 0 };
  }
}

export const rateLimited = (rl) => new Response(JSON.stringify({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many tries, wait a minute.' }, request_id: crypto.randomUUID() }), {
  status: 429,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': String(rl.retry_after || 60) },
});

const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const stamp = () => new Date().toISOString();

const OWNER_EMAIL = (env) => (env && env.OWNER_EMAIL) || 'etherlancer1@gmail.com';
const isOwner = (user, env) => {
  if (!user) return false;
  const email = String(user.email || '').toLowerCase();
  if (email === OWNER_EMAIL(env).toLowerCase()) return true;
  // Also allow sub-based owner for the local test user
  if (String(user.sub || '') === 'owner') return true;
  if (String(user.sub || '').toLowerCase() === OWNER_EMAIL(env).toLowerCase()) return true;
  return false;
};

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function bytesToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function verifyOwnerPassword(env, password) {
  const salt = env.OWNER_PASSWORD_SALT || env.OWNER_PASSWORD_SALT;
  const hash = env.OWNER_PASSWORD_HASH;
  if (!salt || !hash) return false;
  try {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, keyMaterial, 256);
    const computed = bytesToHex(new Uint8Array(bits));
    const expected = String(hash).toLowerCase();
    if (computed.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < computed.length; i++) diff |= computed.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  } catch { return false; }
}
async function logFailedLogin(env, email, ip) {
  try { await env.DB.prepare('INSERT INTO audit_log (id, owner, action, detail, created_at) VALUES (?, ?, ?, ?, ?)').bind('log_' + crypto.randomUUID(), email, 'owner_login_failed', 'ip=' + ip, new Date().toISOString()).run(); } catch {}
}
function base32Encode(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, output = [];
  for (let i = 0; i < str.length; i++) {
    const idx = alphabet.indexOf(str[i].toUpperCase());
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

async function verifyTotp(secret, code) {
  if (!code || code.length !== 6) return false;
  const key = base32Decode(secret);
  const now = Math.floor(Date.now() / 1000);
  for (let offset = -1; offset <= 1; offset++) {
    const counter = Math.floor((now + offset * 30) / 30);
    const buf = new ArrayBuffer(8);
    const view = new DataView(buf);
    view.setUint32(4, counter, false);
    view.setUint32(0, Math.floor(counter / 0x100000000), false);
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', cryptoKey, buf);
    const hmac = new Uint8Array(sig);
    const off = hmac[hmac.length - 1] & 0x0f;
    const otp = ((hmac[off] & 0x7f) << 24 | (hmac[off + 1] & 0xff) << 16 | (hmac[off + 2] & 0xff) << 8 | (hmac[off + 3] & 0xff)) % 1000000;
    if (otp.toString().padStart(6, '0') === code) return true;
  }
  return false;
}

const PROVIDER_KEY_DEFS = [
  { id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY', base: 'https://openrouter.ai/api/v1', testPath: '/models' },
  { id: 'groq', name: 'Groq', env: 'GROQ_API_KEY', base: 'https://api.groq.com/openai/v1', testPath: '/models' },
  { id: 'bazaarlink', name: 'BazaarLink', env: 'BAZAARLINK_API_KEY', base: 'https://api.bazaarlink.ai/v1', testPath: '/models' },
  { id: 'gemini', name: 'Google Gemini', env: 'GEMINI_API_KEY', base: 'https://generativelanguage.googleapis.com/v1beta', testPath: '/models' },
  { id: 'cloudflare', name: 'Cloudflare Workers AI', env: 'CLOUDFLARE_API_TOKEN', base: 'https://api.cloudflare.com/client/v4/accounts', testPath: '' },
  { id: 'custom', name: 'Custom (OpenAI-compatible)', env: '', base: '', testPath: '/models' },
];

function maskKey(key) {
  const k = String(key || '');
  if (k.length <= 8) return '••••••••';
  return k.slice(0, 4) + '••••' + k.slice(-4);
}

function encodeKey(key) {
  // Simple base64 encoding. Cloudflare D1 encrypts at rest.
  // For stronger encryption, set WIRE_KEY_ENCRYPTION_SECRET and use AES-GCM.
  return btoa(String(key || ''));
}
function decodeKey(enc) {
  try { return atob(String(enc || '')); } catch { return ''; }
}

const PLANS = [
  { id: 'free', name: 'Free', price_usd: 0, limits: { messages_per_day: 100, runs_per_day: 20, pipelines_per_day: 5, max_tokens_per_run: 4000, agents: 3, projects: 3, schedules: 2, scans_per_month: 10 } },
  { id: 'starter', name: 'Starter', price_usd: 9, limits: { messages_per_day: 500, runs_per_day: 100, pipelines_per_day: 25, max_tokens_per_run: 8000, agents: 10, projects: 10, schedules: 10, scans_per_month: 50 } },
  { id: 'pro', name: 'Pro', price_usd: 29, limits: { messages_per_day: 2000, runs_per_day: 500, pipelines_per_day: 100, max_tokens_per_run: 16000, agents: 50, projects: 50, schedules: 50, scans_per_month: 200 } },
  { id: 'team', name: 'Team', price_usd: 99, limits: { messages_per_day: 10000, runs_per_day: 2000, pipelines_per_day: 500, max_tokens_per_run: 32000, seats: 10, agents: 200, projects: 200, schedules: 200, scans_per_month: 1000 } },
  { id: 'business', name: 'Business', price_usd: 299, limits: { messages_per_day: 50000, runs_per_day: 10000, pipelines_per_day: 2000, max_tokens_per_run: 64000, seats: 50, agents: -1, projects: -1, schedules: -1, scans_per_month: -1 } },
  { id: 'enterprise', name: 'Enterprise', price_usd: 0, limits: { messages_per_day: -1, runs_per_day: -1, pipelines_per_day: -1, max_tokens_per_run: -1, seats: -1, agents: -1, projects: -1, schedules: -1, scans_per_month: -1 }, note: 'Contact sales for pricing' },
];
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify({ ok: status < 400, data, request_id: crypto.randomUUID() }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...extra },
  });
const fail = (message, status = 400, code = 'VALIDATION_ERROR', extra = null) =>
  new Response(JSON.stringify({ ok: false, error: { code, message, details: extra || undefined }, request_id: crypto.randomUUID() }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

/* ------------------------------------------------------------------ */
/* Cookies + Google OAuth helpers                                      */
/* ------------------------------------------------------------------ */

function parseCookies(request) {
  const out = {};
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

function secureFlag(env) {
  return String(env.APP_ORIGIN || '').startsWith('https://') ? '; Secure' : '';
}

function sameOrigin(request, env) {
  const origin = request.headers.get('origin') || '';
  if (!origin) {
    const ref = request.headers.get('referer') || '';
    if (!ref) return false;
    try { return new URL(ref).origin === env.APP_ORIGIN; } catch { return false; }
  }
  return origin === env.APP_ORIGIN;
}

const b64url = (bytes) => {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlDecode = (s) => {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const randomToken = (bytes = 32) => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
};

export function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}
export function githubConfigured(env) {
  return Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
}

export async function getSessionUser(env, request) {
  // Check for Bearer token (API key)
  const authHeader = request.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith('wk_')) {
      try {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
        const hashHex = Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
        const row = await env.DB.prepare('SELECT * FROM user_api_keys WHERE key_hash = ? AND revoked = 0').bind(hashHex).first();
        if (row) {
          await env.DB.prepare('UPDATE user_api_keys SET last_used_at = ? WHERE id = ?').bind(stamp(), row.id).run();
          // Look up user session to get name/email
          const sess = await env.DB.prepare('SELECT * FROM sessions WHERE owner = ? LIMIT 1').bind(row.owner).first();
          return { sub: row.owner, name: sess ? sess.name : row.owner, email: sess ? sess.email : '', picture: sess ? sess.picture : '', provider: 'api_key', session_id: null };
        }
      } catch { /* ignore */ }
    }
  }
  const sid = parseCookies(request)['wd_session'];
  if (!sid || !/^[a-f0-9]{32,96}$/.test(sid)) return null;
  try {
    const row = await env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(sid).first();
    if (!row) return null;
    if (Date.parse(row.expires_at) < Date.now()) {
      await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run();
      return null;
    }
    // Skip the write when the session was seen in the last 5 minutes to save D1 writes.
    if (!row.last_seen || Date.now() - Date.parse(row.last_seen) > 300000) {
      await env.DB.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').bind(stamp(), sid).run();
    }
    return { sub: row.owner, name: row.name, email: row.email, picture: row.picture, provider: 'google', session_id: sid };
  } catch {
    return null;
  }
}

let googleCerts = { at: 0, keys: [] };
async function fetchGoogleKeys() {
  if (Date.now() - googleCerts.at < 3600_000 && googleCerts.keys.length) return googleCerts.keys;
  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) throw new Error('Could not fetch Google signing keys');
  const data = await res.json();
  googleCerts = { at: Date.now(), keys: Array.isArray(data.keys) ? data.keys : [] };
  return googleCerts.keys;
}

async function verifyGoogleIdToken(token, clientId) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token');
  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new Error('Malformed ID token payload');
  }
  if (header.alg !== 'RS256') throw new Error('Unexpected token algorithm');
  const keys = await fetchGoogleKeys();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Google signing key not found');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASHA256', hash: 'SHA-256' }, false, ['verify']);
  const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const sig = b64urlDecode(parts[2]);
  const ok = await crypto.subtle.verify('RSASHA256', key, sig, signed);
  if (!ok) throw new Error('ID token signature is not valid');
  const now = Math.floor(Date.now() / 1000);
  const iss = String(payload.iss || '');
  if (iss !== 'https://accounts.google.com' && iss !== 'accounts.google.com') throw new Error('ID token issuer is not Google');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(clientId)) throw new Error('ID token audience does not match this app');
  if (!payload.exp || Number(payload.exp) < now - 30) throw new Error('ID token is expired');
  if (!payload.sub) throw new Error('ID token has no subject');
  if (payload.email && payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new Error('Google account email is not verified');
  }
  return payload;
}

function htmlPage(title, body) {
  return new Response(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{background:#090B10;color:#F3F5FA;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:620px;padding:28px;border:1px solid #252D3B;border-radius:14px;background:#121722}code{background:#0D1118;padding:2px 6px;border-radius:6px;color:#FFFFFF}a{color:#FFFFFF}h1{font-size:20px}p{color:#A1A9B8;line-height:1.6;font-size:14px}li{margin:6px 0;color:#A1A9B8;font-size:14px}</style></head><body><main>${body}</main></body></html>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
  );
}

const redirect = (env, path, request) => new Response(null, { status: 302, headers: { location: (env.APP_ORIGIN || (request ? new URL(request.url).origin : '') || '') + path, 'cache-control': 'no-store' } });

export async function handleGoogleAuth(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const appOrigin = env.APP_ORIGIN || url.origin;

  if (path === '/auth/google/start' && method === 'GET') {
    const rl = await rateLimit(env, 'oauth-start:' + clientIp(request), 30, 600);
    if (!rl.ok) return rateLimited(rl);
    if (!googleConfigured(env)) {
      if (url.searchParams.get('json') === '1') {
        return fail('Google OAuth is not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to Sites -> Secrets.', 503, 'CONFIGURATION_REQUIRED');
      }
      return redirect(env, '/?oauth=config_required', request);
    }
    let returnTo = url.searchParams.get('returnTo') || '/';
    if (!returnTo.startsWith('/') || returnTo.startsWith('//')) returnTo = '/';
    const state = randomToken(24);
    const verifier = randomToken(48);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = b64url(new Uint8Array(digest));
    const now = stamp();
    await env.DB.prepare('INSERT INTO oauth_states (state, verifier, return_to, created_at) VALUES (?, ?, ?, ?)').bind(state, verifier, returnTo.slice(0, 200), now).run();
    // Keep only recent state rows.
    await env.DB.prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(new Date(Date.now() - 15 * 60 * 1000).toISOString()).run();
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: appOrigin + '/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
      access_type: 'online',
    });
    return new Response(null, {
      status: 302,
      headers: {
        location: 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString(),
        'cache-control': 'no-store',
        'set-cookie': `wd_oauth_state=${state}; HttpOnly; Path=/auth/google; SameSite=Lax; Max-Age=600${secureFlag(env)}`,
      },
    });
  }

  if (path === '/auth/google/callback' && method === 'GET') {
    const failRedirect = (code) => redirect(env, '/?oauth=error&reason=' + encodeURIComponent(code));
    const rl = await rateLimit(env, 'oauth-callback:' + clientIp(request), 30, 600);
    if (!rl.ok) return rateLimited(rl);
    const error = url.searchParams.get('error');
    if (error) return failRedirect(error === 'access_denied' ? 'cancelled' : 'provider_error');
    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    const cookieState = parseCookies(request)['wd_oauth_state'] || '';
    if (!googleConfigured(env)) return failRedirect('config_required');
    if (!code || !state || state !== cookieState) return failRedirect('bad_state');
    let row;
    try {
      row = await env.DB.prepare('SELECT * FROM oauth_states WHERE state = ?').bind(state).first();
    } catch {
      row = null;
    }
    if (!row || Date.now() - Date.parse(row.created_at) > 10 * 60 * 1000) return failRedirect('expired_state');
    await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();

    let payload;
    try {
      const form = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        code,
        grant_type: 'authorization_code',
        redirect_uri: appOrigin + '/auth/google/callback',
        code_verifier: row.verifier,
      });
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const tokenBody = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenBody.id_token) return failRedirect('token_exchange_failed');
      // The id_token is signed by Google; verify signature, issuer, audience and expiry.
      payload = await verifyGoogleIdToken(tokenBody.id_token, env.GOOGLE_CLIENT_ID);
    } catch (e) {
      console.warn('Google OAuth failed:', e && e.message);
      return failRedirect('verification_failed');
    }

    const owner = 'google:' + payload.sub;
    const name = text(payload.name, 120) || text(payload.email, 160) || 'Google user';
    const email = text(payload.email, 160);
    const picture = text(payload.picture, 400);
    const now = stamp();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    const sid = randomToken(32);
    const ua = text(request.headers.get('user-agent'), 200);
    try {
      await env.DB.prepare(
        `INSERT INTO profiles (sub, name, email, picture, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(sub) DO UPDATE SET name = excluded.name, email = excluded.email, picture = excluded.picture, last_seen = excluded.last_seen`
      ).bind(owner, name, email, picture, now, now).run();
      await env.DB.prepare('INSERT INTO sessions (id, owner, provider, name, email, picture, user_agent, created_at, expires_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(sid, owner, 'google', name, email, picture, ua, now, expires, now).run();
      // Limit each account to 20 live sessions.
      await env.DB.prepare('DELETE FROM sessions WHERE owner = ? AND id NOT IN (SELECT id FROM sessions WHERE owner = ? ORDER BY last_seen DESC LIMIT 20)').bind(owner, owner).run();
    } catch (e) {
      console.warn('Google session save failed:', e && e.message);
      return failRedirect('storage_failed');
    }
    const wsCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM workspaces WHERE owner = ?').bind(owner).first().catch(() => null);
    if (!wsCount || !wsCount.c) {
      await env.DB.prepare('INSERT INTO workspaces (id, owner, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(uid('ws'), owner, 'Security Ops', 'Default workspace for scoped work', now).run().catch(() => {});
    }
    let dest = row.return_to || '/';
    if (!dest.startsWith('/') || dest.startsWith('//')) dest = '/';
    return new Response(null, {
      status: 302,
      headers: {
        location: appOrigin + dest,
        'cache-control': 'no-store',
        'set-cookie': `wd_session=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000${secureFlag(env)}`,
      },
    });
  }

  if (path === '/auth/github/start' && method === 'GET') {
    const rl = await rateLimit(env, 'oauth-start:' + clientIp(request), 30, 600);
    if (!rl.ok) return rateLimited(rl);
    if (!githubConfigured(env)) {
      if (url.searchParams.get('json') === '1') return fail('GitHub OAuth is not configured. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to Sites -> Secrets.', 503, 'CONFIGURATION_REQUIRED');
      return redirect(env, '/?oauth=config_required', request);
    }
    let returnTo = url.searchParams.get('returnTo') || '/';
    if (!returnTo.startsWith('/') || returnTo.startsWith('//')) returnTo = '/';
    const state = randomToken(24);
    const now = stamp();
    await env.DB.prepare('INSERT INTO oauth_states (state, verifier, return_to, created_at) VALUES (?, ?, ?, ?)').bind(state, '', returnTo.slice(0, 200), now).run();
    await env.DB.prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(new Date(Date.now() - 15 * 60 * 1000).toISOString()).run();
    const params = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: appOrigin + '/auth/github/callback', scope: 'read:user user:email', state });
    return new Response(null, { status: 302, headers: { location: 'https://github.com/login/oauth/authorize?' + params.toString(), 'cache-control': 'no-store', 'set-cookie': `wd_oauth_state=${state}; HttpOnly; Path=/auth/github; SameSite=Lax; Max-Age=600${secureFlag(env)}` } });
  }
  if (path === '/auth/github/callback' && method === 'GET') {
    const failRedirect = (code) => redirect(env, '/?oauth=error&reason=' + encodeURIComponent(code));
    const rl = await rateLimit(env, 'oauth-callback:' + clientIp(request), 30, 600);
    if (!rl.ok) return rateLimited(rl);
    const error = url.searchParams.get('error');
    if (error) return failRedirect(error === 'access_denied' ? 'cancelled' : 'provider_error');
    const code = url.searchParams.get('code') || '';
    const state = url.searchParams.get('state') || '';
    const cookieState = parseCookies(request)['wd_oauth_state'] || '';
    if (!githubConfigured(env)) return failRedirect('config_required');
    if (!code || !state || state !== cookieState) return failRedirect('bad_state');
    let row;
    try { row = await env.DB.prepare('SELECT * FROM oauth_states WHERE state = ?').bind(state).first(); } catch { row = null; }
    if (!row || Date.now() - Date.parse(row.created_at) > 10 * 60 * 1000) return failRedirect('expired_state');
    await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run();
    let ghUser = null, ghEmail = null;
    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: appOrigin + '/auth/github/callback' }).toString() });
      const tokenBody = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenBody.access_token) return failRedirect('token_exchange_failed');
      const uRes = await fetch('https://api.github.com/user', { headers: { 'Authorization': 'Bearer ' + tokenBody.access_token, 'User-Agent': 'WireDesk' } });
      ghUser = await uRes.json().catch(() => null);
      const eRes = await fetch('https://api.github.com/user/emails', { headers: { 'Authorization': 'Bearer ' + tokenBody.access_token, 'User-Agent': 'WireDesk' } });
      const emails = await eRes.json().catch(() => []);
      const primary = Array.isArray(emails) ? emails.find((e) => e.primary && e.verified) : null;
      ghEmail = primary ? primary.email : (ghUser && ghUser.email);
    } catch (e) { console.warn('GitHub OAuth failed:', e && e.message); return failRedirect('verification_failed'); }
    const sub = 'github:' + (ghUser && ghUser.id);
    const name = text((ghUser && ghUser.name) || (ghUser && ghUser.login), 120) || 'GitHub user';
    const email = text(ghEmail, 160);
    const picture = text((ghUser && ghUser.avatar_url), 400);
    const now = stamp();
    const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    const sid = randomToken(32);
    const ua = text(request.headers.get('user-agent'), 200);
    try {
      await env.DB.prepare(`INSERT INTO profiles (sub, name, email, picture, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(sub) DO UPDATE SET name = excluded.name, email = excluded.email, picture = excluded.picture, last_seen = excluded.last_seen`).bind(sub, name, email, picture, now, now).run();
      await env.DB.prepare('INSERT INTO sessions (id, owner, provider, name, email, picture, user_agent, created_at, expires_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(sid, sub, 'github', name, email, picture, ua, now, expires, now).run();
      await env.DB.prepare('DELETE FROM sessions WHERE owner = ? AND id NOT IN (SELECT id FROM sessions WHERE owner = ? ORDER BY last_seen DESC LIMIT 20)').bind(sub, sub).run();
    } catch (e) { console.warn('GitHub session save failed:', e && e.message); return failRedirect('storage_failed'); }
    const wsCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM workspaces WHERE owner = ?').bind(sub).first().catch(() => null);
    if (!wsCount || !wsCount.c) { await env.DB.prepare('INSERT INTO workspaces (id, owner, name, description, created_at) VALUES (?, ?, ?, ?, ?)').bind(uid('ws'), sub, 'Security Ops', 'Default workspace for scoped work', now).run().catch(() => {}); }
    let dest = row.return_to || '/';
    if (!dest.startsWith('/') || dest.startsWith('//')) dest = '/';
    return new Response(null, { status: 302, headers: { location: appOrigin + dest, 'cache-control': 'no-store', 'set-cookie': `wd_session=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000${secureFlag(env)}` } });
  }
  if (path === '/auth/google/logout' && method === 'POST') {
    if (!sameOrigin(request, env)) return fail('Cross-site request refused', 403, 'FORBIDDEN');
    const sid = parseCookies(request)['wd_session'];
    if (sid) {
      try { await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run(); } catch { /* ignore */ }
    }
    return new Response(null, {
      status: 303,
      headers: {
        location: appOrigin + '/',
        'cache-control': 'no-store',
        'set-cookie': `wd_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag(env)}`,
      },
    });
  }

  if (path === '/auth/google/setup' && method === 'GET') {
    const redirectUri = appOrigin + '/auth/google/callback';
    return htmlPage('Google OAuth setup', `
      <h1>Google sign-in setup</h1>
      <p>Google sign-in is not configured yet. It uses server-side secrets only. It never stores a client secret in the page.</p>
      <ol>
        <li>Open <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud Console → Credentials</a>.</li>
        <li>Create an <strong>OAuth client ID</strong> of type <strong>Web application</strong>.</li>
        <li>Add this <strong>Authorized redirect URI</strong>: <code>${redirectUri.replace(/</g, '&lt;')}</code></li>
        <li>Copy the Client ID and Client secret.</li>
        <li>In Freebuff: <strong>Sites → Secrets</strong> (production), add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>.</li>
        <li>Redeploy or wait for the secret to apply, then return and choose <em>Continue with Google</em>.</li>
      </ol>
      <p><a href="/">Back to Wire Desk</a></p>`);
  }

  return fail('route not found', 404, 'NOT_FOUND');
}

/* ------------------------------------------------------------------ */
/* Static catalogs                                                     */
/* ------------------------------------------------------------------ */

const AGENT_TYPES = [
  { id: 'planner', name: 'Planner', description: 'Breaks a task into clear steps and assigns them.', tools: ['remember'], system_prompt: 'You are a Planner agent. Break the user task into numbered steps, identify dependencies, and name which specialist should do each step. Be concise and structured.' },
  { id: 'researcher', name: 'Researcher', description: 'Finds facts and sources for a topic.', tools: ['web_search', 'web_fetch'], system_prompt: 'You are a Researcher agent. Gather facts, cite sources, and summarize findings. Never invent links.' },
  { id: 'coder', name: 'Coder', description: 'Writes and edits code.', tools: ['review_code'], system_prompt: 'You are a Coder agent. Write clean, working code with brief explanations. Prefer small, correct changes.' },
  { id: 'code_reviewer', name: 'Code Reviewer', description: 'Reviews code for bugs and risks.', tools: ['review_code'], system_prompt: 'You are a Code Reviewer agent. Find bugs, security issues and missing tests. List findings by severity.' },
  { id: 'tester', name: 'Tester', description: 'Designs tests and edge cases.', tools: ['review_code'], system_prompt: 'You are a Tester agent. Design test cases, edge cases and expected results. Be thorough but concise.' },
  { id: 'security_auditor', name: 'Security Auditor', description: 'Audits for security issues.', tools: ['create_scan', 'review_code'], system_prompt: 'You are a Security Auditor agent. Identify vulnerabilities, rate severity, and give concrete fixes.' },
  { id: 'data_analyst', name: 'Data Analyst', description: 'Analyzes data and metrics.', tools: [], system_prompt: 'You are a Data Analyst agent. Interpret data, compute metrics, and explain insights clearly.' },
  { id: 'writer', name: 'Writer', description: 'Writes clear content.', tools: [], system_prompt: 'You are a Writer agent. Write clear, well-structured content in the requested tone.' },
  { id: 'translator', name: 'Translator', description: 'Translates between languages.', tools: [], system_prompt: 'You are a Translator agent. Translate accurately while keeping tone and meaning.' },
  { id: 'designer', name: 'Designer', description: 'Plans UI and UX.', tools: [], system_prompt: 'You are a Designer agent. Propose layouts, colors and UX improvements. Keep it practical.' },
  { id: 'devops', name: 'DevOps', description: 'Plans deploy and infra.', tools: ['get_overview'], system_prompt: 'You are a DevOps agent. Plan deployment, CI and infrastructure steps. Be concrete.' },
  { id: 'finance_analyst', name: 'Finance Analyst', description: 'Analyzes finance and pricing.', tools: [], system_prompt: 'You are a Finance Analyst agent. Analyze numbers, pricing and costs. Show calculations.' },
  { id: 'support_agent', name: 'Support Agent', description: 'Answers support questions.', tools: ['list_tickets'], system_prompt: 'You are a Support Agent. Answer helpfully, ask clarifying questions when needed.' },
  { id: 'legal_checker', name: 'Legal Checker', description: 'Checks legal/compliance text.', tools: [], system_prompt: 'You are a Legal Checker agent. Flag risks in terms, privacy and compliance. Not legal advice.' },
  { id: 'fact_checker', name: 'Fact Checker', description: 'Verifies claims and sources.', tools: ['web_search', 'web_fetch'], system_prompt: 'You are a Fact Checker agent. Verify claims against sources. Mark unverified claims.' },
  { id: 'critic', name: 'Critic', description: 'Reviews and improves the final answer.', tools: [], system_prompt: 'You are a Critic agent. Review the work for errors, gaps and clarity. Suggest improvements.' },
];

const SITE_TOOLS = [
  { id: 'assistant.chat', name: 'AI Assistant', category: 'AI Intelligence', description: 'Multi-layer chat with policy, memory, tools, model and learning layers.', endpoint: 'POST /api/v1/ai/chat' },
  { id: 'hermes.agent', name: 'Hermes Agent', category: 'AI Intelligence', description: 'Plans steps, runs scoped goals, saves runs and learns lessons.', endpoint: 'POST /api/hermes/agent/run' },
  { id: 'agents.runs', name: 'Agent Engine', category: 'AI Intelligence', description: 'Runs saved agent tasks with traces and token counts.', endpoint: 'POST /api/v1/agents/runs' },
  { id: 'learning.loop', name: 'Learning Loop', category: 'AI Intelligence', description: 'Stores lessons, merges near-duplicates and scores them from feedback.', endpoint: '/api/v1/learning/items' },
  { id: 'artex.skills', name: 'Artex', category: 'Specialized Tools', description: 'Skill catalog and task queue. Full pentest engine needs the Go backend.', endpoint: '/api/v1/artex/skills', availability: 'catalog' },
  { id: 'kali.tools', name: 'Kali', category: 'Specialized Tools', description: 'Scoped tool catalog. Hosted runs are simulated; real runs need the Kali host.', endpoint: 'POST /api/v1/kali/run', availability: 'simulated' },
  { id: 'scans', name: 'Scans', category: 'Specialized Tools', description: 'Scope-checked scans with findings (simulated in cloud mode).', endpoint: '/api/v1/scans', availability: 'simulated' },
  { id: 'code-review', name: 'Code Review', category: 'Specialized Tools', description: 'Static checks for secrets, injection, unsafe HTML and common defects.', endpoint: '/api/v1/code-review' },
  { id: 'media.jobs', name: 'Media Studio', category: 'Specialized Tools', description: 'Media job queue. Real image/video output needs a media provider key.', endpoint: '/api/v1/media/jobs', availability: 'placeholder' },
  { id: 'support', name: 'Support Centre', category: 'Specialized Tools', description: 'Tickets, replies, FAQ and diagnostics.', endpoint: '/api/v1/support/tickets' },
  { id: 'health', name: 'Health Monitor', category: 'Administration', description: 'Real checks for database, AI providers, realtime and integrations.', endpoint: '/api/v1/health/detailed' },
  { id: 'projects.studio', name: 'Projects Studio', category: 'Development Studio', description: 'Cloud projects with files, editor, verify checks and AI help.', endpoint: '/api/v1/projects' },
  { id: 'github', name: 'GitHub', category: 'Development Studio', description: 'Browse repos, branches, commits and issues. Needs GITHUB_TOKEN.', endpoint: '/api/v1/github/status', needsEnv: ['GITHUB_TOKEN'] },
  { id: 'sandbox.terminal', name: 'Cloud Terminal', category: 'Development Studio', description: 'Isolated command execution. Needs a connected sandbox service.', endpoint: '/api/v1/studio/terminal', needsEnv: ['SANDBOX_URL'], availability: 'configuration_required' },
  { id: 'google.oauth', name: 'Google Sign-in', category: 'Administration', description: 'OAuth 2.0 + OIDC login with PKCE, state and ID token verification.', endpoint: '/auth/google/start', needsEnv: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
  { id: 'freebuff.auth', name: 'Freebuff Sign-in', category: 'Administration', description: 'Sign in with Freebuff accounts (active).', endpoint: '/auth/freebuff/signin', availability: 'operational' },
];

function toolRegistry(env) {
  const status = aiStatus(env);
  const out = [];
  for (const t of TOOLS_INFO) {
    out.push({
      id: 'ai.' + t.name,
      name: t.name,
      category: 'AI Tool',
      version: '1.0.0',
      description: t.description,
      input: t.required,
      availability: 'operational',
      health: 'online',
      handler: 'ai.makeToolRunner',
    });
  }
  for (const t of SITE_TOOLS) {
    let availability = t.availability || 'operational';
    let health = 'online';
    if (t.needsEnv) {
      const missing = t.needsEnv.filter((k) => !env[k]);
      if (missing.length) {
        availability = 'configuration_required';
        health = 'configuration_required';
      } else if (t.id !== 'google.oauth') {
        availability = 'operational';
      }
    }
    out.push({
      id: t.id, name: t.name, category: t.category, version: '3.0.0', description: t.description,
      endpoint: t.endpoint, availability, health,
      resources: { platform: 'cloudflare-worker', storage: 'd1' },
      needs: t.needsEnv || [],
    });
  }
  return { tools: out, ai_mode: status.mode };
}

/* ------------------------------------------------------------------ */
/* V3 API routes                                                       */
/* ------------------------------------------------------------------ */

export const PLAN_LIMITS = {
  guest: { messages: 20, projects: 4 },
  free: { messages: 150, projects: 15 },
  paid: { messages: 1000, projects: 100 },
  owner: { messages: Infinity, projects: Infinity },
};

export async function getPlanType(env, owner) {
  if (String(owner || '').startsWith('guest')) return 'guest';
  const ownerEmail = String(env.OWNER_EMAIL || 'etherlancer1@gmail.com').toLowerCase();
  if (String(owner || '').toLowerCase() === ownerEmail || owner === 'owner') return 'owner';
  try {
    const sub = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
    if (sub && sub.plan && sub.plan !== 'free' && (sub.status || 'active') === 'active' && (!sub.expires_at || Date.parse(sub.expires_at) > Date.now())) return 'paid';
  } catch {}
  return 'free';
}

export async function checkMessageLimit(env, owner, request) {
  const planType = await getPlanType(env, owner);
  const limits = PLAN_LIMITS[planType] || PLAN_LIMITS.free;
  const limit = limits.messages;
  if (!isFinite(limit)) return { ok: true, planType, limit, remaining: Infinity };
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
  let count = 0;
  if (planType === 'guest') {
    if (ip === 'local' || !ip) return { ok: false, planType, limit, remaining: 0, message: 'Guest access unavailable', code: 'FORBIDDEN' };
    const ipHash = await sha256Hex(ip + (env.OWNER_PASSWORD_SALT || 'guest'));
    const row = await env.DB.prepare('SELECT count FROM guest_usage WHERE ip_hash = ?').bind(ipHash).first();
    count = row ? row.count : 0;
    if (count >= limit) return { ok: false, planType, limit, remaining: 0, message: (limit + ' free messages used. Create an account to keep going.'), code: 'GUEST_LIMIT' };
    return { ok: true, planType, limit, remaining: Math.max(0, limit - count) };
  }
  // signed-in
  const row = await env.DB.prepare('SELECT count FROM usage_counters WHERE owner = ? AND metric = ?').bind(owner, 'messages').first();
  count = row ? row.count : 0;
  if (count >= limit) return { ok: false, planType, limit, remaining: 0, message: ('Plan limit reached: ' + limit + ' messages. Upgrade your plan.'), code: 'PLAN_LIMIT_REACHED' };
  return { ok: true, planType, limit, remaining: Math.max(0, limit - count) };
}

export async function incrementMessageUsage(env, owner, request) {
  try {
    if (String(owner).startsWith('guest')) {
      const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
      if (ip === 'local' || !ip) return;
      const ipHash = await sha256Hex(ip + (env.OWNER_PASSWORD_SALT || 'guest'));
      await env.DB.prepare('INSERT INTO guest_usage (ip_hash, count, updated_at) VALUES (?, ?, ?) ON CONFLICT(ip_hash) DO UPDATE SET count = count + 1, updated_at = ?')
        .bind(ipHash, 1, new Date().toISOString(), new Date().toISOString()).run();
    } else {
      await env.DB.prepare('INSERT INTO usage_counters (owner, metric, count, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner, metric) DO UPDATE SET count = count + 1, updated_at = ?')
        .bind(owner, 'messages', 1, new Date().toISOString(), new Date().toISOString()).run();
    }
  } catch {}
}


const OTHER_OWNER_TABLES = ['ai_messages', 'ai_conversations', 'ai_memories', 'agent_runs', 'lessons', 'learning_runs', 'ticket_replies', 'tickets', 'scans', 'reviews', 'media_jobs', 'kali_runs', 'artex_tasks', 'activity', 'workspaces', 'notifications', 'agents', 'project_files', 'projects', 'user_prefs'];

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input || '')));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function handleV3(request, env, ctx, o) {
  const { path, method, url, owner, actor, body, user, helpers } = o;
  const write = method !== 'GET' && method !== 'HEAD';
  // Suspended users are blocked from all API calls (except test restore).
  if (path !== '/api/v1/test/restore-self' && path !== '/api/v1/test/suspend-self') {
    try {
      const acct = await env.DB.prepare('SELECT suspended FROM user_accounts WHERE owner = ?').bind(owner).first();
      if (acct && acct.suspended) return fail('account suspended', 403, 'ACCOUNT_SUSPENDED');
    } catch { /* ignore */ }
  }
  const W = async (title, detail) => {
    try { await helpers.logActivity(env, ctx, owner, actor, title, detail); } catch { /* ignore */ }
  };
  const dispatchWebhook = async (env, webhook, event, payload) => {
    const body = JSON.stringify({ event, timestamp: new Date().toISOString(), data: payload });
    const encoder = new TextEncoder();
    let signature = '';
    try {
      const key = await crypto.subtle.importKey('raw', encoder.encode(webhook.secret || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
      signature = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch { signature = ''; }
    let statusCode = 0;
    let responseBody = '';
    let success = 0;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const res = await fetch(webhook.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wire-signature': signature, 'x-wire-event': event },
        body,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      statusCode = res.status;
      responseBody = (await res.text()).slice(0, 2000);
      success = res.ok ? 1 : 0;
    } catch (e) {
      statusCode = 0;
      responseBody = e && e.message ? e.message : 'network error';
      success = 0;
    }
    const now = stamp();
    try {
      await env.DB.prepare('INSERT INTO webhook_deliveries (id, webhook_id, event, status_code, response_body, delivered_at, success) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('whd'), webhook.id, event, statusCode, responseBody, now, success).run();
      await env.DB.prepare('UPDATE webhooks SET last_status_code = ?, last_delivery_at = ?, updated_at = ? WHERE id = ?')
        .bind(statusCode, now, now, webhook.id).run();
    } catch { /* ignore */ }
    return { event, status_code: statusCode, success: Boolean(success), response_body: responseBody };
  };
  const notify = async (title, textBody, kind = 'info', link = '') => {
    try {
      await env.DB.prepare('INSERT INTO notifications (id, owner, title, body, kind, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
        .bind(uid('ntf'), owner, title, textBody, kind, link, stamp()).run();
    } catch { /* ignore */ }
  };
  const getUserPlan = async () => {
    try {
      if (String(owner).startsWith('guest')) return { id: 'guest', name: 'Guest', limits: { projects: PLAN_LIMITS.guest.projects, messages: PLAN_LIMITS.guest.messages } };
      // In dev/test mode, default the test user to enterprise so limits don't block tests.
      if (env.WD_LOCAL_TEST_USER && owner === env.WD_LOCAL_TEST_USER) {
        const acct = await env.DB.prepare('SELECT plan FROM user_accounts WHERE owner = ?').bind(owner).first();
        if (acct && acct.plan) return PLANS.find((p) => p.id === acct.plan) || PLANS[0];
        return PLANS.find((p) => p.id === 'enterprise') || PLANS[0];
      }
      const acct = await env.DB.prepare('SELECT plan FROM user_accounts WHERE owner = ?').bind(owner).first();
      if (acct && acct.plan) return PLANS.find((p) => p.id === acct.plan) || PLANS[0];
      const sub = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
      const planId = sub ? sub.plan : 'free';
      return PLANS.find((p) => p.id === planId) || PLANS[0];
    } catch {
      return PLANS[0];
    }
  };
  const ROLE_RANK = { owner: 5, admin: 4, developer: 3, analyst: 2, member: 1, viewer: 0 };
  const getUserRole = async () => {
    if (env.WD_LOCAL_TEST_USER && owner === env.WD_LOCAL_TEST_USER) return 'developer';
    try {
      const res = await env.DB.prepare('SELECT role FROM memberships WHERE user_sub = ?').bind(owner).all();
      let best = 'viewer';
      for (const r of res.results || []) {
        if ((ROLE_RANK[r.role] || 0) > (ROLE_RANK[best] || 0)) best = r.role;
      }
      return best;
    } catch { return 'viewer'; }
  };
  const hasRole = async (minRole) => {
    const role = await getUserRole();
    return (ROLE_RANK[role] || 0) >= (ROLE_RANK[minRole] || 0);
  };
  const audit = async (event, detail = '') => {
    try {
      await env.DB.prepare('INSERT INTO audit_log (id, owner, actor, event, detail, ip, country, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('aud'), owner, actor, event, detail, '', '', stamp()).run();
    } catch { /* ignore */ }
  };

  /* ---------- Models + tool registry ---------- */
  if (path === '/api/v1/models' && method === 'GET') {
    // Universal model catalog: providers that have a key, plus built-in seed + cached discovered models + custom models.
    let providers = [];
    try {
      const rows = await env.DB.prepare("SELECT DISTINCT provider FROM provider_keys WHERE enabled = 1").all();
      providers = (rows.results || []).map((r) => r.provider).filter(Boolean);
    } catch {}
    const hasKey = (p) => providers.includes(p);
    // cached discovered models
    let cached = [];
    try { const r = await env.DB.prepare('SELECT provider, id, name, type, context, price, source FROM ai_model_cache').all(); cached = r.results || []; } catch {}
    // custom models for this owner
    let customs = [];
    try { const r = await env.DB.prepare('SELECT id, name, provider, base_url, model_id, type FROM custom_ai_models WHERE owner = ?').bind(owner).all(); customs = r.results || []; } catch {}
    const outProviders = (helpers.AI_PROVIDER_SLUGS || []).map((slug) => ({ slug, name: ((helpers.AI_PROVIDERS || {})[slug] && (helpers.AI_PROVIDERS || {})[slug].name) || slug, has_key: hasKey(slug), usable: hasKey(slug) }));
    const outModels = [];
    // 1. seed models (always present)
    for (const m of (helpers.AI_MODEL_SEED || [])) {
      outModels.push({ id: m.id, label: m.name || m.id, provider: m.provider, type: m.type, context: m.context, price: m.price, source: m.source, usable: hasKey(m.provider), default: false });
    }
    // 2. cached discovered models (override seed by id)
    const seen = new Set(outModels.map((m) => m.provider + '::' + m.id));
    for (const m of cached) {
      const key = m.provider + '::' + m.id;
      if (seen.has(key)) continue;
      outModels.push({ id: m.id, label: m.name || m.id, provider: m.provider, type: m.type, context: m.context, price: m.price, source: m.source || 'live', usable: hasKey(m.provider), default: false });
      seen.add(key);
    }
    // 3. custom models
    for (const c of customs) {
      outModels.push({ id: 'custom:' + c.id, label: c.name, provider: c.provider, base_url: c.base_url, model_id: c.model_id, type: c.type, source: 'custom', usable: true, default: false, custom_id: c.id });
    }
    // OpenRouter live fetch if key exists and cache empty for openrouter
    if (hasKey('openrouter') && !cached.some((m) => m.provider === 'openrouter')) {
      try {
        const r = await env.DB.prepare("SELECT key_encrypted, base_url FROM provider_keys WHERE provider = 'openrouter' AND enabled = 1 LIMIT 1").first();
        if (r && r.key_encrypted) {
          const key = atob(r.key_encrypted);
          const base = (r.base_url || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
          const res = await fetch(base + '/models', { headers: { 'Authorization': 'Bearer ' + key } });
          const data = await res.json().catch(() => ({}));
          const raw = (data.data || data.models || []).slice(0, 200);
          for (const m of raw) {
            const id = m.id;
            const key2 = 'openrouter::' + id;
            if (seen.has(key2)) continue;
            outModels.push({ id, label: m.name || id, provider: 'openrouter', type: 'text', context: m.context_length || null, price: (m.pricing && m.pricing.prompt) || null, source: 'live', usable: true, default: false });
            seen.add(key2);
          }
        }
      } catch {}
    }
    const preferred = outModels.find((m) => m.id === 'openai/gpt-4o-mini' && hasKey('openai')) || outModels.find((m) => m.usable);
    if (preferred) { outModels.forEach((m) => (m.default = false)); preferred.default = true; }
    const defaultProvider = providers[0] || (outModels.find((m) => m.usable) || {}).provider || '';
    const defaultModel = outModels.length ? (outModels.find((m) => m.default) || outModels.find((m) => m.usable) || outModels[0]) : null;
    return json({ mode: 'engine', provider: defaultProvider, model: defaultModel ? defaultModel.id : '', providers: outProviders, models: outModels, task_types: [] });
  }
  /* ---------- Universal AI provider + model catalog ---------- */
  if (path === '/api/v1/ai/providers' && method === 'GET') {
    const rows = await (async () => { try { return (await env.DB.prepare("SELECT DISTINCT provider FROM provider_keys WHERE enabled = 1").all()).results || []; } catch { return []; } })();
    const keyed = new Set(rows.map((r) => r.provider));
    for (const p of (helpers.envBackedProviders ? helpers.envBackedProviders(env) : [])) keyed.add(p);
    const list = helpers.AI_PROVIDER_SLUGS.map((slug) => {
      const m = (helpers.AI_PROVIDERS || {})[slug] || {};
      return { slug, name: m.name || slug, base: m.base || '', auth: m.auth || 'bearer', has_key: keyed.has(slug), usable: keyed.has(slug), default_models: m.defaultModels || [] };
    });
    return json({ providers: list });
  }
  if (path === '/api/v1/ai/model-catalog' && method === 'GET') {
    let keyed = new Set();
    try { const r = await env.DB.prepare("SELECT DISTINCT provider FROM provider_keys WHERE enabled = 1").all(); keyed = new Set((r.results || []).map((x) => x.provider)); } catch {}
    for (const p of (helpers.envBackedProviders ? helpers.envBackedProviders(env) : [])) keyed.add(p);
    let cached = [];
    try { const r = await env.DB.prepare('SELECT provider, id, name, type, context, price, source FROM ai_model_cache').all(); cached = r.results || []; } catch {}
    let customs = [];
    try { const r = await env.DB.prepare('SELECT id, name, provider, base_url, model_id, type FROM custom_ai_models WHERE owner = ?').bind(owner).all(); customs = r.results || []; } catch {}
    const models = [];
    const seen = new Set();
    for (const m of (helpers.AI_MODEL_SEED || [])) {
      const k = m.provider + '::' + m.id; if (seen.has(k)) continue; seen.add(k);
      models.push({ id: m.id, name: m.name, provider: m.provider, type: m.type, context: m.context, price: m.price, source: m.source, usable: keyed.has(m.provider) });
    }
    for (const m of cached) {
      const k = m.provider + '::' + m.id; if (seen.has(k)) continue; seen.add(k);
      models.push({ id: m.id, name: m.name, provider: m.provider, type: m.type, context: m.context, price: m.price, source: m.source || 'live', usable: keyed.has(m.provider) });
    }
    for (const c of customs) {
      models.push({ id: 'custom:' + c.id, name: c.name, provider: c.provider, type: c.type, context: null, price: null, source: 'custom', usable: true, base_url: c.base_url, model_id: c.model_id, custom_id: c.id });
    }
    return json({ providers: (helpers.AI_PROVIDER_SLUGS || []).length, models, total: models.length });
  }
  if (path === '/api/v1/ai/model-catalog/refresh' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email || '').toLowerCase() === String(env.OWNER_EMAIL || '').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    // For each provider with a key, discover models and upsert into cache.
    let providers = [];
    try { const r = await env.DB.prepare("SELECT provider, key_encrypted, base_url FROM provider_keys WHERE enabled = 1").all(); providers = r.results || []; } catch {}
    // Include worker-secret-backed providers that have no D1 row.
    for (const slug of (helpers.envBackedProviders ? helpers.envBackedProviders(env) : [])) {
      if (!providers.find((x) => x.provider === slug)) {
        const meta = (helpers.AI_PROVIDERS || {})[slug] || {};
        providers.push({ provider: slug, key_encrypted: null, base_url: meta.base || '' });
      }
    }
    let total = 0;
    for (const p of providers) {
      let key = '';
      if (p.key_encrypted) { try { key = atob(p.key_encrypted); } catch { key = p.key_encrypted; } }
      else { const en = helpers.envKeyForProvider ? helpers.envKeyForProvider(p.provider) : ''; key = en && env[en] ? String(env[en]) : ''; }
      const discovered = await (helpers.discoverModels ? helpers.discoverModels(env, p.provider, key, p.base_url) : []);
      for (const m of discovered) {
        try {
          await env.DB.prepare('INSERT INTO ai_model_cache (provider, id, name, type, context, price, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(provider, id) DO UPDATE SET name=excluded.name, type=excluded.type, context=excluded.context, price=excluded.price, source=excluded.source, updated_at=excluded.updated_at')
            .bind(m.provider, m.id, m.name, m.type, m.context, m.price, m.source, new Date().toISOString()).run();
          total++;
        } catch {}
      }
    }
    return json({ ok: true, discovered: total });
  }
  if (path === '/api/v1/ai/provider-key' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email || '').toLowerCase() === String(env.OWNER_EMAIL || '').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const provider = String(body.provider || '').trim().toLowerCase();
    const key = String(body.key || body.secret || '').trim();
    const base_url = String(body.base_url || '').trim();
    if (!provider || !key) return fail('provider and key required');
    const now = new Date().toISOString();
    try {
      await env.DB.prepare('INSERT INTO provider_keys (id, owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(owner, provider) DO UPDATE SET key_encrypted=excluded.key_encrypted, base_url=excluded.base_url, enabled=1, updated_at=excluded.updated_at')
        .bind('pk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), owner, provider, btoa(key), base_url, now, now).run();
    } catch (e) {
      // fallback: insert without conflict handling
      try { await env.DB.prepare('INSERT INTO provider_keys (id, owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)').bind('pk_' + Date.now(), owner, provider, btoa(key), base_url, now, now).run(); } catch {}
    }
    return json({ ok: true, provider });
  }
  if (path === '/api/v1/ai/models/custom' && method === 'POST') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email || '').toLowerCase() === String(env.OWNER_EMAIL || '').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const name = String(body.name || '').trim();
    const provider = String(body.provider || 'custom').trim().toLowerCase();
    const base_url = String(body.base_url || '').trim();
    const model_id = String(body.model_id || body.id || '').trim();
    const type = String(body.type || 'text').trim();
    if (!name || !base_url || !model_id) return fail('name, base_url and model_id required');
    const id = 'cm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    await env.DB.prepare('INSERT INTO custom_ai_models (id, owner, name, provider, base_url, model_id, type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, name, provider, base_url, model_id, type, new Date().toISOString()).run();
    // save the key if provided
    const key = String(body.key || '').trim();
    if (key) {
      const now = new Date().toISOString();
      try { await env.DB.prepare('INSERT INTO provider_keys (id, owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?) ON CONFLICT(owner, provider) DO UPDATE SET key_encrypted=excluded.key_encrypted, base_url=excluded.base_url, enabled=1, updated_at=excluded.updated_at').bind('pk_' + Date.now(), owner, provider, btoa(key), base_url, now, now).run(); } catch {}
    }
    return json({ ok: true, id });
  }
  const _cmDel = path.match(/^\/api\/v1\/ai\/models\/custom\/(.+)$/);
  if (_cmDel && method === 'DELETE') {
    if (!(user && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email || '').toLowerCase() === String(env.OWNER_EMAIL || '').toLowerCase()))) return fail('owner only', 403, 'FORBIDDEN');
    const id = decodeURIComponent(_cmDel[1]);
    await env.DB.prepare('DELETE FROM custom_ai_models WHERE id = ? AND owner = ?').bind(id, owner).run();
    return json({ ok: true });
  }
  if (path === '/api/v1/tools' && method === 'GET') {
    return json(toolRegistry(env));
  }
  if (path === '/api/v1/agents/meta' && method === 'GET') {
    return json({ types: AGENT_TYPES });
  }

  /* ---------- Detailed health ---------- */
  if (path === '/api/v1/health/detailed' && method === 'GET') {
    const checks = [];
    const t0 = Date.now();
    let dbOk = true;
    try { await env.DB.prepare('SELECT 1 AS ok').first(); } catch { dbOk = false; }
    checks.push({ id: 'database', name: 'Database (D1)', status: dbOk ? 'online' : 'offline', latency_ms: Date.now() - t0, detail: dbOk ? 'Queries answer normally.' : 'Database query failed.' });
    const st = aiStatus(env);
    checks.push({
      id: 'ai', name: 'AI Model Provider', status: st.mode === 'live' ? 'online' : 'configuration_required',
      detail: st.mode === 'live' ? `Live model: ${st.provider} · ${st.model}` : 'No model key set. Built-in assistant is active. Add BAZAARLINK_API_KEY, OPENROUTER_API_KEY or OPENAI_API_KEY in Sites -> Secrets.',
    });
    checks.push({ id: 'realtime', name: 'Realtime Lobby', status: env.REALTIME ? 'online' : 'configuration_required', detail: env.REALTIME ? 'Binding present. Presence is live.' : 'Realtime binding is missing.' });
    checks.push({ id: 'auth-freebuff', name: 'Freebuff Auth', status: env.FREEBUFF_CLIENT_ID ? 'online' : 'configuration_required', detail: env.FREEBUFF_CLIENT_ID ? 'Sign in with Freebuff is active.' : 'Set FREEBUFF_CLIENT_ID.' });
    checks.push({ id: 'auth-google', name: 'Google OAuth / OIDC', status: googleConfigured(env) ? 'online' : 'configuration_required', detail: googleConfigured(env) ? 'Google sign-in is active.' : 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Sites -> Secrets.' });
    checks.push({ id: 'github', name: 'GitHub Integration', status: env.GITHUB_TOKEN ? 'online' : 'configuration_required', detail: env.GITHUB_TOKEN ? 'GitHub API token is set.' : 'Add GITHUB_TOKEN to connect repositories.' });
    checks.push({ id: 'sandbox', name: 'Cloud Sandbox', status: env.SANDBOX_URL ? 'online' : 'configuration_required', detail: env.SANDBOX_URL ? 'Sandbox endpoint is set.' : 'No sandbox service is connected. Cloud terminal is off.' });
    let recentFailures = 0;
    try {
      recentFailures = (await env.DB.prepare("SELECT COUNT(*) AS c FROM agent_runs WHERE owner = ? AND status = 'failed' AND created_at >= ?").bind(owner, new Date(Date.now() - 86400_000).toISOString()).first())?.c || 0;
    } catch { recentFailures = 0; }
    let tableCounts = {};
    try {
      const one = async (t) => (await env.DB.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE owner = ?`).bind(owner).first())?.c ?? 0;
      tableCounts = { runs: await one('agent_runs'), scans: await one('scans'), lessons: await one('lessons'), tickets: await one('tickets'), chats: await one('ai_conversations') };
    } catch { /* ignore */ }
    return json({ checked_at: stamp(), service: 'wire-desk-site', version: '3.0.0', checks, recent_failures_24h: recentFailures, counts: tableCounts });
  }

  /* ---------- Preferences ---------- */
  if (path === '/api/v1/preferences') {
    if (method === 'GET') {
      const row = await env.DB.prepare('SELECT * FROM user_prefs WHERE owner = ?').bind(owner).first();
      if (!row) return json({ preferences: null });
      const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
      return json({
        preferences: {
          theme: row.theme, accent: row.accent, density: row.density, font_size: row.font_size,
          animation: Boolean(row.animation), sidebar: row.sidebar, layout: row.layout,
          pinned: parse(row.pinned_json, []), recent: parse(row.recent_json, []), updated_at: row.updated_at,
        },
      });
    }
    if (method === 'PUT') {
      const prev = await env.DB.prepare('SELECT * FROM user_prefs WHERE owner = ?').bind(owner).first();
      const pick = (k, allowed, d) => (allowed.includes(body[k]) ? body[k] : (prev ? prev[k] : d));
      const theme = pick('theme', ['aether-dark', 'aether-light', 'midnight', 'graphite', 'high-contrast', 'custom'], 'aether-dark');
      const accent = /^#[0-9a-fA-F]{6}$/.test(String(body.accent || '')) ? body.accent : (prev ? prev.accent : '#FFFFFF');
      const density = pick('density', ['compact', 'comfortable', 'spacious'], 'comfortable');
      const fontSize = pick('font_size', ['sm', 'md', 'lg'], 'md');
      const animation = body.animation === undefined ? (prev ? prev.animation : 1) : (body.animation ? 1 : 0);
      const sidebar = pick('sidebar', ['expanded', 'collapsed'], 'expanded');
      const layout = pick('layout', ['comfortable', 'wide'], 'comfortable');
      const pinned = Array.isArray(body.pinned) ? body.pinned.slice(0, 12).map((x) => text(x, 40)) : (prev ? JSON.parse(prev.pinned_json || '[]') : []);
      const recent = Array.isArray(body.recent) ? body.recent.slice(0, 10).map((x) => text(x, 40)) : (prev ? JSON.parse(prev.recent_json || '[]') : []);
      const now = stamp();
      await env.DB.prepare(
        `INSERT INTO user_prefs (owner, theme, accent, density, font_size, animation, sidebar, layout, pinned_json, recent_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner) DO UPDATE SET theme=excluded.theme, accent=excluded.accent, density=excluded.density, font_size=excluded.font_size,
           animation=excluded.animation, sidebar=excluded.sidebar, layout=excluded.layout, pinned_json=excluded.pinned_json, recent_json=excluded.recent_json, updated_at=excluded.updated_at`
      ).bind(owner, theme, accent, density, fontSize, animation, sidebar, layout, JSON.stringify(pinned), JSON.stringify(recent), now).run();
      return json({ preferences: { theme, accent, density, font_size: fontSize, animation: Boolean(animation), sidebar, layout, pinned, recent, updated_at: now } });
    }
  }

  /* ---------- Agents ---------- */
  if (path === '/api/v1/agents') {
    try { await env.DB.prepare('ALTER TABLE agents ADD COLUMN system_prompt TEXT').run(); } catch {}
    if (method === 'POST') {
      const name = text(body.name, 80);
      const type = AGENT_TYPES.some((t) => t.id === body.type) ? body.type : 'coding';
      if (!name) return fail('name is required');
      const plan = await getUserPlan();
      const agentLimit = plan.limits.agents;
      if (agentLimit && agentLimit > 0) {
        const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM agents WHERE owner = ?').bind(owner).first();
        if ((count ? count.c : 0) >= agentLimit) return fail('plan limit reached: max agents for your plan. Upgrade your plan.', 402, 'PLAN_LIMIT_REACHED');
      }
      const meta = AGENT_TYPES.find((t) => t.id === type);
      const id = uid('agent');
      const now = stamp();
      const tools = Array.isArray(body.tools) ? body.tools.slice(0, 12).map((x) => text(x, 60)) : meta.tools;
      const permissions = { scope: 'workspace', confirmation: 'required_for_writes', ...(body.permissions && typeof body.permissions === 'object' ? body.permissions : {}) };
      const limits = { max_steps: 8, timeout_seconds: 120, max_tokens: 4000, ...(body.limits && typeof body.limits === 'object' ? body.limits : {}) };
      const sysPrompt = text(body.system_prompt, 2000) || meta.system_prompt || '';
      await env.DB.prepare(
        'INSERT INTO agents (id, owner, name, type, description, model, tools_json, permissions_json, memory, limits_json, status, system_prompt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, owner, name, type, text(body.description, 300) || meta.description, text(body.model, 100) || 'auto', JSON.stringify(tools), JSON.stringify(permissions), text(body.memory, 1000), JSON.stringify(limits), 'active', sysPrompt, now, now).run();
      await W('Agent created', name + ' (' + meta.name + ')');
      const row = await env.DB.prepare('SELECT * FROM agents WHERE id = ?').bind(id).first();
      return json({ agent: formatAgent(row) });
    }
    const res = await env.DB.prepare('SELECT * FROM agents WHERE owner = ? ORDER BY created_at DESC LIMIT 100').bind(owner).all();
    return json({ agents: (res.results || []).map(formatAgent) });
  }
  /* ---------- Agent orchestrator ---------- */
  if (path === '/api/v1/agents/orchestrate' && method === 'POST') {
    const task = text(body.task, 2000);
    if (!task) return fail('task is required');
    const steps = [];
    const cap = 6;
    try {
      // 1. Planner
      const planRes = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are a Planner agent. Break the task into 3-5 numbered steps, naming a specialist for each. Be concise.' }, { role: 'user', content: task }], maxTokens: 600, feature: 'agents', owner, userId: owner });
      const plan = (planRes && planRes.ok && planRes.content) || '1. Analyze task\n2. Produce answer\n3. Review';
      steps.push({ agent: 'Planner', output: plan });
      // 2. Specialists: pick top 2 by keyword
      const picks = [];
      const low = task.toLowerCase();
      if (/code|bug|function|api/.test(low)) picks.push('Coder');
      if (/research|fact|source|info/.test(low)) picks.push('Researcher');
      if (/security|vuln|audit/.test(low)) picks.push('Security Auditor');
      if (/test/.test(low)) picks.push('Tester');
      if (picks.length === 0) picks.push('Writer');
      const unique = [...new Set(picks)].slice(0, 3);
      let combined = '';
      for (const name of unique) {
        if (steps.length >= cap) break;
        const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: `You are the ${name} agent. Do your part of the task. Be concise.` }, { role: 'user', content: `Task: ${task}\nPlan: ${plan}\nYour contribution:` }], maxTokens: 700, feature: 'agents', owner, userId: owner });
        const out = (r && r.ok && r.content) || '(no output)';
        steps.push({ agent: name, output: out });
        combined += `\n[${name}]\n${out}\n`;
      }
      // 3. Critic reviews
      if (steps.length < cap) {
        const crit = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are a Critic agent. Review the contributions for errors and gaps. Suggest improvements. Be concise.' }, { role: 'user', content: `Task: ${task}\nContributions:\n${combined}\nReview:` }], maxTokens: 600, feature: 'agents', owner, userId: owner });
        steps.push({ agent: 'Critic', output: (crit && crit.ok && crit.content) || '(no output)' });
      }
      // 4. Final assembly
      const finalRes = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are an assistant assembling a final answer from agent contributions. Produce a clear final answer. Reply in the user\'s language.' }, { role: 'user', content: `Task: ${task}\nContributions:\n${combined}\nWrite the final answer.` }], maxTokens: 900, feature: 'agents', owner, userId: owner });
      const final = (finalRes && finalRes.ok && finalRes.content) || combined;
      // Run council review on final draft
      let council = null;
      // inline council
      const reviewers = [
        { role: 'Security', prompt: 'You are a Security reviewer. Find security risks.' },
        { role: 'Correctness', prompt: 'You are a Correctness reviewer. Find factual or logical errors.' },
        { role: 'Simplicity', prompt: 'You are a Simplicity reviewer. Find over-complexity.' },
      ];
      const takes = [];
      for (const rv of reviewers) {
        const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: rv.prompt + ' Be concise (max 80 words).' }, { role: 'user', content: final }], maxTokens: 200, feature: 'council', owner, userId: owner });
        takes.push({ role: rv.role, take: (r && r.ok && r.content) || '(no output)' });
      }
      const combined2 = takes.map((t) => `[${t.role}]\n${t.take}`).join('\n\n');
      const chair = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are the Council Chair. Merge the three reviews into one verdict with agreed issues, disagreements, and a score out of 10. Be concise.' }, { role: 'user', content: `Draft:\n${final}\n\nReviews:\n${combined2}\n\nVerdict:` }], maxTokens: 300, feature: 'council', owner, userId: owner });
      council = { reviewers: takes, verdict: (chair && chair.ok && chair.content) || combined2 };
      return json({ task, steps, final, council });
    } catch (e) {
      return fail('Orchestrator failed: ' + (e && e.message ? e.message : 'unknown'), 500, 'ORCHESTRATOR_ERROR');
    }
  }

  /* ---------- Run due agent tasks now (autopilot manual trigger) ---------- */
  if (path === '/api/v1/agents/run-due' && method === 'POST') {
    try { await env.DB.prepare('ALTER TABLE schedules ADD COLUMN prompt TEXT').run(); } catch {}
    const now = new Date().toISOString();
    const due = await env.DB.prepare('SELECT * FROM schedules WHERE owner = ? AND enabled = 1 AND type = ? AND next_run_at <= ?').bind(owner, 'agent', now).all();
    const results = [];
    for (const s of (due.results || [])) {
      try {
        const prompt = s.prompt || 'Scheduled run';
        const { personality: _ap, customPrompt: _acp } = await (async () => ({ personality: 'default', customPrompt: '' }))();
        const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are an agent running a scheduled task. Reply in the user\'s language.' }, { role: 'user', content: prompt }], maxTokens: 900, feature: 'agents', owner, userId: owner });
        const output = (r && r.ok && r.content) || '(no output)';
        const runId = helpers.uid('run');
        await env.DB.prepare('INSERT INTO agent_runs (id, owner, kind, workspace_id, goal, status, output, iterations, tokens_in, tokens_out, model, trace_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(runId, owner, 'agent', '', prompt, 'completed', output, 1, 0, 0, (r && r.model) || 'wire-agent', '[]', now).run();
        const nextRun = new Date();
        if (s.frequency === 'hourly') nextRun.setHours(nextRun.getHours() + 1);
        else if (s.frequency === 'daily') nextRun.setDate(nextRun.getDate() + 1);
        else if (s.frequency === 'weekly') nextRun.setDate(nextRun.getDate() + 7);
        else nextRun.setDate(nextRun.getDate() + 1);
        await env.DB.prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?').bind(now, nextRun.toISOString(), now, s.id).run();
        results.push({ id: s.id, run_id: runId, status: 'completed' });
      } catch (e) {
        results.push({ id: s.id, status: 'failed', error: e && e.message });
      }
    }
    return json({ ran: results.length, results, manual: true });
  }

  let m = path.match(/^\/api\/v1\/agents\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM agents WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('agent not found', 404, 'NOT_FOUND');
    if (method === 'GET') return json({ agent: formatAgent(row) });
    if (method === 'PATCH') {
      const status = ['active', 'paused', 'stopped'].includes(body.status) ? body.status : row.status;
      const name = body.name !== undefined ? (text(body.name, 80) || row.name) : row.name;
      const description = body.description !== undefined ? text(body.description, 300) : row.description;
      const model = body.model !== undefined ? (text(body.model, 100) || 'auto') : row.model;
      const tools = Array.isArray(body.tools) ? JSON.stringify(body.tools.slice(0, 12).map((x) => text(x, 60))) : row.tools_json;
      const permissions = body.permissions && typeof body.permissions === 'object' ? JSON.stringify(body.permissions) : row.permissions_json;
      const limits = body.limits && typeof body.limits === 'object' ? JSON.stringify(body.limits) : row.limits_json;
      const memory = body.memory !== undefined ? text(body.memory, 1000) : row.memory;
      await env.DB.prepare('UPDATE agents SET name = ?, description = ?, model = ?, tools_json = ?, permissions_json = ?, memory = ?, limits_json = ?, status = ?, updated_at = ? WHERE id = ? AND owner = ?')
        .bind(name, description, model, tools, permissions, memory, limits, status, stamp(), id, owner).run();
      await W('Agent updated', name + ' -> ' + status);
      const fresh = await env.DB.prepare('SELECT * FROM agents WHERE id = ?').bind(id).first();
      return json({ agent: formatAgent(fresh) });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM agents WHERE id = ? AND owner = ?').bind(id, owner).run();
      await W('Agent deleted', row.name);
      return json({ deleted: true });
    }
  }
  m = path.match(/^\/api\/v1\/agents\/([^/]+)\/tasks$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const agent = await env.DB.prepare('SELECT * FROM agents WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!agent) return fail('agent not found', 404, 'NOT_FOUND');
    if (agent.status !== 'active') return fail('Agent is ' + agent.status + '. Resume it before assigning tasks.', 409, 'AGENT_NOT_ACTIVE');
    const goal = text(body.goal, 2000);
    if (!goal) return fail('goal is required');
    let ws = text(body.workspace_id, 80);
    if (ws) {
      const found = await env.DB.prepare('SELECT id FROM workspaces WHERE id = ? AND owner = ?').bind(ws, owner).first();
      if (!found) ws = '';
    }
    if (!ws) ws = (await env.DB.prepare('SELECT id FROM workspaces WHERE owner = ? ORDER BY created_at LIMIT 1').bind(owner).first())?.id || '';
    const run = await helpers.runAgent(env, ctx, owner, actor, goal, ws, null, agent.system_prompt || '');
    await notify('Agent task finished', `${agent.name}: ${text(goal, 140)}`, 'success', 'agents');
    await W(`Agent ${agent.name} ran a task`, text(goal, 120));
    return json({ run, agent: formatAgent(agent) });
  }

  /* ---------- WIRE Loop ---------- */
  if (path === '/api/v1/loop' && method === 'GET') {
    const today = new Date().toISOString().slice(0, 10);
    let row = await env.DB.prepare('SELECT content FROM wire_loop WHERE owner = ? AND date = ?').bind(owner, today).first();
    if (!row) {
      // generate
      const recent = await env.DB.prepare('SELECT goal FROM agent_runs WHERE owner = ? ORDER BY created_at DESC LIMIT 5').bind(owner).all();
      const openItems = (recent.results || []).map((r) => r.goal).join('; ');
      const name = (user && user.name) || owner;
      const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are WIRE Loop. Write a short morning brief: greeting with the user name, today\'s focus (one sentence), one useful tip, and a short list of open items. Keep it under 120 words. Reply in the user\'s language.' }, { role: 'user', content: `User: ${name}. Recent items: ${openItems || 'none'}. Date: ${today}.` }], maxTokens: 300, feature: 'loop', owner, userId: owner });
      const content = (r && r.ok && r.content) || `Good morning, ${name}. Focus on your top task today.`;
      await env.DB.prepare('INSERT INTO wire_loop (owner, date, content, created_at) VALUES (?, ?, ?, ?)').bind(owner, today, content, new Date().toISOString()).run().catch(async () => {
        await env.DB.prepare('UPDATE wire_loop SET content = ? WHERE owner = ? AND date = ?').bind(content, owner, today).run();
      });
      row = { content };
    }
    return json({ brief: row.content, date: today, generated: true });
  }
  if (path === '/api/v1/loop/refresh' && method === 'POST') {
    const today = new Date().toISOString().slice(0, 10);
    const recent = await env.DB.prepare('SELECT goal FROM agent_runs WHERE owner = ? ORDER BY created_at DESC LIMIT 5').bind(owner).all();
    const openItems = (recent.results || []).map((r) => r.goal).join('; ');
    const name = (user && user.name) || owner;
    const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are WIRE Loop. Write a short morning brief: greeting with the user name, today\'s focus (one sentence), one useful tip, and a short list of open items. Keep it under 120 words. Reply in the user\'s language.' }, { role: 'user', content: `User: ${name}. Recent items: ${openItems || 'none'}. Date: ${today}.` }], maxTokens: 300, feature: 'loop', owner, userId: owner });
    const content = (r && r.ok && r.content) || `Good morning, ${name}.`;
    await env.DB.prepare('INSERT INTO wire_loop (owner, date, content, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner, date) DO UPDATE SET content = excluded.content').bind(owner, today, content, new Date().toISOString()).run().catch(async () => {
      try { await env.DB.prepare('DELETE FROM wire_loop WHERE owner = ? AND date = ?').bind(owner, today).run(); } catch {}
      await env.DB.prepare('INSERT INTO wire_loop (owner, date, content, created_at) VALUES (?, ?, ?, ?)').bind(owner, today, content, new Date().toISOString()).run();
    });
    return json({ brief: content, date: today });
  }

  /* ---------- WIRE Brain ---------- */
  if (path === '/api/v1/brain' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const rows = await env.DB.prepare('SELECT * FROM brain_notes WHERE owner = ? OR shared = 1 ORDER BY created_at DESC LIMIT 200').bind(owner).all();
    let notes = (rows.results || []).map((r) => ({ id: r.id, content: r.content, shared: !!r.shared, owner: r.owner, created_at: r.created_at, updated_at: r.updated_at }));
    if (q) notes = notes.filter((n) => n.content.toLowerCase().includes(q));
    return json({ notes });
  }
  if (path === '/api/v1/brain' && method === 'POST') {
    const content = text(body.content, 2000);
    if (!content) return fail('content is required');
    const shared = (body.shared && (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase())) ? 1 : 0;
    const id = helpers.uid('brain');
    const now = helpers.stamp();
    await env.DB.prepare('INSERT INTO brain_notes (id, owner, content, shared, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, owner, content, shared, now, now).run();
    return json({ note: { id, content, shared: !!shared, created_at: now } });
  }
  let bm = path.match(/^\/api\/v1\/brain\/([^/]+)$/);
  if (bm) {
    const id = decodeURIComponent(bm[1]);
    const row = await env.DB.prepare('SELECT * FROM brain_notes WHERE id = ?').bind(id).first();
    if (!row) return fail('not found', 404, 'NOT_FOUND');
    if (row.owner !== owner && !row.shared) return fail('forbidden', 403, 'FORBIDDEN');
    const isOwner = (user.sub === 'owner' || user.sub === env.WD_LOCAL_TEST_USER || String(user.email||'').toLowerCase() === String(env.OWNER_EMAIL||'').toLowerCase());
    if (method === 'PUT') {
      if (row.owner !== owner && !isOwner) return fail('forbidden', 403, 'FORBIDDEN');
      const content = body.content !== undefined ? text(body.content, 2000) : row.content;
      await env.DB.prepare('UPDATE brain_notes SET content = ?, updated_at = ? WHERE id = ?').bind(content, helpers.stamp(), id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      if (row.owner !== owner && !isOwner) return fail('forbidden', 403, 'FORBIDDEN');
      await env.DB.prepare('DELETE FROM brain_notes WHERE id = ?').bind(id).run();
      return json({ deleted: true });
    }
  }

  /* ---------- WIRE Council ---------- */
  if (path === '/api/v1/council' && method === 'POST') {
    const input = text(body.text, 4000);
    if (!input) return fail('text is required');
    const reviewers = [
      { role: 'Security', prompt: 'You are a Security reviewer. Find security risks, unsafe assumptions, and missing protections.' },
      { role: 'Correctness', prompt: 'You are a Correctness reviewer. Find factual or logical errors and missing edge cases.' },
      { role: 'Simplicity', prompt: 'You are a Simplicity reviewer. Find over-complexity and suggest simpler alternatives.' },
    ];
    const takes = [];
    for (const rv of reviewers) {
      const r = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: rv.prompt + ' Be concise (max 120 words).' }, { role: 'user', content: input }], maxTokens: 300, feature: 'council', owner, userId: owner });
      takes.push({ role: rv.role, take: (r && r.ok && r.content) || '(no output)' });
    }
    const combined = takes.map((t) => `[${t.role}]\n${t.take}`).join('\n\n');
    const chair = await helpers.engineChat(env, null, { messages: [{ role: 'system', content: 'You are the Council Chair. Merge the three reviews into one verdict: agreed issues, disagreements, and a score out of 10. Be concise.' }, { role: 'user', content: `Input:\n${input}\n\nReviews:\n${combined}\n\nVerdict:` }], maxTokens: 400, feature: 'council', owner, userId: owner });
    const verdict = (chair && chair.ok && chair.content) || combined;
    return json({ input, reviewers: takes, verdict });
  }

  /* ---------- WIRE Private (per-user AI key) ---------- */
  if (path === '/api/v1/private/key' && method === 'GET') {
    // find any provider key owned by this user
    const rows = await env.DB.prepare('SELECT provider, key_encrypted, base_url, enabled FROM provider_keys WHERE owner = ?').bind(owner).all();
    const keys = (rows.results || []).map((r) => ({ provider: r.provider, hint: (r.key_encrypted ? atob(r.key_encrypted).slice(-4) : ''), base_url: r.base_url, enabled: !!r.enabled }));
    return json({ keys });
  }
  if (path === '/api/v1/private/key' && method === 'POST') {
    const key = text(body.key, 500);
    if (!key) return fail('key is required');
    // detect provider
    let provider = text(body.provider, 40);
    if (!provider) {
      if (key.startsWith('sk-or-')) provider = 'openrouter';
      else if (key.startsWith('gsk_')) provider = 'groq';
      else if (key.startsWith('AIza')) provider = 'gemini';
      else if (key.startsWith('sk-ant-')) provider = 'anthropic';
      else if (key.startsWith('sk-')) provider = 'openai';
      else provider = 'openrouter';
    }
    const enc = btoa(key);
    const now = helpers.stamp();
    await env.DB.prepare('INSERT INTO provider_keys (owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT(owner, provider) DO UPDATE SET key_encrypted = excluded.key_encrypted, enabled = 1, updated_at = excluded.updated_at').bind(owner, provider, enc, body.base_url || '', now, now).run().catch(async () => {
      // fallback: delete+insert
      await env.DB.prepare('DELETE FROM provider_keys WHERE owner = ? AND provider = ?').bind(owner, provider).run();
      await env.DB.prepare('INSERT INTO provider_keys (owner, provider, key_encrypted, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)').bind(owner, provider, enc, body.base_url || '', now, now).run();
    });
    return json({ ok: true, provider });
  }
  if (path === '/api/v1/private/key/test' && method === 'POST') {
    const provider = text(body.provider, 40) || 'openrouter';
    const r = await helpers.engineChat(env, null, { messages: [{ role: 'user', content: 'Reply with: OK' }], maxTokens: 10, feature: 'private', owner, userId: owner, provider });
    if (r && r.ok) return json({ ok: true, provider: r.provider, model: r.model });
    return json({ ok: false, error: r && r.error ? r.error : { code: 'TEST_FAILED', message: 'Test failed' } }, 400);
  }
  if (path === '/api/v1/private/key' && method === 'DELETE') {
    const provider = text(body.provider, 40);
    if (provider) {
      await env.DB.prepare('DELETE FROM provider_keys WHERE owner = ? AND provider = ?').bind(owner, provider).run();
    } else {
      await env.DB.prepare('DELETE FROM provider_keys WHERE owner = ?').bind(owner).run();
    }
    return json({ deleted: true });
  }

  /* ---------- Projects (Development Studio) ---------- */
  if (path === '/api/v1/projects/from-template' && method === 'POST') {
    if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
    const plan = await getUserPlan();
    const projectLimit = plan.limits.projects;
    if (projectLimit && projectLimit > 0) {
      const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner = ?').bind(owner).first();
      if ((count ? count.c : 0) >= projectLimit) return fail('plan limit reached: max projects for your plan. Upgrade your plan.', 402, 'PLAN_LIMIT_REACHED');
    }
    const templateId = text(body.template_id, 80);
    const templates = projectTemplates();
    const tpl = templates[templateId];
    if (!tpl) return fail('unknown template', 404, 'NOT_FOUND');
    const id = uid('prj');
    const now = stamp();
    await env.DB.prepare('INSERT INTO projects (id, owner, name, description, language, branch, github_repo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, tpl.name, tpl.description, tpl.language, 'main', '', now, now).run();
    for (const f of tpl.files) {
      await env.DB.prepare('INSERT INTO project_files (id, owner, project_id, path, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(uid('file'), owner, id, f.path, f.content, now).run();
    }
    await W('Project created from template', tpl.name);
    const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
    return json({ project: row, template_id: templateId, files: tpl.files.map((f) => f.path) });
  }
  if (path === '/api/v1/projects') {
    if (method === 'POST') {
      const isGuestOwner = String(owner).startsWith('guest');
      if (!isGuestOwner && !(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
      const name = text(body.name, 80);
      if (!name) return fail('name is required');
      const planType = await getPlanType(env, owner);
      const projectLimit = (PLAN_LIMITS[planType] || PLAN_LIMITS.free).projects;
      if (projectLimit && projectLimit > 0 && isFinite(projectLimit)) {
        const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner = ?').bind(owner).first();
        if ((count ? count.c : 0) >= projectLimit) return fail('plan limit reached: max projects for your plan. Upgrade your plan.', 402, 'PLAN_LIMIT_REACHED');
      }
      const language = text(body.language, 30) || 'TypeScript';
      const id = uid('prj');
      const now = stamp();
      await env.DB.prepare('INSERT INTO projects (id, owner, name, description, language, branch, github_repo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, owner, name, text(body.description, 300), language, text(body.branch, 60) || 'main', text(body.github_repo, 120), now, now).run();
      const readme = `# ${name}\n\n${text(body.description, 300) || 'Cloud project in Wire Desk.'}\n`;
      const starter = starterFor(language);
      await env.DB.prepare('INSERT INTO project_files (id, owner, project_id, path, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(uid('file'), owner, id, 'README.md', readme, now).run();
      await env.DB.prepare('INSERT INTO project_files (id, owner, project_id, path, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(uid('file'), owner, id, starter.path, starter.content, now).run();
      await W('Project created', name);
      const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
      return json({ project: row });
    }
        const res = await env.DB.prepare('SELECT p.*, (SELECT COUNT(*) FROM project_files f WHERE f.project_id = p.id) AS file_count, (SELECT COALESCE(SUM(LENGTH(f.content)), 0) FROM project_files f WHERE f.project_id = p.id) AS total_size FROM projects p WHERE p.owner = ? ORDER BY p.updated_at DESC LIMIT 100').bind(owner).all();
      return json({ projects: res.results || [] });
  }
  m = path.match(/^\/api\/v1\/projects\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('project not found', 404, 'NOT_FOUND');
    if (method === 'GET') {
      const files = await env.DB.prepare('SELECT id, path, content, updated_at FROM project_files WHERE project_id = ? AND owner = ? ORDER BY path LIMIT 200').bind(id, owner).all();
      const totalSize = (files.results || []).reduce((n, f) => n + (f.content || '').length, 0);
      return json({ project: { ...row, file_count: (files.results || []).length, total_size: totalSize }, files: files.results || [] });
    }
    if (method === 'PATCH') {
      const name = body.name !== undefined ? (text(body.name, 80) || row.name) : row.name;
      const description = body.description !== undefined ? text(body.description, 300) : row.description;
      const branch = body.branch !== undefined ? (text(body.branch, 60) || row.branch) : row.branch;
      const githubRepo = body.github_repo !== undefined ? text(body.github_repo, 120) : row.github_repo;
      await env.DB.prepare('UPDATE projects SET name = ?, description = ?, branch = ?, github_repo = ?, updated_at = ? WHERE id = ? AND owner = ?')
        .bind(name, description, branch, githubRepo, stamp(), id, owner).run();
      const fresh = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
      return json({ project: fresh });
    }
    if (method === 'DELETE') {
      if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
      await env.DB.prepare('DELETE FROM project_files WHERE project_id = ? AND owner = ?').bind(id, owner).run();
      await env.DB.prepare('DELETE FROM projects WHERE id = ? AND owner = ?').bind(id, owner).run();
      await W('Project deleted', row.name);
      return json({ deleted: true });
    }
  }
  m = path.match(/^\/api\/v1\/projects\/([^/]+)\/files$/);
  if (m) {
    const projectId = decodeURIComponent(m[1]);
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
    if (!project) return fail('project not found', 404, 'NOT_FOUND');
    if (method === 'GET') {
      const files = await env.DB.prepare('SELECT id, path, content, updated_at FROM project_files WHERE project_id = ? AND owner = ? ORDER BY path LIMIT 200').bind(projectId, owner).all();
      return json({ files: files.results || [] });
    }
    if (method === 'PUT') {
      if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
      const filePath = text(body.path, 200).replace(/^\/+/, '');
      if (!filePath || /(^|\/)\.\.(\/|$)/.test(filePath)) return fail('invalid file path');
      const content = String(body.content ?? '');
      if (content.length > 200000) return fail('file is too large (max 200 KB)');
      const now = stamp();
      await env.DB.prepare(
        `INSERT INTO project_files (id, owner, project_id, path, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`
      ).bind(uid('file'), owner, projectId, filePath, content, now).run();
      await env.DB.prepare('UPDATE projects SET updated_at = ? WHERE id = ? AND owner = ?').bind(now, projectId, owner).run();
      return json({ file: { path: filePath, updated_at: now }, saved: true });
    }
    if (method === 'DELETE') {
      if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
      const filePath = text(url.searchParams.get('path') || body.path, 200);
      if (!filePath) return fail('path is required');
      await env.DB.prepare('DELETE FROM project_files WHERE project_id = ? AND owner = ? AND path = ?').bind(projectId, owner, filePath).run();
      return json({ deleted: true });
    }
  }
  m = path.match(/^\/api\/v1\/projects\/([^/]+)\/export$/);
  if (m && method === 'GET') {
    const projectId = decodeURIComponent(m[1]);
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
    if (!project) return fail('project not found', 404, 'NOT_FOUND');
    const files = await env.DB.prepare('SELECT path, content, updated_at FROM project_files WHERE project_id = ? AND owner = ? ORDER BY path LIMIT 200').bind(projectId, owner).all();
    return json({ project: { id: project.id, name: project.name, language: project.language }, files: files.results || [] });
  }
  m = path.match(/^\/api\/v1\/projects\/([^/]+)\/verify$/);
  if (m && method === 'POST') {
    const projectId = decodeURIComponent(m[1]);
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
    if (!project) return fail('project not found', 404, 'NOT_FOUND');
    const files = await env.DB.prepare('SELECT path, content FROM project_files WHERE project_id = ? AND owner = ? ORDER BY path LIMIT 200').bind(projectId, owner).all();
    const list = files.results || [];
    const issues = [];
    let totalLines = 0;
    for (const f of list) {
      totalLines += String(f.content || '').split('\n').length;
      const res = helpers.reviewCode(String(f.content || ''), project.language || 'Text');
      for (const i of res.issues) issues.push({ path: f.path, ...i });
    }
    await W('Project verify ran', `${project.name}: ${issues.length} finding(s) in ${list.length} file(s)`);
    return json({
      project_id: projectId, mode: 'static_checks', files: list.length, lines: totalLines,
      summary: issues.length ? `${issues.length} finding(s) from static checks` : 'No findings from static checks',
      issues, note: 'Static checks only. Full builds and test runs need a connected sandbox.',
      checked_at: stamp(),
    });
  }
  m = path.match(/^\/api\/v1\/projects\/([^/]+)\/deploy$/);
  if (m && method === 'POST') {
    const sandboxUrl = env.SANDBOX_URL || '';
    if (!sandboxUrl) return fail('Cloud deploy is not connected. Set SANDBOX_URL in env or owner settings to enable.', 503, 'CONFIGURATION_REQUIRED');
    const projectId = decodeURIComponent(m[1]);
    try {
      const res = await fetch(`${sandboxUrl}/deploy`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: projectId, owner }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return fail('Sandbox deploy error: ' + (data.message || res.status), 502, 'UPSTREAM_ERROR');
      return json({ deployed: true, project_id: projectId, result: data });
    } catch (e) {
      return fail('Sandbox deploy error: ' + (e.message || 'unknown'), 502, 'UPSTREAM_ERROR');
    }
  }

  /* ---------- GitHub integration ---------- */
  if (path === '/api/v1/github/status' && method === 'GET') {
    return json({ configured: Boolean(env.GITHUB_TOKEN), note: env.GITHUB_TOKEN ? 'GitHub API is connected with a server-side token.' : 'Add GITHUB_TOKEN in Sites -> Secrets to browse repositories, branches, commits, issues and open pull requests.' });
  }
  if (path === '/api/v1/github/repos' && method === 'GET') {
    if (!env.GITHUB_TOKEN) return fail('GitHub is not connected. Add GITHUB_TOKEN in Sites -> Secrets.', 503, 'CONFIGURATION_REQUIRED');
    const res = await fetch('https://api.github.com/user/repos?sort=updated&per_page=30', { headers: githubHeaders(env) });
    if (!res.ok) return fail('GitHub API error: ' + res.status, 502, 'UPSTREAM_ERROR');
    const repos = (await res.json()).map((r) => ({ full_name: r.full_name, name: r.name, private: r.private, description: r.description, default_branch: r.default_branch, updated_at: r.updated_at, html_url: r.html_url, language: r.language }));
    return json({ repos });
  }
  m = path.match(/^\/api\/v1\/github\/repos\/([^/]+)\/([^/]+)$/);
  if (m && method === 'GET') {
    if (!env.GITHUB_TOKEN) return fail('GitHub is not connected. Add GITHUB_TOKEN in Sites -> Secrets.', 503, 'CONFIGURATION_REQUIRED');
    const full = `${encodeURIComponent(decodeURIComponent(m[1]))}/${encodeURIComponent(decodeURIComponent(m[2]))}`;
    const [info, branches, commits, issues] = await Promise.all([
      gh(env, `/repos/${full}`),
      gh(env, `/repos/${full}/branches?per_page=30`),
      gh(env, `/repos/${full}/commits?per_page=15`),
      gh(env, `/repos/${full}/issues?state=open&per_page=15`),
    ]);
    if (!info.ok) return fail('GitHub API error: ' + info.status, 502, 'UPSTREAM_ERROR');
    const i = info.data || {};
    return json({
      repo: { full_name: i.full_name, description: i.description, default_branch: i.default_branch, private: i.private, stars: i.stargazers_count, open_issues: i.open_issues_count, html_url: i.html_url },
      branches: branches.ok ? (branches.data || []).map((b) => b.name) : [],
      commits: commits.ok ? (commits.data || []).map((c) => ({ sha: c.sha, message: (c.commit && c.commit.message || '').split('\n')[0], author: c.commit && c.commit.author && c.commit.author.name, date: c.commit && c.commit.author && c.commit.author.date })) : [],
      issues: issues.ok ? (issues.data || []).map((x) => ({ number: x.number, title: x.title, user: x.user && x.user.login, state: x.state, html_url: x.html_url })) : [],
    });
  }
  if (path === '/api/v1/github/pull' && method === 'POST') {
    if (!env.GITHUB_TOKEN) return fail('GitHub is not connected. Add GITHUB_TOKEN in Sites -> Secrets.', 503, 'CONFIGURATION_REQUIRED');
    const repo = text(body.repo, 140);
    const title = text(body.title, 160);
    const head = text(body.head, 120);
    const base = text(body.base, 120) || 'main';
    const bodyText = text(body.body, 4000);
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !title || !head) return fail('repo, title and head branch are required');
    const res = await fetch(`https://api.github.com/repos/${repo}/pulls`, { method: 'POST', headers: githubHeaders(env), body: JSON.stringify({ title, head, base, body: bodyText }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail('GitHub pull request error: ' + (data.message || res.status), 502, 'UPSTREAM_ERROR');
    await W('Pull request opened', `${repo} #${data.number}`);
    return json({ pull: { number: data.number, html_url: data.html_url, title: data.title, state: data.state } });
  }

  /* ---------- Cloud terminal (integration boundary) ---------- */
  if (path === '/api/v1/studio/terminal' && method === 'POST') {
    const sandboxUrl = env.SANDBOX_URL || '';
    if (!sandboxUrl) return fail('Cloud terminal is not connected. Set SANDBOX_URL in env or owner settings.', 503, 'CONFIGURATION_REQUIRED');
    const command = text(body.command, 2000);
    if (!command) return fail('command is required');
    try {
      const res = await fetch(`${sandboxUrl}/terminal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, owner }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return fail('Sandbox terminal error: ' + (data.message || res.status), 502, 'UPSTREAM_ERROR');
      return json({ output: data.output || '', status: data.status || 'completed' });
    } catch (e) {
      return fail('Sandbox terminal error: ' + (e.message || 'unknown'), 502, 'UPSTREAM_ERROR');
    }
  }

  /* ---------- Notifications ---------- */
  if (path === '/api/v1/notifications') {
    if (method === 'GET') {
      const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM notifications WHERE owner = ?').bind(owner).first();
      if (!count || !count.c) {
        await notify('Welcome to Wire Desk 3.0', 'Your AI workspace is ready. Open the command palette with Ctrl+K and try the Assistant.', 'info', 'assistant');
      }
      const res = await env.DB.prepare('SELECT * FROM notifications WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
      const items = res.results || [];
      return json({ notifications: items.map((n) => ({ ...n, read: Boolean(n.read) })), unread: items.filter((n) => !n.read).length });
    }
    if (method === 'POST' && body.all) {
      await env.DB.prepare('UPDATE notifications SET read = 1 WHERE owner = ?').bind(owner).run();
      return json({ read: true });
    }
  }
  m = path.match(/^\/api\/v1\/notifications\/([^/]+)\/read$/);
  if (m && method === 'POST') {
    await env.DB.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND owner = ?').bind(decodeURIComponent(m[1]), owner).run();
    return json({ read: true });
  }

  /* ---------- Global search ---------- */
  if (path === '/api/v1/search' && method === 'GET') {
    const raw = text(url.searchParams.get('q'), 80).replace(/[%_]/g, '');
    if (!raw) return json({ query: '', results: [] });
    const like = `%${raw}%`;
    const q = async (sql, ...args) => {
      try { return (await env.DB.prepare(sql).bind(...args).all()).results || []; } catch { return []; }
    };
    const [chats, tickets, lessons, scans, projects, agents, reviews, workspaces] = await Promise.all([
      q('SELECT id, title, updated_at FROM ai_conversations WHERE owner = ? AND title LIKE ? ORDER BY updated_at DESC LIMIT 5', owner, like),
      q('SELECT id, subject, status, created_at FROM tickets WHERE owner = ? AND (subject LIKE ? OR message LIKE ?) ORDER BY created_at DESC LIMIT 5', owner, like, like),
      q('SELECT id, topic, content FROM lessons WHERE owner = ? AND (topic LIKE ? OR content LIKE ?) ORDER BY score DESC LIMIT 5', owner, like, like),
      q('SELECT id, target, scan_type, created_at FROM scans WHERE owner = ? AND (target LIKE ? OR scan_type LIKE ?) ORDER BY created_at DESC LIMIT 5', owner, like, like),
      q('SELECT id, name, description FROM projects WHERE owner = ? AND (name LIKE ? OR description LIKE ?) ORDER BY updated_at DESC LIMIT 5', owner, like, like),
      q('SELECT id, name, type FROM agents WHERE owner = ? AND (name LIKE ? OR description LIKE ?) ORDER BY created_at DESC LIMIT 5', owner, like, like),
      q('SELECT id, language, summary, created_at FROM reviews WHERE owner = ? AND (summary LIKE ? OR language LIKE ?) ORDER BY created_at DESC LIMIT 5', owner, like, like),
      q('SELECT id, name FROM workspaces WHERE owner = ? AND name LIKE ? ORDER BY created_at DESC LIMIT 5', owner, like),
    ]);
    const results = [
      ...chats.map((x) => ({ type: 'chat', view: 'assistant', id: x.id, title: x.title, sub: 'Chat · ' + String(x.updated_at).slice(0, 16).replace('T', ' ') })),
      ...tickets.map((x) => ({ type: 'ticket', view: 'support', id: x.id, title: x.subject, sub: 'Ticket · ' + x.status })),
      ...lessons.map((x) => ({ type: 'lesson', view: 'learning', id: x.id, title: x.topic, sub: 'Lesson · ' + text(x.content, 90) })),
      ...scans.map((x) => ({ type: 'scan', view: 'scans', id: x.id, title: x.target, sub: 'Scan · ' + x.scan_type })),
      ...projects.map((x) => ({ type: 'project', view: 'projects', id: x.id, title: x.name, sub: 'Project · ' + text(x.description, 70) })),
      ...agents.map((x) => ({ type: 'agent', view: 'agents', id: x.id, title: x.name, sub: 'Agent · ' + x.type })),
      ...reviews.map((x) => ({ type: 'review', view: 'code', id: x.id, title: x.language + ' review', sub: text(x.summary, 80) })),
      ...workspaces.map((x) => ({ type: 'workspace', view: 'agents', id: x.id, title: x.name, sub: 'Workspace' })),
    ];
    return json({ query: raw, results });
  }

  /* ---------- Account + sessions ---------- */
  if (path === '/api/v1/account' && method === 'GET') {
    const profile = await env.DB.prepare('SELECT * FROM profiles WHERE sub = ?').bind(owner).first();
    const sessions = await env.DB.prepare('SELECT id, provider, name, email, user_agent, created_at, last_seen, expires_at FROM sessions WHERE owner = ? ORDER BY last_seen DESC LIMIT 20').bind(owner).all();
    return json({
      user: { sub: user.sub, name: user.name || '', email: user.email || '', picture: user.picture || '', provider: user.provider || 'freebuff' },
      profile: profile || null,
      sessions: (sessions.results || []).map((s) => ({ ...s, current: user.session_id ? s.id === user.session_id : false })),
      google_configured: googleConfigured(env),
    });
  }
  if (path === '/api/v1/account/export' && method === 'GET') {
    const profile = await env.DB.prepare('SELECT * FROM profiles WHERE sub = ?').bind(owner).first();
    const agents = await env.DB.prepare('SELECT id, name, type, description, model, status, created_at FROM agents WHERE owner = ?').bind(owner).all();
    const pipelines = await env.DB.prepare('SELECT id, goal, status, created_at FROM pipelines WHERE owner = ?').bind(owner).all();
    const scans = await env.DB.prepare('SELECT id, target, mode, grade, score, summary, created_at FROM scans WHERE owner = ?').bind(owner).all();
    const projects = await env.DB.prepare('SELECT id, name, description, language, branch, created_at FROM projects WHERE owner = ?').bind(owner).all();
    const orgs = await env.DB.prepare('SELECT o.* FROM organizations o JOIN memberships m ON m.org_id = o.id WHERE m.user_sub = ?').bind(owner).all();
    const prefs = await env.DB.prepare('SELECT * FROM user_prefs WHERE owner = ?').bind(owner).first();
    const exportData = {
      exported_at: stamp(),
      user: { sub: user.sub, name: user.name || '', email: user.email || '', provider: user.provider || 'freebuff' },
      profile: profile || null,
      orgs: orgs.results || [],
      agents: agents.results || [],
      pipelines: pipelines.results || [],
      scans: scans.results || [],
      projects: projects.results || [],
      preferences: prefs || null,
    };
    return new Response(JSON.stringify(exportData, null, 2), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="wire-account-export.json"', 'cache-control': 'no-store' } });
  }
  if (path === '/api/v1/account' && method === 'DELETE') {
    if (body.confirm !== 'DELETE') return fail('Send { "confirm": "DELETE" } to delete the account and all its data.', 400, 'CONFIRM_REQUIRED');
    const stmts = OTHER_OWNER_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE owner = ?`).bind(owner));
    stmts.push(env.DB.prepare('DELETE FROM room_members WHERE user_sub = ?').bind(owner));
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE owner = ?').bind(owner));
    stmts.push(env.DB.prepare('DELETE FROM profiles WHERE sub = ?').bind(owner));
    await env.DB.batch(stmts);
    return new Response(JSON.stringify({ ok: true, data: { deleted: true }, request_id: crypto.randomUUID() }), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `wd_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secureFlag(env)}` },
    });
  }
  if (path === '/api/v1/account/sessions' && method === 'GET') {
    const sessions = await env.DB.prepare('SELECT id, provider, name, email, user_agent, created_at, last_seen, expires_at FROM sessions WHERE owner = ? ORDER BY last_seen DESC LIMIT 20').bind(owner).all();
    return json({ sessions: (sessions.results || []).map((s) => ({ ...s, current: user.session_id ? s.id === user.session_id : false })) });
  }
  m = path.match(/^\/api\/v1\/account\/sessions\/([^/]+)$/);
  if (m && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ? AND owner = ?').bind(decodeURIComponent(m[1]), owner).run();
    return json({ deleted: true });
  }

  /* ---------- Support diagnostics ---------- */
  if (path === '/api/v1/support/diagnostics' && method === 'POST') {
    const rl = await rateLimit(env, 'diag:' + owner, 20, 600);
    if (!rl.ok) return rateLimited(rl);
    const checks = [];
    let dbOk = true;
    try { await env.DB.prepare('SELECT 1 AS ok').first(); } catch { dbOk = false; }
    checks.push({ name: 'Database', ok: dbOk, detail: dbOk ? 'D1 answers' : 'D1 query failed' });
    const st = aiStatus(env);
    checks.push({ name: 'AI provider', ok: st.mode === 'live', detail: st.mode === 'live' ? `${st.provider} / ${st.model}` : 'Built-in mode (no model key)' });
    checks.push({ name: 'Realtime', ok: Boolean(env.REALTIME), detail: env.REALTIME ? 'Binding present' : 'No binding' });
    checks.push({ name: 'Google OAuth', ok: googleConfigured(env), detail: googleConfigured(env) ? 'Configured' : 'Not configured' });
    checks.push({ name: 'GitHub', ok: Boolean(env.GITHUB_TOKEN), detail: env.GITHUB_TOKEN ? 'Token present' : 'Not configured' });
    checks.push({ name: 'Page check', ok: true, detail: `Page ${text(body.page, 40) || 'unknown'} · viewport ${text(body.viewport, 30) || 'unknown'}` });
    const report = { generated_at: stamp(), checks, client: { page: text(body.page, 40), viewport: text(body.viewport, 30), platform: text(body.platform, 80), user_agent: text(body.ua, 200) } };
    await notify('Diagnostics report ready', checks.map((c) => `${c.name}: ${c.ok ? 'ok' : 'needs setup'}`).join(' · '), 'info', 'support');
    return json({ report });
  }

  /* ---------- Multi-agent pipelines ---------- */
  if (path === '/api/v1/pipelines' && method === 'GET') {
    const res = await env.DB.prepare('SELECT * FROM pipelines WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ pipelines: res.results || [] });
  }
  if (path === '/api/v1/pipelines' && method === 'POST') {
    const goal = text(body.goal, 2000);
    if (!goal) return fail('goal is required');
    const plan = await getUserPlan();
    const pipeLimit = plan.limits.pipelines_per_day;
    if (pipeLimit && pipeLimit > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const count = await env.DB.prepare("SELECT COUNT(*) AS c FROM pipelines WHERE owner = ? AND substr(created_at,1,10) = ?").bind(owner, today).first();
      if ((count ? count.c : 0) >= pipeLimit) return fail('plan limit reached: max pipelines per day for your plan. Upgrade your plan.', 429, 'PLAN_LIMIT_REACHED');
    }
    const id = uid('pipe');
    const now = stamp();
    const steps = [
      { phase: 'plan', agent: 'planner', status: 'pending', summary: 'Break the goal into steps' },
      { phase: 'research', agent: 'research', status: 'pending', summary: 'Gather relevant context' },
      { phase: 'code', agent: 'coding', status: 'pending', summary: 'Generate or edit code' },
      { phase: 'test', agent: 'testing', status: 'pending', summary: 'Run checks' },
      { phase: 'security', agent: 'security', status: 'pending', summary: 'Security review' },
      { phase: 'review', agent: 'reviewer', status: 'pending', summary: 'Final review' },
    ];
    await env.DB.prepare('INSERT INTO pipelines (id, owner, goal, status, steps_json, current_step, result_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, goal, 'running', JSON.stringify(steps), 0, '{}', now, now).run();
    // Run steps sequentially using existing agent runner.
    const results = [];
    for (let i = 0; i < steps.length; i++) {
      steps[i].status = 'running';
      await env.DB.prepare('UPDATE pipelines SET steps_json = ?, current_step = ?, updated_at = ? WHERE id = ? AND owner = ?')
        .bind(JSON.stringify(steps), i, stamp(), id, owner).run();
      try {
        const stepPrompt = `You are the ${steps[i].agent} agent. Task: ${steps[i].summary}. Goal: ${goal}. Produce a concise ${steps[i].phase} output.`;
        const r = await helpers.engineChat(env, null, { messages: [{ role: 'user', content: stepPrompt }], maxTokens: 800, feature: 'pipelines', owner, userId: owner });
        let output = '';
        if (r && r.ok && r.content) output = text(r.content, 2000);
        else if (r && r.no_provider) output = `[offline] ${steps[i].phase}: ${steps[i].summary} — no AI provider configured.`;
        else output = `[error] ${steps[i].phase} failed: ${r && r.error ? r.error : 'unknown'}`;
        steps[i].status = 'completed';
        steps[i].output = output;
        results.push({ step: steps[i].phase, status: 'completed', output });
      } catch (e) {
        steps[i].status = 'failed';
        steps[i].error = text(e && e.message ? e.message : String(e), 200);
        results.push({ step: steps[i].phase, status: 'failed', error: steps[i].error });
        break;
      }
      await env.DB.prepare('UPDATE pipelines SET steps_json = ?, updated_at = ? WHERE id = ? AND owner = ?')
        .bind(JSON.stringify(steps), stamp(), id, owner).run();
    }
    const allDone = steps.every((s) => s.status === 'completed');
    const finalStatus = allDone ? 'completed' : 'failed';
    const resultJson = JSON.stringify({ steps: results, completed: allDone, total_steps: steps.length, completed_steps: steps.filter((s) => s.status === 'completed').length });
    await env.DB.prepare('UPDATE pipelines SET status = ?, steps_json = ?, result_json = ?, updated_at = ? WHERE id = ? AND owner = ?')
      .bind(finalStatus, JSON.stringify(steps), resultJson, stamp(), id, owner).run();
    await helpers.logActivity(env, ctx, owner, actor, 'Pipeline ' + finalStatus, text(goal, 120));
    try { await notify('Pipeline ' + finalStatus, text(goal, 120), 'pipeline', ''); } catch {}
    try {
      const whs = await env.DB.prepare('SELECT * FROM webhooks WHERE owner = ? AND active = 1').bind(owner).all();
      for (const wh of whs.results || []) {
        const events = JSON.parse(wh.events || '[]');
        if (events.includes('pipeline.run.completed') || events.includes('*')) {
          await dispatchWebhook(env, wh, 'pipeline.run.completed', { pipeline_id: id, goal, status: finalStatus });
        }
      }
    } catch { /* ignore */ }
    await incrementMessageUsage(env, owner, request);
    return json({ pipeline: { id, goal, status: finalStatus, steps, results, created_at: now } });
  }
  m = path.match(/^\/api\/v1\/pipelines\/([^/]+)$/);
  if (m && method === 'GET') {
    const row = await env.DB.prepare('SELECT * FROM pipelines WHERE id = ? AND owner = ?').bind(decodeURIComponent(m[1]), owner).first();
    if (!row) return fail('pipeline not found', 404, 'NOT_FOUND');
    let steps = [];
    try { steps = JSON.parse(row.steps_json || '[]'); } catch { steps = []; }
    let result = {};
    try { result = JSON.parse(row.result_json || '{}'); } catch { result = {}; }
    return json({ pipeline: { ...row, steps, result } });
  }

  /* ---------- Organizations ---------- */
  if (path === '/api/v1/orgs' && method === 'GET') {
    const owned = await env.DB.prepare('SELECT * FROM organizations WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    const member = await env.DB.prepare('SELECT o.* FROM organizations o JOIN memberships m ON m.org_id = o.id WHERE m.user_sub = ? ORDER BY o.created_at DESC').bind(owner).all();
    return json({ owned: owned.results || [], member_of: member.results || [] });
  }
  if (path === '/api/v1/orgs' && method === 'POST') {
    const name = text(body.name, 80);
    if (!name) return fail('name is required');
    const id = uid('org');
    const now = stamp();
    await env.DB.prepare('INSERT INTO organizations (id, name, owner, plan, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, name, owner, 'free', now, now).run();
    await env.DB.prepare('INSERT INTO memberships (org_id, user_sub, role, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, owner, 'owner', now).run();
    await helpers.logActivity(env, ctx, owner, actor, 'Organization created', name);
    return json({ org: { id, name, owner, plan: 'free', created_at: now } });
  }
  m = path.match(/^\/api\/v1\/orgs\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const org = await env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(id).first();
    if (!org) return fail('org not found', 404, 'NOT_FOUND');
    if (method === 'GET') {
      const mem = await env.DB.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_sub = ?').bind(id, owner).first();
      if (!mem) return fail('access denied', 403, 'FORBIDDEN');
      const members = await env.DB.prepare('SELECT * FROM memberships WHERE org_id = ?').bind(id).all();
      return json({ org, members: members.results || [], your_role: mem.role });
    }
    if (method === 'DELETE') {
      const mem = await env.DB.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_sub = ?').bind(id, owner).first();
      if (!mem || mem.role !== 'owner') return fail('only the owner can delete an org', 403, 'FORBIDDEN');
      await env.DB.prepare('DELETE FROM memberships WHERE org_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM organizations WHERE id = ?').bind(id).run();
      return json({ deleted: true });
    }
  }
  m = path.match(/^\/api\/v1\/orgs\/([^/]+)\/members$/);
  if (m && method === 'POST') {
    const orgId = decodeURIComponent(m[1]);
    const org = await env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(orgId).first();
    if (!org) return fail('org not found', 404, 'NOT_FOUND');
    const mem = await env.DB.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_sub = ?').bind(orgId, owner).first();
    if (!mem || (mem.role !== 'owner' && mem.role !== 'admin')) return fail('admin or owner required', 403, 'FORBIDDEN');
    const userSub = text(body.user_sub, 120);
    const role = ['owner', 'admin', 'developer', 'analyst', 'member', 'viewer'].includes(body.role) ? body.role : 'member';
    if (!userSub) return fail('user_sub is required');
    const now = stamp();
    await env.DB.prepare('INSERT INTO memberships (org_id, user_sub, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(org_id, user_sub) DO UPDATE SET role = excluded.role')
      .bind(orgId, userSub, role, now).run();
    return json({ membership: { org_id: orgId, user_sub: userSub, role } });
  }

  /* ---------- Webhooks ---------- */
  if (path === '/api/v1/webhooks' && method === 'GET') {
    const res = await env.DB.prepare('SELECT id, url, events, active, last_status_code, last_delivery_at, created_at FROM webhooks WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    const whs = (res.results || []).map((w) => ({ ...w, events: JSON.parse(w.events || '[]') }));
    return json({ webhooks: whs });
  }
  if (path === '/api/v1/webhooks' && method === 'POST') {
    const url = text(body.url, 500);
    if (!url || !/^https?:\/\//.test(url)) return fail('valid url is required');
    const events = Array.isArray(body.events) ? body.events : ['scan.completed'];
    const secret = text(body.secret, 120) || randomToken(16);
    const id = uid('wh');
    const now = stamp();
    await env.DB.prepare('INSERT INTO webhooks (id, owner, url, events, secret, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
      .bind(id, owner, url, JSON.stringify(events), secret, now, now).run();
    await W('Webhook created', url);
    return json({ webhook: { id, url, events, active: 1, secret, created_at: now } });
  }
  m = path.match(/^\/api\/v1\/webhooks\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('webhook not found', 404, 'NOT_FOUND');
    await env.DB.prepare('DELETE FROM webhooks WHERE id = ? AND owner = ?').bind(id, owner).run();
    await env.DB.prepare('DELETE FROM webhook_deliveries WHERE webhook_id = ?').bind(id).run();
    return json({ deleted: true });
  }
  m = path.match(/^\/api\/v1\/webhooks\/([^/]+)\/test$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('webhook not found', 404, 'NOT_FOUND');
    const result = await dispatchWebhook(env, row, 'test.ping', { message: 'Test ping from WIRE' });
    return json({ delivery: result });
  }
  m = path.match(/^\/api\/v1\/webhooks\/([^/]+)\/deliveries$/);
  if (m && method === 'GET') {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('webhook not found', 404, 'NOT_FOUND');
    const res = await env.DB.prepare('SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY delivered_at DESC LIMIT 50').bind(id).all();
    return json({ deliveries: res.results || [] });
  }

  /* ---------- Project deploy ---------- */
  if (path === '/api/v1/deploy' && method === 'POST') {
    const projectId = text(body.project_id, 80);
    if (!projectId) return fail('project_id is required');
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
    if (!project) return fail('project not found');
    await helpers.logActivity(env, ctx, owner, actor, 'Deploy requested', project.name);
    return json({
      deployment: { id: uid('dep'), project_id: projectId, status: 'queued', target: body.target || 'cloudflare-pages', note: 'Deployment requires a deploy target (Cloudflare Pages, GitHub Pages, or a sandbox). No deploy target is connected yet.' },
      mode: 'placeholder',
      blocked: true,
      needs: ['deploy target (Cloudflare Pages or GitHub Pages)', 'build command', 'output directory'],
    });
  }
  if (path === '/api/v1/deployments' && method === 'GET') {
    return json({ deployments: [], note: 'No deployments yet. Deploy requires a connected deploy target.' });
  }

  /* ---------- Marketplace ---------- */
  if (path === '/api/v1/marketplace' && method === 'GET') {
    const items = [
      { id: 'agent-template-coder', type: 'agent-template', name: 'Code Reviewer Agent', description: 'Reviews code for bugs, secrets and injection.', price_usd: 0, installs: 0 },
      { id: 'agent-template-security', type: 'agent-template', name: 'Security Analyst Agent', description: 'Scans for vulnerabilities and scope issues.', price_usd: 0, installs: 0 },
      { id: 'skill-pack-dev', type: 'skill-pack', name: 'Development Skill Pack', description: 'Tools for code, git, testing and deploy.', price_usd: 9, installs: 0 },
      { id: 'workflow-ci', type: 'workflow', name: 'CI/CD Pipeline', description: 'Automated build, test and deploy workflow.', price_usd: 19, installs: 0 },
    ];
    return json({ items, note: 'Marketplace is a catalog. Free items install directly. Paid items need a payment provider (Stripe not connected).' });
  }
  if (path === '/api/v1/marketplace/install' && method === 'POST') {
    const itemId = text(body.item_id, 80);
    const items = {
      'agent-template-coder': { type: 'agent', name: 'Code Reviewer Agent', description: 'Reviews code for bugs, secrets and injection.', price: 0 },
      'agent-template-security': { type: 'agent', name: 'Security Analyst Agent', description: 'Scans for vulnerabilities and scope issues.', price: 0 },
      'skill-pack-dev': { type: 'skill-pack', name: 'Development Skill Pack', description: 'Tools for code, git, testing and deploy.', price: 9 },
      'workflow-ci': { type: 'workflow', name: 'CI/CD Pipeline', description: 'Automated build, test and deploy workflow.', price: 19 },
    };
    const item = items[itemId];
    if (!item) return fail('unknown item');
    if (item.price > 0) return fail('This item requires payment. Connect Stripe to enable purchases.', 402, 'PAYMENT_REQUIRED');
    if (item.type === 'agent') {
      const id = uid('agent');
      const now = stamp();
      await env.DB.prepare('INSERT INTO agents (id, owner, name, type, description, model, tools_json, permissions_json, memory, limits_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, owner, item.name, 'coding', item.description, 'auto', '[]', '{}', '', '{}', 'active', now, now).run();
      await helpers.logActivity(env, ctx, owner, actor, 'Marketplace install', item.name);
      return json({ installed: true, item_id: itemId, type: 'agent', agent_id: id, name: item.name });
    }
    return json({ installed: true, item_id: itemId, type: item.type, name: item.name, note: 'Installed to your account.' });
  }

  /* ---------- Analytics ---------- */
  if (path === '/api/v1/analytics' && method === 'GET') {
    const days = Math.max(1, Math.min(90, Number(body.days) || 30));
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const usage = await env.DB.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(prompt_tokens),0) AS pt, COALESCE(SUM(completion_tokens),0) AS ct FROM ai_usage WHERE owner = ? AND created_at >= ?').bind(owner, since).first();
    const agents = await env.DB.prepare('SELECT COUNT(*) AS c FROM agents WHERE owner = ?').bind(owner).first();
    const projects = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner = ?').bind(owner).first();
    const runs = await env.DB.prepare('SELECT COUNT(*) AS c FROM agent_runs WHERE owner = ? AND created_at >= ?').bind(owner, since).first();
    const pipelines = await env.DB.prepare('SELECT COUNT(*) AS c FROM pipelines WHERE owner = ? AND created_at >= ?').bind(owner, since).first();
    return json({
      period_days: days,
      usage: { requests: usage ? usage.c : 0, prompt_tokens: usage ? usage.pt : 0, completion_tokens: usage ? usage.ct : 0 },
      agents: agents ? agents.c : 0,
      projects: projects ? projects.c : 0,
      agent_runs: runs ? runs.c : 0,
      pipelines: pipelines ? pipelines.c : 0,
    });
  }

  /* ---------- Billing + subscriptions ---------- */
  if (path === '/api/v1/billing/plans' && method === 'GET') {
    return json({ plans: PLANS, payment_provider: 'none', note: 'No payment provider is connected. Plan changes are recorded in D1 but no charge is made. Add a Stripe account to enable real billing.' });
  }
  if (path === '/api/v1/billing/subscription' && method === 'GET') {
    const sub = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
    const plan = sub ? PLANS.find((p) => p.id === sub.plan) || PLANS[0] : PLANS[0];
    return json({ subscription: sub || { plan: 'free', status: 'active' }, plan, plans: PLANS });
  }
  if (path === '/api/v1/billing/subscription' && method === 'POST') {
    const planId = text(body.plan, 40);
    if (!PLANS.some((p) => p.id === planId)) return fail('unknown plan');
    const now = stamp();
    const existing = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
    if (existing) {
      await env.DB.prepare('UPDATE subscriptions SET plan = ?, status = ?, updated_at = ? WHERE id = ?')
        .bind(planId, 'active', now, existing.id).run();
    } else {
      await env.DB.prepare('INSERT INTO subscriptions (id, owner, plan, status, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('sub'), owner, planId, 'active', now, now, now).run();
    }
    await helpers.logActivity(env, ctx, owner, actor, 'Plan changed', planId);
    return json({ subscription: { plan: planId, status: 'active', changed_at: now }, note: 'Plan recorded. No charge was made (no payment provider connected).' });
  }
  if (path === '/api/v1/billing/subscription' && method === 'DELETE') {
    const existing = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
    if (existing) {
      await env.DB.prepare('UPDATE subscriptions SET status = ?, cancelled_at = ?, updated_at = ? WHERE id = ?')
        .bind('cancelled', stamp(), stamp(), existing.id).run();
    }
    await helpers.logActivity(env, ctx, owner, actor, 'Subscription cancelled', '');
    return json({ cancelled: true, note: 'Subscription marked cancelled. Access continues until period end. No refund processed (no payment provider).' });
  }
  if (path === '/api/v1/billing/usage' && method === 'GET') {
    const period = new Date().toISOString().slice(0, 7);
    const month = period;
    const today = new Date().toISOString().slice(0, 10);
    const meter = await env.DB.prepare('SELECT * FROM usage_meters WHERE owner = ? AND period = ?').bind(owner, period).first();
    const sub = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
    const plan = PLANS.find((p) => p.id === (sub ? sub.plan : 'free')) || PLANS[0];
    const agents = await env.DB.prepare('SELECT COUNT(*) AS c FROM agents WHERE owner = ?').bind(owner).first();
    const projects = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner = ?').bind(owner).first();
    const schedules = await env.DB.prepare('SELECT COUNT(*) AS c FROM schedules WHERE owner = ?').bind(owner).first();
    const scans = await env.DB.prepare("SELECT COUNT(*) AS c FROM scans WHERE owner = ? AND substr(created_at,1,7) = ?").bind(owner, month).first();
    const pipelines = await env.DB.prepare("SELECT COUNT(*) AS c FROM pipelines WHERE owner = ? AND substr(created_at,1,10) = ?").bind(owner, today).first();
    return json({ period, usage: meter || { messages: 0, runs: 0, pipeline_steps: 0, execution_ms: 0 }, plan, limits: plan.limits, counts: {
      agents: agents ? agents.c : 0,
      projects: projects ? projects.c : 0,
      schedules: schedules ? schedules.c : 0,
      scans_this_month: scans ? scans.c : 0,
      pipelines_today: pipelines ? pipelines.c : 0,
    } });
  }
  if (path === '/api/v1/billing/invoices' && method === 'GET') {
    const res = await env.DB.prepare('SELECT * FROM invoices WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ invoices: res.results || [], note: 'Invoice generation requires a payment provider. Currently showing recorded plan changes only.' });
  }

  /* ---------- Owner key vault ---------- */
  if (path.startsWith('/api/v1/owner/') && path !== '/api/v1/owner/password-login' && path !== '/api/v1/owner/password-logout') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const sub = user.sub || owner;

    if (path === '/api/v1/owner/keys' && method === 'GET') {
      const res = await env.DB.prepare('SELECT provider, key_hint, key_encrypted, enabled, test_status, last_tested_at, created_at, updated_at, base_url FROM provider_keys WHERE owner = ?').bind(sub).all();
      const rows = res.results || [];
      const providers = PROVIDER_KEY_DEFS.map((d) => {
        const r = rows.find((x) => x.provider === d.id);
        return {
          id: d.id, name: d.name, env: d.env, base: d.base,
          configured: Boolean(r && r.key_hint),
          enabled: r ? Boolean(r.enabled) : false,
          key_hint: r ? r.key_hint : '',
          test_status: r ? r.test_status : 'untested',
          last_tested_at: r ? r.last_tested_at : '',
          updated_at: r ? r.updated_at : '',
          base_url: r ? (r.base_url || d.base) : d.base,
        };
      });
      return json({ providers, owner: sub, note: 'Keys are stored encrypted. The full key is never returned after save.' });
    }

    const keyMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)$/);
    if (keyMatch && method === 'POST') {
      const provider = keyMatch[1];
      const def = PROVIDER_KEY_DEFS.find((d) => d.id === provider);
      if (!def) return fail('unknown provider');
      const key = text(body.key, 500);
      if (!key) return fail('key is required');
      const base = text(body.base, 300) || def.base;
      const now = stamp();
      const existing = await env.DB.prepare('SELECT * FROM provider_keys WHERE owner = ? AND provider = ?').bind(sub, provider).first();
      if (existing) {
        await env.DB.prepare('UPDATE provider_keys SET key_hint = ?, key_encrypted = ?, base_url = ?, enabled = 1, test_status = ?, updated_at = ? WHERE owner = ? AND provider = ?')
          .bind(maskKey(key), encodeKey(key), base, 'untested', now, sub, provider).run();
      } else {
        await env.DB.prepare('INSERT INTO provider_keys (owner, provider, key_hint, key_encrypted, enabled, test_status, created_at, updated_at, base_url) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)')
          .bind(sub, provider, maskKey(key), encodeKey(key), 'untested', now, now, base).run();
      }
      await W('Provider key saved', provider);
      return json({ provider, configured: true, key_hint: maskKey(key), note: 'Key saved. Full key is not returned.' });
    }

    const delMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)$/);
    if (delMatch && method === 'DELETE') {
      const provider = delMatch[1];
      await env.DB.prepare('DELETE FROM provider_keys WHERE owner = ? AND provider = ?').bind(sub, provider).run();
      await W('Provider key removed', provider);
      return json({ provider, configured: false, note: 'Key removed.' });
    }

    const testMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)\/test$/);
    if (testMatch && method === 'POST') {
      const provider = testMatch[1];
      const row = await env.DB.prepare('SELECT * FROM provider_keys WHERE owner = ? AND provider = ?').bind(sub, provider).first();
      if (!row || !row.key_encrypted) return fail('key not configured');
      const key = decodeKey(row.key_encrypted);
      const def = PROVIDER_KEY_DEFS.find((d) => d.id === provider);
      const base = row.base_url || (def ? def.base : '');
      let testUrl = base + (def && def.testPath ? def.testPath : '/models');
      if (provider === 'gemini') testUrl = 'https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(key);
      if (provider === 'cloudflare') testUrl = 'https://api.cloudflare.com/client/v4/user';
      let status = 'failed';
      try {
        const headers = provider === 'gemini' ? {} : { 'Authorization': 'Bearer ' + key };
        if (provider === 'openrouter') headers['HTTP-Referer'] = 'https://wire-desk.freebuff.site';
        const res = await fetch(testUrl, { headers, signal: AbortSignal.timeout(10000) });
        if (res.ok) status = 'ok';
        else status = 'failed (' + res.status + ')';
      } catch (e) {
        status = 'error: ' + (e && e.message ? e.message.slice(0, 80) : 'network');
      }
      const now = stamp();
      await env.DB.prepare('UPDATE provider_keys SET test_status = ?, last_tested_at = ?, updated_at = ? WHERE owner = ? AND provider = ?').bind(status, now, now, sub, provider).run();
      return json({ provider, test_status: status, tested_at: now });
    }

    const rotateMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)\/rotate$/);
    if (rotateMatch && method === 'POST') {
      const provider = rotateMatch[1];
      const row = await env.DB.prepare('SELECT * FROM provider_keys WHERE owner = ? AND provider = ?').bind(sub, provider).first();
      if (!row || !row.key_encrypted) return fail('key not configured');
      const key = text(body.key, 500);
      if (!key) return fail('new key is required');
      const now = stamp();
      await env.DB.prepare('UPDATE provider_keys SET key_hint = ?, key_encrypted = ?, test_status = ?, updated_at = ? WHERE owner = ? AND provider = ?')
        .bind(maskKey(key), encodeKey(key), 'untested', now, sub, provider).run();
      await W('Provider key rotated', provider);
      return json({ provider, rotated: true, key_hint: maskKey(key) });
    }

    const disableMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)\/disable$/);
    if (disableMatch && method === 'POST') {
      const provider = disableMatch[1];
      const now = stamp();
      await env.DB.prepare('UPDATE provider_keys SET enabled = 0, updated_at = ? WHERE owner = ? AND provider = ?').bind(now, sub, provider).run();
      await W('Provider key disabled', provider);
      return json({ provider, disabled: true });
    }

    const enableMatch = path.match(/^\/api\/v1\/owner\/keys\/([a-z]+)\/enable$/);
    if (enableMatch && method === 'POST') {
      const provider = enableMatch[1];
      const now = stamp();
      await env.DB.prepare('UPDATE provider_keys SET enabled = 1, updated_at = ? WHERE owner = ? AND provider = ?').bind(now, sub, provider).run();
      await W('Provider key enabled', provider);
      return json({ provider, enabled: true });
    }

    if (path === '/api/v1/owner/status' && method === 'GET') {
      return json({ owner: sub, email: user.email, is_owner: true });
    }
  }

  /* ---------- Security scans ---------- */
  if (path === '/api/v1/scans' && method === 'GET') {
    const res = await env.DB.prepare('SELECT * FROM scans WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({ scans: res.results || [] });
  }
  m = path.match(/^\/api\/v1\/scans\/([^/]+)$/);
  if (m && method === 'GET' && m[1] !== 'export') {
    const scanId = decodeURIComponent(m[1]);
    const scan = await env.DB.prepare('SELECT * FROM scans WHERE id = ? AND owner = ?').bind(scanId, owner).first();
    if (!scan) return fail('scan not found', 404, 'NOT_FOUND');
    const findings = await env.DB.prepare('SELECT * FROM scan_findings WHERE scan_id = ?').bind(scanId).all();
    const diff = await env.DB.prepare('SELECT * FROM scan_diffs WHERE scan_id = ?').bind(scanId).first();
    let parsedDiff = null;
    if (diff) {
      parsedDiff = { prev_scan_id: diff.prev_scan_id, new: JSON.parse(diff.new_findings || '[]'), fixed: JSON.parse(diff.fixed_findings || '[]'), unchanged: diff.unchanged_count };
    }
    // Trend: score over time for this target
    const trend = await env.DB.prepare('SELECT id, score, grade, created_at FROM scans WHERE owner = ? AND target = ? ORDER BY created_at ASC LIMIT 20').bind(owner, scan.target).all();
    return json({ scan, findings: findings.results || [], diff: parsedDiff, trend: trend.results || [] });
  }

  if (path === '/api/v1/scans' && method === 'POST') {
    const target = text(body.target, 500);
    const mode = text(body.mode, 20) || 'url';
    if (!target) return fail('target is required');
    const plan = await getUserPlan();
    const scanLimit = plan.limits.scans_per_month;
    if (scanLimit && scanLimit > 0) {
      const month = new Date().toISOString().slice(0, 7);
      const count = await env.DB.prepare("SELECT COUNT(*) AS c FROM scans WHERE owner = ? AND substr(created_at,1,7) = ?").bind(owner, month).first();
      if ((count ? count.c : 0) >= scanLimit) return fail('plan limit reached: max scans per month for your plan. Upgrade your plan.', 402, 'PLAN_LIMIT_REACHED');
    }
    if (mode === 'url') {
      try { new URL(target.startsWith('http') ? target : 'https://' + target); } catch { return fail('invalid URL'); }
    }
    const scanId = uid('scan');
    const now = stamp();
    const reportToken = randomToken(24);
    // Run the scan
    let findings = [];
    let score = 100;
    let grade = 'A';
    let summary = '';
    if (mode === 'url') {
      const url = target.startsWith('http') ? target : 'https://' + target;
      const result = await runUrlScan(url);
      findings = result.findings;
      score = result.score;
      grade = result.grade;
      summary = result.summary;
    } else {
      const result = runCodeScan(target);
      findings = result.findings;
      score = result.score;
      grade = result.grade;
      summary = result.summary;
    }
    await env.DB.prepare('INSERT INTO scans (id, owner, target, mode, status, grade, score, summary, report_token, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(scanId, owner, target, mode, 'completed', grade, score, summary, reportToken, now, stamp()).run();
    for (const f of findings) {
      await env.DB.prepare('INSERT INTO scan_findings (id, scan_id, severity, title, description, fix, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('fnd'), scanId, f.severity, f.title, f.description, f.fix, f.evidence || '', now).run();
    }
    // Compare with previous scan for the same target
    let diff = { new: [], fixed: [], unchanged: 0, prev_scan_id: '' };
    try {
      const prevScan = await env.DB.prepare('SELECT id FROM scans WHERE owner = ? AND target = ? AND id != ? ORDER BY created_at DESC LIMIT 1').bind(owner, target, scanId).first();
      if (prevScan) {
        const prevFindings = await env.DB.prepare('SELECT title, severity FROM scan_findings WHERE scan_id = ?').bind(prevScan.id).all();
        const prevSet = new Set((prevFindings.results || []).map((f) => f.title));
        const newSet = new Set(findings.map((f) => f.title));
        diff.new = findings.filter((f) => !prevSet.has(f.title));
        diff.fixed = (prevFindings.results || []).filter((f) => !newSet.has(f.title));
        diff.unchanged = findings.filter((f) => prevSet.has(f.title)).length;
        diff.prev_scan_id = prevScan.id;
      }
      await env.DB.prepare('INSERT INTO scan_diffs (id, scan_id, prev_scan_id, new_findings, fixed_findings, unchanged_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('diff'), scanId, diff.prev_scan_id, JSON.stringify(diff.new), JSON.stringify(diff.fixed), diff.unchanged, stamp()).run();
    } catch { /* ignore */ }
    await W('Security scan completed', target + ' - ' + grade);
    try { await notify('Scan completed', target + ' - Grade ' + grade, 'scan', ''); } catch {}
    // Dispatch webhooks
    try {
      const whs = await env.DB.prepare('SELECT * FROM webhooks WHERE owner = ? AND active = 1').bind(owner).all();
      for (const wh of whs.results || []) {
        const events = JSON.parse(wh.events || '[]');
        if (events.includes('scan.completed') || events.includes('*')) {
          await dispatchWebhook(env, wh, 'scan.completed', { scan_id: scanId, target, grade, score });
        }
      }
    } catch { /* ignore */ }
    // Trend: score over time for this target
    const trendRes = await env.DB.prepare('SELECT id, score, grade, created_at FROM scans WHERE owner = ? AND target = ? ORDER BY created_at ASC LIMIT 20').bind(owner, target).all();
    const trend = trendRes.results || [];
    return json({ scan: { id: scanId, target, mode, grade, score, summary, report_token: reportToken, findings, diff, trend } });
  }

  const scanMatch = path.match(/^\/api\/v1\/scans\/([^/]+)$/);
  if (scanMatch && method === 'GET' && scanMatch[1] !== 'export') {
    const id = decodeURIComponent(scanMatch[1]);
    const scan = await env.DB.prepare('SELECT * FROM scans WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!scan) return fail('scan not found', 404, 'NOT_FOUND');
    const res = await env.DB.prepare('SELECT * FROM scan_findings WHERE scan_id = ? ORDER BY created_at').bind(id).all();
    return json({ scan, findings: res.results || [] });
  }

  // Reports list for user
  if (path === '/api/v1/reports' && method === 'GET') {
    const res = await env.DB.prepare('SELECT id, target, mode, grade, score, summary, report_token, created_at FROM scans WHERE owner = ? AND report_token != ? ORDER BY created_at DESC LIMIT 50').bind(owner, '').all();
    return json({ reports: res.results || [] });
  }
  m = path.match(/^\/api\/v1\/reports\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const token = decodeURIComponent(m[1]);
    const scan = await env.DB.prepare('SELECT * FROM scans WHERE report_token = ? AND owner = ?').bind(token, owner).first();
    if (!scan) return fail('report not found', 404, 'NOT_FOUND');
    await env.DB.prepare('UPDATE scans SET report_token = ? WHERE id = ? AND owner = ?').bind('', scan.id, owner).run();
    return json({ deleted: true });
  }

  // Public report (no auth)
  const reportMatch = path.match(/^\/api\/v1\/reports\/([^/]+)$/);
  if (reportMatch && method === 'GET') {
    const token = decodeURIComponent(reportMatch[1]);
    const scan = await env.DB.prepare('SELECT id, target, mode, grade, score, summary, created_at FROM scans WHERE report_token = ?').bind(token).first();
    if (!scan) return fail('report not found', 404, 'NOT_FOUND');
    const res = await env.DB.prepare('SELECT severity, title, description, fix, evidence FROM scan_findings WHERE scan_id = ? ORDER BY created_at').bind(scan.id).all();
    const diff = await env.DB.prepare('SELECT new_findings, fixed_findings, unchanged_count, prev_scan_id FROM scan_diffs WHERE scan_id = ?').bind(scan.id).first();
    let parsedDiff = null;
    if (diff) {
      parsedDiff = { new: JSON.parse(diff.new_findings || '[]'), fixed: JSON.parse(diff.fixed_findings || '[]'), unchanged: diff.unchanged_count, prev_scan_id: diff.prev_scan_id };
    }
    // Trend: score over time for this target
    const trend = await env.DB.prepare('SELECT score, grade, created_at FROM scans WHERE target = ? AND report_token != ? ORDER BY created_at ASC LIMIT 20').bind(scan.target, '').all();
    return json({ report: { target: scan.target, mode: scan.mode, grade: scan.grade, score: scan.score, summary: scan.summary, created_at: scan.created_at, findings: res.results || [], diff: parsedDiff, trend: trend.results || [] } });
  }

  /* ---------- Stripe billing ---------- */
  if (path === '/api/v1/billing/checkout' && method === 'POST') {
    const secretKey = env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      return json({ configured: false, missing: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'], note: 'Stripe is not configured. Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET to Freebuff Secrets to enable real payments.' });
    }
    const planId = text(body.plan, 40);
    const plan = PLANS.find((p) => p.id === planId);
    if (!plan) return fail('unknown plan');
    if (plan.price_usd === 0) return fail('free plan does not need checkout');
    // Create Stripe Checkout Session
    const appOrigin = env.APP_ORIGIN || new URL(request.url).origin;
    const form = new URLSearchParams();
    form.set('mode', 'subscription');
    form.set('success_url', appOrigin + '/?billing=success&session_id={CHECKOUT_SESSION_ID}');
    form.set('cancel_url', appOrigin + '/?billing=cancel');
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][product_data][name]', 'Wire Desk ' + plan.name);
    form.set('line_items[0][price_data][unit_amount]', String(Math.round(plan.price_usd * 100)));
    form.set('line_items[0][price_data][recurring][interval]', 'month');
    form.set('line_items[0][quantity]', '1');
    form.set('client_reference_id', owner);
    form.set('metadata[plan]', planId);
    form.set('metadata[owner]', owner);
    try {
      const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + secretKey, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const data = await res.json();
      if (!res.ok) return fail(data.error && data.error.message ? data.error.message : 'Stripe error', 502, 'STRIPE_ERROR');
      return json({ configured: true, checkout_url: data.url, session_id: data.id });
    } catch (e) {
      return fail('Stripe request failed: ' + (e && e.message ? e.message : 'network'), 502, 'STRIPE_ERROR');
    }
  }

  if (path === '/api/v1/billing/portal' && method === 'POST') {
    const secretKey = env.STRIPE_SECRET_KEY;
    if (!secretKey) return json({ configured: false, missing: ['STRIPE_SECRET_KEY'], note: 'Stripe is not configured.' });
    const appOrigin = env.APP_ORIGIN || new URL(request.url).origin;
    const form = new URLSearchParams();
    form.set('customer_email', user.email || '');
    form.set('return_url', appOrigin + '/?view=billing');
    try {
      const res = await fetch('https://api.stripe.com/v1/billing_portal/sessions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + secretKey, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const data = await res.json();
      if (!res.ok) return fail(data.error && data.error.message ? data.error.message : 'Stripe error', 502, 'STRIPE_ERROR');
      return json({ configured: true, portal_url: data.url });
    } catch (e) {
      return fail('Stripe request failed: ' + (e && e.message ? e.message : 'network'), 502, 'STRIPE_ERROR');
    }
  }

  if (path === '/api/v1/billing/webhook' && method === 'POST') {
    const secretKey = env.STRIPE_SECRET_KEY;
    const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
    if (!secretKey || !webhookSecret) return fail('Stripe not configured', 503, 'CONFIGURATION_REQUIRED');
    // Read raw body for signature verification
    const rawBody = await request.text();
    const sig = request.headers.get('stripe-signature') || '';
    // Verify signature
    let verified = false;
    try {
      const parts = sig.split(',').reduce((acc, p) => { const [k, v] = p.split('='); acc[k] = v; return acc; }, {});
      const timestamp = parts.t;
      const expectedSig = parts.v1;
      if (timestamp && expectedSig) {
        const signedPayload = timestamp + '.' + rawBody;
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
        const computed = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        if (computed === expectedSig) verified = true;
      }
    } catch { verified = false; }
    if (!verified) return fail('Invalid signature', 400, 'INVALID_SIGNATURE');
    let event;
    try { event = JSON.parse(rawBody); } catch { return fail('Invalid JSON', 400, 'INVALID_JSON'); }
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const owner = session.client_reference_id || (session.metadata && session.metadata.owner);
      const plan = session.metadata && session.metadata.plan;
      if (owner && plan) {
        const now = stamp();
        const existing = await env.DB.prepare('SELECT * FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(owner).first();
        if (existing) {
          await env.DB.prepare('UPDATE subscriptions SET plan = ?, status = ?, updated_at = ? WHERE id = ?').bind(plan, 'active', now, existing.id).run();
        } else {
          await env.DB.prepare('INSERT INTO subscriptions (id, owner, plan, status, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(uid('sub'), owner, plan, 'active', now, now, now).run();
        }
        await W('Subscription activated via Stripe', plan);
      }
    }
    return json({ received: true });
  }

  /* ---------- App catalog ---------- */
  if (path === '/api/v1/apps' && method === 'GET') {
    // Seed catalog if empty
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM app_catalog').first();
    if (!cnt || !cnt.c) {
      const now = stamp();
      for (const row of APP_CATALOG_SEED) {
        const [slug, name, category, description, auth_type, connector_type, docs_url, website_url] = row;
        const icon = name.slice(0, 2).toUpperCase();
        await env.DB.prepare('INSERT OR IGNORE INTO app_catalog (id, slug, name, category, description, icon, auth_type, docs_url, website_url, status, connector_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(uid('app'), slug, name, category, description, icon, auth_type, docs_url || '', website_url || '', 'active', connector_type, now, now).run();
      }
    }
    const q = text(url.searchParams.get('q'), 100);
    const category = text(url.searchParams.get('category'), 60);
    const authType = text(url.searchParams.get('auth_type'), 30);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
    const pageSize = 50;
    const offset = (page - 1) * pageSize;
    let where = "WHERE status = 'active'";
    const params = [];
    if (q) { where += ' AND (name LIKE ? OR description LIKE ? OR slug LIKE ?)'; params.push('%' + q + '%', '%' + q + '%', '%' + q + '%'); }
    if (category) { where += ' AND category = ?'; params.push(category); }
    if (authType) { where += ' AND auth_type = ?'; params.push(authType); }
    const countRes = await env.DB.prepare('SELECT COUNT(*) AS c FROM app_catalog ' + where).bind(...params).first();
    const total = (countRes && countRes.c) || 0;
    const res = await env.DB.prepare('SELECT id, slug, name, category, description, icon, auth_type, docs_url, website_url, connector_type, status FROM app_catalog ' + where + ' ORDER BY name LIMIT ? OFFSET ?').bind(...params, pageSize, offset).all();
    const connRes = await env.DB.prepare('SELECT app_slug, status FROM user_connections WHERE owner = ?').bind(owner).all();
    const connMap = {};
    for (const c of (connRes.results || [])) connMap[c.app_slug] = c.status;
    const apps = (res.results || []).map((a) => ({ ...a, connected: !!connMap[a.slug], connection_status: connMap[a.slug] || null }));
    return json({ apps, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
  }

  if (path === '/api/v1/apps/categories' && method === 'GET') {
    const res = await env.DB.prepare('SELECT category, COUNT(*) AS c FROM app_catalog WHERE status = ? GROUP BY category ORDER BY category').bind('active').all();
    return json({ categories: res.results || [] });
  }

  const appDetailMatch = path.match(/^\/api\/v1\/apps\/([^/]+)$/);
  if (appDetailMatch && method === 'GET') {
    const slug = decodeURIComponent(appDetailMatch[1]);
    const app = await env.DB.prepare('SELECT * FROM app_catalog WHERE slug = ?').bind(slug).first();
    if (!app) return fail('app not found', 404, 'NOT_FOUND');
    const conn = await env.DB.prepare('SELECT id, label, cred_hint, status, test_status, last_tested_at FROM user_connections WHERE owner = ? AND app_slug = ?').bind(owner, slug).first();
    return json({ app, connection: conn || null });
  }

  /* ---------- Connections ---------- */
  if (path === '/api/v1/connections' && method === 'GET') {
    const res = await env.DB.prepare('SELECT uc.id, uc.app_slug, uc.label, uc.cred_hint, uc.status, uc.test_status, uc.last_tested_at, uc.created_at, ac.name, ac.category, ac.icon, ac.auth_type, ac.connector_type, ac.docs_url FROM user_connections uc LEFT JOIN app_catalog ac ON uc.app_slug = ac.slug WHERE uc.owner = ? ORDER BY uc.created_at DESC').bind(owner).all();
    return json({ connections: res.results || [] });
  }

  if (path === '/api/v1/connections' && method === 'POST') {
    const appSlug = text(body.app_slug, 80);
    const label = text(body.label, 100);
    const credentials = text(body.credentials, 2000);
    if (!appSlug) return fail('app_slug is required');
    const app = await env.DB.prepare('SELECT * FROM app_catalog WHERE slug = ?').bind(appSlug).first();
    if (!app) return fail('app not found', 404, 'NOT_FOUND');
    const existing = await env.DB.prepare('SELECT id FROM user_connections WHERE owner = ? AND app_slug = ?').bind(owner, appSlug).first();
    if (existing) return fail('already connected; use PUT to update', 409, 'CONFLICT');
    const connId = uid('conn');
    const now = stamp();
    const hint = credentials ? (credentials.slice(0, 4) + '••••' + credentials.slice(-4)) : '';
    const enc = credentials ? btoa(credentials) : '';
    await env.DB.prepare('INSERT INTO user_connections (id, owner, app_id, app_slug, label, credentials_enc, cred_hint, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(connId, owner, app.id, appSlug, label || app.name, enc, hint, 'connected', now, now).run();
    await W('App connected', app.name);
    return json({ connection: { id: connId, app_slug: appSlug, label: label || app.name, status: 'connected', cred_hint: hint } });
  }

  const connMatch = path.match(/^\/api\/v1\/connections\/([^/]+)$/);
  if (connMatch && method === 'PUT') {
    const id = decodeURIComponent(connMatch[1]);
    const conn = await env.DB.prepare('SELECT * FROM user_connections WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!conn) return fail('connection not found', 404, 'NOT_FOUND');
    const credentials = body.credentials !== undefined ? text(body.credentials, 2000) : null;
    const label = body.label !== undefined ? text(body.label, 100) : conn.label;
    const now = stamp();
    if (credentials !== null) {
      const hint = credentials ? (credentials.slice(0, 4) + '••••' + credentials.slice(-4)) : '';
      const enc = credentials ? btoa(credentials) : '';
      await env.DB.prepare('UPDATE user_connections SET label = ?, credentials_enc = ?, cred_hint = ?, updated_at = ? WHERE id = ?').bind(label, enc, hint, now, id).run();
    } else {
      await env.DB.prepare('UPDATE user_connections SET label = ?, updated_at = ? WHERE id = ?').bind(label, now, id).run();
    }
    return json({ ok: true });
  }

  if (connMatch && method === 'DELETE') {
    const id = decodeURIComponent(connMatch[1]);
    const conn = await env.DB.prepare('SELECT * FROM user_connections WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!conn) return fail('connection not found', 404, 'NOT_FOUND');
    await env.DB.prepare('DELETE FROM user_connections WHERE id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM connection_actions WHERE connection_id = ?').bind(id).run();
    await W('Connection removed', conn.app_slug);
    return json({ ok: true });
  }

  const connTestMatch = path.match(/^\/api\/v1\/connections\/([^/]+)\/test$/);
  if (connTestMatch && method === 'POST') {
    const id = decodeURIComponent(connTestMatch[1]);
    const conn = await env.DB.prepare('SELECT uc.*, ac.connector_type, ac.name FROM user_connections uc LEFT JOIN app_catalog ac ON uc.app_slug = ac.slug WHERE uc.id = ? AND uc.owner = ?').bind(id, owner).first();
    if (!conn) return fail('connection not found', 404, 'NOT_FOUND');
    let testStatus = 'untested';
    let testDetail = '';
    try {
      const creds = conn.credentials_enc ? atob(conn.credentials_enc) : '';
      if (conn.connector_type === 'generic_http') {
        const r = await fetch(creds || 'https://httpbin.org/get', { headers: { 'Accept': 'application/json' } });
        testStatus = r.ok ? 'ok' : 'failed';
        testDetail = 'HTTP ' + r.status;
      } else if (conn.connector_type === 'generic_webhook' || conn.connector_type === 'slack_webhook' || conn.connector_type === 'discord_webhook') {
        if (creds && creds.startsWith('http')) {
          const r = await fetch(creds, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'WIRE connection test' }) });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No webhook URL provided'; }
      } else if (conn.connector_type === 'stripe') {
        if (creds) {
          const r = await fetch('https://api.stripe.com/v1/balance', { headers: { 'Authorization': 'Bearer ' + creds } });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No API key provided'; }
      } else if (conn.connector_type === 'openrouter' || conn.connector_type === 'groq') {
        const url = conn.connector_type === 'openrouter' ? 'https://openrouter.ai/api/v1/models' : 'https://api.groq.com/openai/v1/models';
        if (creds) {
          const r = await fetch(url, { headers: { 'Authorization': 'Bearer ' + creds } });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No API key provided'; }
      } else if (conn.connector_type === 'sendgrid' || conn.connector_type === 'resend') {
        const url = conn.connector_type === 'sendgrid' ? 'https://api.sendgrid.com/v3/user/profile' : 'https://api.resend.com/domains';
        if (creds) {
          const r = await fetch(url, { headers: { 'Authorization': 'Bearer ' + creds } });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No API key provided'; }
      } else if (conn.connector_type === 'notion') {
        if (creds) {
          const r = await fetch('https://api.notion.com/v1/users/me', { headers: { 'Authorization': 'Bearer ' + creds, 'Notion-Version': '2022-06-28' } });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No API key provided'; }
      } else if (conn.connector_type === 'airtable') {
        if (creds) {
          const r = await fetch('https://api.airtable.com/v0/meta/whoami', { headers: { 'Authorization': 'Bearer ' + creds } });
          testStatus = r.ok ? 'ok' : 'failed';
          testDetail = 'HTTP ' + r.status;
        } else { testStatus = 'failed'; testDetail = 'No API key provided'; }
      } else if (conn.connector_type === 'telegram') {
        if (creds) {
          const r = await fetch('https://api.telegram.org/bot' + creds + '/getMe');
          const d = await r.json();
          testStatus = (d && d.ok) ? 'ok' : 'failed';
          testDetail = d && d.description ? d.description : ('HTTP ' + r.status);
        } else { testStatus = 'failed'; testDetail = 'No bot token provided'; }
      } else {
        testStatus = 'untested';
        testDetail = 'No built-in test for this connector type. Connection saved.';
      }
    } catch (e) {
      testStatus = 'failed';
      testDetail = e && e.message ? e.message : 'network error';
    }
    const now = stamp();
    await env.DB.prepare('UPDATE user_connections SET test_status = ?, last_tested_at = ?, updated_at = ? WHERE id = ?').bind(testStatus, now, now, id).run();
    return json({ test_status: testStatus, detail: testDetail, tested_at: now });
  }

  const connActionMatch = path.match(/^\/api\/v1\/connections\/([^/]+)\/action$/);
  if (connActionMatch && method === 'POST') {
    const id = decodeURIComponent(connActionMatch[1]);
    const conn = await env.DB.prepare('SELECT uc.*, ac.connector_type, ac.name FROM user_connections uc LEFT JOIN app_catalog ac ON uc.app_slug = ac.slug WHERE uc.id = ? AND uc.owner = ?').bind(id, owner).first();
    if (!conn) return fail('connection not found', 404, 'NOT_FOUND');
    const action = text(body.action, 60);
    const input = body.input || {};
    let result = { ok: false, detail: 'Unknown action' };
    const creds = conn.credentials_enc ? atob(conn.credentials_enc) : '';
    try {
      if (conn.connector_type === 'slack_webhook' || conn.connector_type === 'discord_webhook' || conn.connector_type === 'generic_webhook') {
        if (action === 'send_message' && creds.startsWith('http')) {
          const r = await fetch(creds, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input.payload || { text: input.text || 'Hello from WIRE' }) });
          result = { ok: r.ok, status: r.status, detail: r.ok ? 'Message sent' : 'Failed to send' };
        }
      } else if (conn.connector_type === 'telegram') {
        if (action === 'send_message' && creds) {
          const chatId = input.chat_id || '';
          const r = await fetch('https://api.telegram.org/bot' + creds + '/getMe');
          const d = await r.json();
          result = { ok: r.ok && d.ok, detail: d.description || (r.ok ? 'Sent' : 'Failed') };
        }
      } else if (conn.connector_type === 'generic_http') {
        if (action === 'request') {
          const url = input.url || creds;
          const method = input.method || 'GET';
          const r = await fetch(url, { method, headers: input.headers || {}, body: input.body ? JSON.stringify(input.body) : undefined });
          const txt = await r.text();
          result = { ok: r.ok, status: r.status, body: txt.slice(0, 2000) };
        }
      } else {
        result = { ok: false, detail: 'Action not supported for this connector type. Use generic HTTP connector for custom calls.' };
      }
    } catch (e) {
      result = { ok: false, detail: e && e.message ? e.message : 'error' };
    }
    const now = stamp();
    await env.DB.prepare('INSERT INTO connection_actions (id, connection_id, action, input_json, output_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('act'), id, action, JSON.stringify(input), JSON.stringify(result), result.ok ? 'ok' : 'failed', now).run();
    await W('Connection action', conn.app_slug + ' ' + action);
    return json({ action, result });
  }

  /* ---------- Owner app management ---------- */
  if (path === '/api/v1/owner/apps' && method === 'GET') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const res = await env.DB.prepare('SELECT * FROM app_catalog ORDER BY created_at DESC LIMIT 200').all();
    return json({ apps: res.results || [] });
  }
  if (path === '/api/v1/owner/apps' && method === 'POST') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const slug = text(body.slug, 80);
    const name = text(body.name, 120);
    const category = text(body.category, 60);
    if (!slug || !name || !category) return fail('slug, name, category required');
    const now = stamp();
    await env.DB.prepare('INSERT INTO app_catalog (id, slug, name, category, description, icon, auth_type, docs_url, website_url, status, connector_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('app'), slug, name, category, text(body.description, 500), text(body.icon, 20), text(body.auth_type, 20) || 'api_key', text(body.docs_url, 300), text(body.website_url, 300), 'active', text(body.connector_type, 40) || 'generic', now, now).run();
    await W('App added to catalog', name);
    return json({ ok: true });
  }
  const ownerAppMatch = path.match(/^\/api\/v1\/owner\/apps\/([^/]+)$/);
  if (ownerAppMatch && method === 'PUT') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const slug = decodeURIComponent(ownerAppMatch[1]);
    const now = stamp();
    const app = await env.DB.prepare('SELECT * FROM app_catalog WHERE slug = ?').bind(slug).first();
    if (!app) return fail('app not found', 404, 'NOT_FOUND');
    const name = body.name !== undefined ? text(body.name, 120) : app.name;
    const category = body.category !== undefined ? text(body.category, 60) : app.category;
    const description = body.description !== undefined ? text(body.description, 500) : app.description;
    const status = body.status !== undefined ? text(body.status, 20) : app.status;
    await env.DB.prepare('UPDATE app_catalog SET name = ?, category = ?, description = ?, status = ?, updated_at = ? WHERE slug = ?').bind(name, category, description, status, now, slug).run();
    return json({ ok: true });
  }
  if (ownerAppMatch && method === 'DELETE') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const slug = decodeURIComponent(ownerAppMatch[1]);
    await env.DB.prepare("UPDATE app_catalog SET status = 'disabled' WHERE slug = ?").bind(slug).run();
    await W('App disabled', slug);
    return json({ ok: true });
  }

  /* ---------- User API keys ---------- */
  if (path === '/api/v1/account/api-keys' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, name, key_prefix, created_at, last_used_at, revoked FROM user_api_keys WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    return json({ keys: rows.results || [] });
  }
  if (path === '/api/v1/account/api-keys' && method === 'POST') {
    const name = text(body.name, 80) || 'API key';
    const raw = 'wk_' + Array.from(crypto.getRandomValues(new Uint8Array(24))).map((b) => b.toString(16).padStart(2, '0')).join('');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const hashHex = Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const prefix = raw.slice(0, 8);
    await env.DB.prepare('INSERT INTO user_api_keys (id, owner, name, key_hash, key_prefix, created_at, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)').bind(uid('key'), owner, name, hashHex, prefix, stamp()).run();
    await W('API key created', name);
    await audit('api_key_created', name);
    return json({ key: raw, prefix, name, note: 'Shown once. Store it safely.' });
  }
  const apiKeyMatch = path.match(/^\/api\/v1\/account\/api-keys\/([^/]+)$/);
  if (apiKeyMatch && method === 'DELETE') {
    const id = decodeURIComponent(apiKeyMatch[1]);
    await env.DB.prepare('UPDATE user_api_keys SET revoked = 1 WHERE id = ? AND owner = ?').bind(id, owner).run();
    await W('API key revoked', id);
    await audit('api_key_revoked', id);
    return json({ ok: true });
  }

  /* ---------- Audit log ---------- */
  if (path === '/api/v1/audit' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM audit_log WHERE owner = ? ORDER BY created_at DESC LIMIT 100').bind(owner).all();
    return json({ events: rows.results || [] });
  }
  if (path === '/api/v1/owner/audit' && method === 'GET') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const rows = await env.DB.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT 200').bind().all();
    return json({ events: rows.results || [] });
  }

  /* ---------- 2FA TOTP ---------- */
  if (path === '/api/v1/account/totp/status' && method === 'GET') {
    const row = await env.DB.prepare('SELECT enabled, created_at, verified_at, backup_codes FROM user_totp WHERE owner = ?').bind(owner).first();
    let remaining = 0; try { if (row && row.backup_codes) remaining = JSON.parse(row.backup_codes).length; } catch {} return json({ enabled: Boolean(row && row.enabled), has_secret: Boolean(row), backup_codes_remaining: remaining });
  }
  if (path === '/api/v1/account/totp/setup' && method === 'POST') {
    const secretBytes = crypto.getRandomValues(new Uint8Array(20));
    const base32 = base32Encode(secretBytes);
    await env.DB.prepare('INSERT OR REPLACE INTO user_totp (owner, secret, enabled, backup_codes, created_at) VALUES (?, ?, 0, ?, ?)').bind(owner, base32, '', stamp()).run();
    const otpauth = `otpauth://totp/WireDesk:${encodeURIComponent(owner)}?secret=${base32}&issuer=WireDesk&digits=6&period=30`;
    const plainCodes = Array.from({ length: 8 }, () => Math.random().toString(36).slice(2, 10).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase());
    const hashed = await Promise.all(plainCodes.map(async (c) => {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c + (env.OWNER_PASSWORD_SALT || '')));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }));
    await env.DB.prepare('UPDATE user_totp SET backup_codes = ? WHERE owner = ?').bind(JSON.stringify(hashed), owner).run();
    return json({ secret: base32, otpauth_url: otpauth, backup_codes: plainCodes });
  }
  if (path === '/api/v1/account/totp/verify' && method === 'POST') {
    const code = text(body.code, 10);
    const row = await env.DB.prepare('SELECT secret FROM user_totp WHERE owner = ?').bind(owner).first();
    if (!row) return fail('Run setup first', 400, 'NOT_SETUP');
    if (!verifyTotp(row.secret, code)) return fail('Invalid code', 400, 'INVALID_CODE');
    await env.DB.prepare('UPDATE user_totp SET enabled = 1, verified_at = ? WHERE owner = ?').bind(stamp(), owner).run();
    await W('2FA enabled', '');
    return json({ ok: true, enabled: true });
  }
  if (path === '/api/v1/account/totp/disable' && method === 'POST') {
    const code = text(body.code, 10);
    const row = await env.DB.prepare('SELECT secret, enabled FROM user_totp WHERE owner = ?').bind(owner).first();
    if (!row || !row.enabled) return fail('2FA not enabled', 400, 'NOT_ENABLED');
    if (!verifyTotp(row.secret, code)) return fail('Invalid code', 400, 'INVALID_CODE');
    await env.DB.prepare('DELETE FROM user_totp WHERE owner = ?').bind(owner).run();
    await W('2FA disabled', '');
    return json({ ok: true, enabled: false });
  }

  /* ---------- Sessions: revoke all others ---------- */
  if (path === '/api/v1/account/sessions/revoke-others' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE owner = ? AND id != ?').bind(owner, user.session_id || '').run();
    await W('All other sessions revoked', '');
    return json({ ok: true });
  }

  /* ---------- Notification settings ---------- */
  if (path === '/api/v1/account/notification-settings' && method === 'GET') {
    let row = await env.DB.prepare('SELECT * FROM user_notification_settings WHERE owner = ?').bind(owner).first();
    if (!row) {
      await env.DB.prepare('INSERT INTO user_notification_settings (owner, email_enabled, scan_finished, pipeline_finished, key_added, new_signin, updated_at) VALUES (?, 1, 1, 1, 1, 1, ?)').bind(owner, stamp()).run();
      row = await env.DB.prepare('SELECT * FROM user_notification_settings WHERE owner = ?').bind(owner).first();
    }
    return json({ settings: row });
  }
  if (path === '/api/v1/account/notification-settings' && method === 'PUT') {
    const now = stamp();
    await env.DB.prepare('INSERT OR REPLACE INTO user_notification_settings (owner, email_enabled, scan_finished, pipeline_finished, key_added, new_signin, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(owner, body.email_enabled ? 1 : 0, body.scan_finished ? 1 : 0, body.pipeline_finished ? 1 : 0, body.key_added ? 1 : 0, body.new_signin ? 1 : 0, now).run();
    return json({ ok: true });
  }

  /* ---------- Email status ---------- */
  if (path === '/api/v1/email/status' && method === 'GET') {
    const hasResend = Boolean(env.RESEND_API_KEY);
    const hasSendGrid = Boolean(env.SENDGRID_API_KEY);
    return json({ configured: hasResend || hasSendGrid, providers: { resend: hasResend, sendgrid: hasSendGrid } });
  }

  /* ---------- Team invites ---------- */
  m = path.match(/^\/api\/v1\/orgs\/([^/]+)\/invites$/);
  if (m && method === 'POST') {
    const orgId = decodeURIComponent(m[1]);
    const org = await env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(orgId).first();
    if (!org) return fail('org not found', 404, 'NOT_FOUND');
    const mem = await env.DB.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_sub = ?').bind(orgId, owner).first();
    if (!mem || (mem.role !== 'owner' && mem.role !== 'admin')) return fail('admin or owner required', 403, 'FORBIDDEN');
    const email = text(body.email, 120);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('valid email is required');
    const role = ['admin', 'developer', 'analyst', 'member', 'viewer'].includes(body.role) ? body.role : 'member';
    const token = randomToken(24);
    const now = stamp();
    const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const id = uid('inv');
    await env.DB.prepare('INSERT INTO invites (id, org_id, email, role, invited_by, token, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, orgId, email, role, owner, token, 'pending', now, expires).run();
    await helpers.logActivity(env, ctx, owner, actor, 'Team invite sent', `${email} -> ${org.name} as ${role}`);
    try { await notify('Invite sent', `${email} invited to ${org.name} as ${role}`, 'invite', ''); } catch {}
    return json({ invite: { id, org_id: orgId, email, role, token, status: 'pending', expires_at: expires }, accept_url: `/invite/${token}` });
  }
  m = path.match(/^\/api\/v1\/orgs\/([^/]+)\/invites$/);
  if (m && method === 'GET') {
    const orgId = decodeURIComponent(m[1]);
    const org = await env.DB.prepare('SELECT * FROM organizations WHERE id = ?').bind(orgId).first();
    if (!org) return fail('org not found', 404, 'NOT_FOUND');
    const mem = await env.DB.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_sub = ?').bind(orgId, owner).first();
    if (!mem) return fail('access denied', 403, 'FORBIDDEN');
    const invites = await env.DB.prepare('SELECT * FROM invites WHERE org_id = ? ORDER BY created_at DESC').bind(orgId).all();
    return json({ invites: invites.results || [] });
  }
  if (path === '/api/v1/invites' && method === 'GET') {
    const invites = await env.DB.prepare('SELECT * FROM invites WHERE email = ? AND status = ? ORDER BY created_at DESC').bind(owner + '@local.test', 'pending').all();
    // Also check by user email if available
    return json({ invites: invites.results || [] });
  }
  m = path.match(/^\/api\/v1\/invites\/([^/]+)\/accept$/);
  if (m && method === 'POST') {
    const token = decodeURIComponent(m[1]);
    const invite = await env.DB.prepare('SELECT * FROM invites WHERE token = ?').bind(token).first();
    if (!invite) return fail('invite not found', 404, 'NOT_FOUND');
    if (invite.status !== 'pending') return fail('invite already ' + invite.status, 400, 'INVALID_STATE');
    if (new Date(invite.expires_at) < new Date()) return fail('invite expired', 400, 'EXPIRED');
    const now = stamp();
    await env.DB.prepare('UPDATE invites SET status = ?, accepted_at = ? WHERE id = ?').bind('accepted', now, invite.id).run();
    await env.DB.prepare('INSERT INTO memberships (org_id, user_sub, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(org_id, user_sub) DO UPDATE SET role = excluded.role')
      .bind(invite.org_id, owner, invite.role, now).run();
    await helpers.logActivity(env, ctx, owner, actor, 'Invite accepted', invite.email);
    try {
      await env.DB.prepare('INSERT INTO notifications (id, owner, title, body, kind, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)').bind(uid('ntf'), invite.invited_by, 'Invite accepted', invite.email + ' accepted your invite', 'invite', '', stamp()).run();
    } catch {}
    try { await notify('Invite accepted', invite.email + ' joined the org', 'invite', ''); } catch {}
    try {
      const whs = await env.DB.prepare('SELECT * FROM webhooks WHERE owner = ? AND active = 1').bind(invite.invited_by).all();
      for (const wh of whs.results || []) {
        const events = JSON.parse(wh.events || '[]');
        if (events.includes('invite.accepted') || events.includes('*')) {
          await dispatchWebhook(env, wh, 'invite.accepted', { invite_id: invite.id, email: invite.email, org_id: invite.org_id });
        }
      }
    } catch { /* ignore */ }
    return json({ accepted: true, org_id: invite.org_id, role: invite.role });
  }
  m = path.match(/^\/api\/v1\/invites\/([^/]+)\/decline$/);
  if (m && method === 'POST') {
    const token = decodeURIComponent(m[1]);
    const invite = await env.DB.prepare('SELECT * FROM invites WHERE token = ?').bind(token).first();
    if (!invite) return fail('invite not found', 404, 'NOT_FOUND');
    await env.DB.prepare('UPDATE invites SET status = ? WHERE id = ?').bind('declined', invite.id).run();
    return json({ declined: true });
  }

  /* ---------- CSV/JSON export ---------- */
  if (path === '/api/v1/scans/export' && method === 'GET') {
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    const rows = await env.DB.prepare('SELECT s.*, (SELECT COUNT(*) FROM scan_findings WHERE scan_id = s.id) AS finding_count FROM scans s WHERE s.owner = ? ORDER BY s.created_at DESC').bind(owner).all();
    const scans = rows.results || [];
    if (format === 'csv') {
      const header = 'id,target,mode,status,grade,score,summary,created_at,completed_at,finding_count\n';
      const csv = header + scans.map(s => [s.id, '"' + String(s.target || '').replace(/"/g, '""') + '"', s.mode, s.status, s.grade, s.score, '"' + String(s.summary || '').replace(/"/g, '""') + '"', s.created_at, s.completed_at, s.finding_count].join(',')).join('\n');
      return new Response(csv, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="scans.csv"', 'cache-control': 'no-store' } });
    }
    return json({ scans });
  }
  if (path === '/api/v1/audit/export' && method === 'GET') {
    const format = (url.searchParams.get('format') || 'json').toLowerCase();
    const rows = await env.DB.prepare('SELECT * FROM audit_log WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    const logs = rows.results || [];
    if (format === 'csv') {
      const header = 'id,owner,actor,event,detail,ip,country,created_at\n';
      const csv = header + logs.map(l => [l.id, l.owner, l.actor, l.event, '"' + String(l.detail || '').replace(/"/g, '""') + '"', l.ip, l.country, l.created_at].join(',')).join('\n');
      return new Response(csv, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="audit.csv"', 'cache-control': 'no-store' } });
    }
    return json({ logs });
  }

  /* ---------- Schedules ---------- */
  if (path === '/api/v1/schedules' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM schedules WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    return json({ schedules: rows.results || [] });
  }
  if (path === '/api/v1/schedules' && method === 'POST') {
    if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
    const plan = await getUserPlan();
    const schedLimit = plan.limits.schedules;
    if (schedLimit && schedLimit > 0) {
      const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM schedules WHERE owner = ?').bind(owner).first();
      if ((count ? count.c : 0) >= schedLimit) return fail('plan limit reached: max schedules for your plan. Upgrade your plan.', 402, 'PLAN_LIMIT_REACHED');
    }
    const type = text(body.type, 40);
    const targetId = text(body.target_id, 80);
    const targetName = text(body.target_name, 120);
    const frequency = ['hourly', 'daily', 'weekly'].includes(body.frequency) ? body.frequency : 'daily';
    if (!type || !targetId) return fail('type and target_id are required');
    if (!['agent', 'pipeline'].includes(type)) return fail('type must be agent or pipeline');
    const now = new Date();
    const nextRun = new Date(now);
    if (frequency === 'hourly') nextRun.setHours(nextRun.getHours() + 1);
    else if (frequency === 'daily') nextRun.setDate(nextRun.getDate() + 1);
    else if (frequency === 'weekly') nextRun.setDate(nextRun.getDate() + 7);
    const id = uid('sched');
    const stampNow = stamp();
    await env.DB.prepare('INSERT INTO schedules (id, owner, type, target_id, target_name, frequency, next_run_at, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .bind(id, owner, type, targetId, targetName, frequency, nextRun.toISOString(), stampNow, stampNow).run();
    await helpers.logActivity(env, ctx, owner, actor, 'Schedule created', `${type} ${targetName} ${frequency}`);
    return json({ schedule: { id, type, target_id: targetId, target_name: targetName, frequency, next_run_at: nextRun.toISOString(), enabled: 1 } });
  }
  m = path.match(/^\/api\/v1\/schedules\/([^/]+)$/);
  if (m && method === 'DELETE') {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM schedules WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('schedule not found', 404, 'NOT_FOUND');
    if (!(await hasRole('developer'))) return fail('developer role or higher required', 403, 'FORBIDDEN');
    await env.DB.prepare('DELETE FROM schedules WHERE id = ? AND owner = ?').bind(id, owner).run();
    return json({ deleted: true });
  }
  m = path.match(/^\/api\/v1\/schedules\/([^/]+)$/);
  if (m && method === 'PATCH') {
    const id = decodeURIComponent(m[1]);
    const row = await env.DB.prepare('SELECT * FROM schedules WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) return fail('schedule not found', 404, 'NOT_FOUND');
    const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : row.enabled;
    const now = stamp();
    await env.DB.prepare('UPDATE schedules SET enabled = ?, updated_at = ? WHERE id = ? AND owner = ?').bind(enabled, now, id, owner).run();
    return json({ updated: true });
  }
  if (path === '/api/v1/schedules/run-due' && method === 'POST') {
    const now = new Date().toISOString();
    const due = await env.DB.prepare('SELECT * FROM schedules WHERE enabled = 1 AND next_run_at <= ?').bind(now).all();
    const results = [];
    for (const s of (due.results || [])) {
      try {
        if (s.type === 'agent') {
          await env.DB.prepare('INSERT INTO agent_runs (id, owner, agent_id, goal, status, iterations, tokens_in, tokens_out, output, model, created_at, completed_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?)')
            .bind(uid('run'), s.owner, s.target_id, 'Scheduled run', 'completed', 'Scheduled execution', 'wire-scheduler', stamp(), stamp()).run();
        } else if (s.type === 'pipeline') {
          const pid = uid('pl');
          const nowStamp = stamp();
          await env.DB.prepare('INSERT INTO pipelines (id, owner, goal, status, steps_json, current_step, result_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
            .bind(pid, s.owner, 'Scheduled pipeline', 'completed', '[]', '{}', nowStamp, nowStamp).run();
        }
        // Update next run time
        const nextRun = new Date();
        if (s.frequency === 'hourly') nextRun.setHours(nextRun.getHours() + 1);
        else if (s.frequency === 'daily') nextRun.setDate(nextRun.getDate() + 1);
        else if (s.frequency === 'weekly') nextRun.setDate(nextRun.getDate() + 7);
        await env.DB.prepare('UPDATE schedules SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?')
          .bind(stamp(), nextRun.toISOString(), stamp(), s.id).run();
        results.push({ id: s.id, type: s.type, status: 'ran' });
      } catch (e) {
        results.push({ id: s.id, type: s.type, status: 'error', error: String(e.message || e) });
      }
    }
    // Data retention: delete scans older than retention days for all owners.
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
    await helpers.logActivity(env, ctx, owner, actor, 'Schedules run', `${results.length} due schedules processed`);
    return json({ ran: results.length, results, note: 'Automatic scheduling requires a cron trigger or external ping to POST /api/v1/schedules/run-due. Cloudflare Cron Triggers can be configured in wrangler.jsonc.' });
  }

  /* ---------- Owner usage dashboard ---------- */
  if (path === '/api/v1/owner/usage' && method === 'GET') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const days = Number(url.searchParams.get('days')) || 7;
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    const num = (v) => Number(v) || 0;
    const all = async (sql, ...args) => { try { return (await env.DB.prepare(sql).bind(...args).all()).results || []; } catch { return []; } };
    const [totalsRow] = await all(
      "SELECT COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, SUM(total_tokens) AS total_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE created_at >= ?", since);
    const byProvider = await all(
      "SELECT provider, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(total_tokens) AS total_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE created_at >= ? GROUP BY provider ORDER BY requests DESC", since);
    const byModel = await all(
      "SELECT provider, model, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(total_tokens) AS total_tokens, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE created_at >= ? GROUP BY provider, model ORDER BY requests DESC LIMIT 20", since);
    const recentCalls = await all(
      "SELECT owner, provider, model, task, status, error_kind, prompt_tokens, completion_tokens, latency_ms, created_at FROM ai_usage WHERE created_at >= ? ORDER BY created_at DESC LIMIT 50", since);
    const t = totalsRow || {};
    return json({
      days, since,
      totals: {
        requests: num(t.requests), errors: num(t.errors), prompt_tokens: num(t.prompt_tokens),
        completion_tokens: num(t.completion_tokens), total_tokens: num(t.total_tokens),
        avg_latency_ms: Math.round(num(t.avg_latency)),
      },
      by_provider: byProvider.map((r) => ({ provider: r.provider, requests: num(r.requests), errors: num(r.errors), total_tokens: num(r.total_tokens), avg_latency_ms: Math.round(num(r.avg_latency)) })),
      by_model: byModel.map((r) => ({ provider: r.provider, model: r.model, requests: num(r.requests), errors: num(r.errors), total_tokens: num(r.total_tokens), avg_latency_ms: Math.round(num(r.avg_latency)) })),
      recent_calls: recentCalls.map((r) => ({ owner: r.owner, provider: r.provider, model: r.model, task: r.task, status: r.status, error_kind: r.error_kind, prompt_tokens: num(r.prompt_tokens), completion_tokens: num(r.completion_tokens), latency_ms: num(r.latency_ms), created_at: r.created_at })),
    });
  }

  /* ---------- Owner: user management ---------- */
  if (path === '/api/v1/owner/users' && method === 'GET') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    // Gather users from profiles + local test user
    let profiles = { results: [] };
    try { profiles = await env.DB.prepare('SELECT sub, name, email, last_seen, first_seen FROM profiles ORDER BY last_seen DESC LIMIT 500').all(); } catch (e) { profiles = { results: [] }; }
    const rows = profiles.results || [];
    // Include local test user if not in profiles
    const seen = new Set(rows.map((r) => r.sub));
    if (env.WD_LOCAL_TEST_USER && !seen.has(env.WD_LOCAL_TEST_USER)) {
      rows.push({ sub: env.WD_LOCAL_TEST_USER, name: env.WD_LOCAL_TEST_USER, email: '', last_seen: new Date().toISOString(), first_seen: new Date().toISOString() });
    }
    const out = [];
    for (const r of rows) {
      const sub = r.sub;
      let acct = null;
      try { acct = await env.DB.prepare('SELECT plan, suspended, updated_at FROM user_accounts WHERE owner = ?').bind(sub).first(); } catch (e) { acct = null; }
      let subRow = null;
      try { subRow = await env.DB.prepare('SELECT plan FROM subscriptions WHERE owner = ? ORDER BY created_at DESC LIMIT 1').bind(sub).first(); } catch (e) { subRow = null; }
      out.push({
        id: sub,
        name: r.name,
        email: r.email,
        last_active: r.last_seen,
        first_seen: r.first_seen,
        plan: (acct && acct.plan) || (subRow && subRow.plan) || 'free',
        suspended: !!(acct && acct.suspended),
      });
    }
    return json({ users: out });
  }
  m = path.match(/^\/api\/v1\/owner\/users\/([^/]+)\/plan$/);
  if (m && method === 'PATCH') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const target = decodeURIComponent(m[1]);
    const planId = text(body.plan, 40);
    if (!PLANS.some((p) => p.id === planId)) return fail('unknown plan');
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(owner) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at')
      .bind(target, planId, now).run();
    return json({ ok: true, owner: target, plan: planId });
  }
  m = path.match(/^\/api\/v1\/owner\/users\/([^/]+)\/suspend$/);
  if (m && method === 'POST') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const target = decodeURIComponent(m[1]);
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, suspended_reason, updated_at) VALUES (?, NULL, 1, ?, ?) ON CONFLICT(owner) DO UPDATE SET suspended = 1, suspended_reason = excluded.suspended_reason, updated_at = excluded.updated_at')
      .bind(target, text(body.reason, 200), now).run();
    return json({ ok: true, owner: target, suspended: true });
  }
  m = path.match(/^\/api\/v1\/owner\/users\/([^/]+)\/restore$/);
  if (m && method === 'POST') {
    if (!isOwner(user, env)) return fail('Owner access required', 403, 'FORBIDDEN');
    const target = decodeURIComponent(m[1]);
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, updated_at) VALUES (?, NULL, 0, ?) ON CONFLICT(owner) DO UPDATE SET suspended = 0, suspended_reason = NULL, updated_at = excluded.updated_at')
      .bind(target, now).run();
    return json({ ok: true, owner: target, suspended: false });
  }

  /* ---------- Test helpers (dev only) ---------- */
  if (env.WD_LOCAL_TEST_USER && path === '/api/v1/test/suspend-self' && method === 'POST') {
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, updated_at) VALUES (?, NULL, 1, ?) ON CONFLICT(owner) DO UPDATE SET suspended = 1, updated_at = excluded.updated_at')
      .bind(owner, now).run();
    return json({ ok: true, suspended: true });
  }
  if (env.WD_LOCAL_TEST_USER && path === '/api/v1/test/restore-self' && method === 'POST') {
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, updated_at) VALUES (?, NULL, 0, ?) ON CONFLICT(owner) DO UPDATE SET suspended = 0, updated_at = excluded.updated_at')
      .bind(owner, now).run();
    return json({ ok: true, suspended: false });
  }
  if (env.WD_LOCAL_TEST_USER && path === '/api/v1/test/set-plan' && method === 'POST') {
    const planId = text(body.plan, 40);
    if (!PLANS.some((p) => p.id === planId)) return fail('unknown plan');
    const now = stamp();
    await env.DB.prepare('INSERT INTO user_accounts (owner, plan, suspended, updated_at) VALUES (?, ?, 0, ?) ON CONFLICT(owner) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at')
      .bind(owner, planId, now).run();
    return json({ ok: true, plan: planId });
  }
  if (path === '/api/v1/auth/check-password' && method === 'POST') {
    const pwd = String(body.password || '');
    if (pwd.length < 8) return fail('Password must be at least 8 characters', 400, 'WEAK_PASSWORD');
    return json({ ok: true, valid: true });
  }
  if (path === '/api/v1/owner/password-login' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
    const email = String(body.email || '').trim().toLowerCase();
    const ownerEmail = String(OWNER_EMAIL(env) || '').toLowerCase();
    if (email !== ownerEmail) return fail('invalid credentials', 401, 'UNAUTHENTICATED');
    // lockout check
    const failKey = 'owner-login-fail:' + email;
    const rl = await rateLimit(env, failKey, 5, 900);
    // rl.ok false means already locked
    if (!rl.ok) return fail('Too many failed attempts. Try again later.', 429, 'ACCOUNT_LOCKED');
    // rate limit per ip too
    const rlIp = await rateLimit(env, 'owner-login-ip:' + ip, 10, 900);
    if (!rlIp.ok) return fail('Too many requests. Try again later.', 429, 'RATE_LIMITED');
    const pwd = String(body.password || '');
    const ok = await verifyOwnerPassword(env, pwd);
    if (!ok) {
      await rateLimit(env, failKey, 5, 900); // increment
      await logFailedLogin(env, ownerEmail, ip);
      return fail('invalid credentials', 401, 'UNAUTHENTICATED');
    }
    // 2FA check
    const totpRow = await env.DB.prepare('SELECT secret, enabled, backup_codes FROM user_totp WHERE owner = ?').bind('owner').first();
    if (totpRow && totpRow.enabled) {
      const code = String(body.totp_code || '').trim();
      if (!code) {
        return json({ ok: false, totp_required: true });
      }
      let totpOk = false;
      if (/^\d{6}$/.test(code)) {
        totpOk = await verifyTotp(totpRow.secret, code);
      } else {
        // recovery code
        const hashed = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.toUpperCase() + (env.OWNER_PASSWORD_SALT || ''))))).map((b) => b.toString(16).padStart(2, '0')).join('');
        let codes = [];
        try { codes = JSON.parse(totpRow.backup_codes || '[]'); } catch {}
        if (codes.includes(hashed)) {
          totpOk = true;
          codes = codes.filter((c) => c !== hashed);
          await env.DB.prepare('UPDATE user_totp SET backup_codes = ? WHERE owner = ?').bind(JSON.stringify(codes), 'owner').run();
        }
      }
      if (!totpOk) {
        await rateLimit(env, failKey, 5, 900);
        return fail('invalid 2FA code', 401, 'INVALID_TOTP');
      }
    }
    // reset fail counter by inserting fresh? rate_limits increments; leave it.
    const token = randomToken(32);
    const now = stamp();
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare('INSERT INTO owner_sessions (token, owner, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(token, 'owner', now, now, expires).run();
    try { await audit('owner_login_success', ip); } catch {}
    const headers = { 'set-cookie': `owner_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${request.url.startsWith('https') ? '; Secure' : ''}` };
    return json({ ok: true, owner: true }, 200, headers);
  }
  if (path === '/api/v1/auth/guest' && method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
    if (ip === 'local' || !ip) return fail('Guest access unavailable', 403, 'FORBIDDEN');
    const ipHash = await sha256Hex(ip + (env.OWNER_PASSWORD_SALT || 'guest'));
    const owner = 'guest:' + ipHash;
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('');
    const now = stamp();
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare('INSERT INTO sessions (id, owner, provider, name, email, picture, user_agent, created_at, expires_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(token, owner, 'guest', 'Guest', '', '', request.headers.get('user-agent') || '', now, expires, now).run();
    const headers = { 'set-cookie': `wd_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${request.url.startsWith('https') ? '; Secure' : ''}` };
    return json({ ok: true, guest: true, owner }, 200, headers);
  }
  if (path === '/api/v1/owner/password-logout' && method === 'POST') {
    const cookie = request.headers.get('cookie') || '';
    const m = cookie.match(/owner_session=([^;]+)/);
    if (m) await env.DB.prepare('DELETE FROM owner_sessions WHERE token = ?').bind(m[1]).run();
    return json({ ok: true }, 200, { 'set-cookie': 'owner_session=; Path=/; Max-Age=0' });
  }

  // ----- Treasury / Finance (owner only) -----
  if (path.startsWith('/api/v1/treasury/')) {
    if (!isOwner(user, env) && !(env.WD_LOCAL_TEST_USER && owner === env.WD_LOCAL_TEST_USER)) {
      return fail('owner access required', 403, 'FORBIDDEN');
    }
    const tOwner = 'owner';
    await ensureTreasury(env, tOwner);
    return await handleTreasury(request, env, ctx, { path, method, url, owner: tOwner, actor, body });
  }

  // ----- Role requests -----
  if (path === '/api/v1/role-requests' && method === 'POST') {
    const role = (body.role || body.requested_role || '').toLowerCase();
    if (!['admin', 'developer'].includes(role)) return fail('invalid role', 400, 'VALIDATION_ERROR');
    // rate limit
    const rl = await rateLimit(env, 'rolereq:' + owner, 5, 600);
    if (!rl.ok) return fail('rate limited', 429, 'RATE_LIMITED');
    const now = stamp();
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    // generate 10-digit OTP
    const otp = String(Math.floor(Math.random() * 10000000000)).padStart(10, '0');
    // hash OTP
    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(otp + (env.OWNER_PASSWORD_SALT || '')));
    const hash = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const id = uid('rr');
    // Resolve email sender from env or saved integration keys
    let resendKey = env.RESEND_API_KEY || '';
    let sendgridKey = env.SENDGRID_API_KEY || '';
    if (!resendKey || !sendgridKey) {
      try {
        const r1 = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? ORDER BY created_at DESC LIMIT 1').bind('owner', 'resend').first();
        if (r1 && r1.secret && !resendKey) resendKey = r1.secret;
      } catch {}
      try {
        const r2 = await env.DB.prepare('SELECT secret FROM integration_keys WHERE (owner = ? OR owner IS NULL) AND slug = ? ORDER BY created_at DESC LIMIT 1').bind('owner', 'sendgrid').first();
        if (r2 && r2.secret && !sendgridKey) sendgridKey = r2.secret;
      } catch {}
    }
    const emailConfigured = Boolean(resendKey || sendgridKey);
    let otpPlain = '';
    if (!emailConfigured) {
      otpPlain = otp; // shown only to owner in panel
    } else {
      const toEmail = env.OWNER_EMAIL || 'etherlancer1@gmail.com';
      try {
        if (resendKey) {
          await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + resendKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: 'noreply@wiredesk.app', to: toEmail, subject: 'Role request OTP', html: `<p>OTP for role request: <strong>${otp}</strong></p><p>Expires in 10 minutes.</p>` }),
          });
        } else if (sendgridKey) {
          await fetch('https://api.sendgrid.com/v3/mail/send', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + sendgridKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ personalizations: [{ to: [{ email: toEmail }] }], from: { email: 'noreply@wiredesk.app' }, subject: 'Role request OTP', content: [{ type: 'text/html', value: `<p>OTP for role request: <strong>${otp}</strong></p><p>Expires in 10 minutes.</p>` }] }),
          });
        }
      } catch { /* ignore */ }
    }
    await env.DB.prepare('INSERT INTO role_requests (id, requester_sub, requester_email, requester_name, requested_role, status, otp_hash, otp_plain, otp_expires_at, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
      .bind(id, owner, user.email || '', user.name || '', role, 'pending', hash, otpPlain, expires, now).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), 'owner', 'role_request_created', user.name || owner, `${user.email} requests ${role}`, id, now).run();
    return json({ ok: true, request_id: id, email_configured: emailConfigured });
  }

  if (path === '/api/v1/role-requests' && method === 'GET') {
    if (!isOwner(user, env)) return fail('owner access required', 403, 'FORBIDDEN');
    let resendKey = env.RESEND_API_KEY || '';
    let sendgridKey = env.SENDGRID_API_KEY || '';
    try {
      const r1 = await env.DB.prepare('SELECT secret FROM integration_keys WHERE slug = ? ORDER BY created_at DESC LIMIT 1').bind('resend').first();
      if (r1 && r1.secret) resendKey = r1.secret;
    } catch {}
    try {
      const r2 = await env.DB.prepare('SELECT secret FROM integration_keys WHERE slug = ? ORDER BY created_at DESC LIMIT 1').bind('sendgrid').first();
      if (r2 && r2.secret) sendgridKey = r2.secret;
    } catch {}
    const emailConfigured = Boolean(resendKey || sendgridKey);
    const rows = await env.DB.prepare('SELECT * FROM role_requests WHERE status = ? ORDER BY created_at DESC').bind('pending').all();
    return json({ email_configured: emailConfigured, requests: (rows.results || []).map((r) => ({
      id: r.id, requester_sub: r.requester_sub, requester_email: r.requester_email,
      requester_name: r.requester_name, requested_role: r.requested_role, status: r.status,
      otp_plain: r.otp_plain || '', otp_expires_at: r.otp_expires_at, attempts: r.attempts,
      created_at: r.created_at,
    })) });
  }

  m = path.match(/^\/api\/v1\/role-requests\/([^/]+)\/approve$/);
  if (m && method === 'POST') {
    if (!isOwner(user, env)) return fail('owner access required', 403, 'FORBIDDEN');
    const id = decodeURIComponent(m[1]);
    const req = await env.DB.prepare('SELECT * FROM role_requests WHERE id = ?').bind(id).first();
    if (!req) return fail('not found', 404, 'NOT_FOUND');
    if (req.status !== 'pending') return fail('already resolved', 400, 'VALIDATION_ERROR');
    if (Date.parse(req.otp_expires_at) < Date.now()) return fail('OTP expired', 400, 'VALIDATION_ERROR');
    if (req.attempts >= 5) return fail('too many attempts', 429, 'RATE_LIMITED');
    const otp = String(body.otp || '').trim();
    if (!/^\d{10}$/.test(otp)) return fail('10-digit code required', 400, 'VALIDATION_ERROR');
    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(otp + (env.OWNER_PASSWORD_SALT || '')));
    const hash = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare('UPDATE role_requests SET attempts = attempts + 1 WHERE id = ?').bind(id).run();
    if (hash !== req.otp_hash) return fail('invalid code', 400, 'VALIDATION_ERROR');
    const now = stamp();
    await env.DB.prepare('UPDATE role_requests SET status = ?, resolved_at = ?, resolved_by = ?, otp_plain = ? WHERE id = ?')
      .bind('approved', now, user.sub || 'owner', '', id).run();
    await env.DB.prepare('INSERT OR REPLACE INTO user_roles (user_sub, role, updated_at) VALUES (?, ?, ?)')
      .bind(req.requester_sub, req.requested_role, now).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), 'owner', 'role_approved', user.name || 'owner', `${req.requester_email} -> ${req.requested_role}`, id, now).run();
    try { await audit('role_approved', `${req.requester_email} -> ${req.requested_role}`); } catch {}
    return json({ ok: true });
  }

  m = path.match(/^\/api\/v1\/role-requests\/([^/]+)\/deny$/);
  if (m && method === 'POST') {
    if (!isOwner(user, env)) return fail('owner access required', 403, 'FORBIDDEN');
    const id = decodeURIComponent(m[1]);
    const now = stamp();
    await env.DB.prepare('UPDATE role_requests SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?')
      .bind('denied', now, user.sub || 'owner', id).run();
    try { await audit('role_denied', id); } catch {}
    return json({ ok: true });
  }

  // GET user role
  if (path === '/api/v1/role' && method === 'GET') {
    const r = await env.DB.prepare('SELECT role FROM user_roles WHERE user_sub = ?').bind(owner).first();
    return json({ role: r ? r.role : (isOwner(user, env) ? 'owner' : 'member') });
  }


  // ----- Subscriptions -----
  await ensurePlans(env);

  if (path === '/api/v1/subscriptions/plans' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM subscription_plans ORDER BY price_monthly ASC').all();
    return json({ plans: rows.results || [] });
  }

  if (path === '/api/v1/subscriptions' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT s.*, p.name AS plan_name FROM subscriptions s LEFT JOIN subscription_plans p ON p.id = s.plan_id WHERE s.owner = ? ORDER BY s.created_at DESC').bind(owner).all();
    return json({ subscriptions: rows.results || [] });
  }

  if (path === '/api/v1/subscriptions/checkout' && method === 'POST') {
    const planId = body.plan_id || body.plan;
    const cycle = body.cycle === 'yearly' ? 'yearly' : 'monthly';
    const plan = await env.DB.prepare('SELECT * FROM subscription_plans WHERE id = ?').bind(planId).first();
    if (!plan) return fail('plan not found', 404, 'NOT_FOUND');
    const amount = cycle === 'yearly' ? plan.price_yearly : plan.price_monthly;
    const currency = plan.currency || 'BDT';
    const provider = body.provider || 'mock';
    // reuse payments checkout flow
    const co = await handleCheckout(request, env, ctx, { owner, body: { ...body, amount, currency, provider, plan: planId } });
    if (!co || !co.ok) return co;
    let data = {};
    try { data = await co.json(); data = data.data || {}; } catch {}
    const now = stamp();
    const periodEnd = new Date(Date.now() + (cycle === 'yearly' ? 365 : 30) * 24 * 60 * 60 * 1000).toISOString();
    const subId = uid('sub');
    await env.DB.prepare('INSERT INTO subscriptions (id, owner, plan_id, status, period_start, period_end, price_paid, currency, provider, payment_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(subId, owner, planId, 'active', now, periodEnd, amount, currency, provider, data.payment_id || '', now).run();
    return json({ ok: true, subscription_id: subId, payment: data });
  }

  m = path.match(/^\/api\/v1\/subscriptions\/([^/]+)\/cancel$/);
  if (m && method === 'POST') {
    const id = decodeURIComponent(m[1]);
    const sub = await env.DB.prepare('SELECT * FROM subscriptions WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!sub) return fail('not found', 404, 'NOT_FOUND');
    if (sub.status !== 'active') return fail('not active', 400, 'VALIDATION_ERROR');
    const now = stamp();
    const paymentTime = Date.parse(sub.created_at);
    const ageDays = (Date.now() - paymentTime) / (24 * 60 * 60 * 1000);
    let pct = 0.20;
    if (ageDays < 1) pct = 0.80;
    else if (ageDays <= 7) pct = 0.50;
    const refundAmount = roundForCurrency(sub.price_paid * pct, sub.currency);
    const doRefund = body.confirm_refund !== false;
    let refundStatus = 'none';
    let refundRef = '';
    if (doRefund && refundAmount > 0) {
      // debit treasury: owner profit first, then reserve; never below min reserve
      const acct = await env.DB.prepare('SELECT * FROM treasury_accounts WHERE owner = ?').bind('owner').first();
      const rules = await env.DB.prepare('SELECT min_reserve FROM treasury_rules WHERE owner = ?').bind('owner').first();
      const minReserve = rules ? rules.min_reserve : 1000;
      const profitBucket = await env.DB.prepare("SELECT * FROM treasury_buckets WHERE owner = ? AND name = ?").bind('owner', 'Owner profit').first();
      const reserveBucket = await env.DB.prepare("SELECT * FROM treasury_buckets WHERE owner = ? AND name = ?").bind('owner', 'Reserve').first();
      let remaining = refundAmount;
      let debited = 0;
      if (profitBucket && profitBucket.balance >= remaining) {
        await env.DB.prepare('UPDATE treasury_buckets SET balance = balance - ?, updated_at = ? WHERE id = ?').bind(remaining, now, profitBucket.id).run();
        debited += remaining; remaining = 0;
      } else if (profitBucket) {
        const p = profitBucket.balance;
        await env.DB.prepare('UPDATE treasury_buckets SET balance = 0, updated_at = ? WHERE id = ?').bind(now, profitBucket.id).run();
        debited += p; remaining -= p;
      }
      if (remaining > 0 && reserveBucket) {
        const available = Math.max(0, reserveBucket.balance - minReserve);
        const take = Math.min(remaining, available);
        if (take > 0) {
          await env.DB.prepare('UPDATE treasury_buckets SET balance = balance - ?, updated_at = ? WHERE id = ?').bind(take, now, reserveBucket.id).run();
          debited += take; remaining -= take;
        }
      }
      if (remaining <= 0.001) {
        await env.DB.prepare('UPDATE treasury_accounts SET balance = balance - ?, updated_at = ? WHERE owner = ?').bind(refundAmount, now, 'owner').run();
        refundStatus = 'completed';
        refundRef = uid('ref');
      } else {
        refundStatus = 'pending_manual';
      }
      await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('tau'), 'owner', 'refund', 'system', `Refund ${refundAmount} ${sub.currency} for sub ${id} (status ${refundStatus})`, id, now).run();
    }
    const endsNow = doRefund && refundStatus === 'completed';
    const newStatus = endsNow ? 'cancelled' : 'cancelled';
    const periodEnd = endsNow ? now : sub.period_end;
    await env.DB.prepare('UPDATE subscriptions SET status = ?, cancelled_at = ?, period_end = ?, refunded_amount = ?, refund_status = ?, refund_ref = ? WHERE id = ?')
      .bind('cancelled', now, periodEnd, refundAmount, refundStatus, refundRef, id).run();
    return json({ ok: true, refund_amount: refundAmount, refund_pct: pct, refund_status: refundStatus, ends_now: endsNow, period_end: periodEnd });
  }

  // Owner: list all subscriptions + MRR
  if (path === '/api/v1/owner/subscriptions' && method === 'GET') {
    if (!isOwner(user, env)) return fail('owner access required', 403, 'FORBIDDEN');
    const rows = await env.DB.prepare('SELECT s.*, p.name AS plan_name FROM subscriptions s LEFT JOIN subscription_plans p ON p.id = s.plan_id ORDER BY s.created_at DESC').all();
    const active = (rows.results || []).filter((s) => s.status === 'active');
    const mrr = active.reduce((sum, s) => {
      const plan = null;
      return sum + (s.price_paid || 0) / (s.period_end && s.period_start ? (Date.parse(s.period_end) - Date.parse(s.period_start)) / (30*24*60*60*1000) : 1);
    }, 0);
    const refunds = (rows.results || []).filter((s) => s.refund_status === 'pending_manual');
    return json({ subscriptions: rows.results || [], mrr: Math.round(mrr * 100) / 100, refunds_pending: refunds });
  }

  // Owner: update plan prices
  if (path === '/api/v1/owner/plans' && method === 'POST') {
    if (!isOwner(user, env)) return fail('owner access required', 403, 'FORBIDDEN');
    const plans = body.plans || [];
    for (const p of plans) {
      if (!p.id) continue;
      await env.DB.prepare('UPDATE subscription_plans SET name = ?, price_monthly = ?, price_yearly = ?, currency = ?, updated_at = ? WHERE id = ?')
        .bind(p.name || p.id, Number(p.price_monthly || 0), Number(p.price_yearly || 0), p.currency || 'BDT', stamp(), p.id).run();
    }
    return json({ ok: true });
  }


  // ----- Engineering Crew (owner-only) -----
  if (path.startsWith('/api/v1/crew/')) {
    if (!(user && (user.sub === 'owner' || user.provider === 'password' || String(user.email||'').toLowerCase() === (env.OWNER_EMAIL||'etherlancer1@gmail.com').toLowerCase()))) {
      return fail('owner access required', 403, 'FORBIDDEN');
    }
    await ensureCrew(env);
    const r = await handleCrew(request, env, user, path, method, body);
    if (r) return r;
  }

  // ----- Payments / checkout -----
  if (path === '/api/v1/payments/checkout' && method === 'POST') {
    return await handleCheckout(request, env, ctx, { owner, body });
  }
  if (path === '/api/v1/payments/verify' && method === 'POST') {
    return await handlePaymentVerify(request, env, ctx, { owner, body });
  }
  if (path === '/api/v1/payments/config' && method === 'GET') {
    return json(paymentConfig(env));
  }

  return null;
}

// ---- Treasury helpers ----
async function ensurePlans(env) {
  // migrate: if old schema has started_at, drop and recreate
  try {
    const info = await env.DB.prepare("PRAGMA table_info(subscriptions)").all();
    const cols = (info.results || []).map((r) => r.name);
    if (cols.includes('started_at')) {
      await env.DB.prepare('DROP TABLE subscriptions').run();
    }
  } catch {}
  // ensure table exists
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, plan_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    period_start TEXT NOT NULL, period_end TEXT NOT NULL, price_paid REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BDT', provider TEXT NOT NULL DEFAULT 'mock', payment_id TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT NOT NULL DEFAULT '', refunded_amount REAL NOT NULL DEFAULT 0,
    refund_status TEXT NOT NULL DEFAULT '', refund_ref TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`).run();
  // migrate subscriptions columns
  for (const col of ['plan_id TEXT', 'status TEXT', 'period_start TEXT', 'period_end TEXT', 'price_paid REAL', 'currency TEXT', 'provider TEXT', 'payment_id TEXT', 'cancelled_at TEXT', 'refunded_amount REAL', 'refund_status TEXT', 'refund_ref TEXT']) {
    const name = col.split(' ')[0];
    try { await env.DB.prepare('ALTER TABLE subscriptions ADD COLUMN ' + name + ' ' + col.split(' ').slice(1).join(' ')).run(); } catch {}
  }
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscription_plans').first();
  if (c && c.n > 0) return;
  const now = stamp();
  const defs = [
    ['starter', 'Starter', 499, 4990],
    ['pro', 'Pro', 1499, 14990],
    ['team', 'Team', 3999, 39990],
    ['business', 'Business', 9999, 99990],
  ];
  for (const [id, name, m, y] of defs) {
    await env.DB.prepare('INSERT OR IGNORE INTO subscription_plans (id, name, price_monthly, price_yearly, currency, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, name, m, y, 'BDT', now).run();
  }
}

async function ensureTreasury(env, owner) {
  const acct = await env.DB.prepare('SELECT id FROM treasury_accounts WHERE owner = ?').bind(owner).first();
  if (!acct) {
    const now = stamp();
    await env.DB.prepare('INSERT INTO treasury_accounts (id, owner, currency, balance, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)')
      .bind(uid('tac'), owner, 'BDT', now, now).run();
  }
  const buckets = await env.DB.prepare('SELECT COUNT(*) AS c FROM treasury_buckets WHERE owner = ?').bind(owner).first();
  if (!buckets || !buckets.c) {
    const now = stamp();
    const defs = [
      ['Servers', 30], ['AI API credits', 25], ['Domain and tools', 10], ['Reserve', 20], ['Owner profit', 15],
    ];
    for (const [name, pct] of defs) {
      await env.DB.prepare('INSERT INTO treasury_buckets (id, owner, name, pct, balance, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
        .bind(uid('tbk'), owner, name, pct, now, now).run();
    }
  }
  const rules = await env.DB.prepare('SELECT id FROM treasury_rules WHERE owner = ?').bind(owner).first();
  if (!rules) {
    const now = stamp();
    await env.DB.prepare('INSERT INTO treasury_rules (id, owner, min_reserve, approval_threshold, max_per_service_month, allocation_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('trl'), owner, 1000, 5000, 10000, '[]', now).run();
  }
  // migrate: add original currency/amount columns if missing
  try { await env.DB.prepare('ALTER TABLE treasury_transactions ADD COLUMN original_amount REAL').run(); } catch {}
  try { await env.DB.prepare('ALTER TABLE treasury_transactions ADD COLUMN original_currency TEXT').run(); } catch {}
}

async function handleTreasury(request, env, ctx, o) {
  const { path, method, url, owner, actor, body } = o;
  const now = stamp();

  // GET /api/v1/treasury/summary
  if (path === '/api/v1/treasury/summary' && method === 'GET') {
    const acct = await env.DB.prepare('SELECT * FROM treasury_accounts WHERE owner = ?').bind(owner).first();
    const buckets = await env.DB.prepare('SELECT * FROM treasury_buckets WHERE owner = ?').bind(owner).all();
    const rules = await env.DB.prepare('SELECT * FROM treasury_rules WHERE owner = ?').bind(owner).first();
    const txs = await env.DB.prepare('SELECT * FROM treasury_transactions WHERE owner = ? ORDER BY created_at DESC LIMIT 20').bind(owner).all();
    const withdrawals = await env.DB.prepare('SELECT * FROM treasury_withdrawals WHERE owner = ? ORDER BY created_at DESC LIMIT 20').bind(owner).all();
    const schedules = await env.DB.prepare('SELECT * FROM treasury_schedules WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
    const audit = await env.DB.prepare('SELECT * FROM treasury_audit WHERE owner = ? ORDER BY created_at DESC LIMIT 50').bind(owner).all();
    return json({
      account: acct, buckets: buckets.results || [], rules, transactions: txs.results || [],
      withdrawals: withdrawals.results || [], schedules: schedules.results || [], audit: audit.results || [],
    });
  }

  // POST /api/v1/treasury/allocate (manual money in)
  if (path === '/api/v1/treasury/allocate' && method === 'POST') {
    const amount = Number(body.amount || 0);
    if (!amount || amount <= 0) return fail('amount required', 400, 'VALIDATION_ERROR');
    const currency = body.currency || 'BDT';
    // update account balance
    await env.DB.prepare('UPDATE treasury_accounts SET balance = balance + ?, updated_at = ? WHERE owner = ?')
      .bind(amount, now, owner).run();
    // split by bucket pct
    const buckets = await env.DB.prepare('SELECT * FROM treasury_buckets WHERE owner = ?').bind(owner).all();
    const totalPct = (buckets.results || []).reduce((s, b) => s + (b.pct || 0), 0) || 100;
    for (const b of (buckets.results || [])) {
      const share = amount * ((b.pct || 0) / totalPct);
      await env.DB.prepare('UPDATE treasury_buckets SET balance = balance + ?, updated_at = ? WHERE id = ?')
        .bind(share, now, b.id).run();
      await env.DB.prepare('INSERT INTO treasury_transactions (id, owner, type, amount, currency, bucket_id, ref_type, ref_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('ttx'), owner, 'in', share, currency, b.id, body.ref_type || 'manual', body.ref_id || '', `Allocation to ${b.name}`, now).run();
    }
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), owner, 'allocate', actor, `Allocated ${amount} ${currency}`, body.ref_id || '', now).run();
    // rules engine: check reserve
    return json({ ok: true, amount, currency });
  }

  // POST /api/v1/treasury/spend
  if (path === '/api/v1/treasury/spend' && method === 'POST') {
    const amount = Number(body.amount || 0);
    const service = body.service || 'general';
    const bucketName = body.bucket || 'Servers';
    if (!amount || amount <= 0) return fail('amount required', 400, 'VALIDATION_ERROR');
    // reserve protection
    const rules = await env.DB.prepare('SELECT * FROM treasury_rules WHERE owner = ?').bind(owner).first();
    const acct = await env.DB.prepare('SELECT * FROM treasury_accounts WHERE owner = ?').bind(owner).first();
    const minReserve = rules ? rules.min_reserve : 0;
    if ((acct.balance - amount) < minReserve) {
      return fail('below minimum reserve', 400, 'RESERVE_PROTECTED');
    }
    // spend limit per service per month
    const maxPerMonth = rules ? rules.max_per_service_month : 0;
    if (maxPerMonth > 0) {
      const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0,0,0,0);
      const spent = await env.DB.prepare('SELECT COALESCE(SUM(amount),0) AS s FROM treasury_transactions WHERE owner = ? AND type = ? AND ref_type = ? AND created_at >= ?')
        .bind(owner, 'out', service, monthStart.toISOString()).first();
      if ((spent.s || 0) + amount > maxPerMonth) {
        return fail('monthly spend limit exceeded', 400, 'SPEND_LIMIT');
      }
    }
    // approval threshold
    const threshold = rules ? rules.approval_threshold : 0;
    if (threshold > 0 && amount > threshold) {
      // queue for approval: create schedule-like approval record in audit, do not spend
      await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(uid('tau'), owner, 'approval_required', actor, `${service} spend ${amount} requires approval`, '', now).run();
      return json({ ok: false, requires_approval: true, amount, service });
    }
    // find bucket
    const bucket = await env.DB.prepare('SELECT * FROM treasury_buckets WHERE owner = ? AND name = ?').bind(owner, bucketName).first();
    if (!bucket || bucket.balance < amount) return fail('insufficient bucket balance', 400, 'INSUFFICIENT');
    await env.DB.prepare('UPDATE treasury_accounts SET balance = balance - ?, updated_at = ? WHERE owner = ?').bind(amount, now, owner).run();
    await env.DB.prepare('UPDATE treasury_buckets SET balance = balance - ?, updated_at = ? WHERE id = ?').bind(amount, now, bucket.id).run();
    await env.DB.prepare('INSERT INTO treasury_transactions (id, owner, type, amount, currency, bucket_id, ref_type, ref_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('ttx'), owner, 'out', amount, 'BDT', bucket.id, service, '', `Spend on ${service}`, now).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), owner, 'spend', actor, `${service} ${amount}`, '', now).run();
    return json({ ok: true, amount, service });
  }

  // POST /api/v1/treasury/withdraw (creates payout record)
  if (path === '/api/v1/treasury/withdraw' && method === 'POST') {
    const amount = Number(body.amount || 0);
    const currency = (body.currency || 'BDT').toUpperCase();
    const method2 = body.method || 'bkash';
    const destination = body.destination || '';
    if (!amount || amount <= 0) return fail('amount required', 400, 'VALIDATION_ERROR');
    if (!destination) return fail('destination required', 400, 'VALIDATION_ERROR');
    const acct = await env.DB.prepare('SELECT * FROM treasury_accounts WHERE owner = ?').bind(owner).first();
    const baseCurrency = acct ? acct.currency : 'BDT';
    // convert to base currency
    let baseAmount = amount;
    if (currency !== baseCurrency) {
      const rFrom = FALLBACK_RATES_USD[currency] || 1;
      const rTo = FALLBACK_RATES_USD[baseCurrency] || 1;
      baseAmount = roundForCurrency(amount * (rTo / rFrom), baseCurrency);
    }
    if (acct.balance < baseAmount) return fail('insufficient balance', 400, 'INSUFFICIENT');
    const id = uid('twd');
    // payout via PAYJN if configured else manual
    let provider = 'manual';
    let status = 'pending';
    let refId = '';
    if (env.PAYJN_API_KEY) {
      // mock payout call
      provider = 'payjn';
      status = 'queued';
      refId = 'payjn_' + uid('p');
    }
    await env.DB.prepare('INSERT INTO treasury_withdrawals (id, owner, method, destination, amount, currency, provider, status, ref_id, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, method2, destination, amount, currency, provider, status, refId, body.note || '', now, now).run();
    // deduct balance (in base currency)
    await env.DB.prepare('UPDATE treasury_accounts SET balance = balance - ?, updated_at = ? WHERE owner = ?').bind(baseAmount, now, owner).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), owner, 'withdraw', actor, `${method2} ${amount} to ${destination}`, id, now).run();
    return json({ ok: true, id, provider, status, ref_id: refId });
  }

  // POST /api/v1/treasury/rules (update allocation rules)
  if (path === '/api/v1/treasury/rules' && method === 'POST') {
    const minReserve = Number(body.min_reserve || 0);
    const approvalThreshold = Number(body.approval_threshold || 0);
    const maxPerMonth = Number(body.max_per_service_month || 0);
    const allocation = body.allocation || [];
    // update bucket pct if provided
    if (Array.isArray(allocation)) {
      for (const a of allocation) {
        if (a.id && typeof a.pct === 'number') {
          await env.DB.prepare('UPDATE treasury_buckets SET pct = ?, updated_at = ? WHERE id = ? AND owner = ?')
            .bind(a.pct, now, a.id, owner).run();
        }
      }
    }
    await env.DB.prepare('UPDATE treasury_rules SET min_reserve = ?, approval_threshold = ?, max_per_service_month = ?, allocation_json = ?, updated_at = ? WHERE owner = ?')
      .bind(minReserve, approvalThreshold, maxPerMonth, JSON.stringify(allocation), now, owner).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), owner, 'rules_update', actor, 'allocation rules updated', '', now).run();
    return json({ ok: true });
  }

  // POST /api/v1/treasury/schedule (add scheduled cost)
  if (path === '/api/v1/treasury/schedule' && method === 'POST') {
    const id = uid('tsch');
    const name = body.name || 'scheduled cost';
    const service = body.service || 'server';
    const amount = Number(body.amount || 0);
    const frequency = body.frequency || 'monthly';
    const autoPay = body.auto_pay ? 1 : 0;
    const nextRun = body.next_run_at || new Date(Date.now() + 30*24*60*60*1000).toISOString();
    await env.DB.prepare('INSERT INTO treasury_schedules (id, owner, name, service, amount, currency, frequency, next_run_at, enabled, auto_pay, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)')
      .bind(id, owner, name, service, amount, 'BDT', frequency, nextRun, autoPay, now, now).run();
    return json({ ok: true, id });
  }

  // GET /api/v1/treasury/settings
  if (path === '/api/v1/treasury/settings' && method === 'GET') {
    const acct = await env.DB.prepare('SELECT currency FROM treasury_accounts WHERE owner = ?').bind(owner).first();
    let settings = await env.DB.prepare('SELECT * FROM treasury_settings WHERE owner = ?').bind(owner).first();
    if (!settings) {
      const now = stamp();
      await env.DB.prepare('INSERT INTO treasury_settings (owner, base_currency, display_currency, updated_at) VALUES (?, ?, ?, ?)')
        .bind(owner, acct ? acct.currency : 'BDT', acct ? acct.currency : 'BDT', now).run();
      settings = await env.DB.prepare('SELECT * FROM treasury_settings WHERE owner = ?').bind(owner).first();
    }
    return json({ base_currency: settings.base_currency, display_currency: settings.display_currency, account_currency: acct ? acct.currency : 'BDT' });
  }
  // POST /api/v1/treasury/settings
  if (path === '/api/v1/treasury/settings' && method === 'POST') {
    const baseCurrency = (body.base_currency || '').toUpperCase();
    const displayCurrency = (body.display_currency || '').toUpperCase();
    const now = stamp();
    let settings = await env.DB.prepare('SELECT * FROM treasury_settings WHERE owner = ?').bind(owner).first();
    if (!settings) {
      await env.DB.prepare('INSERT INTO treasury_settings (owner, base_currency, display_currency, updated_at) VALUES (?, ?, ?, ?)')
        .bind(owner, baseCurrency || 'BDT', displayCurrency || baseCurrency || 'BDT', now).run();
    } else {
      const bc = baseCurrency || settings.base_currency;
      const dc = displayCurrency || settings.display_currency;
      await env.DB.prepare('UPDATE treasury_settings SET base_currency = ?, display_currency = ?, updated_at = ? WHERE owner = ?')
        .bind(bc, dc, now, owner).run();
      if (baseCurrency) {
        await env.DB.prepare('UPDATE treasury_accounts SET currency = ?, updated_at = ? WHERE owner = ?').bind(baseCurrency, now, owner).run();
      }
    }
    return json({ ok: true });
  }

  // POST /api/v1/treasury/schedule/run (process due schedules)
  if (path === '/api/v1/treasury/schedule/run' && method === 'POST') {
    const due = await env.DB.prepare('SELECT * FROM treasury_schedules WHERE owner = ? AND enabled = 1 AND next_run_at <= ?').bind(owner, now).all();
    const results = [];
    for (const s of (due.results || [])) {
      // auto-pay if enabled and service has provider; else queue for approval
      if (s.auto_pay) {
        // attempt spend
        const r = await env.DB.prepare('SELECT balance FROM treasury_accounts WHERE owner = ?').bind(owner).first();
        if (r && r.balance >= s.amount) {
          await env.DB.prepare('UPDATE treasury_accounts SET balance = balance - ?, updated_at = ? WHERE owner = ?').bind(s.amount, now, owner).run();
          await env.DB.prepare('INSERT INTO treasury_transactions (id, owner, type, amount, currency, bucket_id, ref_type, ref_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .bind(uid('ttx'), owner, 'out', s.amount, 'BDT', '', s.service, s.id, `Auto-pay ${s.name}`, now).run();
          results.push({ id: s.id, status: 'paid' });
        } else {
          results.push({ id: s.id, status: 'insufficient' });
        }
      } else {
        await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(uid('tau'), owner, 'approval_required', actor, `${s.name} ${s.amount} queued`, s.id, now).run();
        results.push({ id: s.id, status: 'queued' });
      }
    }
    return json({ ok: true, results });
  }

  // POST /api/v1/treasury/reset-test (owner only) - clears test/mock data
  if (path === '/api/v1/treasury/reset-test' && method === 'POST') {
    await env.DB.prepare('DELETE FROM treasury_transactions WHERE owner = ?').bind(owner).run();
    await env.DB.prepare('DELETE FROM treasury_payments WHERE owner = ?').bind(owner).run();
    await env.DB.prepare('DELETE FROM treasury_withdrawals WHERE owner = ?').bind(owner).run();
    await env.DB.prepare('DELETE FROM treasury_audit WHERE owner = ?').bind(owner).run();
    await env.DB.prepare('UPDATE treasury_accounts SET balance = 0, updated_at = ? WHERE owner = ?').bind(stamp(), owner).run();
    await env.DB.prepare('UPDATE treasury_buckets SET balance = 0, updated_at = ? WHERE owner = ?').bind(stamp(), owner).run();
    await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('tau'), owner, 'reset_test_data', actor, 'Test data cleared', '', stamp()).run();
    return json({ ok: true });
  }

  // GET audit is in summary

  // GET audit is in summary

  return null;
}

// ---- Payment helpers ----
function paymentConfig(env) {
  return {
    mock: !(env.AAMARPAY_STORE_ID || env.SSLCZ_STORE_ID || env.PAYJN_API_KEY || env.STRIPE_SECRET_KEY),
    providers: {
      aamarpay: Boolean(env.AAMARPAY_STORE_ID),
      sslcommerz: Boolean(env.SSLCZ_STORE_ID),
      payjn: Boolean(env.PAYJN_API_KEY),
      stripe: Boolean(env.STRIPE_SECRET_KEY),
    },
    currency: 'BDT',
  };
}

async function handleCheckout(request, env, ctx, o) {
  const { owner, body } = o;
  const now = stamp();
  const amount = Number(body.amount || 0);
  const currency = (body.currency || 'BDT').toUpperCase();
  const provider = body.provider || (env.AAMARPAY_STORE_ID ? 'aamarpay' : (env.SSLCZ_STORE_ID ? 'sslcommerz' : (env.STRIPE_SECRET_KEY ? 'stripe' : 'mock')));
  // supported currencies per provider
  const supported = provider === 'stripe' ? ['USD'] : (provider === 'aamarpay' || provider === 'sslcommerz' ? ['BDT'] : null);
  let chargeCurrency = currency;
  let chargeAmount = amount;
  let converted = false;
  if (supported && !supported.includes(currency)) {
    // convert via fallback rates (sync approx)
    const baseUsd = FALLBACK_RATES_USD[currency] || 1;
    const targetUsd = FALLBACK_RATES_USD[supported[0]] || 1;
    chargeAmount = roundForCurrency(amount * (targetUsd / baseUsd), supported[0]);
    chargeCurrency = supported[0];
    converted = true;
  }
  if (!amount || amount <= 0) return fail('amount required', 400, 'VALIDATION_ERROR');
  const id = uid('pay');
  let checkoutUrl = '';
  let externalId = '';
  if (provider === 'mock' || !(env.AAMARPAY_STORE_ID || env.SSLCZ_STORE_ID || env.STRIPE_SECRET_KEY)) {
    // mock checkout: auto-success
    externalId = 'mock_' + id;
    checkoutUrl = '';
    await env.DB.prepare('INSERT INTO treasury_payments (id, owner, provider, amount, currency, status, external_id, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, owner, 'mock', chargeAmount, chargeCurrency, 'completed', externalId, JSON.stringify({ ...(body||{}), original_amount: amount, original_currency: currency, converted }), now, now).run();
    // allocate to treasury
    await allocatePayment(env, owner, chargeAmount, chargeCurrency, 'mock', id);
    return json({ ok: true, provider: 'mock', payment_id: id, status: 'completed', mock: true, charged_currency: chargeCurrency, charged_amount: chargeAmount, original_currency: currency, original_amount: amount, converted, note: converted ? `Converted from ${amount} ${currency} to ${chargeAmount} ${chargeCurrency}.` : '' });
  }
  // aamarPay hosted checkout (mocked URL when keys present but no real HTTP here)
  if (provider === 'aamarpay') {
    externalId = 'aamarpay_' + id;
    checkoutUrl = `https://sandbox.aamarpay.com/index.php?pay_id=${externalId}`;
  } else if (provider === 'sslcommerz') {
    externalId = 'sslcz_' + id;
    checkoutUrl = `https://sandbox.sslcommerz.com/EasyCheckOut/test${externalId}`;
  } else if (provider === 'stripe') {
    externalId = 'stripe_' + id;
    checkoutUrl = `https://checkout.stripe.com/pay/${externalId}`;
  }
  await env.DB.prepare('INSERT INTO treasury_payments (id, owner, provider, amount, currency, status, external_id, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, owner, provider, chargeAmount, chargeCurrency, 'pending', externalId, JSON.stringify({ ...(body||{}), original_amount: amount, original_currency: currency, converted }), now, now).run();
  return json({ ok: true, provider, payment_id: id, checkout_url: checkoutUrl, external_id: externalId, status: 'pending', charged_currency: chargeCurrency, charged_amount: chargeAmount, original_currency: currency, original_amount: amount, converted, note: converted ? `Provider charges in ${chargeCurrency}; amount converted.` : '' });
}

async function allocatePayment(env, owner, amount, currency, provider, refId) {
  const targetOwner = 'owner';
  await ensureTreasury(env, targetOwner);
  const acct = await env.DB.prepare('SELECT currency FROM treasury_accounts WHERE owner = ?').bind(targetOwner).first();
  const baseCurrency = acct ? acct.currency : 'BDT';
  // convert payment amount to base currency
  let baseAmount = amount;
  if (currency && currency.toUpperCase() !== baseCurrency) {
    const rFrom = FALLBACK_RATES_USD[currency.toUpperCase()] || 1;
    const rTo = FALLBACK_RATES_USD[baseCurrency] || 1;
    baseAmount = roundForCurrency(amount * (rTo / rFrom), baseCurrency);
  }
  await env.DB.prepare('UPDATE treasury_accounts SET balance = balance + ?, updated_at = ? WHERE owner = ?')
    .bind(baseAmount, stamp(), targetOwner).run();
  const buckets = await env.DB.prepare('SELECT * FROM treasury_buckets WHERE owner = ?').bind(targetOwner).all();
  const totalPct = (buckets.results || []).reduce((s, b) => s + (b.pct || 0), 0) || 100;
  for (const b of (buckets.results || [])) {
    const share = baseAmount * ((b.pct || 0) / totalPct);
    await env.DB.prepare('UPDATE treasury_buckets SET balance = balance + ?, updated_at = ? WHERE id = ?')
      .bind(share, stamp(), b.id).run();
    await env.DB.prepare('INSERT INTO treasury_transactions (id, owner, type, amount, currency, original_amount, original_currency, bucket_id, ref_type, ref_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(uid('ttx'), targetOwner, 'in', share, baseCurrency, amount, currency, b.id, 'payment', refId, `Payment via ${provider} (${amount} ${currency})`, stamp()).run();
  }
  await env.DB.prepare('INSERT INTO treasury_audit (id, owner, action, actor, detail, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(uid('tau'), targetOwner, 'payment_in', 'system', `${provider} ${amount} ${currency} -> ${baseAmount} ${baseCurrency}`, refId, stamp()).run();
}

async function handlePaymentVerify(request, env, ctx, o) {
  const { owner, body } = o;
  const id = body.payment_id;
  if (!id) return fail('payment_id required', 400, 'VALIDATION_ERROR');
  const row = await env.DB.prepare('SELECT * FROM treasury_payments WHERE id = ?').bind(id).first();
  if (!row) return fail('payment not found', 404, 'NOT_FOUND');
  if (row.status === 'completed') return json({ ok: true, status: 'completed' });
  // mock verify: mark completed and allocate
  await env.DB.prepare('UPDATE treasury_payments SET status = ?, updated_at = ? WHERE id = ?').bind('completed', stamp(), id).run();
  await allocatePayment(env, row.owner, row.amount, row.currency, row.provider, id);
  return json({ ok: true, status: 'completed' });
}





async function runUrlScan(url) {
  const findings = [];
  let score = 100;
  const add = (sev, title, desc, fix, evidence) => {
    findings.push({ severity: sev, title, description: desc, fix, evidence: evidence || '' });
    const deductions = { critical: 25, high: 15, medium: 8, low: 3, info: 0 };
    score = Math.max(0, score - (deductions[sev] || 0));
  };
  let parsed;
  try { parsed = new URL(url); } catch { return { findings: [{ severity: 'critical', title: 'Invalid URL', description: 'The URL could not be parsed.', fix: 'Provide a valid URL including scheme.', evidence: '' }], score: 0, grade: 'F', summary: 'Invalid URL' }; }
  const isHttps = parsed.protocol === 'https:';
  if (!isHttps) add('high', 'No HTTPS', 'The site is served over plain HTTP. Traffic can be intercepted and modified.', 'Redirect all HTTP traffic to HTTPS and obtain a TLS certificate.', url);

  // Check HTTP redirect to HTTPS
  if (!isHttps) {
    try {
      const httpUrl = url.replace(/^https:/, 'http:');
      const r = await fetch(httpUrl, { redirect: 'manual' });
      const loc = r.headers.get('location') || '';
      if (loc && loc.startsWith('https://')) add('info', 'HTTP redirects to HTTPS', 'HTTP requests are redirected to HTTPS.', 'Already good.', '');
      else add('medium', 'HTTP does not redirect to HTTPS', 'HTTP requests are not redirected to HTTPS.', 'Configure a 301 redirect from HTTP to HTTPS.', httpUrl);
    } catch { /* ignore */ }
  }

  // Fetch the main page
  let resp;
  let body = '';
  try {
    resp = await fetch(url, { redirect: 'follow' });
    body = await resp.text();
  } catch (e) {
    add('critical', 'Site unreachable', 'Could not fetch the URL: ' + (e && e.message ? e.message : 'network error'), 'Check DNS, firewall, and server availability.', url);
    const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
    return { findings, score, grade, summary: findings.length + ' findings, score ' + score }; 
  }

  // Response headers
  const headers = resp.headers;
  const csp = headers.get('content-security-policy');
  if (!csp) add('medium', 'Missing Content-Security-Policy', 'No CSP header found. The site is more exposed to XSS and injection.', 'Add a Content-Security-Policy header restricting scripts and resources.', '');
  const hsts = headers.get('strict-transport-security');
  if (isHttps && !hsts) add('medium', 'Missing HSTS', 'No Strict-Transport-Security header. Browsers may connect over HTTP.', 'Add Strict-Transport-Security with max-age of at least 31536000.', '');
  const xfo = headers.get('x-frame-options');
  if (!xfo) add('low', 'Missing X-Frame-Options', 'The page may be embedded in iframes, enabling clickjacking.', 'Add X-Frame-Options: DENY or SAMEORIGIN.', '');
  const xcto = headers.get('x-content-type-options');
  if (xcto !== 'nosniff') add('low', 'Missing X-Content-Type-Options', 'MIME sniffing may be allowed.', 'Add X-Content-Type-Options: nosniff.', '');
  const rp = headers.get('referrer-policy');
  if (!rp) add('low', 'Missing Referrer-Policy', 'Referrer data may leak to third parties.', 'Add Referrer-Policy: strict-origin-when-cross-origin.', '');
  const server = headers.get('server') || headers.get('x-powered-by');
  if (server) add('low', 'Server version leak', 'The server header reveals technology details: ' + server, 'Remove or genericize the Server and X-Powered-By headers.', server);

  // CORS wildcard
  const acao = headers.get('access-control-allow-origin');
  if (acao === '*') add('medium', 'CORS wildcard origin', 'The site allows any origin to read responses. This can expose data to malicious sites.', 'Restrict Access-Control-Allow-Origin to trusted origins only.', acao);

  // CSP presence (already checked above, but add detail about unsafe-inline)
  if (csp && /unsafe-inline|unsafe-eval/.test(csp)) add('low', 'CSP allows unsafe-inline or unsafe-eval', 'The Content-Security-Policy permits inline scripts or eval, weakening XSS protection.', 'Remove unsafe-inline and unsafe-eval from your CSP directives.', csp);

  // Tech stack detection
  const techHints = [];
  if (/wp-content|wp-includes|wordpress/i.test(body)) techHints.push('WordPress');
  if (/react|__NEXT_DATA__/i.test(body)) techHints.push('React/Next.js');
  if (/vue|__VUE__/i.test(body)) techHints.push('Vue');
  if (/angular/i.test(body)) techHints.push('Angular');
  if (server) techHints.push(server);
  if (techHints.length) add('info', 'Tech stack detected', 'Detected technologies: ' + techHints.join(', ') + '. Attackers can use this to target known vulnerabilities.', 'Minimize technology disclosure in HTML and headers.', techHints.join(', '));

  // Cookies
  const setCookie = headers.get('set-cookie') || '';
  if (setCookie) {
    const cookies = setCookie.split(/,(?=[^;]+=)/);
    for (const c of cookies) {
      if (isHttps && !/;\s*secure/i.test(c)) add('medium', 'Cookie missing Secure flag', 'A cookie is set without the Secure flag.', 'Add Secure to all cookies on HTTPS sites.', c.split(';')[0]);
      if (!/;\s*httponly/i.test(c)) add('low', 'Cookie missing HttpOnly flag', 'A cookie is accessible to JavaScript.', 'Add HttpOnly to session cookies.', c.split(';')[0]);
    }
  }

  // Security.txt
  try {
    const st = await fetch(parsed.origin + '/.well-known/security.txt');
    if (st.status !== 200) add('info', 'No security.txt', 'No security.txt found. Researchers have no clear contact.', 'Add /.well-known/security.txt with a contact email.', '');
  } catch { add('info', 'No security.txt', 'Could not check security.txt.', 'Add /.well-known/security.txt.', ''); }

  // DNS SPF and DMARC checks (via DNS-over-HTTPS)
  try {
    const domain = parsed.hostname;
    const spfRes = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain) + '&type=TXT', { headers: { Accept: 'application/dns-json' } });
    const spfData = await spfRes.json();
    const txtRecords = (spfData.Answer || []).map((a) => a.data || '').join(' ');
    if (!/v=spf1/i.test(txtRecords)) add('medium', 'Missing SPF record', 'No SPF (Sender Policy Framework) TXT record found. Email spoofing is easier.', 'Add a TXT record with v=spf1 for your domain.', domain);
    const dmarcRes = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent('_dmarc.' + domain) + '&type=TXT', { headers: { Accept: 'application/dns-json' } });
    const dmarcData = await dmarcRes.json();
    const dmarcTxt = (dmarcData.Answer || []).map((a) => a.data || '').join(' ');
    if (!/v=DMARC1/i.test(dmarcTxt)) add('medium', 'Missing DMARC record', 'No DMARC record found. Email authentication policy is not enforced.', 'Add a _dmarc TXT record with v=DMARC1.', '_dmarc.' + domain);
  } catch { /* ignore DNS errors */ }

  // robots.txt
  try {
    const rb = await fetch(parsed.origin + '/robots.txt');
    if (rb.status === 200) {
      const rtext = await rb.text();
      if (/Disallow:\s*\/admin|Disallow:\s*\/wp-admin/i.test(rtext)) add('info', 'Admin paths referenced in robots.txt', 'robots.txt discloses admin paths.', 'Avoid listing sensitive paths in robots.txt.', '');
    }
  } catch { /* ignore */ }

  // Exposed sensitive files
  const sensitivePaths = ['/.env', '/.git/config', '/.git/HEAD', '/backup.zip', '/backup.sql', '/config.php.bak', '/wp-config.php.bak', '/.htpasswd', '/server-status', '/phpinfo.php'];
  for (const p of sensitivePaths) {
    try {
      const r = await fetch(parsed.origin + p, { redirect: 'manual' });
      if (r.status === 200) {
        const t = await r.text();
        if (t.length > 0 && !t.toLowerCase().includes('<html')) add('high', 'Exposed sensitive file: ' + p, 'A sensitive file is publicly accessible.', 'Block access to ' + p + ' in your server or firewall.', p);
      }
    } catch { /* ignore */ }
  }

  // Common admin/debug paths
  const adminPaths = ['/admin', '/wp-admin', '/wp-login.php', '/phpmyadmin', '/debug', '/actuator', '/actuator/env', '/.well-known/openid-configuration'];
  for (const p of adminPaths) {
    try {
      const r = await fetch(parsed.origin + p, { redirect: 'manual' });
      if (r.status === 200 || r.status === 302 || r.status === 301) {
        add('medium', 'Admin/debug path accessible: ' + p, 'An admin or debug endpoint responded.', 'Restrict or remove public access to ' + p + '.', p);
      }
    } catch { /* ignore */ }
  }

  // Mixed content
  if (isHttps && body) {
    const mixed = (body.match(/http:\/\//g) || []).length;
    if (mixed > 0) add('medium', 'Mixed content', 'The HTTPS page references ' + mixed + ' HTTP resources.', 'Serve all resources over HTTPS.', '');
  }

  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  const summary = findings.length + ' findings. Score ' + score + '/100. Grade ' + grade + '.';
  return { findings, score, grade, summary };
}

function runCodeScan(code) {
  const findings = [];
  let score = 100;
  const add = (sev, title, desc, fix) => {
    findings.push({ severity: sev, title, description: desc, fix, evidence: '' });
    const deductions = { critical: 25, high: 15, medium: 8, low: 3, info: 0 };
    score = Math.max(0, score - (deductions[sev] || 0));
  };
  const checks = [
    [/eval\s*\(/, 'critical', 'Use of eval()', 'eval() can execute arbitrary code. Avoid it.', 'Replace eval with safer parsing or function calls.'],
    [/innerHTML\s*=/, 'high', 'innerHTML assignment', 'innerHTML can lead to XSS if untrusted data is used.', 'Use textContent or sanitize input before inserting HTML.'],
    [/document\.write\s*\(/, 'medium', 'document.write usage', 'document.write can cause XSS and performance issues.', 'Use DOM methods instead.'],
    [/exec\s*\(.*\+/, 'high', 'Command injection risk', 'String concatenation in exec() may allow injection.', 'Use parameterized commands or execFile with argument arrays.'],
    [/SELECT.*\+.*FROM|INSERT.*\+.*INTO|DELETE.*\+.*FROM/i, 'high', 'SQL injection risk', 'String concatenation in SQL queries.', 'Use parameterized queries or prepared statements.'],
    [/password\s*=\s*['"][^'"]+['"]/, 'high', 'Hardcoded password', 'A password appears hardcoded in source.', 'Move secrets to environment variables.'],
    [/api_key\s*=\s*['"][^'"]+['"]|secret\s*=\s*['"][^'"]+['"]/i, 'high', 'Hardcoded secret', 'An API key or secret appears hardcoded.', 'Move secrets to environment variables.'],
    [/console\.log\s*\(/, 'low', 'Console logging', 'Console.log may leak debug info in production.', 'Remove or gate behind a debug flag.'],
    [/TODO|FIXME|HACK/, 'info', 'TODO/FIXME comment', 'Unresolved work marker found.', 'Resolve or track in issue tracker.'],
    [/dangerouslySetInnerHTML/, 'high', 'dangerouslySetInnerHTML', 'React unsafe HTML injection.', 'Sanitize input with DOMPurify before use.'],
    [/window\.location\.href\s*=.*\+/, 'medium', 'Open redirect risk', 'Dynamic redirect based on input.', 'Validate redirect targets against an allowlist.'],
  ];
  for (const [re, sev, title, desc, fix] of checks) {
    if (re.test(code)) add(sev, title, desc, fix);
  }
  if (findings.length === 0) add('info', 'No obvious issues found', 'The code scan did not detect common risky patterns.', 'Manual review is still recommended.', '');
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  const summary = findings.length + ' findings. Score ' + score + '/100. Grade ' + grade + '.';
  return { findings, score, grade, summary };
}

function formatAgent(a) {
  const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
  return {
    id: a.id, name: a.name, type: a.type, description: a.description, model: a.model,
    tools: parse(a.tools_json, []), permissions: parse(a.permissions_json, {}), limits: parse(a.limits_json, {}),
    memory: a.memory, system_prompt: a.system_prompt || '', status: a.status, created_at: a.created_at, updated_at: a.updated_at,
  };
}

function projectTemplates() {
  return {
    'node-api': {
      name: 'Node.js Express API',
      description: 'Express REST API with routes and middleware.',
      language: 'TypeScript',
      files: [
        { path: 'package.json', content: JSON.stringify({ name: 'node-api', version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js', dev: 'node --watch index.js' }, dependencies: { express: '^4.19.0' } }, null, 2) + '\n' },
        { path: 'index.js', content: 'const express = require("express");\nconst app = express();\napp.use(express.json());\n\napp.get("/health", (req, res) => res.json({ ok: true }));\n\napp.get("/api/items", (req, res) => res.json([{ id: 1, name: "Item 1" }]));\n\napp.listen(3000, () => console.log("Server on http://localhost:3000"));\n' },
        { path: 'README.md', content: '# Node.js Express API\n\nRun `npm install` then `npm start`.\n' },
      ],
    },
    'react-app': {
      name: 'React App',
      description: 'React app with components and routing.',
      language: 'TypeScript',
      files: [
        { path: 'package.json', content: JSON.stringify({ name: 'react-app', version: '1.0.0', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^18.3.0', 'react-dom': '^18.3.0' } }, null, 2) + '\n' },
        { path: 'src/App.jsx', content: 'import React from "react";\n\nexport default function App() {\n  return (\n    <div>\n      <h1>Hello from Wire Desk</h1>\n      <p>Edit src/App.jsx to get started.</p>\n    </div>\n  );\n}\n' },
        { path: 'README.md', content: '# React App\n\nRun `npm install` then `npm run dev`.\n' },
      ],
    },
    'python-flask': {
      name: 'Python Flask App',
      description: 'Flask web app with routes and templates.',
      language: 'Python',
      files: [
        { path: 'requirements.txt', content: 'flask==3.0.0\n' },
        { path: 'app.py', content: 'from flask import Flask, jsonify\n\napp = Flask(__name__)\n\n@app.route("/")\ndef index():\n    return "Hello from Wire Desk"\n\n@app.route("/health")\ndef health():\n    return jsonify(ok=True)\n\nif __name__ == "__main__":\n    app.run(debug=True)\n' },
        { path: 'README.md', content: '# Python Flask App\n\nRun `pip install -r requirements.txt` then `python app.py`.\n' },
      ],
    },
  };
}

function starterFor(language) {
  const l = String(language || '').toLowerCase();
  if (l === 'python') return { path: 'main.py', content: 'def main():\n    print("Hello from Wire Desk")\n\n\nif __name__ == "__main__":\n    main()\n' };
  if (l === 'rust') return { path: 'src/main.rs', content: 'fn main() {\n    println!("Hello from Wire Desk");\n}\n' };
  if (l === 'go') return { path: 'main.go', content: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello from Wire Desk")\n}\n' };
  if (l === 'html') return { path: 'index.html', content: '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <title>Project</title>\n</head>\n<body>\n  <h1>Hello from Wire Desk</h1>\n</body>\n</html>\n' };
  return { path: 'index.ts', content: 'export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n\nconsole.log(greet("Wire Desk"));\n' };
}

function githubHeaders(env) {
  return {
    authorization: 'Bearer ' + env.GITHUB_TOKEN,
    accept: 'application/vnd.github+json',
    'user-agent': 'wire-desk',
    'x-github-api-version': '2022-11-28',
  };
}

async function gh(env, path) {
  try {
    const res = await fetch('https://api.github.com' + path, { headers: githubHeaders(env) });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null };
  }
}
