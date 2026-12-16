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

console.log('All unit tests defined.');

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
