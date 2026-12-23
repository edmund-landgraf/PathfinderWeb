import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { createArtGuardrails } from '../src/art/index.js';
import { parseArtPasswords, matchArtPassword, signArtToken, verifyArtToken } from '../src/art/passwords.js';
import { createRateLimiter } from '../src/art/rateLimit.js';
import { sniffImageType, sanitizeImage, decodeUploadBody, imageHasTransparency, imageSlot } from '../src/art/imageCheck.js';

const LIMITS = { maxBytes: 5 * 1024 * 1024, maxDimension: 4096 };

test('parses CSV and JSON art passwords', () => {
  assert.deepEqual(parseArtPasswords('v3:partnerA:se:cret,4::x'), [
    { version: '3', label: 'partnerA', password: 'se:cret' },
    { version: '4', label: null, password: 'x' }
  ]);
  assert.equal(parseArtPasswords('[{"version":"v2","label":"b","password":"p"}]')[0].version, '2');
  assert.deepEqual(parseArtPasswords('', 'old'), [{ version: '1', label: 'default', password: 'old' }]);
  assert.throws(() => parseArtPasswords('v1:a:x,v1:b:y'), /duplicate/);
});

test('matches password to version', () => {
  const e = parseArtPasswords('v3:a:alpha,v4:b:beta');
  assert.deepEqual(matchArtPassword(e, 'beta'), { version: '4', label: 'b' });
  assert.equal(matchArtPassword(e, 'nope'), null);
  assert.equal(matchArtPassword(e, ''), null);
});

test('art token: valid, retired, expired, tampered', () => {
  const t = signArtToken('s', '3', 1000, 0);
  assert.deepEqual(verifyArtToken('s', t, new Set(['3']), 10), { version: '3' });
  assert.equal(verifyArtToken('s', t, new Set(['4']), 10), null, 'retired version');
  assert.equal(verifyArtToken('s', t, new Set(['3']), 5000), null, 'expired');
  assert.equal(verifyArtToken('other', t, new Set(['3']), 10), null, 'wrong secret');
  assert.equal(verifyArtToken('s', t.replace('artv.3', 'artv.4'), new Set(['3', '4']), 10), null, 'tampered');
  assert.equal(verifyArtToken('s', 'art.123.sig', new Set(['3']), 10), null, 'legacy token');
});

test('rate limiter', () => {
  const rl = createRateLimiter({ limit: 2, windowMs: 1000 });
  assert.ok(rl.take('k', 0).ok);
  assert.ok(rl.take('k', 1).ok);
  assert.equal(rl.take('k', 2).ok, false);
  assert.ok(rl.take('k', 1001).ok);
});

const png = () => sharp({ create: { width: 20, height: 10, channels: 3, background: '#f00' } }).png().toBuffer();

test('transparent pixels select the transparent slot and survive a tight size limit', async () => {
  const cutout = await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).png().toBuffer();
  assert.equal(await imageHasTransparency(cutout), true);
  assert.equal(await imageSlot(cutout), 'transparent');
  const solid = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer();
  assert.equal(await imageHasTransparency(solid), false);
  const noisy = await sharp({
    create: { width: 400, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  }).png().toBuffer();
  const fitted = await sanitizeImage(noisy, { maxBytes: 8 * 1024, maxDimension: 4096, intakeBytes: 8 * 1024 * 1024 });
  assert.equal(fitted.transparent, true);
  assert.notEqual(fitted.contentType, 'image/jpeg');
  assert.equal(await imageHasTransparency(fitted.buffer), true);
});

test('accepts PNG/JPEG/WebP by magic bytes and re-encodes without EXIF', async () => {
  const jpg = await sharp(await png()).jpeg().withMetadata({ exif: { IFD0: { Copyright: 'secret' } } }).toBuffer();
  assert.ok((await sharp(jpg).metadata()).exif);
  const out = await sanitizeImage(jpg, LIMITS);
  assert.equal(out.contentType, 'image/jpeg');
  assert.equal((await sharp(out.buffer).metadata()).exif, undefined);
  assert.equal((await sanitizeImage(await png(), LIMITS)).contentType, 'image/png');
  const webp = await sharp(await png()).webp().toBuffer();
  assert.equal(sniffImageType(webp), 'image/webp');
  assert.equal((await sanitizeImage(webp, LIMITS)).width, 20);
});

test('rejects SVG, GIF, HTML, junk after PNG header, oversize dims and bytes', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await assert.rejects(sanitizeImage(svg, LIMITS), /PNG, JPEG, or WebP/);
  const gif = await sharp(await png()).gif().toBuffer();
  await assert.rejects(sanitizeImage(gif, LIMITS), /PNG, JPEG, or WebP/);
  const fake = Buffer.concat([(await png()).subarray(0, 8), Buffer.alloc(64, 1)]);
  await assert.rejects(sanitizeImage(fake, LIMITS), /decoded|re-encoded/);
  const big = await sharp({ create: { width: 50, height: 10, channels: 3, background: '#000' } }).png().toBuffer();
  const fitted = await sanitizeImage(big, { maxBytes: LIMITS.maxBytes, maxDimension: 40 });
  assert.equal(fitted.width, 40);
  assert.ok(fitted.height <= 40);
  assert.throws(() => decodeUploadBody({ imageBase64: Buffer.alloc(2000).toString('base64') }, 1000), /at most/);
  assert.throws(() => decodeUploadBody({}, 1000), /required/);
});

test('compresses a bulky image under maxBytes', async () => {
  const raw = Buffer.alloc(480 * 480 * 3);
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 17) & 255;
  const noisy = await sharp(raw, { raw: { width: 480, height: 480, channels: 3 } }).png().toBuffer();
  const out = await sanitizeImage(noisy, { maxBytes: 20 * 1024, maxDimension: 4096, intakeBytes: 8 * 1024 * 1024 });
  assert.ok(out.buffer.length <= 20 * 1024);
  assert.ok(out.width <= 480 && out.height <= 480);
});

test('large opaque uploads are stored as WebP', async () => {
  const raw = Buffer.alloc(1600 * 1200 * 3);
  for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 11) & 255;
  const jpeg = await sharp(raw, { raw: { width: 1600, height: 1200, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  assert.ok(jpeg.length >= 256 * 1024);
  const out = await sanitizeImage(jpeg, LIMITS);
  assert.equal(out.contentType, 'image/webp');
  assert.equal(sniffImageType(out.buffer), 'image/webp');
  assert.ok(out.buffer.length < jpeg.length);
});

test('decodeUploadBody ignores declared MIME', async () => {
  const b = await png();
  const buf = decodeUploadBody({ imageDataUrl: `data:image/svg+xml;base64,${b.toString('base64')}` }, LIMITS.maxBytes);
  assert.equal(sniffImageType(buf), 'image/png');
});


// Exercise the real handler with an in-memory SQL transaction double. SQL Server
// locking itself is covered by the deployment integration check in the README.
function customArtFixture({ deleted = false, zeroUpdate = false, auditFailure = false } = {}) {
  let row = { HP: 28, RawMD: 'original stat block', Image: Buffer.from('old'), ImageContentType: 'image/png' };
  const events = [];
  let audit;
  class Request {
    constructor(tx) { this.tx = tx; this.params = {}; }
    input(name, type, value) { this.params[name] = arguments.length === 2 ? type : value; return this; }
    async query(statement) {
      if (statement.includes("OBJECT_ID(N'pf2.ArtUpload'")) return {};
      if (statement.startsWith('SELECT 1 AS ok')) return { recordset: [{ ok: 1 }] };
      if (statement.includes('FROM pf2.UserMonster WITH (UPDLOCK, HOLDLOCK)')) {
        assert.ok(this.tx?.active);
        events.push('locked-read');
        // A stat editor committed while the image was being prepared.
        row.HP = 31;
        row.RawMD = 'concurrent stat edit';
        return { recordset: deleted ? [] : [{ Image: row.Image, ContentType: row.ImageContentType }] };
      }
      if (statement.startsWith('UPDATE pf2.UserMonster')) {
        assert.ok(this.tx?.active);
        assert.match(statement, /^UPDATE pf2\.UserMonster SET /);
        assert.match(statement, /OpaqueImage/);
        assert.match(statement, /TransparentImage/);
        assert.match(statement, /WHERE UserMonsterId = @id;/);
        events.push('image-update');
        if (zeroUpdate) return { rowsAffected: [0] };
        this.tx.next = { ...row, Image: this.params.image, ImageContentType: this.params.ct };
        return { rowsAffected: [1] };
      }
      if (statement.includes('INSERT INTO pf2.ArtUpload')) {
        assert.ok(this.tx?.active);
        events.push('audit');
        if (auditFailure) throw new Error('fixture audit failure');
        this.tx.audit = this.params;
        return { rowsAffected: [1] };
      }
      throw new Error('Unexpected SQL: ' + statement);
    }
  }
  class Transaction {
    async begin() { this.active = true; events.push('begin'); }
    async commit() { assert.ok(this.active); row = this.next; audit = this.audit; this.active = false; events.push('commit'); }
    async rollback() { this.active = false; events.push('rollback'); }
  }
  const sql = { Request, Transaction, Int: 'int', MAX: 'max', Bit: 'bit', BigInt: 'bigint',
    Char: () => 'char', NVarChar: () => 'nvarchar', VarBinary: () => 'varbinary' };
  const guard = createArtGuardrails({
    env: {}, sql, getPool: async () => ({ request: () => new Request() }),
    isAdmin: () => true, parseCookies: () => ({}), startTimers: false,
    onImageChanged: () => events.push('invalidate')
  });
  async function upload(body) {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, setHeader() {} };
    await guard.uploadHandler('user-monster')({ params: { userMonsterId: '42' }, body, ip: '', get: () => '' }, response);
    return response;
  }
  return { upload, events, row: () => row, audit: () => audit };
}

test('custom artwork changes only image fields, preserving an intervening stat edit and returning the committed digest', async () => {
  const fixture = customArtFixture();
  const res = await fixture.upload({ imageDataUrl: 'data:image/png;base64,' + (await png()).toString('base64') });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.targetId, 42);
  assert.equal(fixture.row().HP, 31);
  assert.equal(fixture.row().RawMD, 'concurrent stat edit');
  assert.deepEqual(fixture.events, ['begin', 'locked-read', 'image-update', 'audit', 'commit', 'invalidate']);
  const digest = createHash('sha256').update(fixture.row().Image).digest('hex');
  assert.equal(res.body.sha256, digest);
  assert.equal(res.body.byteLength, fixture.row().Image.length);
  assert.equal(fixture.audit().sha, digest);
  assert.equal(fixture.audit().prevImage.toString(), 'old');
});

test('custom artwork rejects stat fields and competing image payloads before database access', async () => {
  const fixture = customArtFixture();
  const data = (await png()).toString('base64');
  for (const body of [{ imageBase64: data, hp: 99 }, { imageBase64: data, imageDataUrl: data }, {}, { imageDataUrl: 123 }]) {
    const res = await fixture.upload(body);
    assert.equal(res.statusCode, 400);
  }
  assert.deepEqual(fixture.events, []);
});

test('custom artwork does not create an orphan audit entry if target disappears or UPDATE affects no row', async () => {
  for (const opts of [{ deleted: true }, { zeroUpdate: true }]) {
    const fixture = customArtFixture(opts);
    const res = await fixture.upload({ imageBase64: (await png()).toString('base64') });
    assert.equal(res.statusCode, 404);
    assert.equal(fixture.events.at(-1), 'rollback');
    assert.ok(!fixture.events.includes('audit'));
    assert.ok(!fixture.events.includes('invalidate'));
    assert.equal(fixture.audit(), undefined);
  }
});

test('custom artwork rolls back image changes if audit insertion fails', async () => {
  const fixture = customArtFixture({ auditFailure: true });
  const res = await fixture.upload({ imageBase64: (await png()).toString('base64') });
  assert.equal(res.statusCode, 500);
  assert.equal(fixture.events.at(-1), 'rollback');
  assert.equal(fixture.row().Image.toString(), 'old');
  assert.equal(fixture.audit(), undefined);
  assert.ok(!fixture.events.includes('invalidate'));
});
