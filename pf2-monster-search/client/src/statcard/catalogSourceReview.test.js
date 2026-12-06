import test from 'node:test';
import assert from 'node:assert/strict';
import {File} from 'node:buffer';
import {readFileSync} from 'node:fs';
import {htmlStatBlockToText,looksLikeHtmlStatBlock} from '../markdownExtract.js';
import {creatureCardModel,buildPf2StatCardSvg} from './buildPf2StatCard.js';
import {card1Model} from './card1Model.js';
import {auditCatalogRecord} from './catalogAudit.js';
globalThis.File??=File;
const shivver={MonsterId:8989,Name:'Shivver',Level:12,AC:30,HP:185,RawMD:
`<title level="1" pfs="">[Shivver](/Monsters.aspx?ID=5121)</title>

<row gap="medium">
<column gap="medium">
<title level="2" right="">Shivver Abilities</title>No two shivvers are the same. To represent these differences, you can replace the shivver's tentacle Strike with one of the following abilities.
<ul><li>**Gibbering** The shivver's extra mouths grant it a jaws Strike, an agile unarmed attack that deals 3d6+12 piercing damage). It can make [Reactive Strikes](/MonsterAbilities.aspx?ID=48) with that Strike.</li><li>**Horned** Twisted horns spiral from the shivver's skull. The horns grant the shivver a horns Strike (an unarmed attack that deals 3d10+12 piercing damage), and they gain the Powerful Charge ability.<br />**Powerful Charge** <actions string="Two Actions" /> The shivver Strides twice and makes a horn Strike. As long as the shivver moved at least 20 feet, the Strike's damage increases to 4d10+12.</li></ul>
**[Recall Knowledge - Aberration](/Rules.aspx?ID=563)**
([Occultism](/Skills.aspx?ID=44)): DC 35
</column>
</row>
<title level="2" right="Creature 12">[Shivver](/Monsters.aspx?ID=5121)</title>
<traits>
<trait label="Rare" />
<trait label="Medium" />
<trait label="Aberration" />
</traits>
**Source** [Pathfinder #225: Vaultlines](/Sources.aspx?ID=381) pg. 230
**Perception** +25; [darkvision](/MonsterAbilities.aspx?ID=59)
**AC** 30
**HP** 185
**Pain-Wracked Rage** <actions string="Reaction" /> **Frequency** once per day; **Trigger** The shivver takes more than 20 damage from a single instance of damage; **Effect** The shivver is off-guard until the start of their next turn.
**Speed** 25 feet, climb 25 feet
**Melee**
<actions string="Single Action" />
tentacle +24 ([Agile](/Traits.aspx?ID=526), [finesse](/Traits.aspx?ID=602), [reach 15 feet](/Traits.aspx?ID=684)),
**Damage** 2d8+16 bludgeoning plus 6 persistent bleed damage and [Grab](/MonsterAbilities.aspx?ID=45)
**[Sneak Attack](/MonsterAbilities.aspx?ID=34)** The shivver deals an additional 2d6 precision damage to off-guard creatures.
<document level="2" id="creature-family-415" />`};
const rows=JSON.parse(readFileSync(new URL('./fixtures/audit-revision-monsters-incomplete.json',import.meta.url),'utf8'));
const named=(id,name,level,desc)=>({MonsterId:id,Name:name,Level:level,RawMD:'## '+name+' Creature '+level+'\n\n- Humanoid\n\n'+desc});
const find=id=>rows.find(r=>r.id===id);
const allText=m=>m.rows.map(r=>r.label+' '+r.value).join(' ');
test('Shivver custom source preserves level, traits, reaction, base strike and separated alternatives',async()=>{
  assert.ok(looksLikeHtmlStatBlock(shivver.RawMD));
  const converted=htmlStatBlockToText(shivver.RawMD);
  assert.match(converted,/## \[Shivver\].*Creature 12/);
  const m=creatureCardModel(shivver);
  assert.equal(m.creature,'Creature 12');
  assert.ok(m.traits.includes('Aberration'));
  assert.equal(m.rows.filter(r=>r.label==='Melee').length,1);
  assert.match(m.rows.find(r=>r.label==='Melee').value,/Single Action tentacle.*2d8\+16/);
  assert.match(m.rows.find(r=>r.label==='Pain-Wracked Rage').value,/^Reaction/);
  const index=m.rows.findIndex(r=>r.label==='Supplemental — Shivver Abilities');
  assert.ok(index>0);
  const alternate=allText({rows:m.rows.slice(index)});
  for(const dice of ['3d6+12','3d10+12','4d10+12'])assert.ok(alternate.includes(dice));
  assert.ok(!alternate.includes('Recall Knowledge'));
  assert.deepEqual(card1Model(shivver).rows.map(({action,body,...r})=>r),m.rows);
  assert.deepEqual(creatureCardModel({...shivver,RawMD:converted}).rows,m.rows);
  assert.deepEqual((await auditCatalogRecord('monster',shivver)).issues,[]);
});
for(const [id,name,level,desc,base] of [
  [7357,'Fenfang',10,'Akashti nindoru impersonating Pan Fenfang','Akashti'],
  [7380,'Father Kindness',5,'Disillusioned male aiuvarin Fence','Fence'],
  [7392,'Warden Irkazer',8,'Relentless female human Gendarme','Gendarme'],
  [7414,'Ozney Cacklemouth',-1,'Goblin Urchin','Urchin'],
  [8791,'Laibuson',6,'Male witchwyrd','Witchwyrd'],
  [8794,'Cranthus',0,'Male human conspiracist','Conspiracist']
])test('published base is separately scoped for '+name,async()=>{
  const r=find(id)||named(id,name,level,desc);
  const m=creatureCardModel(r);
  assert.equal(m.sourceStatus,'incomplete');
  assert.equal(m.sourceReference.baseName,base);
  assert.ok(m.rows.some(r=>r.label==='Supplemental — Published base: '+base));
  assert.ok(m.rows.some(r=>r.label==='Base AC'));
  assert.ok(m.rows.some(r=>r.label==='Base HP'));
  assert.ok(!m.rows.some(r=>r.label==='AC'||r.label==='HP'));
  assert.ok((await auditCatalogRecord('monster',r)).issues.every(i=>i.severity==='review'));
});
test('conflicting elite and weak levels never silently inherit stats',()=>{
  for(const r of [find(7355),find(7358),named(7356,'Yeri',5,'Elite female penanggalan'),named(7367,'Mugirou the Rebel',1,'Elite noppera-bo trickster'),named(7421,'Moccoviz Azri',3,'Elite Noble'),named(7543,'Mocking-Vain',0,'Elite sprigjack')]){
    const m=creatureCardModel(r);
    assert.ok(m.sourceReference.mismatch);
    assert.ok(m.rows.some(r=>r.label==='Level conflict'));
    assert.ok(!m.rows.some(r=>r.label==='Base AC'));
  }
});
test('matching ID alone cannot trigger reference inheritance',()=>{
  const r=named(7357,'Unrelated creature',10,'Akashti nindoru');
  assert.equal(creatureCardModel(r).sourceReference,null);
});
test('variant and elite references remain marked unverified rather than fabricated',()=>{
  for(const r of [named(8783,'Prince’s Guard',2,'Variant Infantry Soldier'),named(7382,'Iron Rose Imp',2,'Elite Imp'),named(7361,'Xin Yue (Reincarnated)',5,'Elite sojiruh reincarnation of Xin Yue'),named(8197,'Spleen',18,'Elite Bittersweet Sister')]){
    const m=creatureCardModel(r);
    assert.ok(m.sourceReference);
    assert.ok(!m.rows.some(r=>r.label==='Base AC'));
    assert.ok(m.rows.some(r=>r.label==='Reference status'));
  }
});
