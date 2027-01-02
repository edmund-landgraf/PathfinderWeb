import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createStoredThumbnail } from '../src/userMonsterImages.js';
import { detectImageContentType } from '../src/monsterImages.js';

test('stored custom creature thumbnails are 96px WebP', async () => {
  const source = await sharp({
    create: { width: 640, height: 480, channels: 3, background: { r: 20, g: 80, b: 140 } }
  }).png().toBuffer();
  const thumb = await createStoredThumbnail(source);
  const meta = await sharp(thumb).metadata();
  assert.equal(detectImageContentType(thumb), 'image/webp');
  assert.ok(meta.width <= 96);
  assert.ok(meta.height <= 96);
  assert.ok(thumb.length < source.length);
});
