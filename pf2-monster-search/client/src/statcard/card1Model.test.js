import test from 'node:test';
import assert from 'node:assert/strict';
import { card1Model, card1Row, spellRankLines } from './card1Model.js';
import { creatureCardModel } from './buildPf2StatCard.js';
import { splitCreatureCardMarkdown } from '../markdownExtract.js';

const fixture = {Name:'Guardian',Level:3,AC:20,StrMod:null,DexMod:0,Weaknesses:'{"cold_iron":5}',RawMD:[
  '## Guardian Creature 3','- Medium','- Fey','**AC** 20 (+2 with shield); **Fort** +10 (+1 vs. poison)',
  '**HP** 45','**Speed** 25 feet','**Melee** [one-action] claw +12; **Damage** 1d6+4 slashing',
  '**Watchful** The creature spends two actions to observe.',
  '**Lash** [two-actions] Strike.','**Frequency** once per day','**Effect** Deal damage.',
  '## Description','A guardian watches the grove.'
].join('\n')};

test('Card 1 and Card 2 share the same mechanical rows', () => {
  const one = card1Model(fixture), two = creatureCardModel(fixture);
  assert.deepEqual(one.rows.map(({action,body,...row})=>row),two.rows);
  assert.equal(one.front.length+one.back.length,one.rows.length);
});
test('conditional defenses and damage survive', () => {
  const m=card1Model(fixture);
  assert.match(m.rows.find(r=>r.label==='AC').value,/\+2 with shield/);
  assert.match(m.rows.find(r=>r.label==='Fort').value,/\+1 vs\. poison/);
  assert.match(m.rows.find(r=>r.label==='Melee').body,/1d6\+4 slashing/);
});
test('unknown modifiers are absent and zero is explicitly signed', () => {
  const m=card1Model(fixture);
  assert.ok(!m.rows.some(r=>r.label==='Str'));
  assert.equal(m.rows.find(r=>r.label==='Dex').value,'+0');
});
test('JSON weaknesses and raw traits are readable', () => {
  const m=card1Model(fixture);
  assert.equal(m.rows.find(r=>r.label==='Weaknesses').value,'cold iron 5');
  assert.ok(m.traits.includes('Fey'));
});
test('action badges only come from explicit metadata', () => {
  const m=card1Model(fixture);
  assert.equal(m.rows.find(r=>r.label==='Watchful').action,null);
  assert.equal(m.rows.find(r=>r.label==='Lash').action[1],'Two actions');
  assert.equal(m.rows.find(r=>r.label==='Melee').action[1],'One action');
  assert.equal(card1Row({label:'Corrupt',kind:'passive',value:'�'}).body,'�');
});
test('frequency and effect stay attached to the parent', () => {
  const m=card1Model(fixture);
  assert.match(m.rows.find(r=>r.label==='Lash').body,/Frequency.*Effect/);
  assert.ok(!m.rows.some(r=>r.label==='Frequency'));
});
test('explicit description never leaks into rule rows', () => {
  const m=card1Model(fixture);
  assert.equal(m.description,'A guardian watches the grove.');
  assert.ok(!m.rows.some(r=>r.value.includes('watches the grove')));
});
test('headerless creature retains its first field', () => {
  const m=card1Model({Name:'Scout',Level:1,RawMD:'**Perception** +7\r**HP** 20\r**Melee** ◆ claw +8; **Damage** 1d4 piercing'});
  assert.equal(m.rows[0].label,'Perception');
  assert.equal(m.description,'');
});
test('Demiplane HTML preserves mechanical text and action spans', () => {
  const m=card1Model({Name:'Scout',Level:1,RawMD:'<p><strong>HP</strong> 20</p><p><strong>Melee </strong><span class="one-action-icon"></span> claw +8; <strong>Damage</strong> 1d4 piercing</p>'});
  assert.equal(m.rows.find(r=>r.label==='HP').value,'20');
  assert.equal(m.rows.find(r=>r.label==='Melee').action[1],'One action');
  assert.match(m.rows.find(r=>r.label==='Melee').body,/1d4 piercing/);
});
test('rank lines retain commas and parenthetical ordinals', () => {
  const v='DC 20; 4th charm (at will, 2nd rank), suggestion; 2nd entangle';
  const lines=spellRankLines(v);
  assert.ok(lines.some(l=>l.includes('(at will, 2nd rank), suggestion')));
  assert.ok(lines.some(l=>l.includes('2nd entangle')));
});
test('negative level and heading-based abilities remain readable', () => {
  const m=card1Model({Name:'Scout',Level:-1,RawMD:'## Scout Creature −1\n**HP** 8\n### Quick Step\nThe scout Steps.'});
  assert.equal(m.creature,'Creature -1');
  assert.match(m.rows.find(r=>r.label==='Quick Step').body,/Steps/);
});
test('description splitter retains leading prose', () => {
  assert.equal(splitCreatureCardMarkdown('# Scout\n\nA quiet scout.\n\n---\n**HP** 8').description,'A quiet scout.');
});
