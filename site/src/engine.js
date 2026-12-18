// WIRE Desk 3.0 — single server-side engine.
// Every AI feature and integration action goes through here. No feature talks
// to a provider directly. Key resolution: user's own key -> owner global key
// -> honest AI_KEY_MISSING error. Never returns canned/fake answers.

import { AI_PROVIDERS as _AI_PROVIDERS, AI_MODEL_SEED, AI_PROVIDER_SLUGS, providerMeta, discoverModels } from './ai-providers.js';
const PROVIDERS = Object.assign({
  openai: { base: 'https://api.openai.com/v1', auth: 'bearer' },
  openrouter: { base: 'https://openrouter.ai/api/v1', auth: 'bearer' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', auth: 'query' },
  anthropic: { base: 'https://api.anthropic.com/v1', auth: 'x-api-key' },
  groq: { base: 'https://api.groq.com/openai/v1', auth: 'bearer' },
  together: { base: 'https://api.together.xyz/v1', auth: 'bearer' },
  fireworks: { base: 'https://api.fireworks.ai/inference/v1', auth: 'bearer' },
}, Object.fromEntries(Object.entries(_AI_PROVIDERS).map(([k, v]) => [k, { base: v.base || '', auth: v.auth || 'bearer' }])));
// Re-export universal registry helpers from engine.
export { _AI_PROVIDERS as AI_PROVIDERS, AI_MODEL_SEED, AI_PROVIDER_SLUGS, providerMeta, discoverModels };
const FAKE_PROVIDERS = new Set(['', 'built-in', 'wire-builtin', 'auto', 'none', 'default', null, undefined]);
const FAKE_MODELS = new Set(['', 'wire-builtin', 'built-in', 'auto', 'none', 'default', null, undefined]);
const HUMAN_SYSTEM = "You are a helpful, knowledgeable person talking with the user. Speak in short, natural sentences. Match the user's tone and language. Never say \"as an AI language model\", \"I am an AI\", or any robotic disclaimer. Do not spam bullet lists or bold text unless they help readability. Answer the actual question directly and completely; never cut off mid-sentence. Use markdown (bold, lists, code blocks) only when it aids clarity. When the user asks a factual or research question, use the provided sources and put clickable source links at the bottom under a 'Sources' heading. When you use web_search or web_fetch, list the URLs you relied on under 'Sources'. Never invent URLs. Ask one clarifying question only when truly needed. If the user writes in Bangla or Banglish, reply in the same language and style.";


const PERSONALITY_PRESETS = {
  default: 'Be helpful, warm and natural. Answer completely and clearly.',
  friendly: 'Be casual, upbeat and friendly. Use light, warm language. Keep it natural and approachable.',
  professional: 'Be formal, precise and professional. Use clear, structured language. Avoid slang and filler.',
  concise: 'Be straight to the point. Give short, direct answers with no fluff.',
  mentor: 'Be patient and educational. Explain step by step. Encourage learning and understanding.',
};

function json(res, status = 200) { return new Response(JSON.stringify(res), { status, headers: { 'Content-Type': 'application/json' } }); }

export async function resolveKey(env, owner, userId, feature, provider) {
  const uid = userId || owner;
  // 1. user's own key saved in provider_keys
  try {
    const r = await env.DB.prepare('SELECT key_encrypted, base_url FROM provider_keys WHERE owner = ? AND provider = ? AND enabled = 1').bind(uid, provider).first();
    if (r && r.key_encrypted) return { key: atob(r.key_encrypted), source: 'user', base: r.base_url };
  } catch {}
  // 2. owner global key (any enabled provider_keys row for this provider)
  try {
    const r = await env.DB.prepare('SELECT key_encrypted, base_url FROM provider_keys WHERE provider = ? AND enabled = 1 ORDER BY updated_at DESC LIMIT 1').bind(provider).first();
    if (r && r.key_encrypted) return { key: atob(r.key_encrypted), source: 'owner', base: r.base_url };
  } catch {}
  // 4. Worker secret (env) fallback — owner sets these via `wrangler secret put`.
  try {
    const envName = envKeyForProvider(provider);
    if (envName && env && env[envName]) {
      const base = (PROVIDERS[provider] && PROVIDERS[provider].base) || '';
      return { key: String(env[envName]), source: 'worker', base };
    }
    if (provider === 'openrouter' && env && env.AI_API_KEY) {
      return { key: String(env.AI_API_KEY), source: 'worker', base: (PROVIDERS.openrouter && PROVIDERS.openrouter.base) || '' };
    }
  } catch {}
  return null;
}

export function envKeyForProvider(provider) {
  const p = String(provider || '').toLowerCase().trim();
  const special = {
    openrouter: 'OPENROUTER_API_KEY',
    groq: 'GROQ_API_KEY',
    bazaarlink: 'BAZAARLINK_API_KEY',
    gemini: 'GEMINI_API_KEY',
    cloudflare: 'CLOUDFLARE_API_TOKEN',
    custom: 'AI_API_KEY',
  };
  if (Object.prototype.hasOwnProperty.call(special, p)) return special[p];
  // Universal convention: OPENAI_API_KEY, ANTHROPIC_API_KEY, ...
  return p.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_API_KEY';
}

export function envBackedProviders(env) {
  const out = [];
  if (!env) return out;
  for (const p of Object.keys(PROVIDERS)) {
    const name = envKeyForProvider(p);
    if (name && env[name]) out.push(p);
  }
  // A single generic AI_API_KEY can back the default openrouter/custom slot.
  if (env.AI_API_KEY && !out.includes('openrouter')) out.push('openrouter');
  return out;
}

export function noKeyError(provider) {
  return { ok: false, error: { code: 'AI_KEY_MISSING', message: 'No API key is configured for ' + provider + '. The owner has not connected a key yet. Add one in Owner settings.' } };
}

export async function chat(env, ctx, opts) {
  const { messages, provider = 'openrouter', model, feature = 'chat', owner, userId, temperature, maxTokens, timeoutMs = 30000, tools, personality, customPrompt } = opts || {};
  const uid = userId || owner;
  // Enforce global AI on/off
  try {
    const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'ai_enabled'").first();
    if (r && String(r.value).toLowerCase() === 'false') {
      return { ok: false, error: { code: 'AI_DISABLED', message: 'AI is turned off by the owner.' } };
    }
  } catch {}
  // Enforce per-user daily token cap
  try {
    const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'daily_token_cap'").first();
    const cap = r ? Number(r.value) : 0;
    if (cap > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const u = await env.DB.prepare("SELECT COALESCE(SUM(total_tokens),0) AS t FROM ai_usage WHERE owner = ? AND created_at >= ?").bind(uid, today).first();
      if (u && Number(u.t) >= cap) {
        return { ok: false, error: { code: 'TOKEN_CAP_REACHED', message: 'Daily token cap reached. Try again tomorrow.' } };
      }
    }
  } catch {}
  // Apply provider priority: if the requested provider has no key, try priority list
  // Custom model support: id like 'custom:cm_xxx'
  let customModelRow = null;
  if (model && String(model).startsWith('custom:')) {
    try {
      const cid = String(model).slice('custom:'.length);
      const r = await env.DB.prepare('SELECT * FROM custom_ai_models WHERE id = ?').bind(cid).first();
      if (r) { customModelRow = r; }
    } catch {}
  }
  let chosenProvider = customModelRow ? customModelRow.provider : (FAKE_PROVIDERS.has(provider) ? null : provider);
  let resolved = chosenProvider ? await resolveKey(env, owner, userId, feature, chosenProvider) : null;
  if (!resolved) {
    try {
      const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = 'provider_priority'").first();
      const prio = r && r.value ? String(r.value).split(',').map(x => x.trim()).filter(Boolean) : [];
      for (const p of prio) {
        if (FAKE_PROVIDERS.has(p)) continue;
        const r2 = await resolveKey(env, owner, userId, feature, p);
        if (r2) { chosenProvider = p; resolved = r2; break; }
      }
    } catch {}
  }
  if (!resolved) {
    for (const p of Object.keys(PROVIDERS)) {
      const r2 = await resolveKey(env, owner, userId, feature, p);
      if (r2) { chosenProvider = p; resolved = r2; break; }
    }
  }
  if (!resolved) return noKeyError(provider || 'any');
  const base = (customModelRow && customModelRow.base_url) || (resolved && resolved.base) || (PROVIDERS[chosenProvider] && PROVIDERS[chosenProvider].base) || (opts && opts.baseUrl) || 'https://openrouter.ai/api/v1';
  const url = base.replace(/\/$/, '') + '/chat/completions';
  let chosenModel = FAKE_MODELS.has(model) ? null : model;
  if (customModelRow) chosenModel = customModelRow.model_id;
  if (!chosenModel) {
    try {
      const r = await env.DB.prepare("SELECT value FROM global_settings WHERE key = ?").bind('default_model_' + feature).first();
      if (r && r.value) chosenModel = r.value;
    } catch {}
    if (!chosenModel) chosenModel = 'openai/gpt-4o-mini';
  }
  let personalityInstruction = '';
  const p = personality || '';
  const cp = customPrompt || '';
  if (p === 'custom') { if (cp) personalityInstruction = cp; }
  else if (Object.prototype.hasOwnProperty.call(PERSONALITY_PRESETS, p)) { personalityInstruction = PERSONALITY_PRESETS[p]; }
  // Inject WIRE Brain notes (user's own + shared company notes)
  let brainNotes = [];
  try {
    const r = await env.DB.prepare('SELECT content FROM brain_notes WHERE owner = ? OR shared = 1 ORDER BY created_at DESC LIMIT 20').bind(uid).all();
    brainNotes = (r.results || []).map((x) => x.content);
  } catch {}
  const brainBlock = brainNotes.length ? ('Company memory (use these facts when relevant):\n' + brainNotes.map((n) => '- ' + n).join('\n')) : '';
  const extra = [personalityInstruction, brainBlock, HUMAN_SYSTEM].filter(Boolean).join('\n\n');
  // Inject shared human system prompt: append to existing system message, or add one
  let finalMessages = messages;
  if (Array.isArray(messages)) {
    const idx = messages.findIndex((m) => m && m.role === 'system');
    if (idx >= 0) {
      finalMessages = messages.map((m, i) => i === idx ? { ...m, content: (m.content || '') + '\n\n' + extra } : m);
    } else {
      finalMessages = [{ role: 'system', content: extra }, ...messages];
    }
  }
  const body = { model: chosenModel, messages: finalMessages, temperature: temperature ?? 0.7, max_tokens: maxTokens || 1024 };
  if (tools && tools.length) { body.tools = tools; body.tool_choice = 'auto'; }
  const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + resolved.key };
  const t0 = Date.now();
  let attempt = 0;
  let lastErr = null;
  while (attempt < 3) {
    attempt++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
      clearTimeout(timer);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastErr = { status: res.status, message: (data && (data.error && data.error.message)) || res.statusText };
        // If the model doesn't support tool use, retry once without tools
        if (body.tools && /tool/i.test(lastErr.message || '')) {
          delete body.tools;
          delete body.tool_choice;
          attempt = 0;
          continue;
        }
        // retry on 5xx / 429
        if (res.status >= 500 || res.status === 429) { await new Promise(r => setTimeout(r, 500 * attempt)); continue; }
        // log + return
        await logUsage(env, { owner, userId, feature, provider: chosenProvider, model: chosenModel, status: 'error', error: lastErr.message, latency: Date.now() - t0, tokensIn: 0, tokensOut: 0 });
        return { ok: false, error: { code: 'PROVIDER_ERROR', message: lastErr.message } };
      }
      const choice = (data.choices && data.choices[0]) || {};
      const content = (choice.message && choice.message.content) || '';
      const toolCalls = (choice.message && choice.message.tool_calls) || [];
      const usage = data.usage || {};
      await logUsage(env, { owner, userId, feature, provider: chosenProvider, model: chosenModel, status: 'ok', latency: Date.now() - t0, tokensIn: usage.prompt_tokens || 0, tokensOut: usage.completion_tokens || 0 });
      return { ok: true, content, provider: chosenProvider, model: chosenModel, usage, keySource: resolved.source, toolCalls, brainNotesUsed: brainNotes.length };
    } catch (e) {
      clearTimeout(timer);
      lastErr = { message: e && e.message ? e.message : 'network error' };
      await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
  await logUsage(env, { owner, userId, feature, provider: chosenProvider, model: chosenModel, status: 'error', error: lastErr && lastErr.message, latency: Date.now() - t0, tokensIn: 0, tokensOut: 0 });
  return { ok: false, error: { code: 'PROVIDER_ERROR', message: (lastErr && lastErr.message) || 'provider unreachable' } };
}

export async function logUsage(env, u) {
  try {
    await env.DB.prepare('INSERT INTO ai_usage (id, owner, provider, model, requested_provider, requested_model, task, status, error_kind, error, prompt_tokens, completion_tokens, total_tokens, latency_ms, fallback_used, attempt_index, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), u.owner, u.provider, u.model, u.provider, u.model, u.feature || 'chat', u.status, u.status === 'error' ? 'error' : null, u.error || null, u.tokensIn || 0, u.tokensOut || 0, (u.tokensIn || 0) + (u.tokensOut || 0), u.latency || 0, 0, 1, new Date().toISOString()).run();
  } catch {}
}

export async function models(env, opts) {
  const { provider = 'openrouter', owner, userId, feature = 'models' } = opts || {};
  const resolved = await resolveKey(env, owner, userId, feature, provider);
  if (!resolved) return noKeyError(provider);
  const base = (resolved.base) || (PROVIDERS[provider] && PROVIDERS[provider].base) || 'https://openrouter.ai/api/v1';
  try {
    const res = await fetch(base.replace(/\/$/, '') + '/models', { headers: { 'Authorization': 'Bearer ' + resolved.key } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: { code: 'PROVIDER_ERROR', message: (data && data.error && data.error.message) || res.statusText } };
    return { ok: true, models: (data.data || data.models || []).map(m => ({ id: m.id, name: m.name || m.id })) };
  } catch (e) {
    return { ok: false, error: { code: 'PROVIDER_ERROR', message: e && e.message ? e.message : 'network error' } };
  }
}

export async function health(env, opts) {
  const { provider = 'openrouter', owner, userId } = opts || {};
  const resolved = await resolveKey(env, owner, userId, 'health', provider);
  if (!resolved) return { ok: false, configured: false, code: 'AI_KEY_MISSING' };
  return { ok: true, configured: true, source: resolved.source };
}

// ---- Integrations: connector registry + action runner ----
export const CONNECTORS = {
  github: { name: 'GitHub', auth: 'bearer', base: 'https://api.github.com', test: '/user', actions: {
    repos: { method: 'GET', path: '/user/repos?per_page=10', desc: 'List repos' },
    repo: { method: 'GET', path: '/repos/{owner}/{repo}', desc: 'Get repo' },
    create_issue: { method: 'POST', path: '/repos/{owner}/{repo}/issues', desc: 'Create issue' },
  } },
  openweather: { name: 'OpenWeather', auth: 'query', base: 'https://api.openweathermap.org/data/2.5', test: '/weather?q=London', actions: {
    weather: { method: 'GET', path: '/weather?q={city}&units=metric', desc: 'Current weather' },
  } },
  coingecko: { name: 'CoinGecko', auth: 'none', base: 'https://api.coingecko.com/api/v3', test: '/ping', actions: {
    price: { method: 'GET', path: '/simple/price?ids={ids}&vs_currencies=usd', desc: 'Crypto price' },
  } },
  exchangerate: { name: 'ExchangeRate', auth: 'path', base: 'https://api.exchangerate.host', test: '/latest', actions: {
    latest: { method: 'GET', path: '/latest?base={base}', desc: 'Latest rates' },
  } },
  huggingface: { name: 'Hugging Face', auth: 'bearer', base: 'https://api-inference.huggingface.co', test: '/models', actions: {
    models: { method: 'GET', path: '/models?limit=5', desc: 'List models' },
  } },
  openrouter: { name: 'OpenRouter', auth: 'bearer', base: 'https://openrouter.ai/api/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  slack: { name: 'Slack (webhook)', auth: 'none', base: '', test: '', actions: {
    post: { method: 'POST', path: '', desc: 'Post message to webhook URL' },
  } },
  discord: { name: 'Discord (webhook)', auth: 'none', base: '', test: '', actions: {
    post: { method: 'POST', path: '', desc: 'Post message to webhook URL' },
  } },
  telegram: { name: 'Telegram Bot', auth: 'path', base: 'https://api.telegram.org/bot{key}', test: '/getMe', actions: {
    send: { method: 'POST', path: '/sendMessage', desc: 'Send message' },
  } },
  notion: { name: 'Notion', auth: 'bearer', base: 'https://api.notion.com/v1', test: '/users/me', actions: {
    users: { method: 'GET', path: '/users/me', desc: 'Current user' },
    create_page: { method: 'POST', path: '/pages', desc: 'Create page' },
  } },
  stripe: { name: 'Stripe', auth: 'bearer', base: 'https://api.stripe.com/v1', test: '/balance', actions: {
    balance: { method: 'GET', path: '/balance', desc: 'Account balance' },
    charges: { method: 'GET', path: '/charges?limit=10', desc: 'List charges' },
  } },
  alphavantage: { name: 'Alpha Vantage', auth: 'query', base: 'https://www.alphavantage.co/query', test: '?function=TIME_SERIES_INTRADAY&symbol=IBM&interval=5min&apikey={key}', actions: {
    quote: { method: 'GET', path: '?function=GLOBAL_QUOTE&symbol={symbol}&apikey={key}', desc: 'Stock quote' },
  } },
  finnhub: { name: 'Finnhub', auth: 'query', base: 'https://finnhub.io/api/v1', test: '/quote?symbol=AAPL&token={key}', actions: {
    quote: { method: 'GET', path: '/quote?symbol={symbol}&token={key}', desc: 'Stock quote' },
  } },
  unsplash: { name: 'Unsplash', auth: 'query', base: 'https://api.unsplash.com', test: '/photos/random?client_id={key}', actions: {
    random: { method: 'GET', path: '/photos/random?client_id={key}', desc: 'Random photo' },
  } },
  resend: { name: 'Resend', auth: 'bearer', base: 'https://api.resend.com', test: '/domains', actions: {
    domains: { method: 'GET', path: '/domains', desc: 'List domains' },
    send: { method: 'POST', path: '/emails', desc: 'Send email' },
  } },
  linear: { name: 'Linear', auth: 'bearer', base: 'https://api.linear.app/graphql', test: '', actions: {
    viewer: { method: 'POST', path: '', desc: 'Current viewer' },
  } },
  trello: { name: 'Trello', auth: 'query', base: 'https://api.trello.com/1', test: '/members/me?key={key}&token={token}', actions: {
    me: { method: 'GET', path: '/members/me?key={key}', desc: 'Current member' },
    boards: { method: 'GET', path: '/members/me/boards?key={key}', desc: 'List boards' },
  } },
  airtable: { name: 'Airtable', auth: 'bearer', base: 'https://api.airtable.com/v0', test: '/meta/bases', actions: {
    bases: { method: 'GET', path: '/meta/bases', desc: 'List bases' },
    create_record: { method: 'POST', path: '/{baseId}/{table}', desc: 'Create record' },
  } },
  newsapi: { name: 'NewsAPI', auth: 'query', base: 'https://newsapi.org/v2', test: '/top-headlines?country=us&apiKey={key}', actions: {
    headlines: { method: 'GET', path: '/top-headlines?country=us&apiKey={key}', desc: 'Top headlines' },
  } },
  sendgrid: { name: 'SendGrid', auth: 'bearer', base: 'https://api.sendgrid.com/v3', test: '/user/profile', actions: {
    profile: { method: 'GET', path: '/user/profile', desc: 'User profile' },
    send: { method: 'POST', path: '/mail/send', desc: 'Send email' },
  } },
  cloudflare: { name: 'Cloudflare', auth: 'bearer', base: 'https://api.cloudflare.com/client/v4', test: '/user', actions: {
    user: { method: 'GET', path: '/user', desc: 'User details' },
    zones: { method: 'GET', path: '/zones', desc: 'List zones' },
  } },
  twilio: { name: 'Twilio', auth: 'basic', base: 'https://api.twilio.com/2010-04-01/Accounts/{sid}', test: '.json', actions: {
    account: { method: 'GET', path: '.json', desc: 'Account details' },
    send_sms: { method: 'POST', path: '/Messages.json', desc: 'Send SMS' },
  } },
  mailchimp: { name: 'Mailchimp', auth: 'basic', base: 'https://{dc}.api.mailchimp.com/3.0', test: '/', actions: {
    lists: { method: 'GET', path: '/lists', desc: 'List audiences' },
  } },
  hubspot: { name: 'HubSpot', auth: 'bearer', base: 'https://api.hubapi.com', test: '/crm/v3/objects/contacts?limit=1', actions: {
    contacts: { method: 'GET', path: '/crm/v3/objects/contacts?limit=10', desc: 'List contacts' },
    create_contact: { method: 'POST', path: '/crm/v3/objects/contacts', desc: 'Create contact' },
  } },
  shopify: { name: 'Shopify', auth: 'header', auth_header: 'X-Shopify-Access-Token', base: 'https://{shop}.myshopify.com/admin/api/2024-01', test: '/shop.json', actions: {
    shop: { method: 'GET', path: '/shop.json', desc: 'Shop info' },
    products: { method: 'GET', path: '/products.json?limit=10', desc: 'List products' },
  } },
  paystack: { name: 'Paystack', auth: 'bearer', base: 'https://api.paystack.co', test: '/transaction', actions: {
    balance: { method: 'GET', path: '/balance', desc: 'Balance' },
    transactions: { method: 'GET', path: '/transaction?perPage=10', desc: 'List transactions' },
  } },
  deepl: { name: 'DeepL', auth: 'header', auth_header: 'DeepL-Auth-Key', base: 'https://api-free.deepl.com/v2', test: '/usage', actions: {
    usage: { method: 'GET', path: '/usage', desc: 'Usage' },
    translate: { method: 'POST', path: '/translate', desc: 'Translate text' },
  } },
  replicate: { name: 'Replicate', auth: 'bearer', base: 'https://api.replicate.com/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
    predictions: { method: 'POST', path: '/predictions', desc: 'Create prediction' },
  } },
  googlemaps: { name: 'Google Maps', auth: 'query', base: 'https://maps.googleapis.com/maps/api', test: '/geocode/json?address=London&key={key}', actions: {
    geocode: { method: 'GET', path: '/geocode/json?address={address}&key={key}', desc: 'Geocode address' },
  } },
  youtube: { name: 'YouTube Data', auth: 'query', base: 'https://www.googleapis.com/youtube/v3', test: '/channels?part=snippet&id=UC_x5XG1OV2P6uZZ5FSM9Ttw&key={key}', actions: {
    search: { method: 'GET', path: '/search?part=snippet&q={q}&key={key}', desc: 'Search videos' },
  } },
  jira: { name: 'Jira', auth: 'basic', base: 'https://{domain}.atlassian.net/rest/api/3', test: '/myself', actions: {
    myself: { method: 'GET', path: '/myself', desc: 'Current user' },
    issues: { method: 'GET', path: '/search?jql=assignee=currentUser()&maxResults=10', desc: 'My issues' },
  } },
  supabase: { name: 'Supabase', auth: 'bearer', base: 'https://{ref}.supabase.co', test: '/rest/v1/', actions: {
    openapi: { method: 'GET', path: '/rest/v1/', desc: 'OpenAPI spec' },
  } },
  gitlab: { name: 'GitLab', auth: 'bearer', base: 'https://gitlab.com/api/v4', test: '/user', actions: {
    projects: { method: 'GET', path: '/projects?per_page=10', desc: 'List projects' },
    user: { method: 'GET', path: '/user', desc: 'Current user' },
  } },
  bitbucket: { name: 'Bitbucket', auth: 'basic', base: 'https://api.bitbucket.org/2.0', test: '/user', actions: {
    repos: { method: 'GET', path: '/repositories?pagelen=10', desc: 'List repos' },
    user: { method: 'GET', path: '/user', desc: 'Current user' },
  } },
  vercel: { name: 'Vercel', auth: 'bearer', base: 'https://api.vercel.com', test: '/v2/user', actions: {
    projects: { method: 'GET', path: '/v9/projects?limit=10', desc: 'List projects' },
    user: { method: 'GET', path: '/v2/user', desc: 'Current user' },
  } },
  netlify: { name: 'Netlify', auth: 'bearer', base: 'https://api.netlify.com/api/v1', test: '/user', actions: {
    sites: { method: 'GET', path: '/sites', desc: 'List sites' },
    user: { method: 'GET', path: '/user', desc: 'Current user' },
  } },
  render: { name: 'Render', auth: 'bearer', base: 'https://api.render.com/v1', test: '/owners', actions: {
    services: { method: 'GET', path: '/services?limit=20', desc: 'List services' },
    owners: { method: 'GET', path: '/owners', desc: 'List owners' },
  } },
  flyio: { name: 'Fly.io', auth: 'bearer', base: 'https://api.machines.dev/v1', test: '', actions: {
    apps: { method: 'GET', path: '/apps', desc: 'List apps' },
  } },
  dockerhub: { name: 'Docker Hub', auth: 'bearer', base: 'https://hub.docker.com/v2', test: '/user', actions: {
    repos: { method: 'GET', path: '/repositories?per_page=10', desc: 'List repos' },
    user: { method: 'GET', path: '/user', desc: 'Current user' },
  } },
  npm: { name: 'npm Registry', auth: 'none', base: 'https://registry.npmjs.org', test: '', actions: {
    package: { method: 'GET', path: '/{package}', desc: 'Get package info' },
  } },
  pypi: { name: 'PyPI', auth: 'none', base: 'https://pypi.org/pypi', test: '', actions: {
    project: { method: 'GET', path: '/{package}/json', desc: 'Get project' },
  } },
  paypal: { name: 'PayPal', auth: 'bearer', base: 'https://api-m.paypal.com', test: '/v1/oauth2/token', actions: {
    balance: { method: 'GET', path: '/v1/reporting/balances', desc: 'Account balance' },
  } },
  razorpay: { name: 'Razorpay', auth: 'basic', base: 'https://api.razorpay.com/v1', test: '/payments?count=5', actions: {
    payments: { method: 'GET', path: '/payments?count=10', desc: 'List payments' },
    orders: { method: 'GET', path: '/orders?count=10', desc: 'List orders' },
  } },
  wise: { name: 'Wise', auth: 'bearer', base: 'https://api.transferwise.com', test: '/v1/profiles', actions: {
    profiles: { method: 'GET', path: '/v1/profiles', desc: 'List profiles' },
    balances: { method: 'GET', path: '/v4/profiles/{profile}/balances?types=STANDARD', desc: 'Balances' },
  } },
  flutterwave: { name: 'Flutterwave', auth: 'bearer', base: 'https://api.flutterwave.com/v3', test: '/transactions?limit=5', actions: {
    transactions: { method: 'GET', path: '/transactions', desc: 'List transactions' },
    banks: { method: 'GET', path: '/banks/NG', desc: 'List banks' },
  } },
  coinbase: { name: 'Coinbase', auth: 'bearer', base: 'https://api.coinbase.com/v2', test: '/user', actions: {
    accounts: { method: 'GET', path: '/accounts', desc: 'List accounts' },
    user: { method: 'GET', path: '/user', desc: 'Current user' },
  } },
  binance: { name: 'Binance', auth: 'header', base: 'https://api.binance.com/api/v3', test: '/account', actions: {
    account: { method: 'GET', path: '/account', desc: 'Account info' },
    prices: { method: 'GET', path: '/ticker/price', desc: 'Price ticker' },
  }, auth_header: 'X-MBX-APIKEY' },
  frankfurter: { name: 'Frankfurter', auth: 'none', base: 'https://api.frankfurter.app', test: '/latest', actions: {
    latest: { method: 'GET', path: '/latest', desc: 'Latest rates' },
    currencies: { method: 'GET', path: '/currencies', desc: 'List currencies' },
  } },
  fixer: { name: 'Fixer', auth: 'query', base: 'http://data.fixer.io/api', test: '/latest', actions: {
    latest: { method: 'GET', path: '/latest?access_key={key}', desc: 'Latest rates' },
  } },
  twelvedata: { name: 'Twelve Data', auth: 'query', base: 'https://api.twelvedata.com', test: '/time_series', actions: {
    quote: { method: 'GET', path: '/quote?symbol=AAPL&apikey={key}', desc: 'Stock quote' },
    time_series: { method: 'GET', path: '/time_series?symbol=AAPL&interval=1day&apikey={key}', desc: 'Time series' },
  } },
  polygon: { name: 'Polygon', auth: 'query', base: 'https://api.polygon.io', test: '/v2/aggs/ticker/AAPL/prev', actions: {
    prev: { method: 'GET', path: '/v2/aggs/ticker/AAPL/prev?apiKey={key}', desc: 'Previous close' },
    ticker: { method: 'GET', path: '/v3/reference/tickers?apiKey={key}', desc: 'Tickers' },
  } },
  fmp: { name: 'Financial Modeling Prep', auth: 'query', base: 'https://financialmodelingprep.com/api/v3', test: '/profile/AAPL', actions: {
    profile: { method: 'GET', path: '/profile/AAPL?apikey={key}', desc: 'Company profile' },
    quote: { method: 'GET', path: '/quote/AAPL?apikey={key}', desc: 'Stock quote' },
  } },
  postmark: { name: 'Postmark', auth: 'header', base: 'https://api.postmarkapp.com', test: '/server', actions: {
    server: { method: 'GET', path: '/server', desc: 'Server info' },
    stats: { method: 'GET', path: '/stats/outbound', desc: 'Outbound stats' },
  }, auth_header: 'X-Postmark-Server-Token' },
  mattermost: { name: 'Mattermost (webhook)', auth: 'none', base: '', test: '', actions: {
    post: { method: 'POST', path: '', desc: 'Post to webhook URL' },
  } },
  teams: { name: 'Microsoft Teams (webhook)', auth: 'none', base: '', test: '', actions: {
    post: { method: 'POST', path: '', desc: 'Post to webhook URL' },
  } },
  whatsapp: { name: 'WhatsApp Cloud API', auth: 'bearer', base: 'https://graph.facebook.com/v19.0', test: '', actions: {
    send: { method: 'POST', path: '/{phone_id}/messages', desc: 'Send message' },
    templates: { method: 'GET', path: '/{phone_id}/message_templates', desc: 'List templates' },
  } },
  viber: { name: 'Viber Bot', auth: 'header', base: 'https://chatapi.viber.com/pa', test: '/get_account_info', actions: {
    account: { method: 'GET', path: '/get_account_info', desc: 'Account info' },
    send: { method: 'POST', path: '/send_message', desc: 'Send message' },
  }, auth_header: 'X-Viber-Auth-Token' },
  discordbot: { name: 'Discord Bot', auth: 'bearer', base: 'https://discord.com/api/v10', test: '/users/@me', actions: {
    me: { method: 'GET', path: '/users/@me', desc: 'Current user' },
    guilds: { method: 'GET', path: '/users/@me/guilds', desc: 'List guilds' },
  } },
  openai: { name: 'OpenAI', auth: 'bearer', base: 'https://api.openai.com/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
    chat: { method: 'POST', path: '/chat/completions', desc: 'Chat completion' },
  } },
  anthropic: { name: 'Anthropic', auth: 'header', base: 'https://api.anthropic.com/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
    messages: { method: 'POST', path: '/messages', desc: 'Create message' },
  }, auth_header: 'x-api-key' },
  gemini: { name: 'Google Gemini', auth: 'query', base: 'https://generativelanguage.googleapis.com/v1beta', test: '/models', actions: {
    models: { method: 'GET', path: '/models?key={key}', desc: 'List models' },
  } },
  groq: { name: 'Groq', auth: 'bearer', base: 'https://api.groq.com/openai/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  mistral: { name: 'Mistral', auth: 'bearer', base: 'https://api.mistral.ai/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  cohere: { name: 'Cohere', auth: 'bearer', base: 'https://api.cohere.com/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  together: { name: 'Together AI', auth: 'bearer', base: 'https://api.together.xyz/v1', test: '/models', actions: {
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  elevenlabs: { name: 'ElevenLabs', auth: 'header', base: 'https://api.elevenlabs.io/v1', test: '/user', actions: {
    user: { method: 'GET', path: '/user', desc: 'User info' },
    voices: { method: 'GET', path: '/voices', desc: 'List voices' },
  }, auth_header: 'xi-api-key' },
  stability: { name: 'Stability AI', auth: 'bearer', base: 'https://api.stability.ai/v1', test: '/user/account', actions: {
    account: { method: 'GET', path: '/user/account', desc: 'Account info' },
    engines: { method: 'GET', path: '/engines/list', desc: 'List engines' },
  } },
  replicate2: { name: 'Replicate', auth: 'bearer', base: 'https://api.replicate.com/v1', test: '/account', actions: {
    account: { method: 'GET', path: '/account', desc: 'Account info' },
    models: { method: 'GET', path: '/models', desc: 'List models' },
  } },
  clickup: { name: 'ClickUp', auth: 'bearer', base: 'https://api.clickup.com/api/v2', test: '/user', actions: {
    user: { method: 'GET', path: '/user', desc: 'Current user' },
    teams: { method: 'GET', path: '/team', desc: 'List teams' },
  } },
  asana: { name: 'Asana', auth: 'bearer', base: 'https://app.asana.com/api/1.0', test: '/users/me', actions: {
    me: { method: 'GET', path: '/users/me', desc: 'Current user' },
    workspaces: { method: 'GET', path: '/workspaces', desc: 'List workspaces' },
  } },
  monday: { name: 'Monday.com', auth: 'bearer', base: 'https://api.monday.com/v2', test: '', actions: {
    me: { method: 'POST', path: '', desc: 'Current user (GraphQL)' },
  } },
  todoist: { name: 'Todoist', auth: 'bearer', base: 'https://api.todoist.com/rest/v2', test: '/tasks', actions: {
    tasks: { method: 'GET', path: '/tasks', desc: 'List tasks' },
    projects: { method: 'GET', path: '/projects', desc: 'List projects' },
  } },
  calendly: { name: 'Calendly', auth: 'bearer', base: 'https://api.calendly.com', test: '/users/me', actions: {
    me: { method: 'GET', path: '/users/me', desc: 'Current user' },
    events: { method: 'GET', path: '/scheduled_events?count=10', desc: 'List events' },
  } },
  typeform: { name: 'Typeform', auth: 'bearer', base: 'https://api.typeform.com', test: '/me', actions: {
    me: { method: 'GET', path: '/me', desc: 'Current user' },
    forms: { method: 'GET', path: '/forms', desc: 'List forms' },
  } },
  dropbox: { name: 'Dropbox', auth: 'bearer', base: 'https://api.dropboxapi.com/2', test: '/users/get_current_account', actions: {
    account: { method: 'POST', path: '/users/get_current_account', desc: 'Current account' },
    list: { method: 'POST', path: '/files/list_folder', desc: 'List folder' },
  } },
  box: { name: 'Box', auth: 'bearer', base: 'https://api.box.com/2.0', test: '/users/me', actions: {
    me: { method: 'GET', path: '/users/me', desc: 'Current user' },
    folders: { method: 'GET', path: '/folders/0', desc: 'Root folder' },
  } },
  googledrive: { name: 'Google Drive (API key)', auth: 'query', base: 'https://www.googleapis.com/drive/v3', test: '/about', actions: {
    about: { method: 'GET', path: '/about?fields=user&key={key}', desc: 'About' },
    files: { method: 'GET', path: '/files?pageSize=10&key={key}', desc: 'List files' },
  } },
  serpapi: { name: 'SerpAPI', auth: 'query', base: 'https://serpapi.com', test: '/search', actions: {
    search: { method: 'GET', path: '/search?q={q}&api_key={key}', desc: 'Search' },
  } },
  bravesearch: { name: 'Brave Search', auth: 'header', base: 'https://api.search.brave.com/res/v1', test: '/web/search', actions: {
    search: { method: 'GET', path: '/web/search?q={q}', desc: 'Web search' },
  }, auth_header: 'X-Subscription-Token' },
  bingsearch: { name: 'Bing Search', auth: 'header', base: 'https://api.bing.microsoft.com/v7.0', test: '/search', actions: {
    search: { method: 'GET', path: '/search?q={q}', desc: 'Web search' },
  }, auth_header: 'Ocp-Apim-Subscription-Key' },
  nominatim: { name: 'OpenStreetMap Nominatim', auth: 'none', base: 'https://nominatim.openstreetmap.org', test: '/search', actions: {
    search: { method: 'GET', path: '/search?q={q}&format=json', desc: 'Geocode' },
  } },
  ipinfo: { name: 'IPinfo', auth: 'bearer', base: 'https://ipinfo.io', test: '/json', actions: {
    ip: { method: 'GET', path: '/json', desc: 'Current IP info' },
    lookup: { method: 'GET', path: '/{ip}/json', desc: 'Lookup IP' },
  } },
  ipapi: { name: 'ipapi', auth: 'none', base: 'https://ipapi.co', test: '/json', actions: {
    ip: { method: 'GET', path: '/json/', desc: 'Current IP info' },
  } },
  weatherapi: { name: 'WeatherAPI', auth: 'query', base: 'https://api.weatherapi.com/v1', test: '/current.json', actions: {
    current: { method: 'GET', path: '/current.json?q={city}&key={key}', desc: 'Current weather' },
  } },
  openmeteo: { name: 'Open-Meteo', auth: 'none', base: 'https://api.open-meteo.com/v1', test: '/forecast', actions: {
    forecast: { method: 'GET', path: '/forecast?latitude=51.5&longitude=-0.1&current_weather=true', desc: 'Forecast' },
  } },
  woocommerce: { name: 'WooCommerce', auth: 'basic', base: 'https://{shop}/wp-json/wc/v3', test: '/products', actions: {
    products: { method: 'GET', path: '/products?per_page=10', desc: 'List products' },
    orders: { method: 'GET', path: '/orders?per_page=10', desc: 'List orders' },
  } },
  bigcommerce: { name: 'BigCommerce', auth: 'header', base: 'https://api.bigcommerce.com/stores/{store}/v3', test: '/catalog/products', actions: {
    products: { method: 'GET', path: '/catalog/products?limit=10', desc: 'List products' },
    orders: { method: 'GET', path: '/orders?limit=10', desc: 'List orders' },
  }, auth_header: 'X-Auth-Token' },
  etsy: { name: 'Etsy', auth: 'header', base: 'https://openapi.etsy.com/v3/application', test: '/shops', actions: {
    shops: { method: 'GET', path: '/shops', desc: 'List shops' },
    listings: { method: 'GET', path: '/shops/{shop_id}/listings/active', desc: 'Active listings' },
  }, auth_header: 'x-api-key' },
  brevo: { name: 'Brevo (Sendinblue)', auth: 'header', base: 'https://api.brevo.com/v3', test: '/account', actions: {
    account: { method: 'GET', path: '/account', desc: 'Account info' },
    lists: { method: 'GET', path: '/contacts/lists', desc: 'List lists' },
  }, auth_header: 'api-key' },
  convertkit: { name: 'ConvertKit', auth: 'query', base: 'https://api.convertkit.com/v3', test: '/account', actions: {
    account: { method: 'GET', path: '/account?api_secret={key}', desc: 'Account info' },
    forms: { method: 'GET', path: '/forms?api_key={key}', desc: 'List forms' },
  } },
  mailgun: { name: 'Mailgun', auth: 'basic', base: 'https://api.mailgun.net/v3', test: '/domains', actions: {
    domains: { method: 'GET', path: '/domains', desc: 'List domains' },
    stats: { method: 'GET', path: '/stats/total', desc: 'Total stats' },
  } },
  sendinblue: { name: 'Sendinblue (legacy)', auth: 'header', base: 'https://api.sendinblue.com/v3', test: '/account', actions: {
    account: { method: 'GET', path: '/account', desc: 'Account info' },
  }, auth_header: 'api-key' },
  zendesk: { name: 'Zendesk', auth: 'basic', base: 'https://{subdomain}.zendesk.com/api/v2', test: '/users/me.json', actions: {
    me: { method: 'GET', path: '/users/me.json', desc: 'Current user' },
    tickets: { method: 'GET', path: '/tickets.json', desc: 'List tickets' },
  } },
  freshdesk: { name: 'Freshdesk', auth: 'basic', base: 'https://{domain}.freshdesk.com/api/v2', test: '/agents/me', actions: {
    me: { method: 'GET', path: '/agents/me', desc: 'Current agent' },
    tickets: { method: 'GET', path: '/tickets', desc: 'List tickets' },
  } },
  intercom: { name: 'Intercom', auth: 'bearer', base: 'https://api.intercom.io', test: '/me', actions: {
    me: { method: 'GET', path: '/me', desc: 'Current admin' },
    contacts: { method: 'GET', path: '/contacts', desc: 'List contacts' },
  } },
  coinmarketcap: { name: 'CoinMarketCap', auth: 'header', base: 'https://pro-api.coinmarketcap.com/v1', test: '/cryptocurrency/listings/latest', actions: {
    listings: { method: 'GET', path: '/cryptocurrency/listings/latest?limit=10', desc: 'Top listings' },
    quote: { method: 'GET', path: '/cryptocurrency/quotes/latest?symbol=BTC', desc: 'Quote' },
  }, auth_header: 'X-CMC_PRO_API_KEY' },
  messari: { name: 'Messari', auth: 'header', base: 'https://data.messari.io/api/v1', test: '/assets', actions: {
    assets: { method: 'GET', path: '/assets', desc: 'List assets' },
    metrics: { method: 'GET', path: '/assets/btc/metrics', desc: 'BTC metrics' },
  }, auth_header: 'x-messari-api-key' },
  airtable2: { name: 'Airtable (PAT)', auth: 'bearer', base: 'https://api.airtable.com/v0', test: '/meta/bases', actions: {
    bases: { method: 'GET', path: '/meta/bases', desc: 'List bases' },
  } },
  hubspot2: { name: 'HubSpot (v3)', auth: 'bearer', base: 'https://api.hubapi.com', test: '/crm/v3/objects/contacts', actions: {
    contacts: { method: 'GET', path: '/crm/v3/objects/contacts?limit=10', desc: 'List contacts' },
  } },
  xai: { name: 'xAI (Grok)', auth: 'bearer', base: 'https://api.x.ai/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  deepseek: { name: 'DeepSeek', auth: 'bearer', base: 'https://api.deepseek.com/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  perplexity: { name: 'Perplexity', auth: 'bearer', base: 'https://api.perplexity.ai', test: '/chat/completions', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  cerebras: { name: 'Cerebras', auth: 'bearer', base: 'https://api.cerebras.ai/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  sambanova: { name: 'SambaNova', auth: 'bearer', base: 'https://api.sambanova.ai/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  nvidia: { name: 'NVIDIA NIM', auth: 'bearer', base: 'https://integrate.api.nvidia.com/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  moonshot: { name: 'Moonshot (Kimi)', auth: 'bearer', base: 'https://api.moonshot.cn/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  zhipu: { name: 'Zhipu (GLM)', auth: 'bearer', base: 'https://open.bigmodel.cn/api/paas/v4', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  qwen: { name: 'Alibaba Qwen', auth: 'bearer', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  baichuan: { name: 'Baichuan', auth: 'bearer', base: 'https://api.baichuan-ai.com/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
  ollama: { name: 'Ollama (local)', auth: 'none', base: 'http://localhost:11434/v1', test: '/models', actions: { models: { method: 'GET', path: '/models', desc: 'List models' } } },
};


export async function resolveIntegrationKey(env, owner, userId, slug) {
  try {
    const r = await env.DB.prepare('SELECT secret FROM integration_keys WHERE owner = ? AND user_id = ? AND slug = ?').bind(owner, userId, slug).first();
    if (r && r.secret) return { key: r.secret, source: 'user' };
  } catch {}
  try {
    const r = await env.DB.prepare('SELECT secret FROM integration_keys WHERE owner = ? AND user_id IS NULL AND slug = ?').bind(owner, slug).first();
    if (r && r.secret) return { key: r.secret, source: 'owner' };
  } catch {}
  return null;
}

export async function integrationStatus(env, owner, userId, slug) {
  let c = CONNECTORS[slug];
  let custom = null;
  if (!c) {
    try {
      const r = await env.DB.prepare('SELECT * FROM custom_connectors WHERE slug = ?').bind(slug).first();
      if (r) { custom = r; c = { name: r.name, base: r.base_url, auth: r.auth_type, actions: { call: { method: 'GET', path: '', desc: 'Custom call' } } }; }
    } catch {}
  }
  if (!c) return { slug, status: 'not_supported' };
  const resolved = await resolveIntegrationKey(env, owner, userId, slug);
  if (resolved || (custom && custom.key_value)) return { slug, name: c.name, status: 'connected', source: resolved ? resolved.source : 'owner' };
  return { slug, name: c.name, status: 'needs_key' };
}

function applyAuth(c, resolved, url, headers, params) {
  const p = params || {};
  if (!resolved) return url;
  const key = resolved.key;
  if (c.auth === 'bearer') headers['Authorization'] = 'Bearer ' + key;
  else if (c.auth === 'basic') headers['Authorization'] = 'Basic ' + btoa((p.username || key) + ':' + (p.password || key));
  else if (c.auth === 'header') headers[c.auth_header || 'X-API-Key'] = key;
  else if (c.auth === 'query') {
    const sep = url.includes('?') ? '&' : '?';
    // append key as the common query param names
    url = url + sep + 'key=' + encodeURIComponent(key);
  } else if (c.auth === 'path') {
    url = url.replace('{key}', encodeURIComponent(key));
  }
  // substitute common placeholders
  url = url.replace('{sid}', encodeURIComponent(p.sid || key)).replace('{dc}', encodeURIComponent(p.dc || '')).replace('{shop}', encodeURIComponent(p.shop || '')).replace('{domain}', encodeURIComponent(p.domain || '')).replace('{ref}', encodeURIComponent(p.ref || '')).replace('{token}', encodeURIComponent(p.token || key));
  return url;
}

export async function integrationTest(env, owner, userId, slug, params) {
  const c = CONNECTORS[slug];
  if (!c) return { ok: false, error: 'unknown connector' };
  const resolved = await resolveIntegrationKey(env, owner, userId, slug);
  if (!resolved && c.auth !== 'none') return { ok: false, error: 'no key saved' };
  const headers = {};
  let url = (c.base || '') + (c.test || '');
  url = applyAuth(c, resolved, url, headers, params);
  if (!url) return { ok: false, error: 'no test endpoint' };
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 300) };
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : 'network error' };
  }
}

export async function integrationAction(env, owner, userId, slug, action, params) {
  const c = CONNECTORS[slug];
  if (!c || !c.actions || !c.actions[action]) return { ok: false, error: 'unknown action' };
  const def = c.actions[action];
  const resolved = await resolveIntegrationKey(env, owner, userId, slug);
  if (!resolved && c.auth !== 'none') return { ok: false, error: 'no key saved' };
  const pp = params || {};
  let path = def.path;
  for (const [k, v] of Object.entries(pp)) {
    path = path.replace('{' + k + '}', encodeURIComponent(v));
  }
  const headers = { 'User-Agent': 'WireDesk/3.0' };
  let url = (c.base || '') + path;
  // webhook: base may be empty and url provided via params.url
  if (!c.base && pp.url) url = pp.url + path;
  url = applyAuth(c, resolved, url, headers, pp);
  // substitute remaining placeholders
  url = url.replace('{owner}', encodeURIComponent(pp.owner || '')).replace('{repo}', encodeURIComponent(pp.repo || '')).replace('{city}', encodeURIComponent(pp.city || '')).replace('{ids}', encodeURIComponent(pp.ids || '')).replace('{base}', encodeURIComponent(pp.base || '')).replace('{symbol}', encodeURIComponent(pp.symbol || '')).replace('{address}', encodeURIComponent(pp.address || '')).replace('{q}', encodeURIComponent(pp.q || '')).replace('{baseId}', encodeURIComponent(pp.baseId || '')).replace('{table}', encodeURIComponent(pp.table || '')).replace('{domain}', encodeURIComponent(pp.domain || '')).replace('{shop}', encodeURIComponent(pp.shop || '')).replace('{ref}', encodeURIComponent(pp.ref || '')).replace('{dc}', encodeURIComponent(pp.dc || '')).replace('{sid}', encodeURIComponent(pp.sid || (resolved && resolved.key) || ''));
  try {
    const opts = { method: def.method, headers, signal: AbortSignal.timeout(20000) };
    if (def.method !== 'GET' && pp.body) opts.body = JSON.stringify(pp.body);
    if (def.method === 'POST' && (slug === 'slack' || slug === 'discord') && pp.text) opts.body = JSON.stringify({ text: pp.text, content: pp.text });
    if (def.method === 'POST' && slug === 'telegram' && pp.chat_id) opts.body = JSON.stringify({ chat_id: pp.chat_id, text: pp.text });
    if (def.method === 'POST' && slug === 'deepl' && pp.text) opts.body = new URLSearchParams({ text: pp.text, target_lang: pp.target_lang || 'EN' }).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    const txt = await (async () => { try { return await res.clone().text(); } catch { return ''; } })();
    if (!res.ok) return { ok: false, status: res.status, error: (data && (data.message || data.error || (data.errors && data.errors[0] && data.errors[0].message))) || res.statusText, raw: txt.slice(0, 500) };
    return { ok: true, status: res.status, data: Object.keys(data).length ? data : txt.slice(0, 2000) };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : 'network error' };
  }
}

