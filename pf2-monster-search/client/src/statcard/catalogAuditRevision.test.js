import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {auditCatalogRecord} from './catalogAudit.js';
import {creatureCardModel,buildPf2StatCardSvg} from './buildPf2StatCard.js';
import {card1Model} from './card1Model.js';
import {equipmentModel} from './buildPf2EquipmentStatCard.js';
import {spellModel,buildAonSpellHtml} from './buildPf2RulesStatCard.js';
globalThis.File??=File;
const fixtureNames=['monsters-incomplete','monsters-a','monsters-b','monsters-c','equipment-a','equipment-b','equipment-c','equipment-d','equipment-e','spells'];
const rows=fixtureNames.flatMap(n=>JSON.parse(readFileSync(new URL('./fixtures/audit-revision-'+n+'.json',import.meta.url),'utf8')));
const get=(type,id)=>rows.find(r=>r.type===type&&r.id===id);
const value=(m,label)=>m.rows.find(r=>r.label===label)?.value;
const incomplete=new Set([7355,7357,7358,7380,7392,7411,7414,7415,7416,7419,7593,8791,8794,4834,4923]);
const missingRaw=new Set([4834,4923,7913]);
for(const r of rows)test('audit revision '+r.type+' '+r.id+' '+r.Name,async()=>{
  const a=await auditCatalogRecord(r.type,r);
  const expected=[];
  if(r.type==='monster'){
    if(missingRaw.has(r.id))expected.push('missing-raw-md');
    if(incomplete.has(r.id))expected.push('incomplete-source');
    if(r.id===8225)expected.push('missing-level');
  }
  assert.deepEqual(a.issues.map(i=>i.code).sort(),expected.sort());
  assert.ok(a.issues.every(i=>i.severity==='review'));
  if(r.type==='item'){
    const m=equipmentModel(r);
    assert.ok(m.source);
    assert.equal(m.sourceField,'RawText');
    assert.ok(m.rows.some(x=>x.kind!=='field'&&x.value));
  }
});
test('every requested equipment ID is covered exactly once',()=>{
  assert.deepEqual(rows.filter(r=>r.type==='item').map(r=>r.id).sort((a,b)=>a-b),Array.from({length:58},(_,i)=>9866+i));
});
test('incomplete records never invent AC, HP or attacks',()=>{
  for(const id of incomplete){
    const m=creatureCardModel(get('monster',id));
    assert.equal(m.sourceStatus,'incomplete');
    assert.match(value(m,'Source status'),/not available/);
    assert.ok(!m.rows.some(r=>['AC','HP','Melee','Ranged'].includes(r.label)));
  }
  assert.match(value(creatureCardModel(get('monster',7355)),'Published description / reference'),/weak Exorcist/);
});
test('unknown-level spider retains attacks and defenses without invented level',async()=>{
  const r=get('monster',8225),m=creatureCardModel(r);
  assert.equal(m.creature,'Creature (level unknown)');
  assert.equal(value(m,'AC'),'17');
  assert.equal(value(m,'HP'),'16');
  assert.ok(m.rows.some(r=>/fangs.*1d6\+2/i.test(r.value)));
  assert.ok(m.rows.some(r=>/1d10 poison/.test(r.value)));
  assert.match(await (await buildPf2StatCardSvg(r)).text(),/CREATURE \(LEVEL UNKNOWN\)/);
});
test('optional variants remain separate and visible on both cards',async()=>{
  const r=get('monster',2577),m=creatureCardModel(r);
  assert.ok(m.rows.some(r=>r.label==='Supplemental — Scorpion Tails'));
  assert.ok(m.rows.filter(r=>r.label==='Melee').every(r=>!r.value.includes('stinger')));
  assert.ok(m.rows.some(r=>/1d8\+8/.test(r.value)));
  assert.deepEqual(card1Model(r).rows.map(({action,body,...row})=>row),m.rows);
  const svg=await (await buildPf2StatCardSvg(r)).text();
  assert.match([...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(x=>x[1].replace(/<[^>]*>/g,'')).join(' '),/Scorpion\s+Tails/i);
});
test('malformed joined dice label retains DC 28 and 1d6 separately',()=>{
  const m=creatureCardModel(get('monster',630)),text=m.rows.map(r=>r.label+' '+r.value).join(' ');
  assert.match(text,/DC 28\s+\*\*1d6 Extra Damage/);
  assert.ok(!text.includes('281d6'));
});
test('flattened family equipment retains tiers and tier-specific effects',()=>{
  const m=equipmentModel(get('item',9878));
  assert.equal(m.source,'Feybound pg. 56');
  assert.deepEqual(m.rows.filter(r=>r.kind==='item-section').map(r=>r.label),['Filling Porridge (Lesser)','Filling Porridge (Moderate)','Filling Porridge (Greater)']);
  assert.ok(['1d10','6d10','10d10'].every(d=>m.rows.some(r=>r.value.includes(d))));
});
test('flattened activations preserve names even when the action glyph was absent from source',()=>{
  const m=equipmentModel(get('item',9869));
  assert.ok(m.rows.some(r=>r.label==='Activate—One, Two!'));
  assert.ok(m.rows.some(r=>r.label==='Activate—Rest Thee by the Tumtum'));
  assert.ok(m.rows.some(r=>r.label==='Destruction'));
});
test('legacy alternative components and unprinted components preserve action costs',()=>{
  const a=get('spell',945),b=get('spell',1607);
  assert.equal(value(spellModel(a),'Cast'),'Reaction (somatic or verbal)');
  assert.equal(value(spellModel(b),'Cast'),'Single Action');
  assert.match(buildAonSpellHtml(a),/↺ \(somatic or verbal\)/);
  assert.match(buildAonSpellHtml(b),/◆/);
});
test('HTML and empty RawMD equipment fallback preserves source and effect',()=>{
  const m=equipmentModel({Name:'Example',Level:2,RawMD:'',RawHtml:'<p><strong>Source</strong> Book pg. 10</p><p><strong>Price</strong> 5 gp</p><hr/><p>Restore 1d6 HP.</p>'});
  assert.equal(m.source,'Book pg. 10');
  assert.equal(value(m,'Price'),'5 gp');
  assert.ok(m.rows.some(r=>r.value.includes('1d6')));
});
