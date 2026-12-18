// Engineering Crew (owner-only) helpers
export async function ensureCrew(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS crew_agents (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, area TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    mode TEXT NOT NULL DEFAULT 'dry-run', last_run TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS crew_runs (
    id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, owner TEXT NOT NULL, started_at TEXT NOT NULL,
    completed_at TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'dry-run', findings TEXT NOT NULL DEFAULT '[]',
    changes TEXT NOT NULL DEFAULT '[]', report TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'completed'
  )`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS crew_tasks (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, title TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'proposed', created_at TEXT NOT NULL
  )`).run();
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM crew_agents').first();
  if (!c || c.n === 0) {
    const now = new Date().toISOString();
    const agents = [
      ['crew-ui', 'UI Agent', 'ui'],
      ['crew-security', 'Security Agent', 'security'],
      ['crew-perf', 'Performance Agent', 'performance'],
      ['crew-tests', 'Tests Agent', 'tests'],
      ['crew-docs', 'Docs Agent', 'docs'],
    ];
    for (const [id, name, area] of agents) {
      await env.DB.prepare('INSERT INTO crew_agents (id, name, area, status, mode, last_run, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, name, area, 'active', 'dry-run', '', now).run();
    }
  }
}

export function isOwnerLike(user, env) {
  const ownerEmail = (env && env.OWNER_EMAIL ? env.OWNER_EMAIL : 'etherlancer1@gmail.com').toLowerCase();
  return !!(user && (user.sub === 'owner' || user.provider === 'password' || String(user.email || '').toLowerCase() === ownerEmail));
}

export async function handleCrew(request, env, user, path, method, body) {
  if (!isOwnerLike(user, env)) return null; // let caller 403
  await ensureCrew(env);
  const json = (d, s = 200) => new Response(JSON.stringify({ ok: s < 400, data: d }), { status: s, headers: { 'content-type': 'application/json' } });
  const uid = (p) => p + '_' + crypto.randomUUID().slice(0, 8);
  const stamp = () => new Date().toISOString();
  // GET agents
  if (path === '/api/v1/crew/agents' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM crew_agents ORDER BY created_at ASC').all();
    return json({ agents: rows.results || [] });
  }
  // POST agent pause/resume
  const pm = path.match(/^\/api\/v1\/crew\/agents\/([^/]+)\/(pause|resume|run)$/);
  if (pm && method === 'POST') {
    const id = pm[1]; const action = pm[2];
    if (action === 'pause') { await env.DB.prepare("UPDATE crew_agents SET status='paused' WHERE id=?").bind(id).run(); return json({ ok: true }); }
    if (action === 'resume') { await env.DB.prepare("UPDATE crew_agents SET status='active' WHERE id=?").bind(id).run(); return json({ ok: true }); }
    if (action === 'run') {
      const agent = await env.DB.prepare('SELECT * FROM crew_agents WHERE id=?').bind(id).first();
      if (!agent) return json({ error: 'not found' }, 404);
      const mode = agent.mode || 'dry-run';
      const now = stamp();
      const runId = uid('run');
      const findings = [{ area: agent.area, severity: 'info', title: 'Manual run completed', detail: 'Dry-run report: no changes applied.' }];
      await env.DB.prepare('INSERT INTO crew_runs (id, agent_id, owner, started_at, completed_at, mode, findings, changes, report, status) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(runId, id, 'owner', now, now, mode, JSON.stringify(findings), '[]', 'Dry-run complete. No changes applied.', 'completed').run();
      await env.DB.prepare('UPDATE crew_agents SET last_run=? WHERE id=?').bind(now, id).run();
      return json({ run_id: runId, mode, findings });
    }
  }
  // GET runs
  if (path === '/api/v1/crew/runs' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM crew_runs ORDER BY started_at DESC LIMIT 50').all();
    return json({ runs: (rows.results || []).map(r => ({ ...r, findings: safeParse(r.findings), changes: safeParse(r.changes) })) });
  }
  // GET single run
  const rm = path.match(/^\/api\/v1\/crew\/runs\/([^/]+)$/);
  if (rm && method === 'GET') {
    const r = await env.DB.prepare('SELECT * FROM crew_runs WHERE id=?').bind(rm[1]).first();
    if (!r) return json({ error: 'not found' }, 404);
    return json({ run: { ...r, findings: safeParse(r.findings), changes: safeParse(r.changes) } });
  }
  // tasks approve/reject
  const tm = path.match(/^\/api\/v1\/crew\/tasks\/([^/]+)\/(approve|reject)$/);
  if (tm && method === 'POST') {
    const status = tm[2] === 'approve' ? 'approved' : 'rejected';
    await env.DB.prepare('UPDATE crew_tasks SET status=? WHERE id=?').bind(status, tm[1]).run();
    return json({ ok: true, status });
  }
  // GET tasks
  if (path === '/api/v1/crew/tasks' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM crew_tasks ORDER BY created_at DESC LIMIT 100').all();
    return json({ tasks: rows.results || [] });
  }
  // mode toggle
  const mm = path.match(/^\/api\/v1\/crew\/agents\/([^/]+)\/mode$/);
  if (mm && method === 'POST') {
    const mode = (body && body.mode) || 'dry-run';
    await env.DB.prepare('UPDATE crew_agents SET mode=? WHERE id=?').bind(mode, mm[1]).run();
    return json({ ok: true, mode });
  }
  return null;
}

function safeParse(s) { try { return JSON.parse(s); } catch { return []; } }
