import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAonFeatHtml, buildAonSpellHtml, featModel, spellModel } from './buildPf2RulesStatCard.js';

test('feat card uses the creature-card header and the same body rows as items', () => {
  const model = featModel({
    Name: 'Sudden Charge',
    Level: 1,
    FeatType: 'Fighter',
    Traits: 'Fighter, Flourish',
    Prerequisites: 'trained in Athletics',
    RawMD: '**Prerequisites** trained in Athletics\n\nStride twice. If you end your movement within melee reach of an enemy, you can make a melee Strike.'
  });
  assert.equal(model.creature, 'Feat 1');
  assert.equal(model.rows.find((row) => row.label === 'Prerequisites').value, 'trained in Athletics');
  assert.equal(model.rows.filter((row) => row.kind === 'item-prose').length, 1);
});

test('spell card uses rank or cantrip in the same header slot as creature level', () => {
  const spell = spellModel({
    Name: 'Fireball',
    Rank: 3,
    SpellType: 'Spell',
    Traditions: 'arcane, primal',
    Actions: '2',
    RangeText: '500 feet',
    Area: '20-foot burst',
    Defense: 'basic Reflex',
    RawMD: 'A burst of fire deals 6d6 fire damage.\n\n**Heightened (+1)** The damage increases by 2d6.'
  });
  assert.equal(spell.creature, 'Spell 3');
  assert.equal(spell.rows.find((row) => row.label === 'Range').value, '500 feet');
  assert.equal(spell.rows.find((row) => row.label === 'Heightened (+1)').value, 'The damage increases by 2d6.');
  const cantrip = spellModel({ Name: 'Daze', Rank: 0, SpellType: 'Cantrip', Traditions: 'arcane, divine, occult' });
  assert.equal(cantrip.creature, 'Cantrip');
});

test('AMBA feat block follows the Paizo order', () => {
  const html = buildAonFeatHtml({
    Name: 'Cinder Step',
    Level: 1,
    Action: '[one-action]',
    RawMD: [
      '**Prerequisites** trained in Acrobatics',
      '**Frequency** once per round',
      '**Special** You can use this for a reaction Step.',
      '',
      'You Step.'
    ].join('\n')
  });
  const title = html.indexOf('aon-action');
  const prerequisites = html.indexOf('Prerequisites');
  const body = html.indexOf('You Step.');
  const special = html.indexOf('aon-feat-special');
  assert.ok(title < prerequisites && prerequisites < body && body < special);
  assert.doesNotMatch(html, /<strong>Action<\/strong>/);
});

test('AMBA spell block uses the feat and spell article markup', () => {
  const html = buildAonSpellHtml({
    Name: 'Fireball',
    Rank: 3,
    Traditions: 'arcane, primal',
    Traits: 'evocation, fire',
    Actions: '[two-actions] somatic, verbal',
    RawMD: 'A roaring blast of fire.\n\n**Heightened (+1)** The damage increases by 2d6.'
  });
  assert.match(html, /class="aon-spell-block"/);
  assert.match(html, /class="aon-level-badge">Spell 3/);
  assert.match(html, /class="aon-trait">Evocation/);
  assert.match(html, /◆◆ \(somatic, verbal\)/);
  assert.match(html, /aon-spell-traditions">Arcane, Primal/);
  assert.match(html, /aon-spell-heightened-label">Heightened \(\+1\)/);
  assert.doesNotMatch(html, /aon-trait">Arcane/);
});
