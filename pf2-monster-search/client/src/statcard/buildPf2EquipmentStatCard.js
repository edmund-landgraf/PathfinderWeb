import { cleanStatText, statCardRowsFromModel } from './statCardModel.js';
import { renderStatCardSvgFile } from './statCardImage.js';
import { field, traitList, sourceText, splitItemSections, parseCardMarkup, addRow, equipmentSource } from './rulesMarkup.js';

const ITEM_FIELDS=['Item','Traits','Price','Bulk','Usage','Hands','Damage','AC','Hardness','HP','BT','Broken Threshold','Capacity','Base Item','Base Shield','Base Weapon','Base Armor','Weapon Category','Weapon Group','Armor Category','Armor Group','Ammunition','Range','Reload','Check Penalty','Speed Penalty','Strength','Dex Cap','Damage Type','Category','Group','Type','Source','AC Bonus','HP (BT)','Base Material','Favored Weapon'];
export function parseItemMarkup(raw) {return parseCardMarkup(raw,ITEM_FIELDS);}
function copperPrice(value) {
  if(!/^\d+$/.test(value))return '';
  let cp=Number(value);if(!Number.isSafeInteger(cp))return '';
  if(cp===0)return '0 cp';
  const parts=[];
  for(const [unit,denom] of [['gp',100],['sp',10],['cp',1]]){
    const n=Math.floor(cp/denom);if(n)parts.push(n.toLocaleString('en-US')+' '+unit);
    cp%=denom;
  }
  return parts.join(', ');
}
const nameKey=v=>cleanStatText(v).toLowerCase().replace(/\s+/g,' ').trim();
export function equipmentModel(item) {
  const name=field(item,'Name')||'Item';
  const input=equipmentSource(item);
  const sections=splitItemSections(input.raw);
  const root=sections[0];
  const parent=parseItemMarkup(root.raw);
  const structuredLevel=field(item,'Level');
  const exact=sections.slice(1).filter(s=>nameKey(s.name)===nameKey(name));
  const selected=exact.find(s=>s.level===structuredLevel)||(exact.length===1?exact[0]:null);
  const variant=selected?parseItemMarkup(selected.raw):null;
  const fields={...parent.fields,...variant?.fields};
  const level=selected?.level||parent.fields.item||root.level||structuredLevel;
  const classification=selected?.kind||root.kind||'Item';
  const levelLabel=level?(/^(?:item|weapon|armor|shield)\b/i.test(level)?level:classification+' '+level):classification;
  const sourceTraits=[...parent.traits,...(variant?.traits||[])];
  const traits=traitList(field(item,'Rarity'),...(sourceTraits.length?sourceTraits:[field(item,'Traits')]));
  const rows=[];
  const add=(label,...values)=>addRow(rows,label,values.find(v=>v!==undefined&&v!==null&&String(v).trim()!=='')||'');
  add('Price',variant?.fields.price,parent.fields.price,field(item,'PriceText'),copperPrice(field(item,'PriceCp')));
  add('Bulk',fields.bulk,field(item,'BulkText'),field(item,'BulkValue'));
  add('Usage',fields.usage,field(item,'Usage'));
  add('Hands',fields.hands,field(item,'Hands'));
  const weapon=classification.toLowerCase()==='weapon'||Boolean(field(item,'WeaponCategory'));
  const armor=classification.toLowerCase()==='armor'||Boolean(field(item,'ArmorCategory'));
  add('Weapon Category',fields['weapon category'],weapon?fields.category:'',field(item,'WeaponCategory'));
  add('Weapon Type',weapon?fields.type:'',field(item,'WeaponType'));
  add('Weapon Group',fields['weapon group'],weapon?fields.group:'',field(item,'WeaponGroup'));
  add('Damage',fields.damage,field(item,'Damage'),[field(item,'DamageDie'),field(item,'DamageType')].filter(Boolean).join(' '));
  add('Ammunition',fields.ammunition,field(item,'AmmunitionText'));
  add('Armor Category',fields['armor category'],armor?fields.category:'',field(item,'ArmorCategory'));
  add('Armor Group',fields['armor group'],armor?fields.group:'',field(item,'ArmorGroupText'));
  // Negative numeric AC values in catalog records are not a valid item AC bonus.
  const ac=field(item,'AC');
  let acBonus=fields['ac bonus']||fields.ac||(!/^-\d+$/.test(ac)?ac:'');
  // AoN's imported superscript footnote can be concatenated to a numeric AC bonus.
  // Strip it only when the same numbered note explicitly describes the higher bonus.
  const footnote=acBonus?.match(/^(\+?\d+)\s+\((\+\d+)(\d)\)$/);
  if(footnote&&parent.bodyRows.some(r=>r.value.startsWith(footnote[3]+' Getting the higher bonus')))acBonus=footnote[1]+' ('+footnote[2]+')';
  add('AC Bonus',acBonus);
  const body=[...parent.bodyRows];
  const variantBody=variant?.bodyRows||[];
  // Make inherited rules and variant overrides explicit rather than displaying
  // the upgraded damage/DC/bonuses as an unlabelled continuation of base values.
  if(variantBody.length){
    if(body.length)body.unshift({label:'Shared / base rules',value:'',kind:'item-section'});
    body.push({label:'Selected variant — '+selected.name,value:'',kind:'item-section'},...variantBody);
  }
  if(selected&&traits.some(t=>/^staff$/i.test(t))){
    // The source stores additional rank lists in each tier. Retain preceding
    // published rank lists separately, without importing earlier tier prices or bonuses.
    const earlier=sections.slice(1,sections.indexOf(selected)).flatMap(sec=>parseItemMarkup(sec.raw).bodyRows.filter(row=>/^(?:cantrips?|\d+(?:st|nd|rd|th))$/i.test(row.label)));
    if(earlier.length)body.push({label:'Earlier staff ranks',value:'',kind:'item-section'},...earlier);
  }
  const defenseText=(variant?.bodyRows||parent.bodyRows).map(r=>r.value).join(' ');
  const shield=defenseText.match(/\bHardness\s+(\d+),\s*HP\s+(\d+),\s*(?:and\s+)?BT\s+(\d+)\b/i);
  const hpText=fields['hp (bt)']||fields.hp||field(item,'HPText','HP');
  const hpBt=hpText.match(/^(\d+)\s*\((\d+)\)$/);
  add('Hardness',fields.hardness,field(item,'HardnessText','Hardness'),shield?.[1]);
  add('HP',hpBt?.[1],hpText,shield?.[2]);
  add('Broken Threshold',fields['broken threshold'],fields.bt,field(item,'BrokenThreshold','BT'),hpBt?.[2],shield?.[3]);
  add('Base Item',fields['base item'],fields['base shield'],fields['base weapon'],fields['base armor'],field(item,'BaseItemText'));
  add('Capacity',fields.capacity);
  add('Base Material',fields['base material']);
  add('Favored Weapon',fields['favored weapon']);
  const consumed=new Set(['item','traits','price','bulk','usage','hands','weapon category','weapon group','damage','ammunition','armor category','armor group','ac','hardness','hp','bt','broken threshold','base item','base shield','base weapon','base armor','capacity','source','ac bonus','hp (bt)','base material','favored weapon',...(weapon||armor?['category','group','type']:[])]);
  for(const [key,value] of Object.entries(fields))if(!consumed.has(key))add(key.replace(/\b\w/g,c=>c.toUpperCase()),value);
  rows.push(...body.map(row=>{
    if(row.kind==='item-activation'&&/^Single Action or more Actions\b/i.test(row.value)&&parent.bodyRows.some(r=>/\bfrom 1 to 3\b/i.test(r.value))){
      return {...row,value:row.value.replace(/^Single Action or more Actions\b/i,'One to Three Actions')};
    }
    if(footnote&&row.value.startsWith(footnote[3]+' Getting the higher bonus'))return {...row,value:row.value.replace(/^\d+\s+/,'')};
    return row;
  }));
  // A family record without a selected concrete variant retains each tier separately.
  if(!selected)for(const sec of sections.slice(1)){
    const parsed=parseItemMarkup(sec.raw);
    rows.push({label:sec.name+(sec.level?' — Item '+sec.level:''),value:'',kind:'item-section'});
    for(const [key,value] of Object.entries(parsed.fields))if(!['item','traits','source'].includes(key))addRow(rows,key.replace(/\b\w/g,c=>c.toUpperCase()),value,'item-detail');
    rows.push(...parsed.bodyRows);
  }
  return {name,creature:levelLabel,traits,rows,source:variant?.source||parent.source||sourceText(item),sourceField:input.key};
}
export async function buildPf2EquipmentStatCardSvg(item,artFile) {
  const model=equipmentModel(item);
  return renderStatCardSvgFile({name:model.name,rows:statCardRowsFromModel(model),artFile,width:700,rulesCard:true,source:model.source});
}
