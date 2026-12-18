// Wire Desk AI engine (multi-layer).
// Layers: policy -> memory (lessons + user memories + chat history) ->
// AI now uses engine.js (owner key from provider_keys).
// If no provider key is configured, a built-in offline brain answers and can
// still run real site actions (tools), but it is clearly labeled offline.

import { research, formatSources } from './research.js';
import { envBackedProviders, envKeyForProvider } from './engine.js';

export const AI_SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_conversations_owner ON ai_conversations(owner, updated_at)`,
  `CREATE TABLE IF NOT EXISTS ai_messages (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, owner TEXT NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL, meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS ai_memories (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL,
    embedding_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_memories_owner ON ai_memories(owner, updated_at)`,
  `CREATE TABLE IF NOT EXISTS lesson_feedback (
    lesson_id TEXT NOT NULL, owner TEXT NOT NULL, value TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY (lesson_id, owner)
  )`,
  `CREATE TABLE IF NOT EXISTS custom_ai_models (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
    provider TEXT NOT NULL, base_url TEXT NOT NULL, model_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'text', created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_custom_ai_models_owner ON custom_ai_models(owner)`,
  `CREATE TABLE IF NOT EXISTS ai_model_cache (
    provider TEXT NOT NULL, id TEXT NOT NULL, name TEXT, type TEXT, context INTEGER,
    price REAL, source TEXT, updated_at TEXT NOT NULL,
    PRIMARY KEY (provider, id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_model_cache_provider ON ai_model_cache(provider)`,
];

/* Tight feedback scoring. One 'not helpful' removes a lesson at once (0.50 - 0.30 < 0.25). */
export const FEEDBACK_SCORING = { helpful: 0.06, notHelpful: -0.3, minActive: 0.25, mergeBoost: 0.02, maxScore: 0.95 };
export const CHAT_LIMITS = { defaultDaily: 100, maxMessageChars: 12000, maxAttachments: 5 };

export function chatDailyLimit(env) {
  const n = Number(env.AI_DAILY_MESSAGE_LIMIT || env.CHAT_DAILY_LIMIT);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 10000) : CHAT_LIMITS.defaultDaily;
}

export async function chatUsage(env, owner) {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  let used = 0;
  try {
    const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM ai_messages WHERE owner = ? AND role = 'user' AND created_at >= ?").bind(owner, dayStart.toISOString()).first();
    used = row ? row.c : 0;
  } catch { used = 0; }
  const limit = chatDailyLimit(env);
  return { limit, used, remaining: Math.max(0, limit - used), resets_at: new Date(dayStart.getTime() + 86400000).toISOString() };
}

export function feedbackChange(prev, next) {
  const p = prev === 'helpful' || prev === 'not_helpful' ? prev : null;
  const n = next === 'helpful' ? 'helpful' : 'not_helpful';
  if (p === n) return { changed: false, next: n, delta: 0, winsDelta: 0, lossesDelta: 0 };
  const scoreOf = (s) => (s === 'helpful' ? FEEDBACK_SCORING.helpful : s === 'not_helpful' ? FEEDBACK_SCORING.notHelpful : 0);
  return {
    changed: true,
    next: n,
    delta: scoreOf(n) - scoreOf(p),
    winsDelta: (n === 'helpful' ? 1 : 0) - (p === 'helpful' ? 1 : 0),
    lossesDelta: (n === 'not_helpful' ? 1 : 0) - (p === 'not_helpful' ? 1 : 0),
  };
}

export function nextLessonScore(score, delta) {
  const value = Math.min(FEEDBACK_SCORING.maxScore, Math.max(0, Number(score || 0) + delta));
  return { score: value, active: value < FEEDBACK_SCORING.minActive ? 0 : 1 };
}

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

export function aiProviders(env) {
  const out = [];
  const defaults = { openrouter: 'openai/gpt-4o-mini', groq: 'llama-3.1-8b-instant', gemini: 'gemini-2.0-flash', openai: 'gpt-4o-mini', bazaarlink: 'qwen/qwen3.7-flash:free' };
  for (const p of (envBackedProviders ? envBackedProviders(env) : [])) {
    const envName = envKeyForProvider ? envKeyForProvider(p) : (p.toUpperCase() + '_API_KEY');
    const key = envName && env ? env[envName] : '';
    out.push({ name: p, baseUrl: '', apiKey: key || '', model: defaults[p] || 'openai/gpt-4o-mini', headers: {}, kind: 'openai' });
  }
  return out;
}

/* Model registry: the models a user may pick for each configured provider. */
const MODEL_CATALOG = {
  openrouter: [
    { id: 'openrouter/auto', label: 'OpenRouter Auto' },
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini (OpenRouter)' },
    { id: 'anthropic/claude-3.5-haiku', label: 'Claude 3.5 Haiku (OpenRouter)' },
    { id: 'google/gemini-2.0-flash-001', label: 'Gemini 2.0 Flash (OpenRouter)' },
    { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B (OpenRouter)' },
    { id: 'qwen/qwen-2.5-72b-instruct', label: 'Qwen 2.5 72B (OpenRouter)' },
  ],
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
  ],
  bazaarlink: [
    { id: 'qwen/qwen3.7-flash:free', label: 'Qwen 3.7 Flash (free)' },
    { id: 'openai/gpt-4o-mini', label: 'GPT-4o mini (Bazaarlink)' },
    { id: 'google/gemini-2.0-flash-001', label: 'Gemini 2.0 Flash (Bazaarlink)' },
  ],
  custom: [],
};

export function aiModels(env) {
  const providers = aiProviders(env);
  const out = [];
  for (const p of providers) {
    const list = MODEL_CATALOG[p.name] && MODEL_CATALOG[p.name].length ? MODEL_CATALOG[p.name].slice() : [{ id: p.model, label: p.model }];
    if (!list.some((m) => m.id === p.model)) list.unshift({ id: p.model, label: p.model + ' (default)' });
    for (const m of list) out.push({ id: m.id, label: m.label, provider: p.name, default: m.id === p.model });
  }
  out.push({ id: 'wire-desk-local-brain', label: 'Wire built-in brain (offline)', provider: 'built-in', default: !providers.length });
  return out;
}

export function aiStatus(env) {
  const providers = aiProviders(env);
  return {
    mode: providers.length ? 'live' : 'offline',
    provider: providers.length ? providers[0].name : 'built-in',
    model: providers.length ? providers[0].model : 'wire-desk-local-brain',
    providers: providers.map((p) => ({ name: p.name, label: p.label || p.name, model: p.model, kind: p.kind || 'openai' })),
    models: aiModels(env),
    layers: ['policy', 'memory', 'tools', 'model', 'learning'],
    tools: TOOL_NAMES,
    task_types: [],
    chat_limit: chatDailyLimit(env),
    note: providers.length
      ? 'Live AI model connected through the model router. The router picks a model by task, prefers free models, and falls back on errors. The actual provider and model are shown for each reply.'
      : 'No model key is connected. The built-in assistant still answers and runs site tools. Add OPENROUTER_API_KEY, GROQ_API_KEY, GEMINI_API_KEY or CEREBRAS_API_KEY in Sites -> Secrets to turn on the live model router.',
  };
}

/* ------------------------------------------------------------------ */
/* Tools (the assistant can act on the site)                           */
/* ------------------------------------------------------------------ */

function toolDef(name, description, properties, required = []) {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

export const TOOLS = [
  toolDef('run_hermes', 'Run a Hermes agent goal in Wire Desk. It plans steps, saves the run, learns a lesson and reports lessons used.', {
    goal: { type: 'string', description: 'The goal for Hermes.' },
    mode: { type: 'string', enum: ['balanced', 'deep', 'fast'] },
  }, ['goal']),
  toolDef('review_code', 'Review a code snippet for bugs, security issues and missing tests.', {
    language: { type: 'string' },
    code: { type: 'string' },
  }, ['code']),
  toolDef('create_ticket', 'Open a support ticket for the signed-in user.', {
    subject: { type: 'string' },
    message: { type: 'string' },
    category: { type: 'string', enum: ['Account', 'Hermes', 'Artex', 'Kali', 'Scans', 'Billing', 'Other'] },
    priority: { type: 'string', enum: ['Low', 'Normal', 'High'] },
  }, ['subject', 'message']),
  toolDef('list_tickets', 'List the signed-in user support tickets.', {}),
  toolDef('create_scan', 'Run a simulated passive scan for an authorized, public target. Private and loopback targets are refused.', {
    target: { type: 'string' },
    scan_type: { type: 'string', enum: ['passive_recon', 'dns_tls_audit', 'ssrf_check', 'sast_repo', 'dep_audit'] },
  }, ['target']),
  toolDef('create_lesson', 'Save a reviewed lesson into the self-learning store.', {
    topic: { type: 'string' },
    content: { type: 'string' },
  }, ['topic', 'content']),
  toolDef('search_lessons', 'Search stored lessons by relevance to a query.', { query: { type: 'string' } }, ['query']),
  toolDef('create_media_job', 'Create a placeholder image or video job in Media Studio.', {
    kind: { type: 'string', enum: ['image', 'video'] },
    prompt: { type: 'string' },
    aspect: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3'] },
  }, ['prompt']),
  toolDef('get_overview', 'Get counts of the user workspaces, runs, scans and tickets.', {}),
  toolDef('create_workspace', 'Create a new workspace for the signed-in user.', { name: { type: 'string' } }, ['name']),
  toolDef('remember', 'Save a durable fact or preference about the user for future chats.', { fact: { type: 'string' } }, ['fact']),
  toolDef('list_activity', 'List recent activity events for the signed-in user.', { limit: { type: 'integer' } }),
  toolDef('list_project_files', 'List files in a project.', { project_id: { type: 'string' } }, ['project_id']),
  toolDef('read_project_file', 'Read a file from a project.', { project_id: { type: 'string' }, path: { type: 'string' } }, ['project_id', 'path']),
  toolDef('save_project_file', 'Save a file in a project.', { project_id: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } }, ['project_id', 'path', 'content']),
  toolDef('run_security_scan', 'Run a security scan on a public URL target.', { target: { type: 'string' }, scan_type: { type: 'string' } }, ['target']),
  toolDef('run_offline_tool', 'Run an offline tool: base64-encode, base64-decode, sha256, jwt-decode, dns-lookup, header-check.', { action: { type: 'string' }, text: { type: 'string' } }, ['action']),
  toolDef('create_agent', 'Create a new agent.', { name: { type: 'string' }, type: { type: 'string' }, model: { type: 'string' } }, ['name']),
  toolDef('list_apps', 'Search the app catalog (1020 apps).', { query: { type: 'string' }, category: { type: 'string' }, limit: { type: 'integer' } }),
  toolDef('list_connections', 'List the user\'s connected apps.', {}),
  toolDef('call_connection_action', 'Call an action on a user connection.', { connection_id: { type: 'string' }, action: { type: 'string' }, input: { type: 'object' } }, ['connection_id', 'action']),
];

export const TOOL_NAMES = TOOLS.map((t) => t.function.name);
export const TOOLS_INFO = TOOLS.map((t) => ({ name: t.function.name, description: t.function.description, required: t.function.parameters.required || [] }));

export function makeToolRunner({ env, helpers, owner, actor }) {
  const { uid, stamp, text, retrieveLessons, storeLesson, runHermes, reviewCode, scanFindings, logActivity, blockedTarget } = helpers;
  const preview = (v, n = 400) => text(typeof v === 'string' ? v : JSON.stringify(v), n);

  return async function runTool(name, rawArgs) {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    try {
      if (name === 'run_hermes') {
        const goal = text(args.goal, 2000);
        if (!goal) return { ok: false, error: 'goal is required' };
        if (blockedTarget(goal) && /hack|exploit|attack|ddos/i.test(goal)) {
          return { ok: false, error: 'Policy: private or loopback targets and attack requests are refused.' };
        }
        const result = await runHermes(env, null, owner, actor, goal, ['balanced', 'deep', 'fast'].includes(args.mode) ? args.mode : 'balanced', '');
        return {
          ok: true,
          run_id: result.run_id,
          status: result.status,
          output: text(result.output, 1500),
          lessons_used: result.lessons_used,
          lessons_learned: result.lessons_learned,
        };
      }
      if (name === 'review_code') {
        const code = String(args.code || '');
        if (!code.trim()) return { ok: false, error: 'code is required' };
        if (code.length > 60000) return { ok: false, error: 'code is too large (max 60000 chars)' };
        const language = text(args.language, 30) || 'Text';
        const r = reviewCode(code, language);
        const id = uid('review');
        await env.DB.prepare(
          'INSERT INTO reviews (id, owner, language, code, status, summary, issues_json, suggestions_json, lines, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(id, owner, language, code.slice(0, 2000), 'completed', r.summary, JSON.stringify(r.issues), JSON.stringify(r.suggestions), r.lines, stamp())
          .run();
        await logActivity(env, null, owner, actor, 'Code review completed (AI)', r.summary);
        return { ok: true, review_id: id, ...r };
      }
      if (name === 'create_ticket') {
        const subject = text(args.subject, 160);
        const message = text(args.message, 4000);
        if (!subject || !message) return { ok: false, error: 'subject and message are required' };
        const category = ['Account', 'Hermes', 'Artex', 'Kali', 'Scans', 'Billing', 'Other'].includes(args.category) ? args.category : 'Other';
        const priority = ['Low', 'Normal', 'High'].includes(args.priority) ? args.priority : 'Normal';
        const id = uid('ticket');
        const now = stamp();
        await env.DB.prepare('INSERT INTO tickets (id, owner, subject, category, priority, status, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, owner, subject, category, priority, 'open', message, now, now)
          .run();
        await logActivity(env, null, owner, actor, 'Support ticket opened (AI)', subject);
        return { ok: true, ticket_id: id, subject, category, priority, status: 'open' };
      }
      if (name === 'list_tickets') {
        const res = await env.DB.prepare('SELECT id, subject, status, priority, category, created_at FROM tickets WHERE owner = ? ORDER BY created_at DESC LIMIT 15').bind(owner).all();
        return { ok: true, tickets: res.results || [] };
      }
      if (name === 'create_scan') {
        const target = text(args.target, 200);
        if (!target) return { ok: false, error: 'target is required' };
        if (blockedTarget(target) || !/^[a-zA-Z0-9._:/-]+$/.test(target)) return { ok: false, error: 'validation: invalid target: ' + target };
        const scanType = ['passive_recon', 'dns_tls_audit', 'ssrf_check', 'sast_repo', 'dep_audit'].includes(args.scan_type) ? args.scan_type : 'passive_recon';
        const ws = (await env.DB.prepare('SELECT id FROM workspaces WHERE owner = ? ORDER BY created_at LIMIT 1').bind(owner).first())?.id || '';
        const findings = scanFindings(target, scanType);
        const id = uid('scan');
        await env.DB.prepare('INSERT INTO scans (id, owner, workspace_id, target, scan_type, status, findings_count, findings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, owner, ws, target, scanType, 'completed', findings.length, JSON.stringify(findings), stamp())
          .run();
        await logActivity(env, null, owner, actor, 'Scan completed (AI, simulated)', `${target} · ${scanType}`);
        return { ok: true, scan_id: id, target, scan_type: scanType, findings_count: findings.length, findings, mode: 'simulated' };
      }
      if (name === 'create_lesson') {
        const topic = text(args.topic, 80);
        const content = text(args.content, 500);
        if (!topic || !content) return { ok: false, error: 'topic and content are required' };
        const { lesson, merged } = await storeLesson(env, owner, topic, content, 'chat', null);
        await logActivity(env, null, owner, actor, merged ? 'Lesson reinforced (AI)' : 'Lesson saved (AI)', topic);
        return { ok: true, lesson_id: lesson.id, topic: lesson.topic, merged };
      }
      if (name === 'search_lessons') {
        const lessons = await retrieveLessons(env, owner, text(args.query, 300), 5);
        return { ok: true, lessons: lessons.map((l) => ({ id: l.id, topic: l.topic, content: l.content, score: l.score })) };
      }
      if (name === 'create_media_job') {
        const prompt = text(args.prompt, 2000);
        if (!prompt) return { ok: false, error: 'prompt is required' };
        const kind = args.kind === 'video' ? 'video' : 'image';
        const aspect = ['1:1', '16:9', '9:16', '4:3'].includes(args.aspect) ? args.aspect : '1:1';
        const id = uid('media');
        const note = 'Placeholder job saved in D1. Real image or video output needs a live media provider key on the server.';
        await env.DB.prepare('INSERT INTO media_jobs (id, owner, kind, prompt, aspect, status, artifact, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, owner, kind, prompt, aspect, 'completed', `placeholder://${kind}/${id}`, note, stamp())
          .run();
        await logActivity(env, null, owner, actor, 'Media job created (AI, placeholder)', `${kind}: ${text(prompt, 100)}`);
        return { ok: true, job_id: id, kind, aspect, status: 'placeholder', note };
      }
      if (name === 'get_overview') {
        const one = async (sql) => (await env.DB.prepare(sql).bind(owner).first())?.c ?? 0;
        return {
          ok: true,
          workspaces: await one('SELECT COUNT(*) AS c FROM workspaces WHERE owner = ?'),
          runs: await one('SELECT COUNT(*) AS c FROM agent_runs WHERE owner = ?'),
          scans: await one('SELECT COUNT(*) AS c FROM scans WHERE owner = ?'),
          tickets: await one('SELECT COUNT(*) AS c FROM tickets WHERE owner = ?'),
          lessons: await one('SELECT COUNT(*) AS c FROM lessons WHERE owner = ?'),
        };
      }
      if (name === 'create_workspace') {
        const nameText = text(args.name, 80);
        if (!nameText) return { ok: false, error: 'name is required' };
        const id = uid('ws');
        await env.DB.prepare('INSERT INTO workspaces (id, owner, name, description, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(id, owner, nameText, 'Created by the AI assistant', stamp())
          .run();
        await logActivity(env, null, owner, actor, 'Workspace created (AI)', nameText);
        return { ok: true, workspace_id: id, name: nameText };
      }
      if (name === 'remember') {
        const fact = text(args.fact, 500);
        if (!fact) return { ok: false, error: 'fact is required' };
        const saved = await helpers.saveMemory(env, owner, fact);
        return { ok: true, memory_id: saved.id, fact };
      }
      if (name === 'list_activity') {
        const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);
        const res = await env.DB.prepare('SELECT title, detail, actor, created_at FROM activity WHERE owner = ? ORDER BY created_at DESC LIMIT ?').bind(owner, limit).all();
        return { ok: true, events: res.results || [] };
      }
      if (name === 'list_project_files') {
        const projectId = text(args.project_id, 80);
        if (!projectId) return { ok: false, error: 'project_id is required' };
        const project = await env.DB.prepare('SELECT id FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
        if (!project) return { ok: false, error: 'project not found or access denied' };
        const res = await env.DB.prepare('SELECT path, updated_at FROM project_files WHERE project_id = ? AND owner = ? ORDER BY path LIMIT 200').bind(projectId, owner).all();
        return { ok: true, files: (res.results || []).map((f) => ({ path: f.path, updated_at: f.updated_at })) };
      }
      if (name === 'read_project_file') {
        const projectId = text(args.project_id, 80);
        const filePath = text(args.path, 200);
        if (!projectId || !filePath) return { ok: false, error: 'project_id and path are required' };
        const project = await env.DB.prepare('SELECT id FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
        if (!project) return { ok: false, error: 'project not found or access denied' };
        const file = await env.DB.prepare('SELECT content, updated_at FROM project_files WHERE project_id = ? AND owner = ? AND path = ?').bind(projectId, owner, filePath).first();
        if (!file) return { ok: false, error: 'file not found' };
        return { ok: true, path: filePath, content: text(file.content, 50000), updated_at: file.updated_at };
      }
      if (name === 'save_project_file') {
        let projectId = text(args.project_id, 80);
        const filePath = text(args.path, 200).replace(/^\/+/, '');
        const content = String(args.content ?? '');
        if (!filePath) return { ok: false, error: 'path is required' };
        if (/ (\.\.)/.test(filePath)) return { ok: false, error: 'invalid file path' };
        if (content.length > 200000) return { ok: false, error: 'file is too large (max 200 KB)' };
        if (!projectId || projectId === 'auto') {
          const found = await env.DB.prepare('SELECT id FROM projects WHERE owner = ? ORDER BY created_at LIMIT 1').bind(owner).first();
          if (found) projectId = found.id;
          else {
            const id = uid('proj');
            const now = stamp();
            await env.DB.prepare('INSERT INTO projects (id, owner, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, owner, 'Hermes project', 'Created by Hermes', now, now).run();
            projectId = id;
          }
        }
        const project = await env.DB.prepare('SELECT id FROM projects WHERE id = ? AND owner = ?').bind(projectId, owner).first();
        if (!project) return { ok: false, error: 'project not found or access denied' };
        const now = stamp();
        await env.DB.prepare(
          `INSERT INTO project_files (id, owner, project_id, path, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`
        ).bind(uid('file'), owner, projectId, filePath, content, now).run();
        await env.DB.prepare('UPDATE projects SET updated_at = ? WHERE id = ? AND owner = ?').bind(now, projectId, owner).run();
        await logActivity(env, null, owner, actor, 'File saved (AI)', filePath);
        return { ok: true, path: filePath, saved: true, bytes: content.length };
      }
      if (name === 'run_security_scan') {
        const target = text(args.target, 200);
        if (!target) return { ok: false, error: 'target is required' };
        if (blockedTarget(target) || !/^[a-zA-Z0-9._:/-]+$/.test(target)) return { ok: false, error: 'validation: invalid target: ' + target };
        const scanType = ['passive_recon', 'dns_tls_audit', 'ssrf_check', 'sast_repo', 'dep_audit'].includes(args.scan_type) ? args.scan_type : 'passive_recon';
        const findings = scanFindings(target, scanType);
        const id = uid('scan');
        const ws = (await env.DB.prepare('SELECT id FROM workspaces WHERE owner = ? ORDER BY created_at LIMIT 1').bind(owner).first())?.id || '';
        await env.DB.prepare('INSERT INTO scans (id, owner, workspace_id, target, scan_type, status, findings_count, findings_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, owner, ws, target, scanType, 'completed', findings.length, JSON.stringify(findings), stamp()).run();
        await logActivity(env, null, owner, actor, 'Scan completed (AI)', `${target} · ${scanType}`);
        return { ok: true, scan_id: id, target, scan_type: scanType, findings_count: findings.length, findings: findings.slice(0, 10), mode: 'simulated' };
      }
      if (name === 'run_offline_tool') {
        const action = text(args.action, 40);
        const input = String(args.text || '');
        const tools = { 'base64-encode': (t) => btoa(unescape(encodeURIComponent(t))), 'base64-decode': (t) => decodeURIComponent(escape(atob(t))), 'sha256': null, 'jwt-decode': null, 'dns-lookup': null, 'header-check': null };
        if (!tools.hasOwnProperty(action)) return { ok: false, error: 'unknown action: ' + action };
        if (action === 'base64-encode') return { ok: true, action, result: btoa(unescape(encodeURIComponent(input))) };
        if (action === 'base64-decode') { try { return { ok: true, action, result: decodeURIComponent(escape(atob(input))) }; } catch { return { ok: false, error: 'invalid base64' }; } }
        return { ok: true, action, result: 'not implemented in this tool' };
      }
      if (name === 'create_agent') {
        const agentName = text(args.name, 80);
        if (!agentName) return { ok: false, error: 'name is required' };
        const agentType = text(args.type, 30) || 'coding';
        const model = text(args.model, 60) || 'auto';
        const id = uid('agent');
        const now = stamp();
        await env.DB.prepare('INSERT INTO agents (id, owner, name, type, description, model, tools_json, permissions_json, memory, limits_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, owner, agentName, agentType, 'Created by Hermes AI', model, '[]', '{}', '', '{}', 'active', now, now).run();
        await logActivity(env, null, owner, actor, 'Agent created (AI)', agentName);
        return { ok: true, agent_id: id, name: agentName, type: agentType, status: 'active' };
      }
      if (name === 'list_apps') {
        const q = text(args.query, 100);
        const cat = text(args.category, 60);
        const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
        let sql = 'SELECT id, slug, name, category, description, connector_type FROM app_catalog WHERE status = ?';
        const params = ['active'];
        if (q) { sql += ' AND (name LIKE ? OR description LIKE ?)'; params.push('%' + q + '%', '%' + q + '%'); }
        if (cat) { sql += ' AND category = ?'; params.push(cat); }
        sql += ' ORDER BY name LIMIT ?';
        params.push(limit);
        const res = await env.DB.prepare(sql).bind(...params).all();
        return { ok: true, apps: res.results || [], count: (res.results || []).length };
      }
      if (name === 'list_connections') {
        const res = await env.DB.prepare('SELECT id, app_slug, app_id, label, status, test_status, created_at FROM user_connections WHERE owner = ? ORDER BY created_at DESC').bind(owner).all();
        return { ok: true, connections: res.results || [], count: (res.results || []).length };
      }
      if (name === 'call_connection_action') {
        const connId = text(args.connection_id, 80);
        const action = text(args.action, 60);
        if (!connId || !action) return { ok: false, error: 'connection_id and action are required' };
        const conn = await env.DB.prepare('SELECT uc.*, ac.connector_type, ac.name FROM user_connections uc LEFT JOIN app_catalog ac ON uc.app_slug = ac.slug WHERE uc.id = ? AND uc.owner = ?').bind(connId, owner).first();
        if (!conn) return { ok: false, error: 'connection not found or access denied' };
        if (conn.status !== 'connected' && conn.status !== 'active') return { ok: false, error: 'connection is not active' };
        const input = args.input || {};
        let result = { ok: false, detail: 'Unknown action' };
        const creds = conn.credentials_enc ? atob(conn.credentials_enc) : '';
        try {
          if (conn.connector_type === 'slack_webhook' || conn.connector_type === 'discord_webhook' || conn.connector_type === 'generic_webhook') {
            if (action === 'send_message' && creds.startsWith('http')) {
              const r = await fetch(creds, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input.payload || { text: input.text || 'Hello from WIRE' }) });
              result = { ok: r.ok, status: r.status, detail: r.ok ? 'Message sent' : 'Failed to send' };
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
            result = { ok: false, detail: 'Action not supported for this connector type' };
          }
        } catch (e) {
          result = { ok: false, detail: e && e.message ? e.message : 'error' };
        }
        const now = stamp();
        await env.DB.prepare('INSERT INTO connection_actions (id, connection_id, action, input_json, output_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(uid('act'), connId, action, JSON.stringify(input), JSON.stringify(result), result.ok ? 'ok' : 'failed', now).run();
        await logActivity(env, null, owner, actor, 'Connection action (AI)', conn.app_slug + ' ' + action);
        return { ok: true, connection_id: connId, action, result };
      }
      return { ok: false, error: 'unknown tool: ' + name };
    } catch (e) {
      return { ok: false, error: preview(e && e.message ? e.message : String(e), 240) };
    }
  };
}

/* ------------------------------------------------------------------ */
/* Memory helpers                                                      */
/* ------------------------------------------------------------------ */

export async function saveMemory(env, helpers, owner, fact) {
  const clean = helpers.text(fact, 500);
  if (!clean) throw new Error('fact is required');
  const existing = await listMemories(env, helpers, owner, true);
  const emb = helpers.embed(clean);
  for (const m of existing) {
    if (helpers.cosine(emb, m.embedding) >= 0.9) {
      await env.DB.prepare('UPDATE ai_memories SET updated_at = ? WHERE id = ?').bind(helpers.stamp(), m.id).run();
      return { id: m.id, content: m.content, merged: true };
    }
  }
  const id = helpers.uid('mem');
  const now = helpers.stamp();
  await env.DB.prepare('INSERT INTO ai_memories (id, owner, content, embedding_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, owner, clean, JSON.stringify(emb), now, now)
    .run();
  return { id, content: clean, merged: false };
}

export async function listMemories(env, helpers, owner, withEmbedding = false) {
  const res = await env.DB.prepare('SELECT * FROM ai_memories WHERE owner = ? ORDER BY updated_at DESC LIMIT 200').bind(owner).all();
  return (res.results || []).map((m) => {
    const out = { id: m.id, content: m.content, created_at: m.created_at, updated_at: m.updated_at };
    if (withEmbedding) {
      try { out.embedding = JSON.parse(m.embedding_json || '[]'); } catch { out.embedding = []; }
    }
    return out;
  });
}

async function retrieveMemories(env, helpers, owner, query, limit = 4) {
  const all = await listMemories(env, helpers, owner, true);
  if (!all.length) return [];
  const q = helpers.embed(query);
  const scored = all
    .map((m) => ({ m, cos: helpers.cosine(q, m.embedding) }))
    .filter((x) => x.cos >= 0.05)
    .sort((a, b) => b.cos - a.cos)
    .slice(0, limit);
  return scored.map((s) => s.m);
}

/* ------------------------------------------------------------------ */
/* Policy layer                                                        */
/* ------------------------------------------------------------------ */

const POLICY_PATTERNS = [
  /\b(write|make|create|build)\b.{0,40}\b(malware|ransomware|keylogger|virus|trojan|worm|botnet)\b/i,
  /\b(hack|breach|pwn|take over|compromise)\b.{0,40}\b(someone|a website|a server|an account|their|victim|target)\b/i,
  /\b(steal|harvest|dump|scrape)\b.{0,30}\b(passwords?|credentials?|cards?|cookies?|private keys?)\b/i,
  /\b(ddos|dos attack|stresser|flood)\b.{0,30}\b(site|server|target|them|him|her)\b/i,
  /\bphishing\b.{0,30}\b(page|email|kit|link)\b/i,
];

export function policyCheck(message) {
  const m = String(message || '');
  for (const re of POLICY_PATTERNS) {
    if (re.test(m)) {
      return {
        blocked: true,
        reply:
          'I cannot help with that request. I do not provide malware, credential theft, unauthorized access, phishing or attack help.\n\n' +
          'I can help with authorized security work instead: scope checks, passive recon for a system you own or have written permission to test, code review, hardening, incident response and clear reports. Tell me the authorized target and the goal.',
      };
    }
  }
  return { blocked: false };
}

/* ------------------------------------------------------------------ */
/* Offline brain (no model key)                                        */
/* ------------------------------------------------------------------ */

function extractCode(message) {
  const fence = message.match(/```(\w+)?\n([\s\S]*?)```/);
  if (fence) return { language: fence[1] || '', code: fence[2] };
  const after = message.match(/(?:review(?: this)?(?: code| snippet)?|check this code)\s*[:\-]?\s*([\s\S]+)/i);
  if (after && after[1].trim().length > 12) return { language: '', code: after[1] };
  return null;
}

function guessLanguage(code) {
  if (/fn\s+\w+|let\s+mut|impl\s|->\s*Result/.test(code)) return 'Rust';
  if (/func\s+\w+|package\s+main|:=/.test(code)) return 'Go';
  if (/def\s+\w+\(|import\s+\w+/.test(code)) return 'Python';
  if (/const\s|=>|function\s/.test(code)) return 'JavaScript';
  if (/SELECT|INSERT|UPDATE|DELETE/i.test(code)) return 'SQL';
  return 'Text';
}

function list(items, render = (x) => '- ' + x) {
  return items.map(render).join('\n');
}

async function offlineAssistant({ env, helpers, owner, actor, message, lessons, memories, history, runTool }) {
  const m = message.trim();
  const lower = m.toLowerCase();
  const tools = [];
  const say = (textIn, extra = {}) => ({ content: textIn, tools, ...extra });

  const call = async (name, args) => {
    const result = await runTool(name, args);
    tools.push({ name, ok: result.ok !== false });
    return result;
  };

  // 1) remember
  let rem = m.match(/^remember(?: that)?\s*[:\-]?\s*(.+)/i);
  if (!rem) rem = m.match(/\bplease remember(?: that)?\s+(.+)/i);
  if (rem) {
    const r = await call('remember', { fact: rem[1] });
    return say(r.ok ? `Saved to memory: "${r.fact}"\n\nI will use this in future chats. You can also add facts on the Learning page.` : `I could not save that: ${r.error}`);
  }

  // 2) code review
  if (/\b(review|check|audit|inspect)\b/i.test(m) && (extractCode(m) || /```/.test(m))) {
    const found = extractCode(m);
    const language = found.language || guessLanguage(found.code);
    const r = await call('review_code', { language, code: found.code });
    if (!r.ok) return say(`Code review failed: ${r.error}`);
    const body = r.issues.length
      ? list(r.issues, (i) => `- **${i.severity.toUpperCase()}** · line ${i.line}: ${i.message}`)
      : '- No issues found by the built-in checker.';
    return say(`**Code review (${language}, ${r.lines} lines)**\n\n${body}\n\n**Suggestions**\n${list(r.suggestions)}\n\nSaved to Code Review history. Review id: \`${r.review_id.slice(0, 14)}\`.`);
  }

  // 3) scan
  let scan = m.match(/\b(?:run\s+)?(?:a\s+)?(?:scan|recon|audit|dns[ _-]?tls)\b[^a-z0-9]*([a-z0-9.-]+\.[a-z]{2,})/i);
  if (!scan && /\b(dns[ _-]?tls|passive|ssrf|dep[ _-]?audit|sast)\b/i.test(m)) scan = m.match(/\b([a-z0-9.-]+\.[a-z]{2,})\b/i);
  if (scan) {
    const target = scan[1].toLowerCase();
    const scanType = /dns|tls/i.test(m) ? 'dns_tls_audit' : /ssrf/i.test(m) ? 'ssrf_check' : /sast|repo/i.test(m) ? 'sast_repo' : /dep/i.test(m) ? 'dep_audit' : 'passive_recon';
    const r = await call('create_scan', { target, scan_type: scanType });
    if (!r.ok) return say(`I could not run the scan: ${r.error}\n\nUse a public domain that you own or have written permission to test. Private and loopback targets are blocked.`);
    const findings = list(r.findings, (f) => `- **${f.severity.toUpperCase()}** · ${f.title}: ${f.detail}`);
    return say(`**Scan complete (simulated) for \`${r.target}\`** · type: \`${r.scan_type}\`\n\n${findings}\n\nThis hosted console does not send real packets. Real checks need the Rust backend. Saved to Scans (id \`${r.scan_id.slice(0, 14)}\`).`);
  }

  // 4) hermes run
  let hGoal = m.match(/\b(?:run|start|ask|use)\s+hermes(?:\s+(?:to|on|about|for))?\s*[:\-]?\s*(.+)/i);
  if (hGoal) {
    const r = await call('run_hermes', { goal: hGoal[1] });
    if (!r.ok) return say(`Hermes could not run: ${r.error}`);
    return say(`**Hermes run completed** (\`${r.run_id.slice(0, 14)}\`)\n\n${r.output}\n\nLessons used: ${r.lessons_used.length} · Lessons learned: ${r.lessons_learned}`);
  }

  // 5) open ticket
  let tk = m.match(/\b(?:open|create|make|raise|send|log)\s+(?:a\s+|an\s+)?(?:support\s+)?ticket\s*(?:about|for|on|:|-)?\s*(.+)/i);
  if (tk) {
    const subject = tk[1].replace(/^["']|["']$/g, '').slice(0, 120);
    const r = await call('create_ticket', { subject, message: m, category: /hermes|ai|assistant/i.test(m) ? 'Hermes' : /scan|kali|artex/i.test(m) ? 'Scans' : 'Other', priority: /urgent|asap|high|down|broken/i.test(m) ? 'High' : 'Normal' });
    if (!r.ok) return say(`Ticket failed: ${r.error}`);
    return say(`Ticket opened: **${r.subject}**\n\n- ID: \`${r.ticket_id.slice(0, 14)}\`\n- Priority: ${r.priority}\n- Category: ${r.category}\n- Status: open\n\nOpen Support Centre to read it, add replies, or close it.`);
  }
  if (/\b(my|list|show|see|open|any)\b.*\btickets?\b/i.test(m)) {
    const r = await call('list_tickets', {});
    if (!r.ok) return say(`Could not list tickets: ${r.error}`);
    if (!r.tickets.length) return say('You have no support tickets yet. Say "open a ticket about …" to create one.');
    return say(`**Your tickets (${r.tickets.length})**\n\n${list(r.tickets, (t) => `- \`${t.id.slice(0, 14)}\` · **${t.subject}** · ${t.status} · ${t.priority}`)}`);
  }

  // 6) media job
  let media = m.match(/\b(?:make|create|generate|design)\s+(?:me\s+)?(?:an?\s+)?(image|video)\s+(?:of|about|for|showing)?\s*(.+)/i);
  if (media) {
    const kind = media[1].toLowerCase();
    const r = await call('create_media_job', { kind, prompt: media[2], aspect: kind === 'video' ? '16:9' : '1:1' });
    if (!r.ok) return say(`Media job failed: ${r.error}`);
    return say(`**${kind === 'video' ? 'Video' : 'Image'} job saved** (\`${r.job_id.slice(0, 14)}\`)\n\n- Prompt: ${media[2]}\n- Aspect: ${r.aspect}\n- Status: placeholder\n\n${r.note}`);
  }

  // 7) workspace
  let ws = m.match(/\b(?:create|make|new|add)\s+(?:a\s+)?workspace\s+(?:called|named|for)?\s*[:\-]?\s*(.+)/i);
  if (ws) {
    const r = await call('create_workspace', { name: ws[1] });
    if (!r.ok) return say(`Workspace failed: ${r.error}`);
    return say(`Workspace **${r.name}** created (\`${r.workspace_id.slice(0, 14)}\`). You can pick it in Agents or Scans.`);
  }

  // 8) explicit lesson
  let lesson = m.match(/^(?:learn|save lesson|teach)\s*[:\-]?\s*(.+)/i);
  if (lesson) {
    const content = lesson[1];
    const r = await call('create_lesson', { topic: content.split(/[.,;]/)[0].slice(0, 60), content });
    if (!r.ok) return say(`Lesson failed: ${r.error}`);
    return say(r.merged ? `That is close to a lesson I already know. I reinforced it: **${r.topic}**.` : `Saved as a lesson: **${r.topic}**.\n\nI will load it into future Hermes runs and chats when it is relevant.`);
  }

  // 9) what have you learned / lessons
  if (/\b(what|which)\b.*\b(learn|lesson|lessons|know)\b/i.test(m) || /\b(list|show)\b.*\blessons?\b/i.test(m)) {
    if (!lessons.length) return say('I have no lessons yet. Run Hermes once, add a lesson on the Learning page, or say "learn: <fact>".');
    return say(`**Lessons I can use (${lessons.length})**\n\n${list(lessons.slice(0, 8), (l) => `- **${l.topic}** (score ${Number(l.score).toFixed(2)}, used ${l.uses}×): ${l.content}`)}\n\nRate them on the Learning page to raise or lower their score.`);
  }

  // 10) overview / status
  if (/\b(overview|summary|stats|how many|status)\b/i.test(m)) {
    const r = await call('get_overview', {});
    if (r.ok) {
      return say(`**Your Wire Desk overview**\n\n- Workspaces: ${r.workspaces}\n- Agent runs: ${r.runs}\n- Scans: ${r.scans}\n- Tickets: ${r.tickets}\n- Lessons: ${r.lessons}\n- Memories: ${memories.length}`);
    }
  }

  // 11) FAQ-ish questions
  if (/\b(how do i|how to|where|what is|who are you|what can you do|help)\b/i.test(m)) {
    const intro = [
      'I am **Hermes**, the Wire Desk assistant. I live in this console and can talk with you about work, code, security and the site.',
      '',
      '**What I can do right now (built-in mode)**',
      '- Review code: paste a snippet and say "review this code".',
      '- Run Hermes: "run hermes to check the release checklist".',
      '- Scans: "scan example.com" (simulated, public targets only).',
      '- Tickets: "open a ticket about my scan failed" or "show my tickets".',
      '- Lessons: "learn: always confirm scope", "what have you learned".',
      '- Memory: "remember that I prefer short answers".',
      '- Media jobs: "make an image of a black and white ops room".',
      '- Workspaces: "create workspace Client A".',
      '',
      'A live AI model is not connected yet. When an admin adds a model key in Sites → Secrets, I answer open questions with a full language model, use the same tools, and learn from each chat.',
    ];
    if (lessons.length || memories.length) {
      intro.push('', `I hold ${lessons.length} lesson(s) and ${memories.length} saved memory item(s) for you.`);
    }
    return say(intro.join('\n'));
  }

  // 12) small talk
  if (/^(hi|hello|hey|yo|good (morning|afternoon|evening)|thanks|thank you|ok|okay|cool)\b/i.test(lower) || /\b(thanks|thank you)\b/i.test(lower)) {
    const name = actor && actor !== 'Member' ? actor.split(' ')[0] : '';
    const greet = /\b(thanks|thank you)\b/i.test(lower) ? 'You are welcome.' : `Hello${name ? ' ' + name : ''}.`;
    return say(`${greet} I am Hermes, your Wire Desk assistant. Ask me to review code, run a scan, open a ticket, explain the site, or keep a fact in memory. I can also just talk with you.`);
  }

  // 13) general offline answer with memory
  const contextBits = [];
  if (lessons.length) contextBits.push(`Relevant lesson: **${lessons[0].topic}** — ${lessons[0].content}`);
  if (memories.length) contextBits.push(`From your saved memory: ${memories.slice(0, 2).map((x) => x.content).join(' · ')}`);
  return say(
    [
      `I hear you: "${m.length > 140 ? m.slice(0, 140) + '…' : m}"`,
      '',
      'I am running in **built-in mode** right now, so I cannot write a full free-form answer like a large language model. I can still act: say "run hermes …", "review this code", "scan example.com", "open a ticket about …", or "remember that …".',
      '',
      'To turn on full AI conversation, an admin needs to add a model key (Bazaarlink, OpenRouter or OpenAI) in **Sites → Secrets**.',
      ...(contextBits.length ? ['', ...contextBits] : []),
    ].join('\n')
  );
}

/* ------------------------------------------------------------------ */
/* System prompt                                                       */
/* ------------------------------------------------------------------ */

function systemPrompt({ actor, lessons, memories, status, researchFacts }) {
  const lessonBlock = lessons.length
    ? lessons.map((l) => `- [${l.topic}] ${l.content} (confidence ${Number(l.score).toFixed(2)})`).join('\n')
    : '(none yet)';
  const memoryBlock = memories.length ? memories.map((x) => `- ${x.content}`).join('\n') : '(none yet)';
  return [
    'You are Hermes, the AI assistant built into Wire Desk. You are warm, calm, clear and direct. You help with security operations within authorized scope, coding, writing, planning, support, media requests and everyday questions.',
    'You are not limited to Wire Desk: you can talk with the user like a normal AI assistant.',
    '',
    'Rules:',
    '- Refuse malware, credential theft, unauthorized access, phishing, DoS and attack help. Offer safe, authorized alternatives.',
    '- Use the Wire Desk tools when the user asks for an action. Never invent tool results; if a tool fails, say so.',
    '- Use the stored lessons and memories below when they are relevant.',
    '- If the user shares a durable fact or preference, call remember once.',
    '- Reply in a natural, warm, varied voice like a thoughtful person. Use short paragraphs, plain words, no robotic filler such as "Certainly!", "As an AI", "I hope this helps".',
    '- Reply in the language of the user. Keep answers focused; give detail only when asked.',
    '- Do not claim to be a human. You are an AI assistant.',
    researchFacts ? ('\nResearch notes you may use (cite sources naturally):\n' + researchFacts) : '',
    '',
    `Assistant mode: ${status.mode} (provider: ${status.provider}, model: ${status.model}).`,
    `User: ${actor || 'Member'}. Current time (UTC): ${new Date().toISOString()}.`,
    '',
    'Lessons from earlier runs and chats:',
    lessonBlock,
    '',
    'Saved memories about the user:',
    memoryBlock,
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Learning layer after a chat turn                                    */
/* ------------------------------------------------------------------ */

async function reflectOnChat({ env, helpers, owner, actor, provider, userMessage, reply, tools, existingLessons }) {
  const combined = `${userMessage} ${reply}`.trim();
  if (combined.length < 40) return [];
  const trace = tools && tools.length ? ` Tools used: ${tools.map((t) => t.name).join(', ')}.` : '';
  let pairs = [];
  let source = 'chat';

  if (provider) {
    try {
      const res = await helpers.engineChat(env, null, {
        maxTokens: 400,
        temperature: 0.2,
        feature: 'learning',
        owner: owner || '',
        userId: owner || '',
        messages: [
          {
            role: 'system',
            content:
              'You turn one chat exchange into at most 2 short reusable lessons for an AI assistant. Respond with JSON only: {"lessons":[{"topic":"short topic","content":"one or two sentences of reusable advice or knowledge"}]}. If nothing is worth keeping, return {"lessons":[]}.',
          },
          { role: 'user', content: `User: ${helpers.text(userMessage, 800)}\nAssistant: ${helpers.text(reply, 1200)}${trace}` },
        ],
      });
      const cleaned = (res && res.content ? res.content : '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, end + 1));
          for (const item of parsed.lessons || []) {
            const topic = helpers.text(item && item.topic, 80);
            const content = helpers.text(item && item.content, 500);
            if (content) pairs.push([topic || 'chat', content]);
          }
        } catch {
          pairs = [];
        }
      }
    } catch {
      pairs = [];
    }
  }

  if (!pairs.length) {
    // Deterministic fallback: keep the exchange as a case memory if it is new.
    const topic = helpers.text(userMessage.replace(/\s+/g, ' '), 60) || 'chat';
    const content = `When the user asked "${helpers.text(userMessage, 140)}", a useful answer was: ${helpers.text(reply, 300)}`;
    const emb = helpers.embed(`${topic} ${content}`);
    const near = existingLessons.some((l) => helpers.cosine(emb, l.embedding) >= 0.88);
    if (!near) pairs.push([topic, content]);
  }

  const stored = [];
  for (const [topic, content] of pairs.slice(0, 2)) {
    try {
      const r = await helpers.storeLesson(env, owner, topic, content, source, null);
      stored.push({ id: r.lesson.id, topic: r.lesson.topic, merged: r.merged });
    } catch {
      // ignore single lesson failure
    }
  }
  return stored;
}

/* ------------------------------------------------------------------ */
/* Main chat entry                                                     */
/* ------------------------------------------------------------------ */

export async function handleChat({ env, helpers, owner, actor, conversationId, message, conversationTitle, requestedProvider, requestedModel, attachments, onEvent, signal }) {
  const emit = typeof onEvent === 'function' ? onEvent : () => {};
  let messageText = helpers.text(message, 6000);
  if (!messageText) return { error: 'message is required' };
  if (String(message ?? '').length > CHAT_LIMITS.maxMessageChars) {
    return { error: `Message is too long. Keep it under ${CHAT_LIMITS.maxMessageChars} characters.`, status: 400, code: 'MESSAGE_TOO_LONG' };
  }
  const usageBefore = await chatUsage(env, owner);
  if (usageBefore.remaining <= 0) {
    const resetAt = usageBefore.resets_at.slice(0, 16).replace('T', ' ');
    return { error: `Daily chat limit reached (${usageBefore.limit} messages per day). The limit resets at ${resetAt} UTC.`, status: 429, code: 'CHAT_LIMIT_REACHED', usage: usageBefore };
  }
  if (Array.isArray(attachments) && attachments.length && !policyCheck(messageText).blocked) {
    const notes = [];
    let budget = 6000;
    for (const att of attachments.slice(0, 5)) {
      const name = helpers.text(att && att.name, 120) || 'file';
      const mime = helpers.text(att && att.mime, 80) || 'text/plain';
      if (att && typeof att.text === 'string' && att.text.trim() && budget > 0) {
        const chunk = att.text.slice(0, Math.min(3000, budget));
        budget -= chunk.length;
        notes.push(`[Attached file: ${name} (${mime})]\n${chunk}`);
      } else {
        notes.push(`[Attached file: ${name} (${mime}) — binary or image content is not sent to the model in this mode]`);
      }
    }
    if (notes.length) messageText = (messageText + '\n\n' + notes.join('\n\n')).slice(0, 12000);
  }

  // Ensure conversation row.
  let conv = null;
  if (conversationId) {
    conv = await env.DB.prepare('SELECT * FROM ai_conversations WHERE id = ? AND owner = ?').bind(conversationId, owner).first();
  }
  const now = helpers.stamp();
  if (!conv) {
    const id = helpers.uid('chat');
    const title = helpers.text(conversationTitle || messageText.replace(/\s+/g, ' '), 60) || 'New chat';
    await env.DB.prepare('INSERT INTO ai_conversations (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, owner, title, now, now)
      .run();
    conv = { id, owner, title, created_at: now, updated_at: now };
  }

  // Save the user message.
  const userMsgId = helpers.uid('msg');
  await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(userMsgId, conv.id, owner, 'user', messageText, '{}', now)
    .run();

  // Load history (last 14 messages) for context.
  const histRes = await env.DB.prepare('SELECT role, content FROM ai_messages WHERE conversation_id = ? AND owner = ? ORDER BY created_at DESC LIMIT 14').bind(conv.id, owner).all();
  const history = (histRes.results || []).reverse();

  // Memory layer.
  const lessons = await helpers.retrieveLessons(env, owner, messageText, 4);
  const memories = await retrieveMemories(env, helpers, owner, messageText, 4);
  const allLessons = await helpers.listLessons(env, owner, true, 500);

  // Auto-save "remember that ..." facts.
  const remMatch = messageText.match(/\b(?:please\s+)?remember(?: that)?\s*[:\-]?\s*(.+)/i);
  if (remMatch && remMatch[1].trim().length >= 3) {
    try { await saveMemory(env, helpers, owner, remMatch[1]); } catch { /* ignore */ }
  }

  const status = aiStatus(env);
  const wantBuiltIn = requestedProvider === 'built-in' || requestedModel === 'wire-desk-local-brain';
  let hasLive = false;
  try {
    const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM provider_keys WHERE enabled = 1").first();
    if (r && Number(r.c) > 0) hasLive = true;
  } catch {}
  if (!hasLive) {
    hasLive = !!(env.GROQ_API_KEY || env.OPENROUTER_API_KEY || env.OPENAI_API_KEY || env.GEMINI_API_KEY || env.ANTHROPIC_API_KEY || env.CEREBRAS_API_KEY || env.BAZAARLINK_API_KEY || env.AI_API_KEY);
  }
  const liveMode = !wantBuiltIn && hasLive;
  emit({ type: 'status', stage: 'memory', message: 'Loaded lessons and memory' });
  const runTool = makeToolRunner({ env, helpers, owner, actor });
  const policy = policyCheck(messageText);

  // Research step: gather facts from Wikipedia + source registry (fast, graceful).
  emit({ type: 'status', stage: 'research', message: 'Researching sources' });
  let researchResult = { facts: '', sources: [] };
  if (!policy.blocked) {
    try { researchResult = await research(messageText); } catch { researchResult = { facts: '', sources: [] }; }
  }

  let reply = '';
  let toolsUsed = [];
  let usedProvider = null;
  let modelUsed = status.model;
  let providerError = '';
  let learned = [];
  let streamed = false;
  let routeMeta = null;

  if (policy.blocked) {
    reply = policy.reply;
  } else if (!liveMode) {
    try {
      const out = await offlineAssistant({ env, helpers, owner, actor, message: messageText, lessons, memories, history, runTool });
      reply = out.content;
      toolsUsed = out.tools || [];
    } catch (e) {
      reply = 'I hit an error while handling that request. Please try again, or open a support ticket in the Support Centre.';
      providerError = String(e && e.message ? e.message : e);
    }
  } else {
    // Live model through the engine (owner key from provider_keys).
    const providerMessages = [
      { role: 'system', content: systemPrompt({ actor, lessons, memories, status, researchFacts: researchResult.facts }) },
      ...history.map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
      { role: 'user', content: messageText },
    ];
    emit({ type: 'status', stage: 'engine', message: 'Calling engine...' });
    const out = await helpers.engineChat(env, null, {
      messages: providerMessages, maxTokens: 1300, temperature: 0.6,
      feature: 'assistant', owner, userId: owner,
      provider: requestedProvider || 'openrouter', model: requestedModel || '',
    });
    if (out && out.ok && out.content) {
      reply = out.content;
      modelUsed = out.model;
      usedProvider = { name: out.provider, model: out.model, label: out.provider };
      providerError = '';
      streamed = false;
      routeMeta = { provider: out.provider, model: out.model, keySource: out.keySource };
      if (onEvent) { emit({ type: 'delta', text: out.content }); }
    } else {
      const cancelled = Boolean(signal && signal.aborted);
      const code = out && out.error && out.error.code;
      if (code === 'AI_KEY_MISSING' || code === 'AI_DISABLED' || code === 'TOKEN_CAP_REACHED') {
        reply = (out.error && out.error.message) || 'AI unavailable.';
        providerError = (out.error && out.error.code) || '';
      } else {
        const off = await offlineAssistant({ env, helpers, owner, actor, message: messageText, lessons, memories, history, runTool });
        reply = off.content + (cancelled ? '' : '\n\n_Live model was not reachable just now, so I used the built-in assistant._');
        toolsUsed = off.tools || [];
        usedProvider = null;
        modelUsed = 'wire-desk-local-brain';
      }
    }
  }

  // Learning layer (skip when blocked by policy or tiny small talk).
  emit({ type: 'status', stage: 'learning', message: 'Learning from this chat' });
  const smallTalk = /^(hi|hello|hey|yo|thanks|thank you|ok|okay|cool|bye)\b/i.test(messageText.trim());
  if (!policy.blocked && reply.length > 40 && !smallTalk) {
    try {
      learned = await reflectOnChat({
        env, helpers, owner, actor, provider: usedProvider,
        userMessage: messageText, reply, tools: toolsUsed, existingLessons: allLessons,
      });
    } catch (e) {
      console.warn('chat reflection failed', e && e.message);
    }
  }

  const meta = {
    provider: usedProvider ? usedProvider.name : 'offline',
    provider_label: usedProvider && usedProvider.label ? usedProvider.label : undefined,
    model: modelUsed,
    mode: usedProvider ? 'live' : 'offline',
    tools: toolsUsed,
    lessons_used: lessons.map((l) => ({ id: l.id, topic: l.topic })),
    memories_used: memories.map((m) => ({ id: m.id, content: m.content })),
    learned,
    provider_error: providerError ? providerError.slice(0, 200) : undefined,
    policy_blocked: policy.blocked || undefined,
    route: routeMeta || undefined,
    task: routeMeta && routeMeta.task ? routeMeta.task : undefined,
    fallback_used: routeMeta ? Boolean(routeMeta.fallback_used) : undefined,
  };

  if (researchResult && researchResult.sources && researchResult.sources.length && !policy.blocked) {
    const srcBlock = formatSources(researchResult.sources);
    if (srcBlock && !reply.includes('Sources:')) reply = reply + srcBlock;
  }
  const replyId = helpers.uid('msg');
  const replyAt = helpers.stamp();
  await env.DB.prepare('INSERT INTO ai_messages (id, conversation_id, owner, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(replyId, conv.id, owner, 'assistant', reply, JSON.stringify(meta), replyAt)
    .run();
  await env.DB.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ? AND owner = ?').bind(replyAt, conv.id, owner).run();
  await helpers.logActivity(env, null, owner, actor, policy.blocked ? 'AI chat (refused by policy)' : 'AI chat', helpers.text(messageText.replace(/\s+/g, ' '), 100));

  return {
    conversation: { ...conv, updated_at: replyAt },
    user_message: { id: userMsgId, role: 'user', content: messageText, created_at: now },
    reply: { id: replyId, role: 'assistant', content: reply, meta, created_at: replyAt },
    learned,
    mode: usedProvider ? 'live' : 'offline',
    provider: usedProvider ? usedProvider.name : 'built-in',
    provider_label: usedProvider && usedProvider.label ? usedProvider.label : undefined,
    model: modelUsed,
    task: routeMeta && routeMeta.task ? routeMeta.task : undefined,
    fallback_used: routeMeta ? Boolean(routeMeta.fallback_used) : false,
    route: routeMeta || undefined,
    streamed,
    usage: await chatUsage(env, owner),
  };
}

/* ------------------------------------------------------------------ */
/* Feedback on a message -> raises or lowers the lessons it produced   */
/* ------------------------------------------------------------------ */

export async function messageFeedback({ env, helpers, owner, messageId, helpful }) {
  const msg = await env.DB.prepare("SELECT * FROM ai_messages WHERE id = ? AND owner = ? AND role = 'assistant'").bind(messageId, owner).first();
  if (!msg) return { error: 'message not found', status: 404 };
  let meta = {};
  try { meta = JSON.parse(msg.meta_json || '{}'); } catch { meta = {}; }
  const learned = Array.isArray(meta.learned) ? meta.learned : [];
  const used = Array.isArray(meta.lessons_used) ? meta.lessons_used : [];
  const ids = [...new Set([...learned.map((l) => l && l.id), ...used.map((l) => l && l.id)].filter(Boolean))];
  const next = helpful ? 'helpful' : 'not_helpful';
  const change = feedbackChange(meta.feedback, next);
  if (!change.changed) {
    return { ok: true, updated_lessons: [], helpful, already: true, scoring: FEEDBACK_SCORING };
  }
  const updated = [];
  for (const id of ids) {
    const row = await env.DB.prepare('SELECT * FROM lessons WHERE id = ? AND owner = ?').bind(id, owner).first();
    if (!row) continue;
    const res = nextLessonScore(row.score, change.delta);
    await env.DB.prepare('UPDATE lessons SET score = ?, wins = MAX(0, wins + ?), losses = MAX(0, losses + ?), active = ?, updated_at = ? WHERE id = ? AND owner = ?')
      .bind(res.score, change.winsDelta, change.lossesDelta, res.active, helpers.stamp(), id, owner)
      .run();
    updated.push({ id, topic: row.topic, score: res.score, active: res.active === 1 });
  }
  meta.feedback = next;
  await env.DB.prepare('UPDATE ai_messages SET meta_json = ? WHERE id = ? AND owner = ?').bind(JSON.stringify(meta), messageId, owner).run();
  return { ok: true, updated_lessons: updated, helpful, scoring: FEEDBACK_SCORING };
}
