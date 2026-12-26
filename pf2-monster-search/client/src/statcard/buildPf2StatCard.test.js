import test from 'node:test';
import assert from 'node:assert/strict';
import { creatureCardModel, creatureSupplementalSections } from './buildPf2StatCard.js';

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
  assert.ok(model.rows.some((row) => /longspear \+20/.test(row.value)));
});