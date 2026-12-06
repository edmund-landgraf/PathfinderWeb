import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {auditCatalogRecord} from './catalogAudit.js';
import {spellModel,buildAonSpellHtml} from './buildPf2RulesStatCard.js';
import {equipmentModel} from './buildPf2EquipmentStatCard.js';
globalThis.File??=File;
const rows=JSON.parse(readFileSync(new URL('./fixtures/catalog-audit-sample.json',import.meta.url),'utf8'));
const val=(m,label)=>m.rows.find(r=>r.label===label)?.value;
for(const r of rows)test('catalog audit '+r.Name+' #'+r.id,async()=>{
  const result=await auditCatalogRecord(r.type,r);
  assert.deepEqual(result.issues.filter(i=>i.severity==='failure'),[]);
});
test('legacy Cast components do not erase the actual action cost',()=>{
  const r=rows.find(x=>x.id===3042);
  assert.equal(val(spellModel(r),'Cast'),'Three Actions (material, somatic, verbal)');
  assert.match(buildAonSpellHtml(r),/◆◆◆ \(material, somatic, verbal\)/);
});
test('multi-round cast retains cost, distinct tiers and full damage',()=>{
  const r=rows.find(x=>x.id===3301),m=spellModel(r);
  assert.equal(val(m,'Cast'),'Two Actions to 2 rounds');
  assert.ok(val(m,'Two Rounds').includes('2d6 electricity damage'));
  assert.equal(m.rows.filter(x=>x.kind==='item-action-tier').length,2);
  assert.match(buildAonSpellHtml(r),/◆◆ to 2 rounds/);
});
test('linked spell emphasis does not leave literal underscore markers',()=>{
  const m=equipmentModel(rows.find(x=>x.id===5761));
  assert.deepEqual(m.rows.filter(r=>r.label==='Effect').map(r=>r.value),['You cast ignition.','You cast fireball.']);
});
test('audit flags absent rules rather than silently passing',async()=>{
  const result=await auditCatalogRecord('spell',{SpellId:123,Name:'Broken fixture',Rank:1,SpellType:'Spell',RawMD:'---'});
  assert.ok(result.issues.some(i=>i.code==='empty-model'&&i.severity==='failure'));
});
