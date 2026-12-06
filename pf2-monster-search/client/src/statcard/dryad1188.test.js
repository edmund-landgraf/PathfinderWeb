import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { card1Model, spellRankLines } from './card1Model.js';
import { buildPf2StatCardSvg } from './buildPf2StatCard.js';

globalThis.File ??= File;
// Actual PF2 Search record 1188, retrieved through AMBA; stat block only.
const dryad = {
  "MonsterId": 1188,
  "AonId": 3112,
  "AonUrl": "https://2e.aonprd.com/Monsters.aspx?ID=3112",
  "Name": "Dryad",
  "Level": 3,
  "RarityId": 2,
  "Rarity": "common",
  "SizeId": 2,
  "Size": "Medium",
  "AlignmentId": null,
  "Alignment": null,
  "FamilyId": 256,
  "Family": "Nymph",
  "SourceBookId": 2,
  "SourceBook": "Monster Core",
  "SourcePage": 244,
  "IsUnique": false,
  "IsNPC": false,
  "Perception": 10,
  "Senses": " low-light vision ",
  "Languages": "Common, Elven, Fey, Muan",
  "Skills": "Acrobatics, Athletics, Crafting, Diplomacy, Nature, Stealth, Survival",
  "Items": null,
  "Immunities": null,
  "Resistances": "{}",
  "Weaknesses": "cold_iron 5, fire 5",
  "Speed": "25 feet",
  "StrMod": 0,
  "DexMod": 4,
  "ConMod": 1,
  "IntMod": 2,
  "WisMod": 3,
  "ChaMod": 4,
  "AC": 17,
  "Fortitude": 6,
  "Reflex": 11,
  "Will": 10,
  "HP": 55,
  "GameSystem": "PF2",
  "ContentType": "canon",
  "SourceType": "canon",
  "UserMonsterId": null,
  "SourcePurchaseURL": "https://store.paizo.com/pathfinder-monster-core/",
  "RawMD": "## [Dryad](/Monsters.aspx?ID=3112) Creature 3\n\n- Medium\n\n- Fey\n\n- Nymph\n\n- Plant\n\n- Wood\n\n**Source** [Monster Core](/Sources.aspx?ID=221) pg. 244\n\n**Perception** +10; [low-light vision](/MonsterAbilities.aspx?ID=69)\n\n**Languages**\n[Common](/Languages.aspx?ID=1), [Elven](/Languages.aspx?ID=4), [Fey](/Languages.aspx?ID=119), [Muan](/Languages.aspx?ID=108)\n\n**Skills**\n[Acrobatics](/Skills.aspx?ID=1) +9, [Athletics](/Skills.aspx?ID=3) +5, [Crafting](/Skills.aspx?ID=4) +7, [Diplomacy](/Skills.aspx?ID=6) +9, [Nature](/Skills.aspx?ID=10) +13, [Stealth](/Skills.aspx?ID=15) +9, [Survival](/Skills.aspx?ID=16) +12\n\n**Str** +0\n\n**Dex** +4\n\n**Con** +1\n\n**Int** +2\n\n**Wis** +3\n\n**Cha** +4\n\n**Nature Empathy** The dryad can ask questions of, receive answers from, and use the [Diplomacy](/Skills.aspx?ID=39) skill with [animals](/Traits.aspx?ID=531) and [plants](/Traits.aspx?ID=668).\n\n---\n\n**AC** 17 \n\n**Fort** +6 \n\n**Ref** +11 \n\n**Will** +10 \n\n**HP** 55\n\n**Weaknesses**\n[cold iron](/Equipment.aspx?ID=375) 5, [fire](/Traits.aspx?ID=604) 5\n\n**Tree Dependent** A dryad is bonded to a single great tree. If she is more than 300 feet away from it for 24 hours or more, she gains the [weak](/Rules.aspx?ID=791) adjustments until she returns. She can perform a 24-hour ritual to bond herself to a new tree.\n\n---\n\n**Speed** 25 feet\n\n**Melee**\nSingle Action\nbranch +12 ([Finesse](/Traits.aspx?ID=602), [Magical](/Traits.aspx?ID=644)),\n**Damage** 1d12+2 bludgeoning\n\n**Primal Innate Spells** DC 20, attack +12\n- **Cantrips (2nd)**\n[Tangle Vine](/Spells.aspx?ID=1713)\n- **2nd**\n[Entangling Flora](/Spells.aspx?ID=1515) (at will), [One with Plants](/Spells.aspx?ID=1618) (at will)\n- **4th**\n[Charm](/Spells.aspx?ID=1463) (×3), [Suggestion](/Spells.aspx?ID=1693)\n- **5th**\n[Nature's Pathway](/Spells.aspx?ID=1613) (×2)\n\n**Tree Meld** Two Actions  A [_one with plants_](/Spells.aspx?ID=1618) spell cast by a dryad has an unlimited duration. In addition, if the dryad merges with her bonded tree, she can choose to instead enter an extradimensional living space within the tree, and can bring up to two adjacent, willing creatures with her; the spell gains the [extradimensional](/Traits.aspx?ID=596) trait. The dryad can still be expelled from this space."
};

test('Dryad #1188 source mechanics are preserved in the shared card model', () => {
  const m = card1Model(dryad);
  assert.deepEqual(m.traits, ['Medium','Fey','Nymph','Plant','Wood']);
  const row = label => m.rows.find(r => r.label === label);
  assert.equal(row('Weaknesses').value, 'cold iron 5, fire 5');
  assert.equal(row('AC').value, '17');
  assert.equal(row('Fort').value, '+6');
  assert.equal(row('Ref').value, '+11');
  assert.equal(row('Will').value, '+10');
  assert.equal(row('HP').value, '55');
  assert.equal(row('Melee').action[1], 'One action');
  assert.match(row('Melee').body, /branch \+12.*1d12\+2 bludgeoning/);
  assert.equal(row('Tree Meld').action[1], 'Two actions');
  assert.equal(m.source, 'Monster Core pg. 244');
});
test('Dryad spell ranks have no stray Markdown bullet separators', () => {
  const row = card1Model(dryad).rows.find(r => r.label === 'Primal Innate Spells');
  assert.deepEqual(spellRankLines(row.body), [
    'DC 20, attack +12',
    'Cantrips (2nd) Tangle Vine',
    '2nd Entangling Flora (at will), One with Plants (at will)',
    '4th Charm (×3), Suggestion',
    "5th Nature's Pathway (×2)"
  ]);
});
test('Dryad SVG retains complete spell groups and never orphans signed skill modifiers', async () => {
  const svg = await (await buildPf2StatCardSvg(dryad)).text();
  const lines = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m => m[1].replace(/<[^>]*>/g,'').trim());
  assert.ok(lines.some(l => l.includes('Nature +13')));
  assert.ok(!lines.some(l => /^\+13\b/.test(l)));
  assert.ok(lines.some(l => l.includes('Cantrips (2nd) Tangle Vine')));
  assert.ok(lines.some(l => l.includes('4th Charm (×3), Suggestion')));
  assert.ok(lines.some(l => l.includes("5th Nature's Pathway (×2)")));
  assert.ok(!lines.some(l => /(?:^|\s)-$/.test(l)));
});
test('rank presentation preserves non-separator hyphens and rank references', () => {
  assert.deepEqual(spellRankLines('DC 20; 4th spell (2nd rank), other spell; 2nd spell'), ['DC 20','4th spell (2nd rank), other spell','2nd spell']);
  assert.deepEqual(spellRankLines('DC 20; 4th spell cast at 2nd rank'), ['DC 20','4th spell cast at 2nd rank']);
});
