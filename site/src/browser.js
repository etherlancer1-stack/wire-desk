// WIRE Desk 3.0 - server-side browser tool.
// Uses Cloudflare Browser Rendering (custom scripts) when creds exist.
// Falls back to plain fetch for open/read without creds. Never fakes clicks/screenshots.

const TIMEOUT_MS = 25000;
const MAX_BYTES = 2 * 1024 * 1024;

function safeUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return { ok: false, error: 'invalid url' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'only http/https allowed' };
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return { ok: false, error: 'local addresses blocked' };
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(host)) return { ok: false, error: 'private addresses blocked' };
  if (host.endsWith('.local') || host.endsWith('.internal')) return { ok: false, error: 'local addresses blocked' };
  return { ok: true, url: u.toString() };
}

export function getCreds(env) {
  let accountId = env && env.CLOUDFLARE_ACCOUNT_ID;
  let token = env && env.CLOUDFLARE_API_TOKEN;
  // fallback to integration_keys (slug cloudflare): base_url holds account id
  if ((!accountId || !token)) {
    // sync not possible here; caller may pass; try env only
  }
  return { accountId, token };
}

async function credsFromDb(env) {
  let accountId = env && env.CLOUDFLARE_ACCOUNT_ID;
  let token = env && env.CLOUDFLARE_API_TOKEN;
  if (accountId && token) return { accountId, token };
  try {
    const r = await env.DB.prepare('SELECT key_encrypted, base_url FROM integration_keys WHERE slug = ? ORDER BY created_at DESC LIMIT 1').bind('cloudflare').first();
    if (r) {
      if (!token && r.key_encrypted) token = atob(r.key_encrypted);
      if (!accountId && r.base_url) accountId = r.base_url;
    }
  } catch {}
  return { accountId, token };
}

async function runScript(env, code) {
  const { accountId, token } = await credsFromDb(env);
  if (!accountId || !token) return { ok: false, error: 'Cloudflare Browser Rendering credentials missing. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.', needsToken: true };
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(accountId) + '/browser-run/script';
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ library: 'playwright', timeout: TIMEOUT_MS, code }),
      signal: AbortSignal.timeout(TIMEOUT_MS + 5000),
    });
  } catch (e) { return { ok: false, error: 'network error: ' + (e && e.message) }; }
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) return { ok: false, error: 'cloudflare http ' + res.status + ': ' + text.slice(0, 300) };
  if (!json || json.success !== true) return { ok: false, error: (json && (json.errors || json.error)) ? JSON.stringify(json.errors || json.error).slice(0, 300) : 'cloudflare script failed' };
  return { ok: true, result: json.result };
}

function stripHtml(html) {
  return String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 8000);
}

function extractLinks(html, base) {
  const out = [];
  const re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 40) {
    let href = m[1].trim();
    try { href = new URL(href, base).toString(); } catch {}
    const txt = m[2].replace(/<[^>]+>/g, '').trim().slice(0, 80);
    if (href && /^https?:/i.test(href)) out.push({ text: txt, href });
  }
  return out;
}

async function fetchFallback(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'WireDesk/3.0 (browser-fallback)' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false, error: 'http ' + res.status };
    const ct = res.headers.get('content-type') || '';
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return { ok: false, error: 'page too large' };
    const html = new TextDecoder().decode(buf);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
    return { ok: true, url, title, text: stripHtml(html), links: extractLinks(html, url), mode: 'fetch-fallback', note: 'No Cloudflare token: clicks, typing and screenshots are not available. Only text was read.' };
  } catch (e) { return { ok: false, error: e && e.message }; }
}

export async function browseOpen(env, url) {
  const su = safeUrl(url);
  if (!su.ok) return su;
  const creds = await credsFromDb(env);
  if (!creds.accountId || !creds.token) return await fetchFallback(su.url);
  const code = 'async ({ page }) => { await page.goto(' + JSON.stringify(su.url) + ', { waitUntil: "domcontentloaded", timeout: 20000 }); const title = await page.title(); const text = await page.evaluate(() => (document.body && document.body.innerText || "").slice(0, 8000)); const links = await page.evaluate(() => Array.from(document.querySelectorAll("a")).slice(0,40).map(a => ({ text: (a.innerText||"").trim().slice(0,80), href: a.href }))); return { title, text, links, url: page.url() }; }';
  const r = await runScript(env, code);
  if (!r.ok) return r;
  return Object.assign({ ok: true, mode: 'cloudflare-browser' }, r.result);
}

export async function browseRead(env, url) {
  const su = safeUrl(url);
  if (!su.ok) return su;
  const creds = await credsFromDb(env);
  if (!creds.accountId || !creds.token) {
    const fb = await fetchFallback(su.url);
    if (fb.ok) fb.text = (fb.text || '').slice(0, 15000);
    return fb;
  }
  const code = 'async ({ page }) => { await page.goto(' + JSON.stringify(su.url) + ', { waitUntil: "domcontentloaded", timeout: 20000 }); const title = await page.title(); const text = await page.evaluate(() => (document.body && document.body.innerText || "").slice(0, 15000)); return { title, text, url: page.url() }; }';
  const r = await runScript(env, code);
  if (!r.ok) return r;
  return Object.assign({ ok: true, mode: 'cloudflare-browser' }, r.result);
}

export async function browseClick(env, url, selector, text) {
  const su = safeUrl(url);
  if (!su.ok) return su;
  const creds = await credsFromDb(env);
  if (!creds.accountId || !creds.token) return { ok: false, error: 'Clicking needs the Cloudflare Browser Rendering token (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN). Without it, only reading pages works.' };
  const sel = selector ? String(selector) : '';
  const txt = text ? String(text) : '';
  const code = 'async ({ page }) => { await page.goto(' + JSON.stringify(su.url) + ', { waitUntil: "domcontentloaded", timeout: 20000 }); ' +
    (sel ? 'await page.click(' + JSON.stringify(sel) + ', { timeout: 10000 });' : (txt ? 'await page.getByText(' + JSON.stringify(txt) + ', { exact: false }).first().click({ timeout: 10000 });' : 'throw new Error("selector or text required");')) +
    ' await page.waitForLoadState("domcontentloaded", { timeout: 10000 }).catch(()=>{}); const title = await page.title(); const text = await page.evaluate(() => (document.body && document.body.innerText || "").slice(0, 6000)); return { title, text, url: page.url() }; }';
  const r = await runScript(env, code);
  if (!r.ok) return r;
  return Object.assign({ ok: true, mode: 'cloudflare-browser' }, r.result);
}

export async function browseType(env, url, selector, text) {
  const su = safeUrl(url);
  if (!su.ok) return su;
  const creds = await credsFromDb(env);
  if (!creds.accountId || !creds.token) return { ok: false, error: 'Typing needs the Cloudflare Browser Rendering token (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN).' };
  const code = 'async ({ page }) => { await page.goto(' + JSON.stringify(su.url) + ', { waitUntil: "domcontentloaded", timeout: 20000 }); await page.fill(' + JSON.stringify(String(selector)) + ', ' + JSON.stringify(String(text)) + ', { timeout: 10000 }); return { ok: true, url: page.url() }; }';
  const r = await runScript(env, code);
  if (!r.ok) return r;
  return Object.assign({ ok: true, mode: 'cloudflare-browser' }, r.result);
}

export async function browseScreenshot(env, url) {
  const su = safeUrl(url);
  if (!su.ok) return su;
  const creds = await credsFromDb(env);
  if (!creds.accountId || !creds.token) return { ok: false, error: 'Screenshots need the Cloudflare Browser Rendering token (CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN).' };
  const code = 'async ({ page }) => { await page.goto(' + JSON.stringify(su.url) + ', { waitUntil: "domcontentloaded", timeout: 20000 }); const buf = await page.screenshot({ type: "jpeg", quality: 70, fullPage: false }); let b64 = ""; try { b64 = Buffer.from(buf).toString("base64"); } catch (e) { const u8 = new Uint8Array(buf); let s = ""; for (let i=0;i<u8.length;i++) s += String.fromCharCode(u8[i]); b64 = btoa(s); } const title = await page.title(); return { image: b64, mime: "image/jpeg", title, url: page.url() }; }';
  const r = await runScript(env, code);
  if (!r.ok) return r;
  return Object.assign({ ok: true, mode: 'cloudflare-browser' }, r.result);
}

export async function browseStatus(env) {
  const c = await credsFromDb(env);
  return { ok: true, hasToken: !!(c.accountId && c.token), accountId: c.accountId ? c.accountId.slice(0, 6) + '...' : null };
}
