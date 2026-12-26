import test from 'node:test';
import assert from 'node:assert/strict';
import { monsterStatCardArtUrl } from './statCardArtUrl.js';

test('monsterStatCardArtUrl prefers transparent slot for Card 2', () => {
  assert.equal(
    monsterStatCardArtUrl({
      ImageUrl: '/api/monsters/42/image/thumb',
      ImageUrlTransparent: '/api/monsters/42/image?slot=transparent',
    }),
    '/api/monsters/42/image?slot=transparent'
  );
});

test('monsterStatCardArtUrl upgrades thumb to full when no transparent slot', () => {
  assert.equal(
    monsterStatCardArtUrl({ ImageUrl: '/api/user-monsters/5/image/thumb', ContentType: 'user generated' }),
    '/api/user-monsters/5/image'
  );
});