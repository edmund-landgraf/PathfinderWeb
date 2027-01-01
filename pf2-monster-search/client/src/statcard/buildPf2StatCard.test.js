import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { creatureCardModel, creatureSupplementalSections, supplementalSectionRows, buildPf2StatCardSvg } from './buildPf2StatCard.js';
import { CREATURE_ART_HEIGHT, CREATURE_ART_WIDTH, CREATURE_STAT_CARD_MIN_WIDTH, CREATURE_STAT_CARD_WIDTH, creatureArtBounds, creatureStatCardWidth } from './statCardLayout.js';

globalThis.File ??= File;

test('creature Card 2 SVG uses the wider default layout width', async () => {
  const file = await buildPf2StatCardSvg({ Name: 'Width', Level: 1, RawMD: '## Width Creature 1\n\n**HP** 8' });
  assert.equal(file.statCardWidth, CREATURE_STAT_CARD_WIDTH);
  assert.match(await file.text(), new RegExp(`width=\\\"${CREATURE_STAT_CARD_WIDTH}\\\"`));
});

test('creature Card 2 SVG reflows to a narrower width when asked', async () => {
  assert.equal(creatureStatCardWidth(500), 500);
  assert.equal(creatureStatCardWidth(200), CREATURE_STAT_CARD_MIN_WIDTH);
  assert.equal(creatureStatCardWidth(900), CREATURE_STAT_CARD_WIDTH);
  const file = await buildPf2StatCardSvg(
    { Name: 'Narrow', Level: 1, RawMD: '## Narrow Creature 1\n\n**HP** 8' },
    undefined,
    { width: 480 }
  );
  assert.equal(file.statCardWidth, 480);
  assert.match(await file.text(), /width="480"/);
});

test('creature Card 2 art bounds shrink with a narrow card', async () => {
  const wide = creatureArtBounds(CREATURE_STAT_CARD_WIDTH);
  assert.deepEqual(wide, { x: 446, y: 18, width: CREATURE_ART_WIDTH, height: CREATURE_ART_HEIGHT });
  const narrow = creatureArtBounds(CREATURE_STAT_CARD_MIN_WIDTH);
  assert.ok(narrow.width < CREATURE_ART_WIDTH);
  assert.ok(narrow.x - 16 - 18 >= 160);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const art = new File([png], 'art.png', { type: 'image/png' });
  const svg = await (await buildPf2StatCardSvg(
    { Name: 'Narrow Art', Level: 1, RawMD: '## Narrow Art Creature 1\n\n**HP** 8' },
    art,
    { width: CREATURE_STAT_CARD_MIN_WIDTH }
  )).text();
  assert.match(svg, new RegExp(`id="stat-card-art-frame"[^>]*width="${narrow.width}" height="${narrow.height}"`));
  assert.doesNotMatch(svg, /id="stat-card-art-frame"[^>]*width="296"/);
});

test('peer creature headings without AoN links become supplemental sections', () => {
  const raw = '# Scout\n\nA note that mentions Creature 2 in prose.\n\n## Scout Creature 8\n\n**Melee** spear +18; **Damage** 1d8 piercing\n\n## Veteran Scout Creature 10\n\n**Melee** longspear +20; **Damage** 1d10+6 piercing';
  const sections = creatureSupplementalSections(raw);
  assert.equal(sections.length, 1);
  assert.match(sections[0].title, /Veteran Scout/);
  assert.match(sections[0].raw, /longspear \+20/);
});

test('creatureCardModel renders later peer creatures as supplemental blocks', () => {
  const model = creatureCardModel({
    Name: 'Scout',
    Level: -1,
    RawMD: '# Scout\n\n## Scout Creature 8\n\n**Melee** spear +18; **Damage** 1d8 piercing\n\n## Veteran Scout Creature 10\n\n**Melee** longspear +20; **Damage** 1d10+6 piercing',
  });
  assert.match(model.rows.find((row) => row.label === 'Melee')?.value, /spear \+18/);
  const supplemental = model.rows.find((row) => row.label === 'Supplemental — Veteran Scout Creature 10');
  assert.ok(supplemental);
  const veteranMelee = model.rows.find((row) => row.label === 'Melee' && /longspear \+20/.test(row.value));
  assert.ok(veteranMelee, 'structured supplemental peer keeps labeled Melee row');
});

test('supplementalSectionRows parses peer creature stat fields', () => {
  const rows = supplementalSectionRows({
    title: 'Swarm Mosquito Witch Creature 14',
    raw: '**HP** 180\n\n**Melee** swarm +26; **Damage** 2d8 poison',
  });
  assert.equal(rows.find((row) => row.label === 'HP')?.value, '180');
  assert.match(rows.find((row) => row.label === 'Melee')?.value, /swarm \+26/);
});

test('supplemental peer creature melee appears in Card 2 SVG output', async () => {
  const svg = await (await buildPf2StatCardSvg({
    Name: 'Scout',
    Level: -1,
    RawMD: '## Scout Creature 8\n\n**Melee** spear +18; **Damage** 1d8 piercing\n\n## Veteran Scout Creature 10\n\n**Melee** longspear +20; **Damage** 1d10+6 piercing',
  })).text();
  const visible = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1].replace(/<[^>]*>/g, '')).join(' ');
  assert.match(visible, /spear \+18/);
  assert.match(visible, /longspear \+20/);
  assert.match(visible, /Supplemental.*Veteran Scout/i);
});