import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {spellModel,featModel,buildAonSpellHtml,buildAonFeatHtml,buildPf2SpellStatCardSvg,buildPf2FeatStatCardSvg} from './buildPf2RulesStatCard.js';
globalThis.File ??= File;
const load=kind=>['a','b','c','d'].flatMap(letter=>JSON.parse(readFileSync(new URL('./fixtures/complex-'+kind+'-'+letter+'.json',import.meta.url),'utf8')));
const spells=load('spells'),feats=load('feats');
const val=(m,label)=>m.rows.find(r=>r.label===label)?.value;
const compact=v=>String(v??'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,'');
const svgText=svg=>[...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m=>m[1].replace(/<[^>]*>/g,'')).join(' ');
const htmlText=html=>html.replace(/<[^>]*>/g,' ');
const text=m=>m.rows.map(r=>r.label+' '+r.value).join(' ');
const spellChecks={
1743:['The spell has a range of touch.','30-foot emanation','increase the Hit Points restored by 8'],
1724:['1d4+1 force damage','maximum of three shards','one additional shard'],
390:['Hardness 5','10 minutes','Hardness increases by 5'],
1876:['roll it twice and use the better result','temporarily immune to sure strike for 10 minutes'],
1976:['counteract check','mundane item of its type for 10 minutes','automatically fail'],
946:['60-foot emanation','auditory or visual effect','better result'],
1046:['6 Hit Points','+2 status bonus to AC','1d6 vitality damage','–2 status penalty to AC'],
2263:['+1 status bonus','increases to +2','increases to +3'],
2260:['quickened condition','only Strike and Stride','up to 6 creatures'],
2353:['slowed 1 for 1 round','slowed 1 for 1 minute','slowed 2 for 1 minute'],
2043:['undetected','hostile action','lasts 1 minute'],
2897:['AC 10, Hardness 30, and 60 Hit Points','disintegrate spell of any rank'],
2784:['1-inch-thick','AC 10, Hardness 14, and 50 Hit Points'],
2593:['8d6 mental damage','frightened 4','fleeing'],
2817:['controlled condition','until your next daily preparations','duration is unlimited'],
2422:['stunned 1','confused for 1 minute','no save to end early'],
1910:['AC = 16 + your level','5 temporary Hit Points','attack modifier is +9','Athletics +20','climb 20 feet','can hold your breath'],
2819:['AC = 18 + your level','10 temporary Hit Points','attack modifier is +22','10d6 damage','Saving Throw: Fortitude'],
2756:['level is 5 or lower','sustained up to 1 minute','Level 15.'],
2126:['2d8 damage','multiple attack penalty','repeat the attack'],
2010:['1 5-foot square','3d6 fire damage','only once per round'],
2461:['cold resistance 5','Hardness 10','40 HP','2d6 fire damage'],
2630:['A living creature within range would die','5d8 Hit Points','effect that leaves no remains'],
2909:['10 minutes','4th rank or lower','7th rank or lower'],
2884:['100 miles','up to 4 targets touched','1,000 miles','same galaxy'],
1764:['3 rounds','AC 5, 2 Hardness, and 5 Hit Points','increases to 20'],
2065:['20-foot burst','concealed','Dismiss the cloud'],
2374:['6d6 void damage','temporary Hit Points equal to half','1 minute']
};
const featChecks={
3893:['manipulate action','disrupt that action','multiple attack penalty'],
291:['two melee weapons','Both Strikes must have the same target','precision damage only once'],
816:['extra die of weapon damage','10th level','18th level'],
1190:['extra die of weapon damage','10th level','18th level'],
1052:['Stride twice','Burrowing, Climbing, Flying, or Swimming'],
2442:['Trained in Athletics','Trip','penalty doesn’t increase'.replace('’',"'")],
2702:['Trained in Athletics','Trip','penalty doesn’t increase'],
7299:['each enemy within your melee reach','do not increase your penalty'],
104:['Trained in Medicine',"healer's tools","doesn't remove the wounded condition",'1 day'],
2818:['Medic Dedication','Reduce the condition value by 2','Increase the condition value by 1'],
220:['prepared spell','spell slots','counteract'],
882:['Trained in Arcana','secret Arcana','+1 circumstance bonus'],
844:['1 minute','10 minutes','3-action activity'],
1124:['highest of your Intelligence, Wisdom, or Charisma modifiers','next daily preparations'],
118:['–3 status penalty','–2','1 minute'],
7344:['Legendary in Intimidation','–4 circumstance penalty','frightened 2'],
7335:['Swift Sneak','even without cover','Avoiding Notice'],
4186:['Master in Acrobatics','doesn’t trigger reactions'],
426:['Speed increases by 5 feet'],
1114:['maximum Hit Points by your level','9 + your dying condition value'],
5646:['critical success effect of a Trip','weapon’s damage die size'.replace('’',"'")],
83:['10 + your proficiency bonus','select this feat multiple times'],
315:['true knowledge','erroneous knowledge'],
711:['two new languages','select this feat multiple times'],
1607:['Expert in Crafting','four common magic items of 2nd level or lower'],
1570:['half the Price','formula book','Alchemical Crafting'],
848:['1 minute','3 actions','1 action'],
7316:['Legendary in Crafting','requirements that add to the item’s cost']
};
const glyph={ 'Single Action':'◆','Two Actions':'◆◆','Three Actions':'◆◆◆','Reaction':'↺','Free Action':'◇','One to Three Actions':'1–3'};
for(const [kind,fixtures,model,htmlBuilder,svgBuilder,checks] of [
 ['spell',spells,spellModel,buildAonSpellHtml,buildPf2SpellStatCardSvg,spellChecks],
 ['feat',feats,featModel,buildAonFeatHtml,buildPf2FeatStatCardSvg,featChecks]
]){
  for(const f of fixtures)test(kind+' '+f.Name+' #'+f.id+' preserves mechanical text in HTML and SVG',async()=>{
    const m=model(f),html=htmlBuilder(f),file=await svgBuilder(f),svg=await file.text(),visible=svgText(svg);
    assert.equal(m.name,f.Name);
    const header=kind==='feat'?'Feat '+f.Level:f.SpellType+' '+f.Rank;
    assert.equal(m.creature,header);
    assert.ok(m.source,'source');
    assert.ok(compact(visible).includes(compact(header.toUpperCase())),'SVG header');
    assert.ok(html.includes('aon-level-badge">'+header),'HTML header');
    assert.match(svg,/^<svg\b/);
    assert.ok(file.statCardHeight>0);
    assert.ok(!m.rows.some(r=>r.value==='-'||/\s-$/.test(r.value)));
    const outputs=[text(m),htmlText(html),visible];
    for(const phrase of checks[f.id])for(const output of outputs)assert.ok(compact(output).includes(compact(phrase)),phrase);
    for(const dice of new Set(f.RawMD.match(/\b\d+d\d+(?:[+-]\d+)?\b/g)||[])){
      for(const output of outputs)assert.ok(compact(output).includes(dice),dice);
    }
    const degrees=[...f.RawMD.matchAll(/^\s*(?:-\s*)?\*\*(Critical Success|Success|Failure|Critical Failure)\*\*/gm)].map(x=>x[1]);
    assert.deepEqual(m.rows.filter(r=>/^(Critical Success|Success|Failure|Critical Failure)$/.test(r.label)).map(r=>r.label),degrees);
    if(kind==='spell'){
      const cast=f.Actions.replace(/^Single Action to Three Actions$/,'One to Three Actions');
      assert.equal(val(m,'Cast'),cast);
      if(glyph[cast])assert.ok(html.includes('<strong>Cast</strong> '+glyph[cast]),'HTML cast indicator');
      else assert.ok(html.includes('<strong>Cast</strong> '+cast),'timed cast');
      if(f.Target)assert.equal(val(m,'Targets'),f.Target);
      if(f.RangeText)assert.equal(val(m,'Range'),f.RangeText);
      const heights=[...f.RawMD.matchAll(/\*\*(Heightened[^*]*)\*\*/g)].map(x=>x[1]);
      assert.deepEqual(m.rows.filter(r=>r.kind==='item-heightened').map(r=>r.label),heights);
    }else{
      const action=f.RawMD.match(/\]\(\/Feats\.aspx\?ID=\d+\)\s*(Single Action|Two Actions|Three Actions|Reaction|Free Action)/)?.[1];
      assert.equal(val(m,'Action'),action);
      if(action)assert.ok(html.includes('class="aon-action">'+glyph[action]),'HTML title action');
      else assert.ok(!html.includes('class="aon-action">'),'passive feat has no icon');
    }
  });
}
test('Harm preserves all three variable casting effects and singular tradition',()=>{
  const m=spellModel(spells.find(f=>f.id===1743));
  assert.equal(val(m,'Traditions'),'Divine');
  assert.deepEqual(m.rows.filter(r=>r.kind==='item-action-tier').map(r=>r.label),['Single Action','Two Actions','Three Actions']);
  assert.match(val(m,'Two Actions'),/^\(concentrate\)/);
});
test('Dragon Form retains 40 individually labelled table rows, never a spell defense',()=>{
  const m=spellModel(spells.find(f=>f.id===2819));
  assert.equal(val(m,'Defense'),undefined);
  assert.equal(m.rows.filter(r=>r.kind==='item-table-row').length,40);
  assert.match(val(m,'Adamantine'),/Tradition: Primal; Speeds: Burrow; Dragon Breath: Cone of bludgeoning; Saving Throw: Reflex/);
  assert.match(val(m,'Wish'),/Saving Throw: Will/);
});
test('Animal Form preserves each of the 13 battle forms',()=>{
  const m=spellModel(spells.find(f=>f.id===1910));
  for(const label of ['Ape','Bear','Bull','Canine','Cat','Deer','Frog','Shark','Snake','Crab','Crocodile','Orca','Seal'])assert.ok(val(m,label),label);
});
test('Lay on Hands separates living and undead effects',()=>{
  const m=spellModel(spells.find(f=>f.id===1046));
  assert.match(val(m,'Willing Living Creature'),/6 Hit Points/);
  assert.match(val(m,'Undead Creature'),/1d6 vitality damage/);
});
test('Counterspell class-specific effects stay separate',()=>{
  const m=featModel(feats.find(f=>f.id===220));
  assert.match(val(m,'[Witch, Wizard]'),/prepared spell/);
  assert.match(val(m,'[Sorcerer]'),/spell slots/);
});
test('passive skill feats do not turn prose numbers into action costs',async()=>{
  for(const id of [844,848,1114,83]){
    const f=feats.find(x=>x.id===id);
    assert.equal(val(featModel(f),'Action'),undefined);
    assert.equal(((await(await buildPf2FeatStatCardSvg(f)).text()).match(/<circle\b/g)||[]).length,0);
  }
});
