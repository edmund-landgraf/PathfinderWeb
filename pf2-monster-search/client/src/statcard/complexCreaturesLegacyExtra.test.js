import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {card1Model} from './card1Model.js';
import {buildPf2StatCardSvg} from './buildPf2StatCard.js';
import {auditCatalogRecord} from './catalogAudit.js';
globalThis.File ??= File;
const fixtures=JSON.parse(readFileSync(new URL('./fixtures/complex-creatures-legacy-extra.json',import.meta.url),'utf8'));
const get=id=>fixtures.find(f=>f.id===id);
const svgText=svg=>[...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m=>m[1].replace(/<[^>]*>/g,'')).join(' ').replace(/\s+/g,' ').replace(/&amp;/g,'&').trim();
for(const fixture of fixtures)test('Additional creature regression: '+fixture.Name+' #'+fixture.id,async()=>{
  const result=await auditCatalogRecord('monster',fixture);
  assert.deepEqual(result.issues,[]);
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
