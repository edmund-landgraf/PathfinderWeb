import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { apiStatCardModel, rawMdStatCardModel, statCardRowsFromModel, cleanStatText } from './statCardModel.js';
import { tokenizeStatValue, decodeHtmlEntities } from './pf2eActionIcons.js';
import { buildPf2StatCardSvg } from './buildPf2StatCard.js';

globalThis.File ??= File;

// Synthetic fixtures derived from observed failure patterns, not canonical creature records.
const dryad = {
  Name: 'Dryad regression fixture', Level: 3, AC: 17, Fortitude: 6,
  Weaknesses: '{"cold_iron":5,"fire":5}', SourceBook: 'Fixture source',
  RawMD: [
    '## Dryad regression fixture Creature 3', '- Medium', '- Fey',
    '**Perception** +10; low-light vision',
    '**AC** 17 (+2 against ranged attacks); **Fort** +6 (+1 vs. poison); **Ref** +11; **Will** +10',
    '**HP** 55', '**Speed** 25 feet',
    '**Melee** [one-action] branch +12 (finesse, magical); **Damage** 1d12+2 bludgeoning',
    '**Primal Innate Spells** DC 20, attack +12 - Cantrips (2nd) Tangle Vine - 2 nd Entangling Flora (at will), One with Plants (at will) - 4th Charm (×3), Suggestion',
    '**Tree Meld** [two-actions] The creature spends two actions and regains 1 HP.',
    '**Effect** It enters its tree.'
  ].join('\n')
};

test('normalization preserves punctuation and repairs imported tokens', () => {
  assert.equal(cleanStatText('cold_iron 5; *fire* 5 &amp; 2 nd ( at will )'), 'cold iron 5; fire 5 & 2nd (at will)');
  assert.doesNotThrow(() => decodeHtmlEntities('&#999999999; &#0; &#xD800;'));
  assert.equal(decodeHtmlEntities('&amp;times;'), '×');
});

test('raw modifiers, damage and structured fallback survive', () => {
  const rows = statCardRowsFromModel(apiStatCardModel(dryad));
  assert.match(rows.find(r => r.label === 'AC').value, /\+2 against ranged attacks/);
  assert.match(rows.find(r => r.label === 'AC').value, /\+1 vs\. poison/);
  assert.match(rows.find(r => r.label === 'Melee').value, /Damage 1d12\+2 bludgeoning/);
  assert.equal(rows.find(r => r.label === 'Weaknesses').value, 'cold iron 5, fire 5');
});

test('headerless block retains first field and inline ability sublabels', () => {
  const model = rawMdStatCardModel('**Perception** +9\r**Speed** 25 feet\r**Leap** [two-actions] Jump.\r**Effect** Move.', 'Scout');
  assert.equal(model.rows[0].label, 'Perception');
  assert.match(model.rows.find(r => r.label === 'Leap').value, /Effect/);
  assert.ok(!model.rows.some(r => r.label === 'Effect'));
});

test('action metadata is distinguished from prose and ranks', () => {
  assert.deepEqual(tokenizeStatValue('The creature spends two actions and regains 1 HP.', {context:'prose'}), [{text:'The creature spends two actions and regains 1 HP.'}]);
  assert.deepEqual(tokenizeStatValue('2', {context:'heading'}), [{icon:'two'}]);
  assert.deepEqual(tokenizeStatValue('Reaction', {context:'heading'}), [{icon:'reaction'}]);
  assert.deepEqual(tokenizeStatValue('2 HP', {context:'prose'}), [{text:'2 HP'}]);
});

test('creature SVG retains spell ranks, source, qualifiers and literal prose', async () => {
  const file = await buildPf2StatCardSvg(dryad);
  const svg = await file.text();
  const plain = svg.replace(/<[^>]*>/g, '').replace(/\s+/g,' ');
  assert.match(plain, /cold iron 5/);
  assert.match(plain, /2nd/);
  assert.match(plain, /two actions/);
  assert.match(plain, /1 HP/);
  assert.match(plain, /Source: Fixture source/);
  assert.doesNotMatch(plain, /cold_iron|\*\*Effect\*\*/);
  assert.ok(file.statCardHeight > 0);
});

test('long creature titles preserve all words and unique SVG ids', async () => {
  const name = 'Extremely Long Ancient Woodland Guardian With An Unusually Long Name';
  const file = await buildPf2StatCardSvg({Name:name, Level:3, HP:50}, new File(['fixture'], 'art.png', {type:'image/png'}));
  const svg = await file.text();
  const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.match(svg, /GUARDIAN/);
  assert.match(svg, /NAME/);
});
