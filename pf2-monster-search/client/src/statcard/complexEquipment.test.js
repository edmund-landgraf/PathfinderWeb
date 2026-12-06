import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {equipmentModel,buildPf2EquipmentStatCardSvg} from './buildPf2EquipmentStatCard.js';
globalThis.File ??= File;
const fixtures=['a','b','c','d'].flatMap(letter=>JSON.parse(readFileSync(new URL('./fixtures/complex-equipment-'+letter+'.json',import.meta.url),'utf8')));
const val=(m,label)=>m.rows.find(r=>r.label===label)?.value;
const text=m=>m.rows.map(r=>r.label+' '+r.value).join(' ');
const svgText=svg=>[...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m=>m[1].replace(/<[^>]*>/g,'')).join(' ').replace(/\s+/g,' ').replace(/&amp;/g,'&').trim();
const expectations={
  69:{header:'Armor 2',fields:{'AC Bonus':'+6','Dex Cap':'+0','Check Penalty':'-3','Speed Penalty':'-10 ft.','Strength':'+4','Armor Category':'Heavy','Armor Group':'Plate'},traits:['Bulwark']},
  893:{fields:{'Base Item':'Full Plate','Activate':'Single Action (manipulate)','Requirements':'A bottled lightning is installed in the shield'},contains:['10 minutes','+3 or higher'],icons:1},
  5184:{header:'Weapon 0',fields:{'Weapon Category':'Martial','Weapon Type':'Ranged','Weapon Group':'Bow','Damage':'1d8 P','Hands':'1+','Range':'100 ft.','Reload':'0','Ammunition':'Arrows'},traits:['Deadly D10','Volley 30 Ft.'],icons:0},
  4913:{header:'Weapon 0',fields:{'Damage':'1d8 S','Weapon Type':'Melee','Weapon Group':'Sword','Hands':'1'},traits:['Two-Hand 1d12'],icons:0},
  5447:{header:'Weapon 1',fields:{'Weapon Category':'Advanced','Weapon Group':'Bow','Weapon Type':'Ranged','Damage':'1d8 P','Hands':'2','Range':'120 ft.','Reload':'0','Ammunition':'Repeating Crossbow Magazine'},contains:['five bolts'],icons:0},
  7460:{fields:{'Ammunition':'any','Activate':'Single Action (manipulate)'},contains:['Selected variant — Explosive Ammunition (Greater)','10d6','save DC is 30'],icons:1},
  8314:{fields:{'Hardness':'5','HP':'20','Broken Threshold':'10','Base Material':'Duskwood','Craft Requirements':'duskwood worth at least 70 gp'},absent:['11,200 gp','at least 4,000 gp']},
  4882:{header:'Shield 0',fields:{'AC Bonus':'2 (+4)','Hardness':'5','HP':'20','Broken Threshold':'10','Speed Penalty':'-5 ft.'},contains:['Take Cover action'],absent:['(+42)'],icons:0},
  3394:{fields:{'Hardness':'6','HP':'24','Broken Threshold':'12','Base Item':'Steel Shield','Activate—Fire Spine':'Single Action (manipulate)'},contains:['120 feet'],icons:1},
  8669:{fields:{'Cantrip':'stabilize','1st':'heal','2nd':'clear mind, heal, sound body','3rd':'cleanse affliction, heal','Activate':'Cast a Spell'},contains:['The item bonus granted to heal spells is +2.','Earlier staff ranks'],absent:['9,200 gp','item bonus granted to heal spells is +1.']},
  8960:{fields:{'Activate':'Cast a Spell'},contains:['This activation takes Two Actions if the spell normally takes Single Action to cast','or Three Actions if the spell normally takes Two Actions','casting time of Single Action or Two Actions'],absent:['4,500 gp']},
  6467:{fields:{'Activate':'Single Action Strike'},contains:['+2 item bonus to attack rolls','3d6 electricity damage','3 electricity splash damage'],absent:['4d6 electricity damage'],icons:1},
  6330:{fields:{'Activate':'Single Action (manipulate)'},contains:['3d6+6 Hit Points','bonus is +1'],absent:['7d6+18'],icons:1},
  6258:{fields:{'Activate':'Single Action Strike'},contains:['–15-foot penalty','Escape DC is 19'],absent:['Escape DC is 37'],icons:1},
  939:{fields:{'Activate':'Two Actions (manipulate)','Saving Throw':'DC 26 Fortitude','Maximum Duration':'6 rounds','Stage 1':'3d6 poison damage (1 round)','Stage 2':'3d8 poison damage (1 round)','Stage 3':'3d10 poison damage (1 round)'},icons:1},
  1035:{fields:{'Activate':'Two Actions Interact','Saving Throw':'DC 32 Fortitude','Maximum Duration':'6 rounds','Stage 1':'5d6 poison damage and enfeebled 2 (1 round)','Stage 2':'6d6 poison damage and enfeebled 2 (1 round)','Stage 3':'8d6 poison and enfeebled 2 (1 round)'},icons:1},
  900:{fields:{'Activate':'1 minute (Interact)'},contains:['DC 50 Athletics check'],icons:0},
  1844:{fields:{'Activate':'Reaction Interact','Trigger':'You begin to fall'},contains:['2nd-level invisibility'],reaction:true},
  9743:{contains:['Selected variant — Boots of Bounding (Greater)','bonus to Speed is +10 feet','High Jump and Long Jump is +3'],absent:['+5- foot']},
  9736:{fields:{'Activate':'One to Three Actions (Interact)','Frequency':'once per minute','Critical Success':'The target is unaffected.'},contains:['Selected variant — Ring of the Ram (Greater)','3d6 force damage per action','save DC is 32','30-foot cone'],icons:1}
};
for(const item of fixtures){
  test(item.Name+' #'+item.id+' preserves equipment mechanics in model and SVG',async()=>{
    const m=equipmentModel(item),e=expectations[item.id],p=text(m);
    assert.equal(m.name,item.Name);
    assert.equal(m.creature,e.header||'Item '+item.Level);
    assert.equal(val(m,'Price'),item.PriceText);
    if(item.BulkText!=null)assert.equal(val(m,'Bulk'),item.BulkText);
    assert.ok(m.source,'source attribution');
    assert.ok(!m.rows.some(r=>r.label==='AC'&&/^-\d+$/.test(r.value)));
    assert.ok(!m.rows.some(r=>r.label==='AC Bonus'&&/^-\d+$/.test(r.value)));
    assert.ok(!m.rows.some(r=>r.value==='-'||/\s-$/.test(r.value)));
    assert.ok(!m.rows.some(r=>!r.label&&/^(Weapon|Armor|Shield|Item) \d+\+?$/.test(r.value)));
    for(const [label,value] of Object.entries(e.fields||{}))assert.equal(val(m,label),value,label);
    if(e.traits)assert.deepEqual(m.traits,e.traits);
    for(const phrase of e.contains||[])assert.ok(p.includes(phrase),phrase);
    for(const phrase of e.absent||[])assert.ok(!p.includes(phrase),phrase);
    const file=await buildPf2EquipmentStatCardSvg(item),svg=await file.text(),visible=svgText(svg);
    assert.match(svg,/^<svg\b/);
    assert.ok(file.statCardHeight>0);
    assert.ok(visible.includes(m.creature.toUpperCase()),'rank header');
    assert.ok(visible.includes('Price '+item.PriceText),'price');
    for(const [label,value] of Object.entries(e.fields||{})){
      if(!/^Activate/.test(label))assert.ok(visible.includes(label+' '+value)||visible.includes(value),label+' SVG');
    }
    if(e.icons!=null)assert.equal((svg.match(/<circle\b/g)||[]).length,e.icons,'action icon count');
    if(e.reaction)assert.match(svg,/<g transform="translate\([^"]+\) scale\([^"]+\)"><path d="M 4\.2 12\.4/);
  });
}
test('variant source rules are labelled separately, never unmarked conflicting values',()=>{
  for(const id of [7460,6467,6330,6258,9743,9736]){
    const item=fixtures.find(x=>x.id===id),m=equipmentModel(item);
    assert.ok(m.rows.some(r=>r.label==='Shared / base rules'&&r.kind==='item-section'));
    assert.ok(m.rows.some(r=>r.label==='Selected variant — '+item.Name&&r.kind==='item-section'));
  }
});
