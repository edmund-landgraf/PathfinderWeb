/**
 * Public parity probes: same in-memory creature record through AMBA pf2-lookup vs PF2 Search.
 * These document gaps (missing / poor formatting); they do not assert the pipelines match.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compareCreatureFixture,
  findAmbaPf2LookupPath,
  missingPatterns,
  pf2ModelText,
  writeParityReport,
} from './ambaCompareHarness.js';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const ASHVINE_RAWMD = `# Ashvine Guardian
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

const DRYAD_SPELL_SNIPPET = `## [Dryad](/Monsters.aspx?ID=3112) Creature 3

- Medium
- Fey

**Perception** +10; low-light vision

**Str** +0, **Dex** +4, **Con** +1, **Int** +2, **Wis** +3, **Cha** +4

**AC** 17; **Fort** +6, **Ref** +11, **Will** +10

**HP** 55

**Speed** 25 feet

**Melee** branch +12; **Damage** 1d12+2 bludgeoning

**Primal Innate Spells** DC 20; 4th Charm (×3), wall of fire (7th), 2nd Entangling Flora
`;

const TIERS = [
  {
    id: '01-columns-only',
    name: 'Column-only custom (canon-shaped API, empty RawMD)',
    mustContain: ['Perception', 'AC', 'HP', 'Fort', 'Ref', 'Will', 'Str'],
    record: {
      Name: 'Column Golem',
      Level: 3,
      MonsterId: -99,
      UserMonsterId: 99,
      Rarity: 'Common',
      Size: 'Medium',
      Family: 'Construct',
      SourceBook: 'user generated',
      Perception: 11,
      Senses: 'darkvision',
      Skills: 'Athletics +10, Stealth +8',
      StrMod: 4, DexMod: 1, ConMod: 3, IntMod: -2, WisMod: 0, ChaMod: -1,
      AC: 19, Fortitude: 12, Reflex: 9, Will: 8,
      HP: 45,
      Immunities: 'poison',
      Speed: '25 feet',
      Melee: 'fist +14, Damage 2d8+4 bludgeoning',
      RawMD: null,
    },
  },
  {
    id: '02-rawmd-only',
    name: 'RawMD-only homebrew (sparse SQL columns)',
    mustContain: [
      'Perception.*\\+8',
      'darkvision',
      'Fort.*\\+8',
      'Ref.*\\+10',
      'Immunities',
      'Vinebound Movement',
      'Vine Lash',
      'Collapse',
    ],
    record: {
      Name: 'Ashvine Guardian',
      Level: 2,
      MonsterId: -100,
      UserMonsterId: 100,
      SourceBook: 'user generated',
      RawMD: ASHVINE_RAWMD,
    },
  },
  {
    id: '03-column-markdown-conflict',
    name: 'Conflicting columns vs RawMD (Perception)',
    mustContain: ['Vine Lash', 'ash strike'],
    record: {
      Name: 'Compare Ashvine (fixture)',
      Level: 2,
      MonsterId: -32,
      UserMonsterId: 32,
      Rarity: 'Uncommon',
      Size: 'Medium',
      Family: 'Construct',
      SourceBook: 'user generated',
      Perception: 5,
      Senses: 'low-light vision only in column',
      HP: 30,
      AC: 18,
      RawMD: ASHVINE_RAWMD,
    },
  },
  {
    id: '04-innate-spell-commas',
    name: 'Innate spell line with rank-in-parentheses commas',
    mustContain: ['Primal Innate Spells', 'Charm', 'wall of fire', '7th'],
    record: {
      Name: 'Spell comma probe',
      Level: 3,
      MonsterId: 1188,
      Perception: 10,
      Senses: 'low-light vision',
      AC: 17,
      HP: 55,
      RawMD: DRYAD_SPELL_SNIPPET,
    },
  },
  {
    id: '05-second-creature-in-rawmd',
    name: 'Second creature heading later in RawMD (issue #8 shape)',
    mustContain: ['spear \\+18', 'longspear \\+20', 'Supplemental'],
    record: {
      Name: 'Scout',
      Level: -1,
      MonsterId: -101,
      RawMD: '# Scout\n\nA note that mentions Creature 2 in prose.\n\n## Scout Creature 8\n\n**Melee** spear +18; **Damage** 1d8 piercing\n\n## Veteran Scout Creature 10\n\n**Melee** longspear +20; **Damage** 1d10+6 piercing',
    },
  },
  {
    id: '07-dryad-canonical-columns-plus-rawmd',
    name: 'Full Dryad-shaped record (columns + long AoN RawMD)',
    mustContain: [
      'Primal Innate Spells',
      'Charm',
      'Tree Meld',
      'cold iron',
      'branch \\+12',
    ],
    record: {
      Name: 'Dryad',
      Level: 3,
      MonsterId: 1188,
      Rarity: 'common',
      Size: 'Medium',
      Family: 'Nymph',
      SourceBook: 'Monster Core',
      SourcePage: '244',
      Perception: 10,
      Senses: 'low-light vision',
      Languages: 'Common, Elven, Fey, Muan',
      Skills: 'Acrobatics, Athletics, Crafting, Diplomacy, Nature, Stealth, Survival',
      StrMod: 0, DexMod: 4, ConMod: 1, IntMod: 2, WisMod: 3, ChaMod: 4,
      AC: 17, Fortitude: 6, Reflex: 11, Will: 10,
      HP: 55,
      Weaknesses: 'cold_iron 5, fire 5',
      Speed: '25 feet',
      RawMD: `## [Dryad](/Monsters.aspx?ID=3112) Creature 3

- Medium
- Fey
- Nymph
- Plant
- Wood

**Perception** +10; low-light vision

**Skills** Acrobatics +9, Athletics +5, Nature +13

**Str** +0, **Dex** +4, **Con** +1, **Int** +2, **Wis** +3, **Cha** +4

**AC** 17; **Fort** +6, **Ref** +11, **Will** +10

**HP** 55; **Weaknesses** cold iron 5, fire 5

**Speed** 25 feet

**Melee** branch +12; **Damage** 1d12+2 bludgeoning

**Primal Innate Spells** DC 20; 4th Charm (×3), wall of fire (7th), 2nd Entangling Flora

**Tree Meld** Two Actions The dryad merges with her tree.`,
    },
  },
  {
    id: '06-supplemental-peer-heading',
    name: 'Peer variant heading after base block',
    mustContain: ['Mosquito', 'claw', 'swarm'],
    record: {
      Name: 'Mosquito Witch',
      Level: 14,
      MonsterId: 5001,
      Perception: 25,
      AC: 34,
      HP: 250,
      RawMD: `## [Mosquito Witch](/Monsters.aspx?ID=5001) Creature 14

- Medium
- Humanoid

**Perception** +25; darkvision

**AC** 34; **Fort** +26, **Ref** +28, **Will** +24

**HP** 250

**Melee** claw +28; **Damage** 3d8+12 slashing

## Swarm Mosquito Witch Creature 14

**HP** 180

**Melee** swarm +26; **Damage** 2d8 poison`,
    },
  },
];

test('amba pf2 lookup is optional for PF2 mustContain gates', (t) => {
  const path = findAmbaPf2LookupPath();
  if (!path) {
    t.skip('AMBA_PF2_LOOKUP_PATH unset; PF2 mustContain still runs in the suite below');
    return;
  }
  assert.ok(path);
});

test('amba vs pf2 parity probe suite', async (t) => {
  const results = [];
  const hasAmba = Boolean(findAmbaPf2LookupPath());

  for (const tier of TIERS) {
    await t.test(tier.id, () => {
      if (hasAmba) {
        const result = compareCreatureFixture(tier.record, tier);
        const summary = {
          tier: result.tier,
          name: result.name,
          ambaMissing: result.ambaMissing,
          pf2Missing: result.pf2Missing,
          onlyAmbaLabels: result.labelDelta.onlyAmba,
          onlyPf2Labels: result.labelDelta.onlyPf2,
          formatIssues: result.formatIssues,
          pf2RowCount: result.pf2RowCount,
          pf2SourceStatus: result.pf2SourceStatus,
        };
        results.push(summary);
        assert.ok(result.ambaText.length > 0);
        assert.ok(result.pf2Text.length > 0);
        assert.deepEqual(result.pf2Missing, [], `PF2 Search dropped AMBA-tracked content in ${tier.id}`);
        return;
      }
      const { text } = pf2ModelText(tier.record);
      const missing = missingPatterns(text, tier.mustContain ?? []);
      assert.deepEqual(missing, [], `PF2 Search dropped required content in ${tier.id}`);
    });
  }

  const reportPath = writeParityReport(results, { appRoot });
  assert.ok(reportPath);

  for (const row of results) {
    console.log('\n---', row.tier, row.name, '---');
    console.log('AMBA missing:', row.ambaMissing.length ? row.ambaMissing.join('; ') : '(none)');
    console.log('PF2 missing:', row.pf2Missing.length ? row.pf2Missing.join('; ') : '(none)');
    if (row.onlyPf2Labels.length) console.log('PF2-only labels:', row.onlyPf2Labels.join(', '));
    if (row.onlyAmbaLabels.length) console.log('AMBA-only labels:', row.onlyAmbaLabels.join(', '));
    if (row.formatIssues.length) console.log('Format flags:', row.formatIssues.join(', '));
    console.log('PF2 rows:', row.pf2RowCount, row.pf2SourceStatus ? `source=${row.pf2SourceStatus}` : '');
  }
});