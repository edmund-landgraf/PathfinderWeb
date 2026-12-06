import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { File } from 'node:buffer';
import { equipmentModel, buildPf2EquipmentStatCardSvg } from './buildPf2EquipmentStatCard.js';
import { spellModel, buildAonSpellHtml, buildPf2SpellStatCardSvg } from './buildPf2RulesStatCard.js';
globalThis.File ??= File;
const fixtures=JSON.parse(readFileSync(new URL('./fixtures/equipment-spell-regressions.json',import.meta.url),'utf8'));
const get=id=>fixtures.find(x=>x.id===id);
const val=(m,label)=>m.rows.find(r=>r.label===label)?.value;
const plain=svg=>[...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(x=>x[1].replace(/<[^>]*>/g,'')).join(' ').replace(/\s+/g,' ');
test('Staff of Fire selects the base tier, not Major, and preserves spell ranks',async()=>{
  const f=get(3646),m=equipmentModel(f);
  assert.equal(m.creature,'Item 3');
  assert.equal(val(m,'Price'),'60 gp');
  assert.equal(val(m,'AC'),undefined);
  assert.match(val(m,'Cantrip'),/ignition/);
  assert.match(val(m,'1st'),/breathe fire/);
  assert.ok(!m.rows.some(r=>/1,800 gp|wall of fire/.test(r.value)));
  assert.match(m.source,/GM Core/);
  assert.match(plain(await(await buildPf2EquipmentStatCardSvg(f)).text()),/Cantrip ignition/);
});
test('Sturdy Shield Greater isolates its own price and durability',async()=>{
  const f=get(8344),m=equipmentModel(f);
  assert.equal(m.creature,'Item 13');
  assert.equal(val(m,'Price'),'3,000 gp');
  assert.equal(val(m,'Hardness'),'15');
  assert.equal(val(m,'HP'),'120');
  assert.equal(val(m,'Broken Threshold'),'60');
  assert.equal(val(m,'AC'),undefined);
  const svg=plain(await(await buildPf2EquipmentStatCardSvg(f)).text());
  assert.match(svg,/Hardness 15; HP 120/);
  assert.doesNotMatch(svg,/40,000 gp|Hardness 20|AC -327/);
});
test('Bag of Holding Type I selects 75 gp and 25 Bulk only',()=>{
  const m=equipmentModel(get(7769));
  assert.equal(val(m,'Price'),'75 gp');
  assert.equal(val(m,'Capacity'),'25 Bulk');
  assert.ok(!m.rows.some(r=>/150 Bulk|2,400 gp/.test(r.value)));
});
test('variable action Heal has one cast cost and three separate effect tiers',async()=>{
  const f=get(1744),m=spellModel(f);
  assert.equal(val(m,'Cast'),'One to Three Actions');
  assert.deepEqual(m.rows.filter(r=>r.kind==='item-action-tier').map(r=>r.label),['Single Action','Two Actions','Three Actions']);
  assert.match(val(m,'Targets'),/willing living creature/);
  assert.match(buildAonSpellHtml(f),/<strong>Cast<\/strong> 1–3/);
  assert.match(plain(await(await buildPf2SpellStatCardSvg(f)).text()),/Cast 1-3/);
});
test('Summon Animal preserves all nine ordered heightened effects after the base effect',async()=>{
  const f=get(1866),m=spellModel(f);
  assert.equal(m.rows.filter(r=>r.kind==='item-heightened').length,9);
  assert.equal(val(m,'Duration'),'sustained up to 1 minute');
  assert.ok(m.rows.findIndex(r=>r.kind==='item-prose')<m.rows.findIndex(r=>r.kind==='item-heightened'));
  const html=buildAonSpellHtml(f);
  assert.ok(html.indexOf('You summon')<html.indexOf('Heightened (2nd)'));
  const svg=plain(await(await buildPf2SpellStatCardSvg(f)).text());
  assert.ok(svg.indexOf('You summon')<svg.indexOf('Heightened (2nd)'));
});
test('Fireball uses actual traits, complete area and defense, and a shared casting icon',()=>{
  const f=get(2248),m=spellModel(f);
  assert.deepEqual(m.traits,['Concentrate','Fire','Manipulate']);
  assert.equal(val(m,'Area'),'20-foot burst');
  assert.equal(val(m,'Defense'),'basic Reflex');
  assert.match(buildAonSpellHtml(f),/<strong>Cast<\/strong> ◆◆/);
  assert.match(m.source,/Player Core/);
});
test('Fated Healing retains rarity, targets and source duration',()=>{
  const m=spellModel(get(1712));
  assert.ok(m.traits.includes('Uncommon'));
  assert.equal(val(m,'Targets'),'creatures who are hostile toward each other');
  assert.equal(val(m,'Duration'),'5 rounds');
});
test('structured copper price, hands, weapon fields and negative AC metadata',()=>{
  const m=equipmentModel({Name:'Test',Level:0,PriceCp:12345,Hands:2,WeaponGroup:'Sword',AC:-327});
  assert.equal(val(m,'Price'),'123 gp, 4 sp, 5 cp');
  assert.equal(val(m,'Hands'),'2');
  assert.equal(val(m,'Weapon Group'),'Sword');
  assert.equal(val(m,'AC'),undefined);
});
test('repeated heightened effects survive and stay ordered with degrees',()=>{
  const f={Name:'Test',Rank:2,RawMD:'**Cast** Two Actions\n\n---\nBase effect.\n**Success** First outcome.\n\nSecond effect.\n**Failure** Second outcome.\n\n**Heightened (+1)** A.\n**Heightened (+1)** B.'};
  const m=spellModel(f);
  assert.deepEqual(m.rows.filter(r=>/^Heightened/.test(r.label)).map(r=>r.value),['A.','B.']);
  const html=buildAonSpellHtml(f);
  assert.ok(html.indexOf('First outcome')<html.indexOf('Second effect'));
  assert.ok(html.indexOf('Second effect')<html.indexOf('Second outcome'));
});
test('ordinary numeric text does not become an action icon',async()=>{
  const f={Name:'Test',Rank:1,Actions:'2',RawMD:'You gain a Reaction benefit. The DC is 2 Higher. You spend two actions on later turns.'};
  const svg=await(await buildPf2SpellStatCardSvg(f)).text();
  assert.match(plain(svg),/DC is 2 Higher/);
  assert.match(plain(svg),/spend two actions/);
  assert.equal((svg.match(/<circle\b/g)||[]).length,1);
});
test('focus spell, trigger and legacy components use structured fallbacks',()=>{
  const m=spellModel({Name:'Test',Rank:3,SpellType:'Focus',Actions:'Reaction',Components:'verbal',TriggerText:'An ally falls.',Target:'one ally'});
  assert.equal(m.creature,'Focus 3');
  assert.equal(val(m,'Cast'),'Reaction (verbal)');
  assert.equal(val(m,'Trigger'),'An ally falls.');
  assert.equal(val(m,'Targets'),'one ally');
});
