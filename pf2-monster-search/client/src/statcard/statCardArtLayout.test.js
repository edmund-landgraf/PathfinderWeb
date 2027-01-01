import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyLineRight, wrapRightsFromAlpha } from './statCardArtLayout.js';

function rgba(width, height, alphaAt) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 40;
      data[i + 1] = 80;
      data[i + 2] = 40;
      data[i + 3] = alphaAt(x, y);
    }
  }
  return data;
}

test('opaque rectangle is not treated as a wrap silhouette', () => {
  const data = rgba(10, 8, () => 255);
  const scanned = wrapRightsFromAlpha(data, 10, 8, 400, 700);
  assert.equal(scanned.hasTransparent, false);
  assert.equal(scanned.hasOpaque, true);
});

test('cutout art yields per-row wrap rights left of opaque pixels', () => {
  const data = rgba(10, 8, (x) => (x >= 6 ? 255 : 0));
  const scanned = wrapRightsFromAlpha(data, 10, 8, 400, 700);
  assert.equal(scanned.hasTransparent, true);
  assert.equal(scanned.hasOpaque, true);
  assert.equal(scanned.lineRightByY[0], 400 + 6 - 8);
  const artBounds = { x: 400, y: 18, width: 22, height: 20 };
  const wrap = { transparent: true, lineRightByY: scanned.lineRightByY, innerY0: 24 };
  const right = bodyLineRight(30, artBounds, 384, 700, wrap);
  assert.ok(right < 700);
  assert.equal(bodyLineRight(400, artBounds, 384, 700, wrap), 700);
});

test('opaque framed art keeps the rectangle right margin', () => {
  const artBounds = { x: 446, y: 18, width: 296, height: 202 };
  assert.equal(bodyLineRight(40, artBounds, 430, 742, { transparent: false }), 430);
  assert.equal(bodyLineRight(400, artBounds, 430, 742, { transparent: false }), 742);
});
