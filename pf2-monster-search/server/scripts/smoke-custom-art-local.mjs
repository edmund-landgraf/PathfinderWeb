#!/usr/bin/env node
/**
 * Smoke-test custom creature/item image intake against a running local API.
 * Usage (from pf2-monster-search/server): node scripts/smoke-custom-art-local.mjs
 * Requires server/.env admin secret and SQL; API default http://localhost:3333
 */
import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
config({ path: resolve(root, '.env') });

const base = (process.env.SMOKE_API_BASE || 'http://localhost:3333').replace(/\/$/, '');
const adminSecret = process.env.ADMIN_UNLOCK_SECRET;
if (!adminSecret || adminSecret.length < 16) {
  console.error('Set ADMIN_UNLOCK_SECRET (16+ chars) in server/.env');
  process.exit(1);
}

async function api(path, { method = 'GET', cookie, body } = {}) {
  const headers = { 'x-forwarded-for': '203.0.113.99' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* plain */ }
  }
  return { response, text, json };
}

function adminCookieFrom(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : [setCookie].filter(Boolean);
  const line = list.find((item) => /^pf2_admin=/.test(String(item)));
  return line ? line.split(';')[0] : '';
}

async function largeJpegDataUrl() {
  const buf = await sharp({
    create: { width: 1400, height: 1050, channels: 3, background: { r: 40, g: 90, b: 200 } }
  }).jpeg({ quality: 92 }).toBuffer();
  return {
    buf,
    dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`
  };
}

const health = await api('/api/health');
if (!health.response.ok || !health.json?.db) {
  console.error('API or database not ready:', health.text || health.response.status);
  process.exit(1);
}

const unlock = await api('/api/admin/unlock', { method: 'POST', body: { password: adminSecret } });
if (unlock.response.status !== 200) {
  console.error('Admin unlock failed:', unlock.text);
  process.exit(1);
}
const adminCookie = adminCookieFrom(unlock.response.headers.getSetCookie?.() ?? unlock.response.headers.get('set-cookie'));
if (!adminCookie) {
  console.error('No admin cookie returned');
  process.exit(1);
}

const { dataUrl, buf: sourceJpeg } = await largeJpegDataUrl();
const stamp = Date.now();
const monster = await api('/api/user-monsters', {
  method: 'POST',
  cookie: adminCookie,
  body: { name: `Smoke creature ${stamp}`, level: 1, imageDataUrl: dataUrl }
});
if (monster.response.status !== 201) {
  console.error('Create custom creature failed:', monster.text);
  process.exit(1);
}
const monsterId = monster.json?.UserMonsterId ?? monster.json?.userMonsterId
  ?? (monster.json?.MonsterId != null ? Math.abs(Number(monster.json.MonsterId)) : null);
if (!monsterId) {
  console.error('No userMonsterId in response:', monster.json);
  process.exit(1);
}

const fullRes = await fetch(`${base}/api/user-monsters/${monsterId}/image`, {
  headers: { cookie: adminCookie, 'x-forwarded-for': '203.0.113.99' }
});
if (fullRes.status !== 200) {
  console.error('Fetch creature image failed:', fullRes.status, await fullRes.text());
  process.exit(1);
}
const stored = Buffer.from(await fullRes.arrayBuffer());
const digest = createHash('sha256').update(stored).digest('hex');
const contentType = fullRes.headers.get('content-type') || '';
if (contentType !== 'image/webp') {
  console.error(`Expected image/webp, got ${contentType}`);
  process.exit(1);
}
if (stored.length >= sourceJpeg.length) {
  console.error(`WebP should be smaller than source JPEG (${stored.length} vs ${sourceJpeg.length})`);
  process.exit(1);
}

const thumbCache = await api(`/api/user-monsters/${monsterId}/image/thumb`);
const thumbCc = thumbCache.response.headers.get('cache-control') || '';
if (!/public|no-store/i.test(thumbCc)) {
  console.error('Custom creature thumb missing cache-control:', thumbCc);
  process.exit(1);
}

const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const gifItem = await api('/api/user-equipment', {
  method: 'POST',
  cookie: adminCookie,
  body: { name: `Smoke item ${stamp}`, imageDataUrl: gif }
});
if (gifItem.response.status !== 415) {
  console.error('GIF create should be 415, got:', gifItem.text);
  process.exit(1);
}

const item = await api('/api/user-equipment', {
  method: 'POST',
  cookie: adminCookie,
  body: { name: `Smoke item ok ${stamp}`, imageDataUrl: dataUrl }
});
if (item.response.status !== 201) {
  console.error('Create custom item failed:', item.text);
  process.exit(1);
}
const itemId = item.json?.UserEquipmentId ?? item.json?.userEquipmentId
  ?? (item.json?.EquipmentId != null ? Math.abs(Number(item.json.EquipmentId)) : null);
const itemRes = await fetch(`${base}/api/user-equipment/${itemId}/image`, {
  headers: { cookie: adminCookie, 'x-forwarded-for': '203.0.113.99' }
});
if ((itemRes.headers.get('content-type') || '') !== 'image/webp') {
  console.error('Custom item image not WebP');
  process.exit(1);
}

const gated = await api('/api/monsters/1/image/thumb');
if (gated.json?.error !== 'Art is disabled') {
  console.error('Canon thumb should be art-gated:', gated.json);
  process.exit(1);
}
if (!/no-store/i.test(gated.response.headers.get('cache-control') || '')) {
  console.error('Gated thumb should be no-store');
  process.exit(1);
}

console.log(JSON.stringify({
  ok: true,
  base,
  monsterId,
  itemId,
  storedBytes: stored.length,
  sourceJpegBytes: sourceJpeg.length,
  sha256: digest,
  thumbCacheControl: thumbCc
}, null, 2));