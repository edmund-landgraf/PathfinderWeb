import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import {
  ADMIN_COOKIE,
  ART_COOKIE,
  adminAttemptLimiter,
  artAttemptLimiter,
  createAttemptLimiter,
  debugSqlEnabled,
  digestEqual,
  hideArtUrls,
  isCustomArtUrl,
  parsePage,
  passwordMatches,
  searchPayload,
  signUnlock,
  verifyUnlock
} from './accessControl.js';

const ADMIN_PASSWORD = 'test-admin-secret-value';
const ADMIN_COOKIE_KEY = 'test-admin-cookie-secret';
const ART_PASSWORD = 'art-ok';

process.env.ADMIN_UNLOCK_SECRET = ADMIN_PASSWORD;
process.env.ADMIN_COOKIE_SECRET = ADMIN_COOKIE_KEY;
process.env.ENABLE_ART = 'false';
process.env.ENABLE_ART_PWD = ART_PASSWORD;
process.env.DEBUG_SQL = '';
process.env.TRUST_PROXY_HOPS = '1';
// Full-route checks that write custom creatures need a real database. On Windows dev
// boxes use integrated security; in CI skip the SQL-dependent tail of the suite.
const sqlIntegration = process.env.CI !== 'true' && process.platform === 'win32';
if (sqlIntegration) {
  process.env.SQL_TRUSTED_CONNECTION = 'true';
  process.env.SQL_SERVER = process.env.SQL_SERVER || 'localhost';
  delete process.env.SQL_USER;
  delete process.env.SQL_PASSWORD;
} else {
  process.env.SQL_TRUSTED_CONNECTION = 'false';
  process.env.SQL_USER = 'unused';
  process.env.SQL_PASSWORD = 'unused';
  process.env.SQL_SERVER = '127.0.0.1';
}
process.env.SQL_CONNECTION_TIMEOUT_MS = '1500';
delete process.env.ART_COOKIE_SECRET;

const { app } = await import('./server.js');

function cookieHeader(setCookie, name) {
  const list = Array.isArray(setCookie) ? setCookie : [setCookie].filter(Boolean);
  const line = list.find((item) => String(item).startsWith(`${name}=`));
  if (!line) return '';
  return line.split(';')[0];
}

async function request(port, path, { method = 'GET', ip = '203.0.113.10', body, cookie } = {}) {
  const headers = { 'x-forwarded-for': ip };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      // Image bytes and other non-JSON bodies are expected on /image routes.
    }
  }
  return { response, text, json };
}

test('locked art keeps custom image urls and clears canon urls', () => {
  const rows = [
    { ImageUrl: '/api/user-monsters/4/image/thumb' },
    { ImageUrl: '/api/user-equipment/2/image/thumb' },
    { ImageUrl: '/api/custom-feats/8/image/thumb' },
    { ImageUrl: '/api/custom-spells/3/image' },
    { ImageUrl: '/api/monsters/9/image/thumb' }
  ];
  hideArtUrls(rows);
  assert.equal(isCustomArtUrl(rows[0].ImageUrl), true);
  assert.equal(rows[0].ImageUrl, '/api/user-monsters/4/image/thumb');
  assert.equal(rows[1].ImageUrl, '/api/user-equipment/2/image/thumb');
  assert.equal(rows[2].ImageUrl, '/api/custom-feats/8/image/thumb');
  assert.equal(rows[3].ImageUrl, '/api/custom-spells/3/image');
  assert.equal(rows[4].ImageUrl, null);
});

test('digest compare accepts equal secrets and rejects different lengths without throwing', () => {
  assert.equal(digestEqual('same-password', 'same-password'), true);
  assert.equal(digestEqual('short', 'much-longer-secret-value'), false);
  assert.equal(passwordMatches('', ''), false);
  assert.equal(passwordMatches('anything', ''), false);
});

test('unlock tokens are kind- and key-separated', () => {
  const artKey = `art-cookie-v1:${ART_PASSWORD}`;
  const artToken = signUnlock('art', artKey);
  const adminToken = signUnlock('admin', ADMIN_COOKIE_KEY);

  assert.equal(verifyUnlock(artToken, 'art', artKey), true);
  assert.equal(verifyUnlock(artToken, 'admin', artKey), false);
  assert.equal(verifyUnlock(artToken, 'admin', ADMIN_COOKIE_KEY), false);
  assert.equal(verifyUnlock(adminToken, 'admin', ADMIN_COOKIE_KEY), true);
  assert.equal(verifyUnlock(adminToken, 'art', ADMIN_COOKIE_KEY), false);
  assert.equal(verifyUnlock(adminToken, 'admin', artKey), false);
  assert.equal(verifyUnlock(artToken, 'art', ADMIN_COOKIE_KEY), false);
});

test('attempt limiter locks out after the configured failures', () => {
  const limiter = createAttemptLimiter({ maxFailures: 5, lockoutMs: 15 * 60 * 1000 });
  const now = 1_000_000;
  for (let i = 1; i <= 4; i += 1) {
    const result = limiter.fail('198.51.100.2', now);
    assert.equal(result.locked, false);
    assert.equal(limiter.check('198.51.100.2', now).allowed, true);
  }
  const locked = limiter.fail('198.51.100.2', now);
  assert.equal(locked.locked, true);
  assert.equal(locked.retryAfterSec, 15 * 60);
  assert.equal(limiter.check('198.51.100.2', now + 1000).allowed, false);
  assert.equal(limiter.check('198.51.100.2', now + 15 * 60 * 1000).allowed, true);
  assert.equal(limiter.check('198.51.100.3', now).allowed, true);
});

test('page parser keeps the existing default and max', () => {
  assert.deepEqual(parsePage({}), { limit: 100, offset: 0 });
  assert.deepEqual(parsePage({ limit: '', offset: '' }), { limit: 100, offset: 0 });
  assert.deepEqual(parsePage({ limit: '10.9', offset: '-4' }), { limit: 10, offset: 0 });
  assert.deepEqual(parsePage({ limit: '9999', offset: '25' }), { limit: 500, offset: 25 });
  assert.deepEqual(parsePage({ limit: 'nope' }), { limit: 100, offset: 0 });
});

test('search payloads omit SQL debug unless DEBUG_SQL=true', () => {
  const previous = process.env.DEBUG_SQL;
  try {
    delete process.env.DEBUG_SQL;
    assert.equal(debugSqlEnabled(), false);
    assert.deepEqual(searchPayload({ rows: [] }, { where: ['secret'] }), { rows: [] });
    process.env.DEBUG_SQL = 'true';
    assert.deepEqual(searchPayload({ rows: [] }, { where: ['Name LIKE @name'] }), {
      rows: [],
      debug: { where: ['Name LIKE @name'] }
    });
  } finally {
    if (previous === undefined) delete process.env.DEBUG_SQL;
    else process.env.DEBUG_SQL = previous;
  }
});

test('unlock routes, cookies, and custom-content writes', async (t) => {
  adminAttemptLimiter.clear();
  artAttemptLimiter.clear();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  t.after(() => new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(' '));
  t.after(() => {
    console.warn = originalWarn;
  });

  const artUnlock = await request(port, '/api/art/unlock', {
    method: 'POST',
    ip: '203.0.113.20',
    body: { password: ART_PASSWORD }
  });
  assert.equal(artUnlock.response.status, 200);
  const artCookie = cookieHeader(artUnlock.response.headers.getSetCookie(), ART_COOKIE);
  assert.ok(artCookie.startsWith(`${ART_COOKIE}=`));
  assert.equal(cookieHeader(artUnlock.response.headers.getSetCookie(), ADMIN_COOKIE), '');
  assert.match(artUnlock.response.headers.getSetCookie().join(';'), /HttpOnly/i);

  const adminUnlock = await request(port, '/api/admin/unlock', {
    method: 'POST',
    ip: '203.0.113.21',
    body: { password: ADMIN_PASSWORD }
  });
  assert.equal(adminUnlock.response.status, 200);
  assert.equal(adminUnlock.json.adminUnlocked, true);
  const adminCookie = cookieHeader(adminUnlock.response.headers.getSetCookie(), ADMIN_COOKIE);
  assert.ok(adminCookie.startsWith(`${ADMIN_COOKIE}=`));
  assert.equal(cookieHeader(adminUnlock.response.headers.getSetCookie(), ART_COOKIE), '');

  const artConfig = await request(port, '/api/config', { ip: '203.0.113.22', cookie: artCookie });
  assert.equal(artConfig.json.artUnlocked, true);
  assert.equal(artConfig.json.adminUnlocked, false);
  assert.equal(artConfig.json.artUpload, true);

  const adminAsArt = await request(port, '/api/config', {
    ip: '203.0.113.23',
    cookie: `${ART_COOKIE}=${adminCookie.split('=')[1]}`
  });
  assert.equal(adminAsArt.json.artUnlocked, false);
  assert.equal(adminAsArt.json.adminUnlocked, false);

  const artAsAdmin = await request(port, '/api/config', {
    ip: '203.0.113.24',
    cookie: `${ADMIN_COOKIE}=${artCookie.split('=')[1]}`
  });
  assert.equal(artAsAdmin.json.artUnlocked, false);
  assert.equal(artAsAdmin.json.adminUnlocked, false);

  const staleThenValid = `${ADMIN_COOKIE}=admin.1.not-a-session; ${adminCookie}`;
  const secondCookie = await request(port, '/api/config', { ip: '203.0.113.26', cookie: staleThenValid });
  assert.equal(secondCookie.json.adminUnlocked, true);

  const sessionPreview = await fetch(`http://127.0.0.1:${port}/api/user-monsters/preview`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.27',
      authorization: `Bearer ${adminCookie.split('=')[1]}`
    },
    body: JSON.stringify({ name: 'Probe', password: ADMIN_PASSWORD, hp: 40 })
  });
  const sessionBody = await sessionPreview.json();
  assert.equal(sessionPreview.status, 200);
  assert.equal(sessionBody.name, 'Probe');
  assert.equal(sessionBody.hp, 40);
  assert.equal(JSON.stringify(sessionBody).includes(ADMIN_PASSWORD), false);

  const passwordAsSession = await fetch(`http://127.0.0.1:${port}/api/user-monsters/preview`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.28',
      authorization: `Bearer ${ADMIN_PASSWORD}`
    },
    body: JSON.stringify({ name: 'Probe', password: ADMIN_PASSWORD })
  });
  assert.equal(passwordAsSession.status, 401);
  const passwordBody = await passwordAsSession.json();
  assert.equal(passwordBody.code, 'AUTH_REQUIRED');
  assert.equal(passwordBody.error, 'Admin unlock required.');

  const adminConfig = await request(port, '/api/config', { ip: '203.0.113.25', cookie: adminCookie });
  assert.equal(adminConfig.json.adminUnlocked, true);
  assert.equal(adminConfig.json.artUnlocked, false);
  assert.equal(adminConfig.json.artUpload, true);

  const writes = [
    ['POST', '/api/user-monsters/preview', { name: 'Probe', hp: 40 }],
    ['POST', '/api/user-monsters/import', { name: 'Probe', hp: 40 }],
    ['POST', '/api/user-monsters', { name: 'Probe' }],
    ['POST', '/api/user-equipment', { name: 'Probe' }],
    ['PUT', '/api/user-monsters', { name: 'Probe' }],
    ['PUT', '/api/user-monsters/1', { name: 'Probe' }],
    ['PATCH', '/api/user-monsters/1', { hp: 40 }],
    ['PATCH', '/api/user-monsters/1/name', { name: 'Probe' }],
    ['DELETE', '/api/user-monsters/1/image'],
    ['DELETE', '/api/user-monsters/1']
  ];

  for (const [method, path, body] of writes) {
    const anonymous = await request(port, path, { method, ip: '203.0.113.30', body });
    assert.equal(anonymous.response.status, 401, `${method} ${path} without a cookie`);
    assert.equal(anonymous.json.error, 'Admin unlock required.');

    const withArt = await request(port, path, { method, ip: '203.0.113.31', body, cookie: artCookie });
    assert.equal(withArt.response.status, 401, `${method} ${path} with the art cookie`);
  }

  // Canon art: the art password may upload and replace existing art;
  // anonymous callers may not. A bogus image is rejected by the file checks before any DB work.
  const canonBody = { imageDataUrl: 'data:image/png;base64,AA==' };
  const canonAnon = await request(port, '/api/monsters/1/image', { method: 'PUT', ip: '203.0.113.32', body: canonBody });
  assert.equal(canonAnon.response.status, 401);
  const canonArt = await request(port, '/api/monsters/1/image', { method: 'PUT', ip: '203.0.113.33', body: canonBody, cookie: artCookie });
  assert.notEqual(canonArt.response.status, 401);
  assert.notEqual(canonArt.response.status, 403);

  const userArtAnon = await request(port, '/api/user-monsters/1/image', { method: 'PUT', ip: '203.0.113.34', body: canonBody });
  assert.equal(userArtAnon.response.status, 401);
  const userArt = await request(port, '/api/user-monsters/1/image', { method: 'PUT', ip: '203.0.113.35', body: canonBody, cookie: artCookie });
  assert.notEqual(userArt.response.status, 401);
  assert.notEqual(userArt.json?.error, 'Admin unlock required.');

  const itemArtAnon = await request(port, '/api/user-equipment/1/image', { method: 'PUT', ip: '203.0.113.36', body: canonBody });
  assert.equal(itemArtAnon.response.status, 401);
  const itemArt = await request(port, '/api/user-equipment/1/image', { method: 'PUT', ip: '203.0.113.37', body: canonBody, cookie: artCookie });
  assert.notEqual(itemArt.response.status, 401);
  assert.notEqual(itemArt.json?.error, 'Admin unlock required.');

  const wrong = 'not-the-admin-secret';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const failed = await request(port, '/api/admin/unlock', {
      method: 'POST',
      ip: '203.0.113.40',
      body: { password: wrong }
    });
    assert.equal(failed.response.status, 401);
    assert.equal(failed.text.includes(wrong), false);
  }
  const afterFailures = await request(port, '/api/admin/unlock', {
    method: 'POST',
    ip: '203.0.113.40',
    body: { password: ADMIN_PASSWORD }
  });
  assert.equal(afterFailures.response.status, 200);
  assert.equal(afterFailures.text.includes(ADMIN_PASSWORD), false);
  assert.equal(afterFailures.text.includes(wrong), false);

  const otherIp = await request(port, '/api/admin/unlock', {
    method: 'POST',
    ip: '203.0.113.41',
    body: { password: ADMIN_PASSWORD }
  });
  assert.equal(otherIp.response.status, 200);

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const failed = await request(port, '/api/art/unlock', {
      method: 'POST',
      ip: '203.0.113.50',
      body: { password: 'nope' }
    });
    assert.equal(failed.response.status, 401);
  }

  const previousUnlock = process.env.ADMIN_UNLOCK_SECRET;
  const previousCookie = process.env.ADMIN_COOKIE_SECRET;
  try {
    process.env.ADMIN_UNLOCK_SECRET = 'short';
    const unconfigured = await request(port, '/api/admin/unlock', {
      method: 'POST',
      ip: '203.0.113.60',
      body: { password: 'short' }
    });
    assert.equal(unconfigured.response.status, 503);
    assert.equal(unconfigured.text.includes('short'), false);

    process.env.ADMIN_UNLOCK_SECRET = ADMIN_PASSWORD;
    process.env.ADMIN_COOKIE_SECRET = '';
    const missingKey = await request(port, '/api/admin/unlock', {
      method: 'POST',
      ip: '203.0.113.61',
      body: { password: ADMIN_PASSWORD }
    });
    assert.equal(missingKey.response.status, 503);
    assert.equal(missingKey.text.includes(ADMIN_PASSWORD), false);
  } finally {
    process.env.ADMIN_UNLOCK_SECRET = previousUnlock;
    process.env.ADMIN_COOKIE_SECRET = previousCookie;
  }

  if (!sqlIntegration) {
    return;
  }

  const gatedThumbs = [
    '/api/monsters/1/image/thumb',
    '/api/user-equipment/1/image/thumb'
  ];
  for (const path of gatedThumbs) {
    const anonymous = await request(port, path, { ip: '203.0.113.70' });
    assert.equal(anonymous.response.status, 404, path);
    assert.equal(anonymous.json.error, 'Art is disabled');
    assert.match(anonymous.response.headers.get('cache-control') || '', /no-store/);

    const asAdmin = await request(port, path, { ip: '203.0.113.71', cookie: adminCookie });
    assert.notEqual(asAdmin.json?.error, 'Art is disabled', path);

    const asArt = await request(port, path, { ip: '203.0.113.72', cookie: artCookie });
    assert.notEqual(asArt.json?.error, 'Art is disabled', path);
  }

  const publicCustomMonster = await request(port, '/api/user-monsters/1/image/thumb', { ip: '203.0.113.73' });
  assert.notEqual(publicCustomMonster.json?.error, 'Art is disabled');
  if (publicCustomMonster.response.status === 200) {
    assert.match(publicCustomMonster.response.headers.get('content-type') || '', /^image\//);
  }
  assert.match(publicCustomMonster.response.headers.get('cache-control') || '', /public|no-store/i);

  const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const gifCreate = await request(port, '/api/user-equipment', {
    method: 'POST',
    ip: '203.0.113.73',
    cookie: adminCookie,
    body: { name: 'Gif Item', imageDataUrl: gif }
  });
  assert.equal(gifCreate.response.status, 415);

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const pngCreate = await request(port, '/api/user-monsters', {
    method: 'POST',
    ip: '203.0.113.74',
    cookie: adminCookie,
    body: { name: 'Png Creature', imageDataUrl: png }
  });
  assert.notEqual(pngCreate.response.status, 415);
  assert.notEqual(pngCreate.json?.error, 'Art is disabled');

  const logged = warnings.join('\n');
  assert.equal(logged.includes(wrong), false);
  assert.equal(logged.includes(ADMIN_PASSWORD), false);
  assert.equal(logged.includes(ART_PASSWORD), false);
  assert.match(logged, /\[admin-unlock] failed ip=203\.0\.113\.40/);
});
