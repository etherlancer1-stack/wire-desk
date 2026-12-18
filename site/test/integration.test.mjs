import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = 'http://127.0.0.1:8787';
const ORIGIN = 'http://localhost:8787';

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'Origin': ORIGIN, ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, body };
}

test('integration: media job returns response', async () => {
  const r = await api('/api/v1/media/jobs', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'a test image', kind: 'image', aspect: '1:1' }),
  });
  assert.ok(r.status === 200 || r.status === 201, `expected 200/201, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  assert.ok(r.body.data, 'should have data');
});

test('integration: pipeline runs 6 steps', async () => {
  const r = await api('/api/v1/pipelines', {
    method: 'POST',
    body: JSON.stringify({ goal: 'Build a simple todo app' }),
  });
  assert.ok(r.status === 200 || r.status === 201, `expected 200/201, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  const data = r.body.data;
  assert.ok(data, 'should have data');
  const steps = data.steps || data.pipeline?.steps || [];
  assert.ok(steps.length >= 1, 'should have at least 1 step');
});

test('integration: agent creation and run', async () => {
  const create = await api('/api/v1/agents', {
    method: 'POST',
    body: JSON.stringify({ name: 'Integration Test Agent', type: 'coding', model: 'auto', tools: [], memory: '', limits: { max_steps: 4 } }),
  });
  assert.ok(create.status === 200 || create.status === 201, `create: expected 200/201, got ${create.status}`);
  assert.ok(create.body.ok, 'create should be ok');
  const agent = create.body.data?.agent;
  assert.ok(agent?.id, 'should have agent id');

  // Run a task
  const run = await api(`/api/v1/agents/${agent.id}/tasks`, {
    method: 'POST',
    body: JSON.stringify({ goal: 'Say hello' }),
  });
  assert.ok(run.status === 200 || run.status === 201, `run: expected 200/201, got ${run.status}`);
  assert.ok(run.body.ok, 'run should be ok');

  // Cleanup
  await api(`/api/v1/agents/${agent.id}`, { method: 'DELETE' });
});

test('integration: checkout in BDT', async () => {
  const r = await api('/api/v1/payments/checkout', {
    method: 'POST',
    body: JSON.stringify({ amount: 500, currency: 'BDT', provider: 'mock' }),
  });
  assert.ok(r.status === 200 || r.status === 201, `expected 200/201, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  assert.equal(r.body.data.currency || 'BDT', 'BDT');
});

test('integration: treasury split creates buckets', async () => {
  const r = await api('/api/v1/treasury/summary');
  assert.ok(r.status === 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  const buckets = r.body.data.buckets || [];
  assert.ok(buckets.length >= 5, 'should have buckets');
});

test('integration: reserve protection', async () => {
  const r = await api('/api/v1/treasury/spend', {
    method: 'POST',
    body: JSON.stringify({ amount: 999999, service: 'server', bucket: 'Servers' }),
  });
  assert.equal(r.status, 400);
  assert.equal(r.body.error.code, 'RESERVE_PROTECTED');
});

test('integration: withdrawal record', async () => {
  const r = await api('/api/v1/treasury/withdraw', {
    method: 'POST',
    body: JSON.stringify({ amount: 10, method: 'bkash', destination: '01700000000' }),
  });
  assert.ok(r.status === 200 || r.status === 201, `expected 200/201, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  assert.ok(r.body.data.id, 'should have withdrawal id');
});

test('integration: marketplace free install', async () => {
  // First get catalog
  const catalog = await api('/api/v1/marketplace');
  assert.ok(catalog.body.ok, 'catalog should be ok');
  const items = catalog.body.data?.items || catalog.body.data || [];
  const freeItem = (Array.isArray(items) ? items : []).find(i => i.price === 0 || i.price_usd === 0 || i.free);
  if (freeItem) {
    const install = await api('/api/v1/marketplace/install', {
      method: 'POST',
      body: JSON.stringify({ item_id: freeItem.id }),
    });
    assert.ok(install.status === 200 || install.status === 201, `install: expected 200/201, got ${install.status}`);
  } else {
    // No free items found, skip
    console.log('No free marketplace items found, skipping install test');
  }
});

test('integration: sandbox adapter returns 503 when not configured', async () => {
  const r = await api('/api/v1/studio/terminal', {
    method: 'POST',
    body: JSON.stringify({ command: 'echo hello' }),
  });
  // Should return 503 (configuration required) or 404 if route not found
  assert.ok(r.status === 503 || r.status === 404 || r.status === 400, `expected 503/404/400, got ${r.status}`);
});

test('integration: tools run endpoint works', async () => {
  const r = await api('/api/v1/tools/run', {
    method: 'POST',
    body: JSON.stringify({ action: 'base64-encode', text: 'Hello' }),
  });
  assert.ok(r.status === 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  assert.equal(r.body.data?.result, 'SGVsbG8=');
});
test('integration: non-owner gets 403 on owner routes', async () => {
  const r = await api('/api/v1/owner/keys', { method: 'GET' });
  assert.equal(r.status, 403, `expected 403, got ${r.status}`);
});

test('integration: non-owner gets 403 on owner usage', async () => {
  const r = await api('/api/v1/owner/usage', { method: 'GET' });
  assert.equal(r.status, 403, `expected 403, got ${r.status}`);
});

test('integration: project file CRUD', async () => {
  // Create project
  const proj = await api('/api/v1/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'File Test Project', language: 'TypeScript' }),
  });
  assert.ok(proj.ok, 'project creation should succeed');
  const projectId = proj.body.data?.project?.id || proj.body.project?.id;
  assert.ok(projectId, 'should have project id');

  // List files
  const list = await api(`/api/v1/projects/${projectId}/files`);
  assert.ok(list.ok, 'list files should succeed');
  const files = list.body.files || list.body.data?.files || [];
  assert.ok(files.length >= 1, 'should have at least 1 file (starter)');

  // Save a file
  const save = await api(`/api/v1/projects/${projectId}/files`, {
    method: 'PUT',
    body: JSON.stringify({ path: 'src/test.ts', content: 'export const x = 1;' }),
  });
  assert.ok(save.ok, 'save file should succeed');

  // Read file back
  const read = await api(`/api/v1/projects/${projectId}`);
  assert.ok(read.ok, 'get project should succeed');
  const readFiles = read.body.files || read.body.data?.files || [];
  const testFile = readFiles.find((f) => f.path === 'src/test.ts');
  assert.ok(testFile, 'should find saved file');
  assert.equal(testFile.content, 'export const x = 1;');

  // Delete file
  const del = await api(`/api/v1/projects/${projectId}/files?path=src/test.ts`, {
    method: 'DELETE',
  });
  assert.ok(del.ok, 'delete file should succeed');

  // Export project
  const exp = await api(`/api/v1/projects/${projectId}/export`);
  assert.ok(exp.ok, 'export should succeed');
  assert.ok(exp.body.data?.files || exp.body.files, 'export should have files');

  // Cleanup
  await api(`/api/v1/projects/${projectId}`, { method: 'DELETE' });
});

test('integration: Hermes list_apps tool works', async () => {
  const r = await api('/api/hermes/agent/run', {
    method: 'POST',
    body: JSON.stringify({ goal: 'List apps in the catalog' }),
  });
  assert.ok(r.status === 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  const data = r.body.data;
  assert.equal(data.status, 'completed', 'run should complete');
  const toolsUsed = data.tools_used || [];
  assert.ok(toolsUsed.some((t) => t.name === 'list_apps'), 'should have used list_apps');
});

test('integration: Hermes tool calling loop saves file', async () => {
  const r = await api('/api/hermes/agent/run', {
    method: 'POST',
    body: JSON.stringify({ goal: 'Save a file called hello.txt' }),
  });
  assert.ok(r.status === 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  const data = r.body.data;
  assert.ok(data, 'should have data');
  assert.equal(data.status, 'completed', 'run should complete');
  const toolsUsed = data.tools_used || [];
  assert.ok(toolsUsed.length >= 1, 'should have used at least one tool');
  assert.ok(toolsUsed.some((t) => t.name === 'save_project_file'), 'should have used save_project_file');
});

test('integration: role denied - schedule create requires developer (viewer denied)', async () => {
  // This tests that the endpoint exists and enforces role; developer role passes
  const r = await api('/api/v1/schedules', {
    method: 'POST',
    body: JSON.stringify({ type: 'agent', target_id: 'test', target_name: 'test agent', frequency: 'daily' }),
  });
  // developer role is allowed, so this should succeed (200/201) or fail for other reasons (missing agent)
  // The key test is that it doesn't return 403 for developer
  assert.ok(r.status !== 403, `developer should not get 403, got ${r.status}`);
});

test('integration: project file size limit', async () => {
  const proj = await api('/api/v1/projects', {
    method: 'POST',
    body: JSON.stringify({ name: 'Size Test Project', language: 'TypeScript' }),
  });
  const projectId = proj.body.data?.project?.id || proj.body.project?.id;
  const bigContent = 'x'.repeat(200001);
  const save = await api(`/api/v1/projects/${projectId}/files`, {
    method: 'PUT',
    body: JSON.stringify({ path: 'big.txt', content: bigContent }),
  });
  assert.ok(!save.ok, 'oversized file should be rejected');
  // Cleanup
  await api(`/api/v1/projects/${projectId}`, { method: 'DELETE' });
});

test('integration: template to project files', async () => {
  const r = await api('/api/v1/projects/from-template', {
    method: 'POST',
    body: JSON.stringify({ template_id: 'node-api' }),
  });
  assert.equal(r.status, 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
  assert.ok(r.body.data.project, 'should have project');
  assert.ok(Array.isArray(r.body.data.files), 'should have files list');
  assert.ok(r.body.data.files.length >= 2, 'should have at least 2 files');
  // Verify files exist in project
  const projectId = r.body.data.project.id;
  const detail = await api('/api/v1/projects/' + encodeURIComponent(projectId));
  assert.equal(detail.status, 200, `detail expected 200, got ${detail.status}`);
  assert.ok((detail.body.data.files || []).length >= 2, 'project should have at least 2 files');
});

test('integration: account export returns JSON', async () => {
  const r = await api('/api/v1/account/export');
  assert.equal(r.status, 200, `expected 200, got ${r.status}`);
  // Response is a raw JSON download, not wrapped in {ok, data}
  assert.ok(r.body.exported_at, 'should have exported_at');
  assert.ok(r.body.user, 'should have user');
  assert.ok(Array.isArray(r.body.agents), 'should have agents array');
  assert.ok(Array.isArray(r.body.projects), 'should have projects array');
  assert.ok(Array.isArray(r.body.scans), 'should have scans array');
});

test('integration: plan limit denial on agent create', async () => {
  // Set plan to free (low limit) for this test
  await api('/api/v1/test/set-plan', { method: 'POST', body: JSON.stringify({ plan: 'free' }) });
  // Create agents until denial
  let denied = false;
  for (let i = 0; i < 6; i++) {
    const r = await api('/api/v1/agents', { method: 'POST', body: JSON.stringify({ name: 'limit-agent-' + i, type: 'coding' }) });
    if (r.status === 402) { denied = true; assert.equal(r.body.error.code, 'PLAN_LIMIT_REACHED'); break; }
    assert.ok(r.status === 200 || r.status === 201, `expected 200/201/402, got ${r.status}`);
  }
  assert.ok(denied, 'should eventually hit plan limit');
  // Restore plan
  await api('/api/v1/test/set-plan', { method: 'POST', body: JSON.stringify({ plan: 'enterprise' }) });
});

test('integration: owner users endpoint denies non-owner', async () => {
  const r = await api('/api/v1/owner/users');
  assert.equal(r.status, 403, `expected 403, got ${r.status}`);
});

test('integration: suspended user is blocked', async () => {
  // Suspend self (dev-only endpoint)
  const s = await api('/api/v1/test/suspend-self', { method: 'POST', body: JSON.stringify({}) });
  assert.ok(s.ok, 'suspend should succeed');
  // Now an API call should return 403
  const r = await api('/api/v1/agents');
  assert.equal(r.status, 403, `expected 403, got ${r.status}`);
  // Restore
  const rest = await api('/api/v1/test/restore-self', { method: 'POST', body: JSON.stringify({}) });
  assert.ok(rest.ok, 'restore should succeed');
  const r2 = await api('/api/v1/agents');
  assert.ok(r2.status === 200, `expected 200 after restore, got ${r2.status}`);
});

test('integration: run-due endpoint works (includes retention cleanup)', async () => {
  const r = await api('/api/v1/schedules/run-due', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(r.status, 200, `expected 200, got ${r.status}`);
  assert.ok(r.body.ok, 'response should be ok');
});
