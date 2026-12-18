import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Base32 encode/decode (same as v3.js)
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

function generateTotp(secret) {
  const key = base32Decode(secret);
  const now = Math.floor(Date.now() / 1000);
  const counter = Math.floor(now / 30);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(4, counter, false);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  // sync version for testing
  return null;
}

test('base32 roundtrip', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const encoded = base32Encode(bytes);
  const decoded = base32Decode(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(bytes));
});

test('base32 length for 20 bytes is 32 chars', () => {
  const bytes = new Uint8Array(20);
  const encoded = base32Encode(bytes);
  assert.equal(encoded.length, 32);
});

test('TOTP verify with correct code', async () => {
  const secretBytes = crypto.getRandomValues(new Uint8Array(20));
  const secret = base32Encode(secretBytes);
  // Generate current code
  const key = base32Decode(secret);
  const now = Math.floor(Date.now() / 1000);
  const counter = Math.floor(now / 30);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(4, counter, false);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, buf);
  const hmac = new Uint8Array(sig);
  const off = hmac[hmac.length - 1] & 0x0f;
  const otp = ((hmac[off] & 0x7f) << 24 | (hmac[off + 1] & 0xff) << 16 | (hmac[off + 2] & 0xff) << 8 | (hmac[off + 3] & 0xff)) % 1000000;
  const code = otp.toString().padStart(6, '0');
  assert.equal(await verifyTotp(secret, code), true);
});

test('TOTP verify rejects wrong code', async () => {
  const secretBytes = crypto.getRandomValues(new Uint8Array(20));
  const secret = base32Encode(secretBytes);
  assert.equal(await verifyTotp(secret, '000000'), false);
});

test('TOTP RFC 6238 test vector (secret ASCII, T=59 -> 287082)', async () => {
  // RFC 6238 Appendix B: secret = "12345678901234567890", T = 59s, 6 digits -> 287082
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  // verifyTotp uses real time; instead check the raw computation matches
  const key = base32Decode(secret);
  const counter = Math.floor(59 / 30);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(4, counter, false);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, buf);
  const hmac = new Uint8Array(sig);
  const off = hmac[hmac.length - 1] & 0x0f;
  const otp = ((hmac[off] & 0x7f) << 24 | (hmac[off + 1] & 0xff) << 16 | (hmac[off + 2] & 0xff) << 8 | (hmac[off + 3] & 0xff)) % 1000000;
  assert.equal(otp.toString().padStart(6, '0'), '287082');
});

test('TOTP verify rejects invalid length', async () => {
  const secretBytes = crypto.getRandomValues(new Uint8Array(20));
  const secret = base32Encode(secretBytes);
  assert.equal(await verifyTotp(secret, '123'), false);
  assert.equal(await verifyTotp(secret, ''), false);
});

test('API key hashing is deterministic', async () => {
  const key = 'wk_test1234567890abcdef';
  const hash1 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash2 = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hex1 = Array.from(new Uint8Array(hash1)).map(b => b.toString(16).padStart(2, '0')).join('');
  const hex2 = Array.from(new Uint8Array(hash2)).map(b => b.toString(16).padStart(2, '0')).join('');
  assert.equal(hex1, hex2);
});

test('API key prefix is first 8 chars', () => {
  const key = 'wk_8d22cd45be6d2e4cd76bde927e0755ed2d31d708ccb04fb8';
  assert.equal(key.slice(0, 8), 'wk_8d22c');
});

test('backup codes are 8 chars uppercase', () => {
  const code = Math.random().toString(36).slice(2, 10).toUpperCase();
  assert.equal(code.length, 8);
  assert.equal(code, code.toUpperCase());
});


// Plan limits tests
const PLANS = [
  { id: 'free', name: 'Free', price_usd: 0, limits: { messages_per_day: 100, runs_per_day: 20, pipelines_per_day: 5, max_tokens_per_run: 4000 } },
  { id: 'starter', name: 'Starter', price_usd: 9, limits: { messages_per_day: 500, runs_per_day: 100, pipelines_per_day: 25, max_tokens_per_run: 8000 } },
  { id: 'pro', name: 'Pro', price_usd: 29, limits: { messages_per_day: 2000, runs_per_day: 500, pipelines_per_day: 100, max_tokens_per_run: 16000 } },
  { id: 'team', name: 'Team', price_usd: 99, limits: { messages_per_day: 10000, runs_per_day: 2000, pipelines_per_day: 500, max_tokens_per_run: 32000, seats: 10 } },
  { id: 'business', name: 'Business', price_usd: 299, limits: { messages_per_day: 50000, runs_per_day: 10000, pipelines_per_day: 2000, max_tokens_per_run: 64000, seats: 50 } },
  { id: 'enterprise', name: 'Enterprise', price_usd: 0, limits: { messages_per_day: -1, runs_per_day: -1, pipelines_per_day: -1, max_tokens_per_run: -1, seats: -1 }, note: 'Contact sales for pricing' },
];

test('plan limits: free plan has 100 messages per day', () => {
  const free = PLANS.find(p => p.id === 'free');
  assert.equal(free.limits.messages_per_day, 100);
});

test('plan limits: enterprise plan is unlimited (-1)', () => {
  const ent = PLANS.find(p => p.id === 'enterprise');
  assert.equal(ent.limits.messages_per_day, -1);
  assert.equal(ent.limits.runs_per_day, -1);
});

test('plan limits: higher paid plans have higher message limits', () => {
  const paid = PLANS.filter(p => p.price_usd > 0).sort((a, b) => a.price_usd - b.price_usd);
  for (let i = 1; i < paid.length; i++) {
    assert.ok(paid[i].limits.messages_per_day > paid[i - 1].limits.messages_per_day, `${paid[i].id} should have more messages than ${paid[i - 1].id}`);
  }
});

test('plan limits: all plans have required limit fields', () => {
  for (const p of PLANS) {
    assert.ok(typeof p.limits.messages_per_day === 'number');
    assert.ok(typeof p.limits.runs_per_day === 'number');
    assert.ok(typeof p.limits.pipelines_per_day === 'number');
    assert.ok(typeof p.limits.max_tokens_per_run === 'number');
  }
});

// Audit log redaction (maskKey)
function maskKey(key) {
  const k = String(key || '');
  if (k.length <= 8) return '••••••••';
  return k.slice(0, 4) + '••••' + k.slice(-4);
}

test('maskKey: long key shows first 4 and last 4', () => {
  const key = 'wk_8d22cd45be6d2e4cd76bde927e0755ed2d31d708ccb04fb8';
  const masked = maskKey(key);
  assert.equal(masked, 'wk_8••••4fb8');
  assert.ok(!masked.includes(key.slice(4, -4)));
});

test('maskKey: short key is fully masked', () => {
  assert.equal(maskKey('abc'), '••••••••');
  assert.equal(maskKey('12345678'), '••••••••');
});

test('maskKey: empty key is fully masked', () => {
  assert.equal(maskKey(''), '••••••••');
  assert.equal(maskKey(null), '••••••••');
});

test('maskKey: 9-char key shows first 4 and last 4', () => {
  const key = '123456789';
  assert.equal(maskKey(key), '1234••••6789');
});

// Router fallback order
function sortCandidates(candidates) {
  return [...candidates].sort((a, b) => b.score - a.score || (a.rank ?? 99) - (b.rank ?? 99) || a.model.localeCompare(b.model));
}

test('router fallback: higher score comes first', () => {
  const cands = [
    { provider: 'a', model: 'm1', score: 10, rank: 0 },
    { provider: 'b', model: 'm2', score: 20, rank: 0 },
    { provider: 'c', model: 'm3', score: 15, rank: 0 },
  ];
  const sorted = sortCandidates(cands);
  assert.equal(sorted[0].provider, 'b');
  assert.equal(sorted[1].provider, 'c');
  assert.equal(sorted[2].provider, 'a');
});

test('router fallback: equal score uses rank as tiebreaker', () => {
  const cands = [
    { provider: 'a', model: 'm1', score: 10, rank: 2 },
    { provider: 'b', model: 'm2', score: 10, rank: 0 },
    { provider: 'c', model: 'm3', score: 10, rank: 1 },
  ];
  const sorted = sortCandidates(cands);
  assert.equal(sorted[0].provider, 'b');
  assert.equal(sorted[1].provider, 'c');
  assert.equal(sorted[2].provider, 'a');
});

test('router fallback: equal score and rank uses model name', () => {
  const cands = [
    { provider: 'a', model: 'z-model', score: 10, rank: 0 },
    { provider: 'b', model: 'a-model', score: 10, rank: 0 },
  ];
  const sorted = sortCandidates(cands);
  assert.equal(sorted[0].model, 'a-model');
  assert.equal(sorted[1].model, 'z-model');
});

test('router fallback: empty candidates returns empty', () => {
  assert.deepEqual(sortCandidates([]), []);
});


test('media response mapping: live image', () => {
  const resp = { result: { image: 'base64data' } };
  let artifact = 'placeholder://image/123';
  let mode = 'placeholder';
  if (resp.result && resp.result.image) {
    artifact = `data:image/png;base64,${resp.result.image}`;
    mode = 'live';
  }
  assert.equal(artifact, 'data:image/png;base64,base64data');
  assert.equal(mode, 'live');
});

test('media response mapping: openai url', () => {
  const resp = { data: [{ url: 'https://example.com/img.png' }] };
  let artifact = 'placeholder://image/123';
  let mode = 'placeholder';
  if (resp.data && resp.data[0] && resp.data[0].url) {
    artifact = resp.data[0].url;
    mode = 'live';
  }
  assert.equal(artifact, 'https://example.com/img.png');
  assert.equal(mode, 'live');
});

test('media response mapping: openai b64', () => {
  const resp = { data: [{ b64_json: 'b64data' }] };
  let artifact = 'placeholder://image/123';
  let mode = 'placeholder';
  if (resp.data && resp.data[0] && resp.data[0].b64_json) {
    artifact = `data:image/png;base64,${resp.data[0].b64_json}`;
    mode = 'live';
  }
  assert.equal(artifact, 'data:image/png;base64,b64data');
  assert.equal(mode, 'live');
});

test('base64 roundtrip', () => {
  const input = 'Hello, World!';
  const encoded = btoa(unescape(encodeURIComponent(input)));
  const decoded = decodeURIComponent(escape(atob(encoded)));
  assert.equal(decoded, input);
});

test('jwt decode', () => {
  const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const parts = token.split('.');
  const payload = JSON.parse(decodeURIComponent(escape(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))));
  assert.equal(payload.sub, '1234567890');
  assert.equal(payload.name, 'John Doe');
});

test('sha256 hash', async () => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hello'));
  const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  assert.equal(hex, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});

// Webhook HMAC-SHA256 signature (same as dispatchWebhook)
async function signPayload(secret, body) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function buildPayload(event, data) {
  return JSON.stringify({ event, timestamp: new Date().toISOString(), data });
}

test('webhook signature is hex sha256', async () => {
  const sig = await signPayload('secret123', '{"event":"test"}');
  assert.equal(sig.length, 64);
  assert.match(sig, /^[0-9a-f]+$/);
});

test('webhook signature deterministic', async () => {
  const a = await signPayload('secret123', '{"event":"test"}');
  const b = await signPayload('secret123', '{"event":"test"}');
  assert.equal(a, b);
});

test('webhook signature differs with different secret', async () => {
  const a = await signPayload('secret123', '{"event":"test"}');
  const b = await signPayload('secret456', '{"event":"test"}');
  assert.notEqual(a, b);
});

test('webhook payload builder includes event and data', () => {
  const payload = JSON.parse(buildPayload('scan.completed', { scan_id: '123', grade: 'A' }));
  assert.equal(payload.event, 'scan.completed');
  assert.equal(payload.data.scan_id, '123');
  assert.equal(payload.data.grade, 'A');
  assert.ok(payload.timestamp);
});

test('currency: rounding per decimals', async () => {
  const m = await import('../src/currencies.js');
  assert.equal(m.roundForCurrency(123.456, 'JPY'), 123);
  assert.equal(m.roundForCurrency(123.456, 'BDT'), 123.46);
  assert.equal(m.roundForCurrency(123.456, 'KWD'), 123.456);
  assert.equal(m.currencyDecimals('VND'), 0);
  assert.equal(m.currencyDecimals('KWD'), 3);
});

test('currency: conversion math', async () => {
  const m = await import('../src/currencies.js');
  const rates = { BDT: 1, USD: 0.009, EUR: 0.0083, __base: 'BDT' };
  const usd = m.convert(1000, 'BDT', 'USD', rates);
  assert.ok(Math.abs(usd - 9) < 0.001, '1000 BDT -> USD');
  const back = m.convert(usd, 'USD', 'BDT', rates);
  assert.ok(Math.abs(back - 1000) < 0.01, 'roundtrip');
});

test('currency: fallback rates present', async () => {
  const m = await import('../src/currencies.js');
  assert.ok(m.FALLBACK_RATES_USD.BDT > 0);
  assert.ok(m.FALLBACK_RATES_USD.USD === 1);
  assert.ok(m.CURRENCIES.length >= 150);
});


import { noKeyError, CONNECTORS } from '../src/engine.js';

test('engine noKeyError returns AI_KEY_MISSING code', () => {
  const e = noKeyError('openrouter');
  assert.equal(e.ok, false);
  assert.equal(e.error.code, 'AI_KEY_MISSING');
});

test('engine CONNECTORS has at least 6 real connectors', () => {
  assert.ok(Object.keys(CONNECTORS).length >= 6);
  for (const slug of Object.keys(CONNECTORS)) {
    assert.ok(CONNECTORS[slug].actions, slug + ' missing actions');
    assert.ok(Object.keys(CONNECTORS[slug].actions).length > 0, slug + ' has no actions');
  }
});

import { AI_PROVIDERS, AI_MODEL_SEED, AI_PROVIDER_SLUGS } from '../src/ai-providers.js';

test('ai-providers: registry has many companies', () => {
  assert.ok(AI_PROVIDER_SLUGS.length >= 30, 'expected >=30 providers');
  for (const slug of ['openai','anthropic','gemini','xai','mistral','deepseek','groq','openrouter']) {
    assert.ok(AI_PROVIDERS[slug], slug + ' missing');
    assert.ok(AI_PROVIDERS[slug].base, slug + ' has no base');
  }
});

test('ai-providers: model seed is never empty', () => {
  assert.ok(AI_MODEL_SEED.length > 50, 'expected >50 seed models');
  const providers = new Set(AI_MODEL_SEED.map((m) => m.provider));
  assert.ok(providers.size >= 10, 'expected >=10 providers in seed');
});

// Host redirect logic
function hostRedirect(host, pathname, search) {
  const h = String(host || '').toLowerCase();
  if (h.endsWith('freebuff.site') && pathname !== '/healthz' && pathname !== '/readyz') {
    return { status: 302, location: 'https://wire-desk-prod.etherlancer1.workers.dev' + pathname + (search || '') };
  }
  return { status: 200, location: null };
}
test('host redirect: freebuff host redirects to cloudflare', () => {
  const r = hostRedirect('wire-desk-3ejd9b.freebuff.site', '/foo', '?q=1');
  assert.equal(r.status, 302);
  assert.equal(r.location, 'https://wire-desk-prod.etherlancer1.workers.dev/foo?q=1');
});
test('host redirect: healthz stays 200 on freebuff host', () => {
  const r = hostRedirect('wire-desk-3ejd9b.freebuff.site', '/healthz', '');
  assert.equal(r.status, 200);
});
test('host redirect: other host not redirected', () => {
  const r = hostRedirect('wire-desk-prod.etherlancer1.workers.dev', '/foo', '');
  assert.equal(r.status, 200);
});

// Refund calculation
function refundAmount(amount, days) {
  let pct = 0;
  if (days <= 1) pct = 0.8;
  else if (days <= 7) pct = 0.2;
  return Math.round(amount * pct * 100) / 100;
}
test('refund: within 1 day = 80%', () => { assert.equal(refundAmount(100, 0.5), 80); });
test('refund: day 1 to 7 = 20%', () => { assert.equal(refundAmount(100, 3), 20); });
test('refund: after 7 days = 0', () => { assert.equal(refundAmount(100, 10), 0); });
test('refund: exactly 1 day = 80%', () => { assert.equal(refundAmount(100, 1), 80); });
test('refund: exactly 7 days = 20%', () => { assert.equal(refundAmount(100, 7), 20); });
