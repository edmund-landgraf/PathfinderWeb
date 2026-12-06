import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { File } from 'node:buffer';
import { card1Model, spellRankLines } from './card1Model.js';
import { buildPf2StatCardSvg, creatureCardModel } from './buildPf2StatCard.js';
import { cleanStatText } from './statCardModel.js';
import { ruleBodyLines } from './ruleSublabels.js';

globalThis.File ??= File;
const fixtures = ['a','b','c','d'].flatMap(letter => JSON.parse(readFileSync(new URL('./fixtures/complex-creatures-' + letter + '.json', import.meta.url),'utf8')));
const get = id => fixtures.find(f => f.id === id);
const svgText = svg => [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m => m[1].replace(/<[^>]*>/g,'')).join(' ').replace(/\s+/g,' ').replace(/&amp;/g,'&').trim();
const coreText = fixture => {
  const lines = fixture.RawMD.split('\n');
  if (/^#{1,3}\s+\[/.test(lines[0])) {
    const depth = lines[0].match(/^#+/)[0].length;
    const end = lines.findIndex((l,i)=>i>0 && /^#{1,6}\s+/.test(l) && l.match(/^#+/)[0].length <= depth);
    if (end >= 0) return lines.slice(0,end).join('\n');
  }
  return fixture.RawMD;
};
const count = (text, token) => text.split(token).length-1;
const dice = text => [...new Set(text.match(/\b\d+d\d+(?:[+-]\d+)?\b/g) || [])];
for (const fixture of fixtures) {
  test(fixture.Name + ' #' + fixture.id + ': preserves source mechanics in Card 1 and Card 2 SVG', async () => {
    const raw = coreText(fixture);
    const one = card1Model(fixture), two = creatureCardModel(fixture);
    assert.equal(one.name, fixture.Name);
    assert.equal(one.creature, 'Creature ' + fixture.Level);
    assert.deepEqual(one.rows.map(({action,body,...row})=>row),two.rows);
    assert.equal(one.front.length+one.back.length,one.rows.length);
    const expectedAttacks = [...raw.matchAll(/^\s*\*\*(Melee|Ranged)\*\*/gm)].map(m=>m[1]);
    const attacks = one.rows.filter(r=>r.label==='Melee'||r.label==='Ranged');
    assert.deepEqual(attacks.map(r=>r.label),expectedAttacks);
    for (const row of attacks) {
      assert.ok(row.action, row.label + ' missing action');
      assert.match(row.body,/Damage/i);
    }
    const sourceStats = [...raw.matchAll(/^\s*\*\*(AC|HP|Fort|Ref|Will|Str|Dex|Con|Int|Wis|Cha|Perception)\*\*\s*([+−-]?\d+)/gm)];
    for (const [,label,value] of sourceStats) {
      assert.ok(one.rows.some(r=>r.label===label&&r.value.startsWith(value)), 'missing '+label+' '+value);
    }
    const cardText = one.rows.map(r=>r.label+' '+r.value).join(' ');
    const file = await buildPf2StatCardSvg(fixture);
    const svg = await file.text(), plain = svgText(svg);
    assert.match(svg,/^<svg\b/);
    assert.ok(file.statCardHeight > 0);
    assert.equal((svg.match(/id="stat-card-title"/g)||[]).length,1);
    assert.ok(plain.includes('CREATURE '+fixture.Level));
    for (const token of dice(raw)) {
      assert.ok(count(cardText,token)>=count(raw,token),'Card 1 lost dice '+token);
      assert.ok(count(plain,token)>=count(raw,token),'Card 2 lost dice '+token);
    }
    for (const row of one.rows.filter(r=>/\b(?:Spells|Rituals)$/i.test(r.label))) {
      assert.ok(spellRankLines(row.body).every(line=>!/(?:^|\s)-$/.test(line)), 'rank has trailing separator');
    }
  });
}
test('Hydra retains separate body and head HP in both cards', async () => {
  const f=get(2071);
  assert.equal(card1Model(f).rows.filter(r=>r.label==='HP').length,2);
  const text=svgText(await (await buildPf2StatCardSvg(f)).text());
  assert.match(text,/HP \(head\) 15/);
});
test('Protean Tumult variable cost is not truncated and referenced Troop Defenses survives', async () => {
  const f=get(3160), m=card1Model(f);
  const r=m.rows.find(r=>r.label==='Claws, Jaws, and Tails');
  assert.equal(r.action[1],'One to three actions');
  assert.ok(m.rows.some(r=>r.label==='Troop Defenses'));
  assert.match(svgText(await (await buildPf2StatCardSvg(f)).text()),/Troop Defenses/);
});
test('reaction trigger and effect are subordinate paragraphs', () => {
  const r=card1Model(get(28)).rows.find(r=>r.label==='Resilient Form');
  assert.match(r.body,/\*\*Trigger\*\*/);
  assert.match(r.body,/\*\*Effect\*\*/);
  assert.equal(ruleBodyLines(r.body).length,2);
});
test('poison stages and saving throw stay under the poison ability', () => {
  const m=card1Model(get(2610));
  const poison=m.rows.find(r=>r.label==='Serpent Venom');
  for(const label of ['Saving Throw','Maximum Duration','Stage 1','Stage 2']) {
    assert.ok(poison.body.includes('**'+label+'**'),label);
    assert.ok(!m.rows.some(r=>r.label===label));
  }
});
test('Mosquito Witch base stats exclude optional variants, with supplemental text retained', () => {
  const m=card1Model(get(2730));
  assert.equal(m.rows.filter(r=>r.label==='Perception').length,1);
  assert.ok(!m.rows.some(r=>r.label==='The Swamp Seer'));
  assert.match(m.description,/The Swamp Seer/);
});
test('Alchemical Golem numbered effects stay together', () => {
  const m=card1Model(get(150)), row=m.rows.find(r=>r.label==='Alchemical Chambers');
  for(let i=1;i<=6;i++) assert.ok(row.body.includes('**'+i+'**'));
  assert.ok(!m.rows.some(r=>/^\d+$/.test(r.label)));
});
test('Frumious Jabberwock plain inline ability scores and defenses split correctly', () => {
  const m=card1Model(get(9035));
  for(const [label,value] of Object.entries({Str:'+11',Dex:'+7',Con:'+10',Int:'+4',Wis:'+9',Cha:'+8',Immunities:'paralyzed, sleep',Weaknesses:'vorpal fear, vorpal weapons 20',Resistances:'fire 20'})){
    assert.equal(m.rows.find(r=>r.label===label)?.value,value);
  }
});
test('Divine Rituals is recognized as a rank-based field and Pit Fiend table retained', () => {
  assert.equal(card1Model(get(448)).rows.find(r=>r.label==='Divine Rituals').kind,'field');
  const m=card1Model(get(3098));
  assert.match(m.rows.find(r=>r.label==='Devil Shaping (reference)').value,/1,024/);
});

test('Animated Armor hardness belongs to defenses and conditional AC survives', async () => {
  const f=get(273), m=card1Model(f);
  assert.equal(m.rows.find(r=>r.label==='AC').value,'17 (13 when broken)');
  assert.equal(m.front.find(r=>r.label==='Hardness').value,'9');
  assert.equal(m.front.find(r=>r.label==='Hardness').kind,'field');
  assert.match(svgText(await (await buildPf2StatCardSvg(f)).text()),/HP 20; Hardness 9/);
});
test('Redcap Brigade variable action tiers stay under one activity', async () => {
  const f=get(3279), row=card1Model(f).rows.find(r=>r.label==='Bloody Reaping');
  assert.equal(row.action[1],'One to three actions');
  for(const [label,damage] of [['Single Action','1d10+2'],['Two Actions','2d10+9'],['Three Actions','3d10+10']]){
    assert.ok(row.body.includes('**'+label+'** '+damage));
  }
  const text=svgText(await (await buildPf2StatCardSvg(f)).text());
  for(const damage of ['1d10+2','2d10+9','3d10+10'])assert.ok(text.includes(damage));
});
test('Feybound Wild Hunt creatures retain individual inline saves and negative modifiers',()=>{
  for(const [id,expected] of [[9023,{AC:'39',Fort:'+26',Ref:'+32',Will:'+28'}],[9024,{AC:'37',Fort:'+27',Ref:'+23',Will:'+29',Int:'-1'}]]){
    const m=card1Model(get(id));
    for(const [label,value] of Object.entries(expected))assert.equal(m.rows.find(r=>r.label===label)?.value,value);
  }
});
test('reference-only Ghost Mage Site Bound remains on both cards',async()=>{
  const f=get(1548);
  assert.ok(card1Model(f).rows.some(r=>r.label==='Site Bound'));
  assert.match(svgText(await (await buildPf2StatCardSvg(f)).text()),/Site Bound/);
});
test('Purple Worm venom preserves all three stages and nonnumeric strike damage',()=>{
  const m=card1Model(get(3178)), row=m.rows.find(r=>r.label==='Purple Worm Venom');
  for(const label of ['Saving Throw','Maximum Duration','Stage 1','Stage 2','Stage 3'])assert.ok(row.body.includes('**'+label+'**'));
  assert.match(m.rows.find(r=>r.label==='Ranged').body,/Damage varies/);
});
