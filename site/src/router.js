// Wire Desk universal AI model router.
// Providers: OpenRouter, GroqCloud, Google Gemini, Cerebras, plus the earlier
// OpenAI / Bazaarlink / custom OpenAI-compatible endpoints.
// Adds: model discovery with a D1 + memory cache, capability registry, task
// classification, ranked routing, automatic fallback with timeouts, retries,
// circuit breaker, real streaming, and per-user usage records.
// All provider adapters return the same normalized shape so the chat engine
// does not know which provider answered.

export const ROUTER_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS router_models (
    provider TEXT PRIMARY KEY, models_json TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'discovery',
    fetched_at TEXT NOT NULL, error TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS provider_health (
    provider TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0,
    cooldown_until TEXT NOT NULL DEFAULT '', last_error_kind TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '', last_ok_at TEXT NOT NULL DEFAULT '',
    latency_ms INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS router_prefs (
    owner TEXT PRIMARY KEY, strategy TEXT NOT NULL DEFAULT 'balanced',
    prefer_free INTEGER NOT NULL DEFAULT 1, preferred_provider TEXT NOT NULL DEFAULT '',
    preferred_model TEXT NOT NULL DEFAULT '', provider_order_json TEXT NOT NULL DEFAULT '[]',
    disabled_json TEXT NOT NULL DEFAULT '[]', task_overrides_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ai_usage (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    requested_provider TEXT NOT NULL DEFAULT '', requested_model TEXT NOT NULL DEFAULT '',
    task TEXT NOT NULL DEFAULT 'general', status TEXT NOT NULL DEFAULT 'ok',
    error_kind TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
    prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL DEFAULT 0,
    fallback_used INTEGER NOT NULL DEFAULT 0, attempt_index INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_owner ON ai_usage(owner, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at)`,
];

const uid = (prefix) => `${prefix}_${crypto.randomUUID()}`;
const stamp = () => new Date().toISOString();

/* Estimated cost per 1M tokens (USD) for known models. 0 for free/unknown. */
const MODEL_COSTS = {
  'gpt-4o-mini': { prompt: 0.15, completion: 0.60 },
  'gpt-4o': { prompt: 2.50, completion: 10.00 },
  'gpt-4.1-mini': { prompt: 0.40, completion: 1.60 },
  'claude-3.5-haiku': { prompt: 0.80, completion: 4.00 },
  'claude-3.5-sonnet': { prompt: 3.00, completion: 15.00 },
  'gemini-2.0-flash': { prompt: 0.10, completion: 0.40 },
  'gemini-1.5-pro': { prompt: 1.25, completion: 5.00 },
  'llama-3.3-70b': { prompt: 0.59, completion: 0.79 },
  'qwen/qwen3.7-flash:free': { prompt: 0, completion: 0 },
  'openrouter/free': { prompt: 0, completion: 0 },
};

export function estimateCost(model, promptTokens, completionTokens) {
  const key = Object.keys(MODEL_COSTS).find((k) => String(model || '').toLowerCase().includes(k.toLowerCase()));
  const rates = key ? MODEL_COSTS[key] : { prompt: 0, completion: 0 };
  return (promptTokens / 1e6) * rates.prompt + (completionTokens / 1e6) * rates.completion;
}
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const MODEL_TTL_MS = 6 * 3600 * 1000;
const MEM_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 2;
const AUTH_COOLDOWN_SEC = 1800;
const FAILURE_COOLDOWN_SEC = 20;

/* ------------------------------------------------------------------ */
/* Provider definitions                                                */
/* ------------------------------------------------------------------ */

export const PROVIDER_DEFS = [
  {
    id: 'openrouter', label: 'OpenRouter', keyEnv: 'OPENROUTER_API_KEY', kind: 'openai',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    defaultModel: (env) => env.OPENROUTER_MODEL || env.AI_MODEL || 'openrouter/free',
    docsUrl: 'https://openrouter.ai/keys', freeTier: true, kindLabel: 'OpenAI-compatible',
    headers: (env) => ({ 'HTTP-Referer': env.APP_ORIGIN || 'https://wire-desk.freebuff.site', 'X-Title': 'Wire Desk' }),
  },
  {
    id: 'groq', label: 'GroqCloud', keyEnv: 'GROQ_API_KEY', kind: 'openai',
    baseUrl: () => 'https://api.groq.com/openai/v1',
    defaultModel: (env) => env.GROQ_MODEL || env.AI_MODEL || '',
    docsUrl: 'https://console.groq.com/keys', freeTier: true, kindLabel: 'OpenAI-compatible',
  },
  {
    id: 'gemini', label: 'Google Gemini', keyEnv: 'GEMINI_API_KEY', kind: 'gemini',
    baseUrl: () => 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: (env) => env.GEMINI_MODEL || env.AI_MODEL || '',
    docsUrl: 'https://aistudio.google.com/app/apikey', freeTier: true, kindLabel: 'Gemini API',
  },
  {
    id: 'cerebras', label: 'Cerebras', keyEnv: 'CEREBRAS_API_KEY', kind: 'openai',
    baseUrl: () => 'https://api.cerebras.ai/v1',
    defaultModel: (env) => env.CEREBRAS_MODEL || env.AI_MODEL || '',
    docsUrl: 'https://cloud.cerebras.ai', freeTier: true, kindLabel: 'OpenAI-compatible',
  },
  {
    id: 'openai', label: 'OpenAI', keyEnv: 'OPENAI_API_KEY', kind: 'openai',
    baseUrl: (env) => (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    defaultModel: (env) => env.AI_MODEL || 'gpt-4o-mini',
    docsUrl: 'https://platform.openai.com/api-keys', freeTier: false, kindLabel: 'OpenAI-compatible',
  },
  {
    id: 'bazaarlink', label: 'Bazaarlink', keyEnv: 'BAZAARLINK_API_KEY', kind: 'openai',
    baseUrl: () => 'https://api.bazaarlink.ai/v1',
    defaultModel: (env) => env.AI_MODEL || env.BAZAARLINK_MODEL || 'qwen/qwen3.7-flash:free',
    docsUrl: 'https://bazaarlink.ai', freeTier: true, kindLabel: 'OpenAI-compatible',
  },
  {
    id: 'custom', label: 'Custom endpoint', keyEnv: 'AI_API_KEY', kind: 'openai',
    baseUrl: (env) => String(env.AI_BASE_URL || '').replace(/\/+$/, ''),
    defaultModel: (env) => env.AI_MODEL || 'default',
    requiresBase: true, docsUrl: '', freeTier: false, kindLabel: 'OpenAI-compatible',
  },
];

export const PROVIDER_IDS = PROVIDER_DEFS.map((d) => d.id);
const defById = Object.fromEntries(PROVIDER_DEFS.map((d) => [d.id, d]));

export function providerConfigured(env, def) {
  if (!env || !env[def.keyEnv]) return false;
  if (def.requiresBase && !env.AI_BASE_URL) return false;
  return true;
}

/* Older shape used by aiStatus()/v3.js: [{ name, baseUrl, apiKey, model, headers, kind }]. */
export function providerList(env) {
  return [];
}

/* ------------------------------------------------------------------ */
/* Small fetch + error helpers                                         */
/* ------------------------------------------------------------------ */

class ProviderError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.kind = kind;
    Object.assign(this, extra);
  }
}

function classifyStatus(status, body, headers) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'server';
  if (status === 404) return 'model_not_found';
  if (status === 400 || status === 422) {
    if (/tool|function[_ ]?call|function calling/i.test(body || '')) return 'tools_unsupported';
    if (/model/i.test(body || '') && /(not found|does not exist|unknown|invalid|decommission|deprecat)/i.test(body || '')) return 'model_not_found';
    return 'client';
  }
  return 'client';
}

function retryAfterSec(headers) {
  if (!headers) return 0;
  const raw = headers.get('retry-after');
  if (!raw) return 0;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.ceil(n);
  const at = Date.parse(raw);
  if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - Date.now()) / 1000));
  return 0;
}

function combineSignal(external, timeoutMs) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort('timeout'), timeoutMs);
  let signal = timeout.signal;
  if (external) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
      try { signal = AbortSignal.any([external, timeout.signal]); } catch { signal = timeout.signal; }
    } else {
      external.addEventListener('abort', () => timeout.abort('cancelled'), { once: true });
    }
  }
  return { signal, clear: () => clearTimeout(timer), timeout };
}

/* ------------------------------------------------------------------ */
/* Model discovery                                                     */
/* ------------------------------------------------------------------ */

const memCache = new Map();

function normalizeOpenAiLike(m, { freeDefault = false, family = '' } = {}) {
  const id = String(m.id || '');
  const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
  const mods = (m.architecture && Array.isArray(m.architecture.input_modalities)) ? m.architecture.input_modalities : null;
  const price = m.pricing || null;
  const zeroPrice = price && Number(price.prompt) === 0 && Number(price.completion) === 0;
  const free = id === 'openrouter/free' || /:free$/i.test(id) || (price ? zeroPrice : freeDefault);
  const nonChat = /(whisper|tts|speech|audio|guard|embed|moderation|rerank|transcribe|vision-preview-nochat)/i.test(id);
  if (nonChat) return null;
  const tools = params ? params.includes('tools') : family !== 'openrouter';
  const vision = mods ? mods.includes('image') : /(vision|scout|maverick|llama-4|pixtral|gemma-3|gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|o[134]|gemini|claude|qwen.*vl|vl-)/i.test(id);
  const reasoning = params ? (params.includes('reasoning') || params.includes('include_reasoning')) : /(^o[134]|r1|reason|thinking|qwq|qwen3|gpt-oss|deepseek)/i.test(id);
  const context = Number(m.context_length || m.context_window || m.max_context_length || m.top_provider?.context_length || 0) || 0;
  return {
    id, label: m.name || m.display_name || id, free: Boolean(free), context,
    tools, vision, reasoning, streaming: true,
  };
}

async function discoverModels(env, def, timeoutMs = 9000) {
  const base = def.baseUrl(env);
  const key = env[def.keyEnv];
  if (def.kind === 'gemini') {
    const res = await fetch(base + '/models?pageSize=1000', { headers: { 'x-goog-api-key': key } });
    const body = await res.text();
    if (!res.ok) throw new ProviderError(classifyStatus(res.status, body, res.headers), `gemini ${res.status}: ${body.slice(0, 200)}`, { status: res.status, retryAfter: retryAfterSec(res.headers) });
    const data = JSON.parse(body);
    const out = [];
    for (const m of data.models || []) {
      const id = String(m.name || '').replace(/^models\//, '');
      const methods = m.supportedGenerationMethods || [];
      if (!id || !methods.includes('generateContent')) continue;
      if (/(embedding|aqa|imagen|veo|tts|audio|learnlm)/i.test(id)) continue;
      out.push({
        id, label: m.displayName || id, free: true, context: Number(m.inputTokenLimit) || 0,
        tools: true, vision: true, streaming: true,
        reasoning: /(thinking|pro|exp|2\.5)/i.test(id),
      });
    }
    if (!out.length) throw new ProviderError('client', 'gemini returned no usable models');
    return out;
  }
  const headers = { ...(def.headers ? def.headers(env) : {}) };
  if (key) headers.authorization = 'Bearer ' + key;
  const res = await fetch(base + '/models', { headers });
  const body = await res.text();
  if (!res.ok) throw new ProviderError(classifyStatus(res.status, body, res.headers), `${def.id} ${res.status}: ${body.slice(0, 200)}`, { status: res.status, retryAfter: retryAfterSec(res.headers) });
  let data;
  try { data = JSON.parse(body); } catch { throw new ProviderError('client', `${def.id}: invalid JSON from model list`); }
  const list = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
  const out = [];
  for (const m of list) {
    const n = normalizeOpenAiLike(m, { freeDefault: def.freeTier, family: def.id });
    if (n) out.push(n);
  }
  if (def.id === 'openrouter' && !out.some((m) => m.id === 'openrouter/free')) {
    out.unshift({ id: 'openrouter/free', label: 'OpenRouter Free Router', free: true, context: 32000, tools: true, vision: true, reasoning: false, streaming: true });
  }
  if (!out.length) throw new ProviderError('client', `${def.id} returned no usable chat models`);
  out.sort((a, b) => Number(b.free) - Number(a.free) || (b.context || 0) - (a.context || 0) || a.id.localeCompare(b.id));
  return out;
}

function defaultModelEntries(env, def) {
  const model = def.defaultModel(env);
  if (!model) return [];
  const isFree = /:free$|^openrouter\/free$|^free$/i.test(model);
  return [{
    id: model, label: model + ' (configured default)', free: isFree || def.freeTier, context: 0,
    tools: true, vision: def.kind === 'gemini', reasoning: /(r1|reason|thinking|o[134]|pro)/i.test(model), streaming: true,
    source: 'default',
  }];
}

function cacheKey(env, def) {
  return `${def.id}:${String(env[def.keyEnv] || '').slice(-6)}`;
}

/* Returns { models, fetched_at, source, error?, stale? }. Never throws. */
export async function refreshProviderModels(env, providerId, { force = false, timeoutMs = 9000 } = {}) {
  const def = defById[providerId];
  if (!def) return { models: [], source: 'none', fetched_at: stamp(), error: 'unknown provider' };
  if (!providerConfigured(env, def)) return { models: [], source: 'not_configured', fetched_at: stamp() };
  const key = cacheKey(env, def);
  const now = Date.now();
  if (!force) {
    const mem = memCache.get(key);
    if (mem && now - mem.at < MEM_TTL_MS) return mem.value;
  }
  let row = null;
  try {
    row = await env.DB.prepare('SELECT * FROM router_models WHERE provider = ?').bind(def.id).first();
  } catch { row = null; }
  if (!force && row && now - Date.parse(row.fetched_at) < MODEL_TTL_MS && row.source === 'discovery') {
    let models = [];
    try { models = JSON.parse(row.models_json || '[]'); } catch { models = []; }
    if (models.length) {
      const value = { models, fetched_at: row.fetched_at, source: 'discovery', cached: true };
      memCache.set(key, { at: now, value });
      return value;
    }
  }
  const started = Date.now();
  try {
    const models = await discoverModels(env, def, timeoutMs);
    if (!models.length) throw new ProviderError('client', 'no models');
    const at = stamp();
    try {
      await env.DB.prepare(
        'INSERT INTO router_models (provider, models_json, source, fetched_at, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider) DO UPDATE SET models_json = excluded.models_json, source = excluded.source, fetched_at = excluded.fetched_at, error = excluded.error'
      ).bind(def.id, JSON.stringify(models), 'discovery', at, '').run();
    } catch { /* cache write best effort */ }
    const value = { models, fetched_at: at, source: 'discovery', discover_ms: Date.now() - started };
    memCache.set(key, { at: now, value });
    return value;
  } catch (e) {
    const errText = String((e && e.message) || e).slice(0, 240);
    let stale = null;
    if (row) {
      try { stale = JSON.parse(row.models_json || '[]'); } catch { stale = null; }
    }
    if (stale && stale.length) {
      const value = { models: stale, fetched_at: row.fetched_at, source: 'stale', error: errText, stale: true };
      memCache.set(key, { at: now, value });
      return value;
    }
    const defaults = defaultModelEntries(env, def);
    const value = { models: defaults, fetched_at: stamp(), source: defaults.length ? 'default' : 'none', error: errText };
    return value;
  }
}

/* All configured providers with their model lists. Runs discovery in parallel (cached). */
export async function routerCatalog(env, { refresh = [], timeoutMs = 9000 } = {}) {
  const forceAll = refresh === true || refresh === 'all';
  const forceSet = new Set(Array.isArray(refresh) ? refresh : []);
  const defs = PROVIDER_DEFS.filter((d) => providerConfigured(env, d));
  const results = await Promise.all(defs.map(async (def) => {
    const snap = await refreshProviderModels(env, def.id, { force: forceAll || forceSet.has(def.id), timeoutMs });
    return { def, snap };
  }));
  const models = [];
  for (const { def, snap } of results) {
    for (const m of snap.models) {
      models.push({
        id: m.id, label: m.label || m.id, provider: def.id, provider_label: def.label,
        free: Boolean(m.free), context: Number(m.context) || 0, tools: Boolean(m.tools), vision: Boolean(m.vision),
        reasoning: Boolean(m.reasoning), streaming: m.streaming !== false,
        default: m.id === def.defaultModel(env),
      });
    }
  }
  return { models, providers: results.map(({ def, snap }) => ({ id: def.id, label: def.label, models: snap.models.length, free: snap.models.filter((m) => m.free).length, source: snap.source, fetched_at: snap.fetched_at, error: snap.error || '' })) };
}

/* ------------------------------------------------------------------ */
/* Provider health + circuit breaker                                   */
/* ------------------------------------------------------------------ */

let healthMem = { at: 0, map: null };

export async function loadHealth(env, { force = false } = {}) {
  const now = Date.now();
  if (!force && healthMem.map && now - healthMem.at < 5000) return healthMem.map;
  const map = {};
  try {
    const res = await env.DB.prepare('SELECT * FROM provider_health').all();
    for (const r of res.results || []) map[r.provider] = r;
  } catch { /* empty */ }
  healthMem = { at: now, map };
  return map;
}

export function healthState(row, now = Date.now()) {
  if (!row) return { status: 'ready', open: false, failures: 0 };
  const open = Boolean(row.cooldown_until && Date.parse(row.cooldown_until) > now);
  let status = 'ready';
  if (open) status = row.last_error_kind === 'auth' ? 'auth_error' : 'cooldown';
  else if (row.failures > 0) status = 'degraded';
  else if (row.last_ok_at) status = 'online';
  return { status, open, failures: row.failures || 0, cooldown_until: row.cooldown_until || '', last_error: row.last_error || '', last_error_kind: row.last_error_kind || '', last_ok_at: row.last_ok_at || '', latency_ms: row.latency_ms || 0 };
}

async function putHealth(env, provider, patch) {
  const map = await loadHealth(env, { force: true });
  const prev = map[provider] || { provider, failures: 0, cooldown_until: '', last_error_kind: '', last_error: '', last_ok_at: '', latency_ms: 0 };
  const next = { ...prev, ...patch, provider, updated_at: stamp() };
  map[provider] = next;
  healthMem = { at: Date.now(), map };
  try {
    await env.DB.prepare(
      `INSERT INTO provider_health (provider, failures, cooldown_until, last_error_kind, last_error, last_ok_at, latency_ms, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider) DO UPDATE SET failures = excluded.failures, cooldown_until = excluded.cooldown_until, last_error_kind = excluded.last_error_kind, last_error = excluded.last_error, last_ok_at = excluded.last_ok_at, latency_ms = excluded.latency_ms, updated_at = excluded.updated_at`
    ).bind(next.provider, next.failures || 0, next.cooldown_until || '', next.last_error_kind || '', next.last_error || '', next.last_ok_at || '', next.latency_ms || 0, next.updated_at).run();
  } catch { /* best effort */ }
  return next;
}

export async function recordSuccess(env, provider, latencyMs) {
  const map = await loadHealth(env, { force: true });
  const prev = map[provider] || {};
  const latency = prev.latency_ms ? Math.round(prev.latency_ms * 0.7 + latencyMs * 0.3) : latencyMs;
  return putHealth(env, provider, { failures: 0, cooldown_until: '', last_error_kind: '', last_error: '', last_ok_at: stamp(), latency_ms: latency });
}

export async function recordFailure(env, provider, { kind = 'error', message = '', retryAfter = 0 } = {}) {
  const map = await loadHealth(env, { force: true });
  const prev = map[provider] || {};
  const failures = (prev.failures || 0) + 1;
  let cooldownSec = 0;
  if (kind === 'auth') cooldownSec = AUTH_COOLDOWN_SEC;
  else if (kind === 'model_not_found' || kind === 'tools_unsupported' || kind === 'client') cooldownSec = 0;
  else if (kind === 'rate_limit') cooldownSec = clamp(retryAfter || 60, 15, 900);
  else if (kind === 'timeout' || kind === 'network' || kind === 'server') {
    if (failures >= 3) cooldownSec = Math.min(600, FAILURE_COOLDOWN_SEC * 2 ** (failures - 3));
  }
  const patch = { failures, last_error_kind: kind, last_error: String(message || '').slice(0, 240), cooldown_until: '' };
  if (cooldownSec > 0) patch.cooldown_until = new Date(Date.now() + cooldownSec * 1000).toISOString();
  return putHealth(env, provider, patch);
}

export async function resetHealth(env, provider) {
  return putHealth(env, provider, { failures: 0, cooldown_until: '', last_error_kind: '', last_error: '' });
}

/* ------------------------------------------------------------------ */
/* Task classification                                                 */
/* ------------------------------------------------------------------ */

export const TASK_TYPES = ['general', 'complex_reasoning', 'coding', 'code_review', 'debugging', 'summarization', 'image_understanding', 'document_analysis', 'tool_calling', 'agent_orchestration'];

export const TASK_PROFILES = {
  general: { label: 'General conversation', require: {}, minContext: 4000, prefer: 'fast' },
  complex_reasoning: { label: 'Complex reasoning', require: {}, minContext: 16000, prefer: 'quality', wantReasoning: true },
  coding: { label: 'Coding', require: {}, minContext: 8000, prefer: 'quality' },
  code_review: { label: 'Code review', require: {}, minContext: 16000, prefer: 'quality', wantReasoning: true },
  debugging: { label: 'Debugging', require: {}, minContext: 8000, prefer: 'quality', wantReasoning: true },
  summarization: { label: 'Summarization', require: {}, minContext: 16000, prefer: 'fast' },
  image_understanding: { label: 'Image understanding', require: { vision: true }, minContext: 8000, prefer: 'quality' },
  document_analysis: { label: 'Document analysis', require: {}, minContext: 32000, prefer: 'fast' },
  tool_calling: { label: 'Tool calling', require: { tools: true }, minContext: 8000, prefer: 'fast' },
  agent_orchestration: { label: 'Agent orchestration', require: { tools: true }, minContext: 32000, prefer: 'quality', wantReasoning: true },
};

export function classifyTask(message, attachments = []) {
  const raw = String(message || '');
  const m = raw.toLowerCase();
  const atts = Array.isArray(attachments) ? attachments : [];
  const hasImageAtt = atts.some((a) => a && /^image\//i.test(String(a.mime || '')));
  const hasOtherAtt = atts.some((a) => a && !/^image\//i.test(String(a.mime || '')));
  const hasCode = /```|\b(function|def |class |import |const |let |var |fn |pub fn|func |SELECT |<html|package )/.test(raw);
  const pick = (task, confidence, reason) => ({ task, confidence, reason });

  if (hasImageAtt || (/\b(image|screenshot|photo|picture|diagram|chart)\b/.test(m) && /\b(this|attached|see|look at|describe|read|explain|what is in)\b/.test(m) && atts.length)) {
    return pick('image_understanding', 0.9, 'image input');
  }
  if (/\b(agent|agents|orchestrat\w*|workflow|multi[- ]step|delegate|autonomous|run hermes|hermes)\b/.test(m)) {
    return pick('agent_orchestration', 0.8, 'agent or workflow request');
  }
  if (/(review|audit|check|scan|inspect).{0,24}\b(code|snippet|function|class|file|this|my)\b/.test(m) && (hasCode || /\bcode\b/.test(m)) || /\bcode review\b/.test(m) || /\bfind (bugs|issues|vulnerabilities|problems) in\b/.test(m)) {
    return pick('code_review', 0.85, 'review request with code');
  }
  if (/\b(debug|stack trace|traceback|exception|not working|fails? with|crash\w*|error:|why does .{0,40} fail|fix (this|the|my) (bug|error|crash)|segfault|panic)\b/.test(m)) {
    return pick('debugging', 0.8, 'failure or debugging words');
  }
  if (/\b(summari[sz]e|summary|tl;?dr|key points|shorten|condense|recap)\b/.test(m)) {
    return pick('summarization', 0.85, 'summary request');
  }
  if (hasOtherAtt || /\b(document|pdf|contract|invoice|spreadsheet|csv|log file|attachment|attached file)\b/.test(m) || (/\b(analy[sz]e|extract|compare|read)\b/.test(m) && /\b(report|doc|file|paper)\b/.test(m))) {
    return pick('document_analysis', 0.75, 'document input');
  }
  if (/\b(write|implement|refactor|generate|create|add|fix|convert|port|build)\b.{0,30}\b(code|function|class|script|component|endpoint|test|api|program|query|regex|style|page)\b/.test(m) || /\b(write|implement|refactor)\b.{0,20}\b(in|using) (python|rust|javascript|typescript|go|java|c\+\+|sql|bash|html|css)\b/.test(m) || hasCode) {
    return pick('coding', 0.8, 'code request');
  }
  if (/\b(open|create|make|file|raise|submit)\b.{0,24}\b(ticket|support ticket|scan|workspace|media job|review)\b|\bremember( that)?\b|\blist (my |the )?(tickets|runs|scans|activity|workspaces)\b|\brun (a )?(scan|hermes|review|tool)\b|\bcreate (a )?lesson\b|\bsearch (my )?lessons\b/.test(m)) {
    return pick('tool_calling', 0.85, 'site action request');
  }
  if (/\b(step by step|prove|derive|architect\w*|design|trade-?off|optimi[sz]e|strategy|roadmap|compare|why|analy[sz]e|reason|math|equation|plan|thesis|essay|evaluate|critique)\b/.test(m) || raw.length > 600) {
    return pick('complex_reasoning', 0.7, 'multi-step or analysis request');
  }
  return pick('general', 0.6, 'default conversation');
}

/* ------------------------------------------------------------------ */
/* User routing preferences                                            */
/* ------------------------------------------------------------------ */

export const ROUTER_STRATEGIES = ['balanced', 'fastest', 'cheapest', 'quality'];

const defaultPrefs = () => ({
  strategy: 'balanced', prefer_free: true, preferred_provider: '', preferred_model: '',
  provider_order: [], disabled: [], task_overrides: {},
});

export async function loadRouterPrefs(env, owner) {
  try {
    const row = await env.DB.prepare('SELECT * FROM router_prefs WHERE owner = ?').bind(owner).first();
    if (!row) return defaultPrefs();
    const parse = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch { return d; } };
    return {
      strategy: ROUTER_STRATEGIES.includes(row.strategy) ? row.strategy : 'balanced',
      prefer_free: row.prefer_free !== 0,
      preferred_provider: PROVIDER_IDS.includes(row.preferred_provider) ? row.preferred_provider : '',
      preferred_model: String(row.preferred_model || '').slice(0, 160),
      provider_order: (parse(row.provider_order_json, []) || []).filter((p) => PROVIDER_IDS.includes(p)),
      disabled: (parse(row.disabled_json, []) || []).filter((p) => PROVIDER_IDS.includes(p)),
      task_overrides: sanitizeOverrides(parse(row.task_overrides_json, {})),
    };
  } catch {
    return defaultPrefs();
  }
}

function sanitizeOverrides(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const task of TASK_TYPES) {
    const v = obj[task];
    if (!v || typeof v !== 'object') continue;
    const provider = PROVIDER_IDS.includes(v.provider) ? v.provider : '';
    const model = String(v.model || '').trim().slice(0, 160);
    if (provider || model) out[task] = { provider, model };
  }
  return out;
}

export async function saveRouterPrefs(env, owner, body = {}) {
  const cur = await loadRouterPrefs(env, owner);
  const next = {
    strategy: ROUTER_STRATEGIES.includes(body.strategy) ? body.strategy : cur.strategy,
    prefer_free: body.prefer_free === undefined ? cur.prefer_free : Boolean(body.prefer_free),
    preferred_provider: body.preferred_provider === undefined ? cur.preferred_provider : (PROVIDER_IDS.includes(body.preferred_provider) ? body.preferred_provider : ''),
    preferred_model: body.preferred_model === undefined ? cur.preferred_model : String(body.preferred_model || '').trim().slice(0, 160),
    provider_order: Array.isArray(body.provider_order) ? body.provider_order.filter((p) => PROVIDER_IDS.includes(p)).slice(0, 12) : cur.provider_order,
    disabled: Array.isArray(body.disabled) ? body.disabled.filter((p) => PROVIDER_IDS.includes(p)).slice(0, 12) : cur.disabled,
    task_overrides: body.task_overrides === undefined ? cur.task_overrides : sanitizeOverrides(body.task_overrides),
  };
  await env.DB.prepare(
    `INSERT INTO router_prefs (owner, strategy, prefer_free, preferred_provider, preferred_model, provider_order_json, disabled_json, task_overrides_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner) DO UPDATE SET strategy = excluded.strategy, prefer_free = excluded.prefer_free, preferred_provider = excluded.preferred_provider, preferred_model = excluded.preferred_model, provider_order_json = excluded.provider_order_json, disabled_json = excluded.disabled_json, task_overrides_json = excluded.task_overrides_json, updated_at = excluded.updated_at`
  ).bind(owner, next.strategy, next.prefer_free ? 1 : 0, next.preferred_provider, next.preferred_model, JSON.stringify(next.provider_order), JSON.stringify(next.disabled), JSON.stringify(next.task_overrides), stamp()).run();
  return next;
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

function providerRank(prefs) {
  const order = [...(prefs.provider_order || []).filter((p) => PROVIDER_IDS.includes(p)), ...PROVIDER_IDS.filter((p) => !(prefs.provider_order || []).includes(p))];
  return Object.fromEntries(order.map((p, i) => [p, i]));
}

function scoreModel(m, { profile, task, strategy, prefs, rank, health, providerCount }) {
  const require = profile.require || {};
  if (require.tools && !m.tools) return null;
  if (require.vision && !m.vision) return null;
  const ctx = Number(m.context) || 0;
  if (ctx && ctx < profile.minContext) return null;
  let score = 50;
  const pRank = rank[m.provider] ?? 99;
  if (providerCount > 1) score += Math.max(0, 14 - pRank * 4);
  if (m.free) {
    if (strategy === 'cheapest') score += 28;
    else if (strategy === 'quality') score += 2;
    else score += 12;
  } else if (strategy === 'cheapest') score -= 30;
  else if (strategy === 'balanced') score -= 8;
  if (prefs.prefer_free && m.free) score += 10;
  if (prefs.preferred_provider && m.provider === prefs.preferred_provider) score += 22;
  if (m.free) score += 0; // reserved
  if (profile.wantReasoning) score += m.reasoning ? 14 : -6;
  if (profile.prefer === 'fast') score += /(flash|mini|haiku|scout|small|8b|lite|instant|turbo)/i.test(m.id) ? 8 : 0;
  if (profile.prefer === 'quality') score += /(pro|sonnet|opus|405b|70b|large|r1|thinking)/i.test(m.id) ? 8 : 0;
  if (task === 'tool_calling' || task === 'agent_orchestration') score += m.tools ? 10 : 0;
  if (task === 'image_understanding') score += m.vision ? 8 : 0;
  if (ctx > 0) score += Math.min(12, Math.max(0, Math.log2(ctx / Math.max(1000, profile.minContext)) * 3));
  else score -= 4; // unknown context
  const h = health[m.provider];
  if (h) {
    if (h.open) return null;
    if (h.last_ok_at) score += 6;
    score *= Math.max(0.35, 1 - Math.min(0.5, (h.failures || 0) * 0.12));
    if (h.latency_ms) score += Math.max(0, 8 - Math.min(8, h.latency_ms / 2500));
  }
  if (strategy === 'fastest' && h && h.latency_ms) score += Math.max(0, 12 - Math.min(12, h.latency_ms / 1500));
  return score;
}

export async function planRoute(env, { message = '', attachments = [], taskInfo, owner = '', prefs, requestedProvider = '', requestedModel = '' }) {
  const task = (taskInfo && taskInfo.task) || classifyTask(message, attachments).task;
  const profile = TASK_PROFILES[task] || TASK_PROFILES.general;
  const userPrefs = prefs || await loadRouterPrefs(env, owner);
  const catalog = await routerCatalog(env);
  const healthMap = await loadHealth(env);
  const now = Date.now();
  const health = {};
  for (const def of PROVIDER_DEFS) health[def.id] = healthState(healthMap[def.id], now);
  const rank = providerRank(userPrefs);
  const configured = new Set(catalog.providers.map((p) => p.id));
  const disabled = new Set([...(userPrefs.disabled || []), ...(userPrefs.provider_order || []).slice(0, 0)]);
  const skipped = [];
  const reqProvider = /^(auto|built-in|offline|)$/i.test(requestedProvider || '') ? '' : requestedProvider;
  const reqModel = /^(auto|)$/i.test(requestedModel || '') ? '' : requestedModel;
  const useProvider = reqProvider && configured.has(reqProvider) ? reqProvider : (reqProvider ? '' : '');
  if (reqProvider && !configured.has(reqProvider)) skipped.push({ provider: reqProvider, reason: 'not configured' });

  const override = userPrefs.task_overrides && userPrefs.task_overrides[task];
  const prefModel = String(userPrefs.preferred_model || '').trim();
  const pinModel = reqModel || (!useProvider ? prefModel : '') || (override && !override.provider ? override.model : '') || '';
  const pinProvider = override && override.provider && configured.has(override.provider) && !useProvider ? override.provider : '';

  const candidates = [];
  for (const m of catalog.models) {
    if (useProvider && m.provider !== useProvider) continue;
    if (disabled.has(m.provider)) { if (!skipped.some((s) => s.provider === m.provider)) skipped.push({ provider: m.provider, reason: 'disabled in your routing settings' }); continue; }
    const hs = health[m.provider];
    if (hs && hs.open) { if (!skipped.some((s) => s.provider === m.provider)) skipped.push({ provider: m.provider, reason: hs.status === 'auth_error' ? 'key rejected (auth error)' : 'cooling down after errors' }); continue; }
    let score = scoreModel(m, { profile, task, strategy: userPrefs.strategy, prefs: userPrefs, rank, health, providerCount: configured.size });
    if (score === null) continue;
    if (m.id === pinModel) score += 60;
    if (pinProvider && m.provider === pinProvider) score += 25;
    if (pinProvider && m.provider !== pinProvider && !reqModel) score -= 15;
    candidates.push({
      provider: m.provider, provider_label: m.provider_label, model: m.id, label: m.label,
      free: m.free, context: m.context, tools: m.tools, vision: m.vision, reasoning: m.reasoning,
      score: Math.round(score * 10) / 10,
    });
  }
  // A manually requested model id that is not in the catalog yet (for example a new free model).
  if (pinModel && !candidates.some((c) => c.model === pinModel)) {
    const pId = useProvider || pinProvider || (reqModel ? '' : userPrefs.preferred_provider) || catalog.providers[0]?.id;
    const target = pId && configured.has(pId) ? pId : (catalog.providers.find((p) => !disabled.has(p.id) && !(health[p.id] && health[p.id].open)) || {}).id;
    if (target) {
      candidates.unshift({
        provider: target, provider_label: (defById[target] || {}).label || target, model: pinModel, label: pinModel,
        free: /:free$|^openrouter\/free$/i.test(pinModel), context: 0, tools: true, vision: false, reasoning: false, score: 999, manual: true,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || (rank[a.provider] ?? 99) - (rank[b.provider] ?? 99) || a.model.localeCompare(b.model));
  const limited = candidates.slice(0, Math.max(1, Number(env.AI_MAX_FALLBACKS) || 5));
  return { task, task_label: profile.label, candidates: limited, skipped, configured: [...configured], strategy: userPrefs.strategy, pin_model: pinModel || '', pin_provider: useProvider || pinProvider || '' };
}

/* ------------------------------------------------------------------ */
/* Provider adapters: complete()                                       */
/* ------------------------------------------------------------------ */

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

function normalizeUsage(raw, promptFallback, completionFallback) {
  const u = raw || {};
  const prompt = Number(u.prompt_tokens ?? u.promptTokenCount ?? 0) || 0;
  const completion = Number(u.completion_tokens ?? u.candidatesTokenCount ?? 0) || 0;
  const total = Number(u.total_tokens ?? u.totalTokenCount ?? 0) || prompt + completion;
  if (!prompt && !completion) {
    const p = estimateTokens(promptFallback);
    const c = estimateTokens(completionFallback);
    return { prompt_tokens: p, completion_tokens: c, total_tokens: p + c, estimated: true };
  }
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total || prompt + completion, estimated: false };
}

async function readError(res) {
  const textBody = await res.text().catch(() => '');
  return { text: textBody, kind: classifyStatus(res.status, textBody, res.headers), retryAfter: retryAfterSec(res.headers) };
}

function parseOpenAiResponse(data, provider, fallbackModel) {
  const choice = (data.choices && data.choices[0]) || {};
  const msg = choice.message || {};
  let content = msg.content;
  if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p && p.text ? p.text : '')).join('');
  return {
    content: String(content || ''),
    toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
    finish: choice.finish_reason || '',
    usage: data.usage || {},
    model: data.model || fallbackModel,
    provider,
  };
}

async function openaiComplete(env, def, { model, messages, tools, maxTokens, temperature, stream, onDelta, signal, timeoutMs }) {
  const base = def.baseUrl(env);
  const key = env[def.keyEnv];
  const body = { model, messages, temperature, max_tokens: maxTokens };
  if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  if (stream) body.stream = true;
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + key, ...(def.headers ? def.headers(env) : {}) };
  const { signal: sig, clear } = combineSignal(signal, timeoutMs);
  try {
    let res;
    try {
      res = await fetch(base + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal: sig });
    } catch (e) {
      if (signal && signal.aborted) throw new ProviderError('cancelled', 'request cancelled');
      if (sig.aborted) throw new ProviderError('timeout', `${def.id} timed out after ${timeoutMs} ms`);
      throw new ProviderError('network', `${def.id} network error: ${String((e && e.message) || e).slice(0, 160)}`);
    }
    if (!res.ok) {
      const { text, kind, retryAfter } = await readError(res);
      throw new ProviderError(kind, `${def.id} ${res.status}: ${text.slice(0, 220)}`, { status: res.status, retryAfter });
    }
    if (!stream) {
      const textBody = await res.text();
      let data;
      try { data = JSON.parse(textBody); } catch { throw new ProviderError('client', `${def.id}: invalid JSON from model`); }
      const out = parseOpenAiResponse(data, def.id, model);
      out.usage = normalizeUsage(data.usage, JSON.stringify(messages).slice(0, 20000), out.content);
      return out;
    }
    // Streaming SSE (OpenAI-compatible chunk format).
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', content = '', finish = '', actualModel = '', usageRaw = null, streamedAny = false;
    const toolAcc = [];
    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let chunk;
      try { chunk = JSON.parse(payload); } catch { return; }
      if (chunk.model) actualModel = chunk.model;
      if (chunk.usage) usageRaw = chunk.usage;
      const choice = (chunk.choices && chunk.choices[0]) || null;
      if (!choice) return;
      if (choice.finish_reason) finish = choice.finish_reason;
      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content;
        streamedAny = true;
        if (onDelta) { try { onDelta(delta.content); } catch { /* ignore */ } }
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = Number.isFinite(tc.index) ? tc.index : toolAcc.length;
          if (!toolAcc[idx]) toolAcc[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } };
          if (tc.id) toolAcc[idx].id = tc.id;
          if (tc.function) {
            if (tc.function.name) toolAcc[idx].function.name += tc.function.name;
            if (tc.function.arguments) toolAcc[idx].function.arguments += tc.function.arguments;
          }
        }
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          handleLine(line);
        }
      }
      if (buf.trim()) handleLine(buf);
    } catch (e) {
      if (signal && signal.aborted) throw new ProviderError('cancelled', 'request cancelled', { streamedAny });
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(sig.aborted ? 'timeout' : 'network', `${def.id} stream failed: ${String((e && e.message) || e).slice(0, 160)}`, { streamedAny });
    }
    const toolCalls = toolAcc.filter(Boolean).map((tc, i) => ({ id: tc.id || `call_${i}_${Math.random().toString(36).slice(2, 8)}`, type: 'function', function: tc.function }));
    return {
      content, toolCalls, finish: finish || (toolCalls.length ? 'tool_calls' : 'stop'),
      usage: normalizeUsage(usageRaw, JSON.stringify(messages).slice(0, 20000), content),
      model: actualModel || model, provider: def.id, streamed: streamedAny,
    };
  } finally {
    clear();
  }
}

/* Gemini: convert OpenAI-style messages to Gemini contents. */
function dataUrlToInline(url) {
  const m = /^data:([^;]+);base64,(.+)$/i.exec(String(url || ''));
  if (!m) return null;
  return { mime_type: m[1], data: m[2] };
}

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const out = { ...schema };
  if (out.type === 'integer') out.type = 'number';
  if (out.properties) {
    out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
  }
  return out;
}

function toGeminiContents(messages) {
  const system = [];
  const contents = [];
  const toolNames = new Map();
  for (const msg of messages) {
    if (msg.role === 'system') { system.push(String(msg.content || '')); continue; }
    if (msg.role === 'assistant') {
      const parts = [];
      if (msg.content) parts.push({ text: String(msg.content) });
      for (const tc of msg.tool_calls || []) {
        const name = (tc.function && tc.function.name) || '';
        let args = {};
        try { args = JSON.parse((tc.function && tc.function.arguments) || '{}'); } catch { args = {}; }
        if (tc.id) toolNames.set(tc.id, name);
        parts.push({ functionCall: { name, args } });
      }
      if (parts.length) contents.push({ role: 'model', parts });
      continue;
    }
    if (msg.role === 'tool') {
      const name = toolNames.get(msg.tool_call_id) || 'tool';
      let response;
      try { response = JSON.parse(msg.content); } catch { response = { result: String(msg.content || '') }; }
      if (!response || typeof response !== 'object' || Array.isArray(response)) response = { result: response };
      contents.push({ role: 'user', parts: [{ functionResponse: { name, response } }] });
      continue;
    }
    if (Array.isArray(msg.content)) {
      const parts = [];
      for (const p of msg.content) {
        if (p && p.type === 'text') parts.push({ text: String(p.text || '') });
        else if (p && p.type === 'image_url') {
          const inline = dataUrlToInline(p.image_url && p.image_url.url);
          if (inline) parts.push({ inline_data: inline });
          else if (p.image_url && p.image_url.url) parts.push({ file_data: { file_uri: String(p.image_url.url) } });
        }
      }
      contents.push({ role: 'user', parts: parts.length ? parts : [{ text: '' }] });
      continue;
    }
    contents.push({ role: 'user', parts: [{ text: String(msg.content || '') }] });
  }
  return { system, contents };
}

async function geminiComplete(env, def, { model, messages, tools, maxTokens, temperature, stream, onDelta, signal, timeoutMs }) {
  const base = def.baseUrl(env);
  const { system, contents } = toGeminiContents(messages);
  const body = {
    contents,
    generationConfig: { maxOutputTokens: maxTokens, temperature },
  };
  if (system.length) body.systemInstruction = { parts: [{ text: system.join('\n\n') }] };
  if (tools && tools.length) {
    body.tools = [{ functionDeclarations: tools.map((t) => ({ name: t.function.name, description: t.function.description, parameters: toGeminiSchema(t.function.parameters) })) }];
    body.toolConfig = { functionCallingConfig: { mode: 'AUTO' } };
  }
  const url = `${base}/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': env[def.keyEnv] };
  const { signal: sig, clear } = combineSignal(signal, timeoutMs);
  const parseParts = (data, state) => {
    const cand = (data.candidates && data.candidates[0]) || {};
    const parts = (cand.content && cand.content.parts) || [];
    for (const p of parts) {
      if (typeof p.text === 'string' && p.text) {
        state.content += p.text;
        state.streamedAny = true;
        if (onDelta) { try { onDelta(p.text); } catch { /* ignore */ } }
      }
      if (p.functionCall) {
        state.calls.push({ id: `call_${state.calls.length}_${Math.random().toString(36).slice(2, 8)}`, type: 'function', function: { name: p.functionCall.name || '', arguments: JSON.stringify(p.functionCall.args || {}) } });
      }
    }
    if (cand.finishReason) state.finish = cand.finishReason;
    if (data.usageMetadata) state.usageRaw = data.usageMetadata;
    if (data.modelVersion) state.actualModel = data.modelVersion;
  };
  try {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: sig });
    } catch (e) {
      if (signal && signal.aborted) throw new ProviderError('cancelled', 'request cancelled');
      if (sig.aborted) throw new ProviderError('timeout', `gemini timed out after ${timeoutMs} ms`);
      throw new ProviderError('network', `gemini network error: ${String((e && e.message) || e).slice(0, 160)}`);
    }
    if (!res.ok) {
      let textBody = '', kind = classifyStatus(res.status, '', res.headers), retryAfter = retryAfterSec(res.headers);
      try {
        textBody = await res.text();
        kind = classifyStatus(res.status, textBody, res.headers);
      } catch { /* ignore */ }
      throw new ProviderError(kind, `gemini ${res.status}: ${textBody.slice(0, 220)}`, { status: res.status, retryAfter });
    }
    const state = { content: '', calls: [], finish: '', usageRaw: null, actualModel: '', streamedAny: false };
    if (!stream) {
      const textBody = await res.text();
      let data;
      try { data = JSON.parse(textBody); } catch { throw new ProviderError('client', 'gemini: invalid JSON from model'); }
      parseParts(data, state);
      return {
        content: state.content, toolCalls: state.calls, finish: state.finish || (state.calls.length ? 'tool_calls' : 'stop'),
        usage: normalizeUsage(state.usageRaw, JSON.stringify(messages).slice(0, 20000), state.content),
        model: state.actualModel || model, provider: 'gemini',
      };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try { parseParts(JSON.parse(payload), state); } catch { /* skip bad chunk */ }
        }
      }
      const tail = buf.trim();
      if (tail.startsWith('data:')) { try { parseParts(JSON.parse(tail.slice(5).trim()), state); } catch { /* ignore */ } }
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (signal && signal.aborted) throw new ProviderError('cancelled', 'request cancelled', { streamedAny: state.streamedAny });
      throw new ProviderError(sig.aborted ? 'timeout' : 'network', `gemini stream failed: ${String((e && e.message) || e).slice(0, 160)}`, { streamedAny: state.streamedAny });
    }
    return {
      content: state.content, toolCalls: state.calls, finish: state.finish || (state.calls.length ? 'tool_calls' : 'stop'),
      usage: normalizeUsage(state.usageRaw, JSON.stringify(messages).slice(0, 20000), state.content),
      model: state.actualModel || model, provider: 'gemini', streamed: state.streamedAny,
    };
  } finally {
    clear();
  }
}

async function callAdapter(env, def, args) {
  if (def.kind === 'gemini') return geminiComplete(env, def, args);
  return openaiComplete(env, def, args);
}

/* ------------------------------------------------------------------ */
/* Usage records                                                       */
/* ------------------------------------------------------------------ */

async function recordUsage(env, row) {
  try {
    await env.DB.prepare(
      `INSERT INTO ai_usage (id, owner, provider, model, requested_provider, requested_model, task, status, error_kind, error, prompt_tokens, completion_tokens, total_tokens, latency_ms, fallback_used, attempt_index, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      uid('use'), row.owner || 'system', row.provider, row.model || '', row.requested_provider || '', row.requested_model || '',
      row.task || 'general', row.status || 'ok', row.error_kind || '', String(row.error || '').slice(0, 200),
      row.prompt_tokens || 0, row.completion_tokens || 0, row.total_tokens || 0, row.latency_ms || 0,
      row.fallback_used ? 1 : 0, row.attempt_index || 0, stamp()
    ).run();
  } catch { /* usage is best effort */ }
}

export async function usageSummary(env, owner, days = 7) {
  const d = clamp(Number(days) || 7, 1, 30);
  const since = new Date(Date.now() - d * 86400_000).toISOString();
  const num = (v) => Number(v) || 0;
  try {
    // Keep 30 days of records.
    await env.DB.prepare('DELETE FROM ai_usage WHERE created_at < ?').bind(new Date(Date.now() - 30 * 86400_000).toISOString()).run();
  } catch { /* ignore */ }
  const all = async (sql, ...args) => { try { return (await env.DB.prepare(sql).bind(...args).all()).results || []; } catch { return []; } };
  const [totalsRow] = await all(
    "SELECT COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, SUM(total_tokens) AS total_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE owner = ? AND created_at >= ?", owner, since);
  const byProvider = await all(
    "SELECT provider, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(total_tokens) AS total_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE owner = ? AND created_at >= ? GROUP BY provider ORDER BY requests DESC", owner, since);
  const byModel = await all(
    "SELECT provider, model, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(total_tokens) AS total_tokens, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens, AVG(latency_ms) AS avg_latency FROM ai_usage WHERE owner = ? AND created_at >= ? GROUP BY provider, model ORDER BY requests DESC LIMIT 15", owner, since);
  const byTask = await all(
    "SELECT task, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors FROM ai_usage WHERE owner = ? AND created_at >= ? GROUP BY task ORDER BY requests DESC", owner, since);
  const daily = await all(
    "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS requests, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors, SUM(total_tokens) AS total_tokens FROM ai_usage WHERE owner = ? AND created_at >= ? GROUP BY day ORDER BY day", owner, since);
  const recentErrors = await all(
    "SELECT provider, model, task, error_kind, error, created_at FROM ai_usage WHERE owner = ? AND status = 'error' AND created_at >= ? ORDER BY created_at DESC LIMIT 10", owner, since);
  const t = totalsRow || {};
  const totalCost = byModel.reduce((sum, r) => sum + estimateCost(r.model, num(r.prompt_tokens || 0), num(r.completion_tokens || 0)), 0);
  return {
    days: d, since,
    totals: {
      requests: num(t.requests), errors: num(t.errors), prompt_tokens: num(t.prompt_tokens), completion_tokens: num(t.completion_tokens),
      total_tokens: num(t.total_tokens), avg_latency_ms: Math.round(num(t.avg_latency)),
      estimated_cost_usd: Math.round(totalCost * 1e6) / 1e6,
    },
    by_provider: byProvider.map((r) => ({ provider: r.provider, requests: num(r.requests), errors: num(r.errors), total_tokens: num(r.total_tokens), avg_latency_ms: Math.round(num(r.avg_latency)) })),
    by_model: byModel.map((r) => ({ provider: r.provider, model: r.model, requests: num(r.requests), errors: num(r.errors), total_tokens: num(r.total_tokens), avg_latency_ms: Math.round(num(r.avg_latency)), estimated_cost_usd: Math.round(estimateCost(r.model, num(r.prompt_tokens || 0), num(r.completion_tokens || 0)) * 1e6) / 1e6 })),
    by_task: byTask.map((r) => ({ task: r.task, requests: num(r.requests), errors: num(r.errors) })),
    daily: daily.map((r) => ({ day: r.day, requests: num(r.requests), errors: num(r.errors), total_tokens: num(r.total_tokens) })),
    recent_errors: recentErrors,
  };
}

/* ------------------------------------------------------------------ */
/* Completion with fallback                                            */
/* ------------------------------------------------------------------ */

const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal && signal.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

function isRetryable(kind) {
  return kind === 'server' || kind === 'timeout' || kind === 'network' || kind === 'rate_limit';
}

export async function completeWithFallback() {
  return { ok: false, no_provider: true, error: 'router disabled: AI now uses engine.js' };
}

function sigKind(kind) {
  if (kind === 'cancelled') return 'cancelled';
  return kind || 'error';
}

/* Single completion helper for background jobs (learning reflection). */
export async function simpleComplete() {
  return { content: '', ok: false };
}

/* ------------------------------------------------------------------ */
/* Admin view                                                          */
/* ------------------------------------------------------------------ */

export async function providerAdminView(env, owner, { refresh = [] } = {}) {
  const catalog = await routerCatalog(env, { refresh });
  const healthMap = await loadHealth(env, { force: true });
  const prefs = await loadRouterPrefs(env, owner);
  const usage = await usageSummary(env, owner, 7);
  const providers = PROVIDER_DEFS.map((def) => {
    const configured = providerConfigured(env, def);
    const snap = catalog.providers.find((p) => p.id === def.id);
    const hs = healthState(healthMap[def.id], Date.now());
    let status = 'not_configured';
    if (configured) {
      if (hs.status === 'online' || hs.status === 'degraded' || hs.status === 'cooldown' || hs.status === 'auth_error') status = hs.status;
      else status = snap && snap.error && snap.source !== 'discovery' && snap.source !== 'stale' ? 'error' : 'ready';
    }
    return {
      id: def.id, label: def.label, kind: def.kind, kind_label: def.kindLabel, key_env: def.keyEnv,
      docs_url: def.docsUrl, free_tier: def.freeTier, base_url: def.baseUrl(env),
      configured, default_model: def.defaultModel(env) || '',
      health: hs, status,
      models: snap ? { count: snap.models.length, free: snap.free, source: snap.source, fetched_at: snap.fetched_at, error: snap.error || '' } : { count: 0, free: 0, source: 'none', fetched_at: '', error: '' },
      enabled: configured && !(prefs.disabled || []).includes(def.id),
    };
  });
  return {
    providers,
    routing: prefs,
    strategies: ROUTER_STRATEGIES,
    task_types: TASK_TYPES.map((t) => ({ id: t, label: TASK_PROFILES[t].label, require: TASK_PROFILES[t].require, min_context: TASK_PROFILES[t].minContext })),
    usage,
    catalog: { refreshed_at: stamp(), models: catalog.models },
    limits: { chat_limit: null },
  };
}

export async function providerTest(env, providerId, { deep = false } = {}) {
  const def = defById[providerId];
  if (!def) return { ok: false, error: 'unknown provider' };
  if (!providerConfigured(env, def)) return { ok: false, error: `not configured: add ${def.keyEnv} in Sites -> Secrets`, status: 'not_configured' };
  const t0 = Date.now();
  const snap = await refreshProviderModels(env, providerId, { force: true });
  const ms = Date.now() - t0;
  if (snap.source === 'discovery' || snap.source === 'stale') {
    if (!snap.stale) await resetHealth(env, providerId);
    const out = { ok: !snap.stale, provider: providerId, status: snap.stale ? 'error' : 'ready', models: snap.models.length, free: snap.models.filter((m) => m.free).length, discover_ms: ms, error: snap.error || '' };
    if (deep && !snap.stale && snap.models.length) {
      const pick = def.defaultModel(env) && snap.models.some((m) => m.id === def.defaultModel(env)) ? def.defaultModel(env) : snap.models[0].id;
      const call = await completeWithFallback(env, {
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
        tools: null, maxTokens: 8, temperature: 0, requestedProvider: providerId, requestedModel: pick, record: false,
      });
      out.deep = call.ok ? { ok: true, model: call.model, provider: call.provider, latency_ms: call.latency_ms, reply: String(call.content || '').slice(0, 40) } : { ok: false, error: call.error || 'completion failed', attempts: call.attempts };
      return out;
    }
    return out;
  }
  await recordFailure(env, providerId, { kind: 'network', message: snap.error || 'discovery failed' });
  return { ok: false, provider: providerId, status: 'error', error: snap.error || 'model discovery failed', discover_ms: ms };
}
