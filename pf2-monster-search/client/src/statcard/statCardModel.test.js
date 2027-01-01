import test from 'node:test';
import assert from 'node:assert/strict';
import { apiStatCardModel, mergeColumnIntoMarkdown, rawMdStatCardModel } from './statCardModel.js';

const ashvine = `# Ashvine Guardian
Creature 2

Medium Construct Plant

---
**Perception** +8; darkvision

**Skills** Acrobatics +8, Athletics +7, Stealth +8

**Str** +3, **Dex** +3, **Con** +2, **Int** -2, **Wis** +1, **Cha** -2

___

**AC** 18; **Fort** +8, **Ref** +10, **Will** +6

**HP** 30; **Immunities** mental, poison; **Resistances** physical 3 (except bludgeoning)

___

**Speed** 25 feet

**Melee** ◆ ash strike +10; **Damage** 1d6+3 bludgeoning

**Vinebound Movement** The guardian ignores difficult terrain.

**Vine Lash** ◆◆ The guardian makes an ash strike with a reach of 10 feet.

**Collapse** At 0 HP the guardian collapses into inert ash and brittle vines.
`;

test('level on the heading, on the next line, or missing still keeps attacks', () => {
  const bodies = [
    '## [Goblin](/Monsters.aspx?ID=1) Creature −1\n\n- Small\n\n**Melee** dogslicer +8; **Damage** 1d6 slashing\n\n**Goblin Scuttle** ↺ Trigger A goblin ally ends a move.',
    '# Hazard Marker\nHazard 4\n\n**Melee** slam +12; **Damage** 2d8 bludgeoning\n\n**Collapse** The structure falls.',
    '# No Level\n\n---\n**Speed** 20 feet\n\n**Ranged** rock +6; **Damage** 1d4 bludgeoning',
    '# Scout\n\nA note that mentions Creature 2 in prose.\n\n## Scout Creature 8\n\n**Melee** spear +18; **Damage** 1d8 piercing'
  ];
  const labels = bodies.map((raw) => rawMdStatCardModel(raw, 'Scout').rows.map((row) => row.label));
  assert.deepEqual(labels[0].filter((label) => label === 'Melee' || label === 'Goblin Scuttle'), ['Melee', 'Goblin Scuttle']);
  assert.equal(rawMdStatCardModel(bodies[0], 'Goblin').creature, 'Creature -1');
  assert.equal(rawMdStatCardModel(bodies[1], 'Hazard Marker').creature, 'Hazard 4');
  assert.ok(labels[1].includes('Collapse'));
  assert.ok(labels[2].includes('Ranged'));
  assert.deepEqual(labels[3], ['Melee']);
  assert.equal(rawMdStatCardModel(bodies[3], 'Scout').creature, 'Creature 8');
});

test('plain trait line and a following save bonus stay with the block', () => {
  const model = rawMdStatCardModel('# Ashvine Guardian\nCreature 2\n\nMedium Construct Plant\n\nSource: custom\n\n---\n**Will** +6\n\n+1 status to all saves vs. magic\n\n**HP** 30', 'Ashvine Guardian');
  assert.deepEqual(model.traits, ['Medium', 'Construct', 'Plant']);
  assert.equal(model.rows.find((row) => row.label === 'Will').value, '+6');
  assert.equal(model.rows.find((row) => row.label === 'All Saves').value, '+1 status to all saves vs. magic');
});

test('markdown-only stats and a later ability paragraph are kept', () => {
  const model = apiStatCardModel({
    Name: 'Markdown Only',
    Level: 3,
    RawMD: `# Markdown Only
Creature 3

**Perception** +9; darkvision

**Str** +4, **Dex** +2, **Con** +3, **Int** +0, **Wis** +1, **Cha** -1

**AC** 19; **Fort** +10, **Ref** +8, **Will** +7

**HP** 45; **Immunities** mental

**Speed** 25 feet

**Melee** jaws +12; **Damage** 1d8+4 piercing

**Breath** The first sentence.

The second paragraph still belongs to the ability.`
  });
  const value = (label) => model.rows.find((row) => row.label === label)?.value;
  assert.equal(value('Dex'), '+2');
  assert.equal(value('Fort'), '+10');
  assert.equal(value('Immunities'), 'mental');
  assert.match(value('Melee'), /Damage 1d8\+4/);
  assert.match(value('Breath'), /second paragraph/);
});

test('column senses append when markdown only lists the perception modifier', () => {
  const model = apiStatCardModel({
    Name: 'Sensor',
    Level: 2,
    Perception: 8,
    Senses: 'darkvision',
    RawMD: '## Sensor Creature 2\n\n**Perception** +8\n\n**AC** 16',
  });
  assert.equal(model.rows.find((row) => row.label === 'Perception')?.value, '+8; darkvision');
});

test('markdown perception qualifier is not replaced by a poorer SQL modifier', () => {
  const model = apiStatCardModel({
    Name: 'Ashvine Guardian',
    Level: 2,
    Perception: 5,
    Senses: 'low-light vision only in column',
    RawMD: ashvine,
  });
  assert.equal(model.rows.find((row) => row.label === 'Perception')?.value, '+8; darkvision');
});

test('SQL skill modifiers fill markdown that only lists skill names', () => {
  const model = apiStatCardModel({
    Name: 'Dryad',
    Level: 3,
    Skills: 'Acrobatics +9, Athletics +5, Nature +13',
    RawMD: '## Dryad Creature 3\n\n**Skills** Acrobatics, Athletics, Nature\n\n**HP** 55',
  });
  assert.match(model.rows.find((row) => row.label === 'Skills')?.value, /Acrobatics \+9/);
  assert.match(model.rows.find((row) => row.label === 'Skills')?.value, /Nature \+13/);
});

test('markdown skill modifiers win over SQL names without bonuses', () => {
  const model = apiStatCardModel({
    Name: 'Dryad',
    Level: 3,
    Skills: 'Acrobatics, Athletics, Crafting, Diplomacy, Nature, Stealth, Survival',
    RawMD: '## Dryad Creature 3\n\n**Skills** Acrobatics +9, Athletics +5, Nature +13\n\n**HP** 55',
  });
  assert.equal(model.rows.find((row) => row.label === 'Skills')?.value, 'Acrobatics +9, Athletics +5, Nature +13');
});

test('speed and save qualifiers stay with markdown when SQL is a bare value', () => {
  assert.equal(mergeColumnIntoMarkdown('Speed', '25 feet, fly 40 feet', '25 feet'), '25 feet, fly 40 feet');
  assert.equal(mergeColumnIntoMarkdown('Fort', '+8 (+1 vs. poison)', '+8'), '+8 (+1 vs. poison)');
  assert.equal(mergeColumnIntoMarkdown('Speed', '25 feet', '25 feet, swim 20 feet'), '25 feet, swim 20 feet');
});

test('SQL list extras fill markdown that omitted catalog tokens', () => {
  assert.equal(mergeColumnIntoMarkdown('Languages', 'Common', 'Common, Sylvan, Druidic'), 'Common, Sylvan, Druidic');
  assert.equal(mergeColumnIntoMarkdown('Immunities', 'poison', 'mental, poison'), 'poison, mental');
  assert.equal(mergeColumnIntoMarkdown('Languages', 'Common, Sylvan', 'Common'), 'Common, Sylvan');
  const model = apiStatCardModel({
    Name: 'List Probe',
    Level: 2,
    Languages: 'Common, Sylvan, Druidic',
    Immunities: 'mental, poison',
    RawMD: '## List Probe Creature 2\n\n**Languages** Common\n\n**Immunities** poison\n\n**HP** 12',
  });
  assert.equal(model.rows.find((row) => row.label === 'Languages')?.value, 'Common, Sylvan, Druidic');
  assert.equal(model.rows.find((row) => row.label === 'Immunities')?.value, 'poison, mental');
});

test('split creature heading still includes attacks and abilities', () => {
  const model = apiStatCardModel({ Name: 'Ashvine Guardian', Level: 2, RawMD: ashvine, HP: 30, Speed: '25 feet' });
  const labels = model.rows.map((row) => row.label);
  assert.ok(labels.includes('Melee'));
  assert.ok(labels.includes('Vinebound Movement'));
  assert.ok(labels.includes('Vine Lash'));
  assert.ok(labels.includes('Collapse'));
  assert.match(model.rows.find((row) => row.label === 'Melee').value, /ash strike \+10/);
  assert.match(model.rows.find((row) => row.label === 'Melee').value, /Damage 1d6\+3/);
});
