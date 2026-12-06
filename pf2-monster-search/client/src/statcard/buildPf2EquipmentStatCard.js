import { cleanStatText, statCardRowsFromModel } from './statCardModel.js';
import { renderStatCardSvgFile } from './statCardImage.js';
import { field, traitList, sourceText, splitItemSections, parseCardMarkup, addRow } from './rulesMarkup.js';

const ITEM_FIELDS=['Item','Traits','Price','Bulk','Usage','Hands','Damage','AC','Hardness','HP','BT','Broken Threshold','Capacity','Base Item','Base Shield','Base Weapon','Base Armor','Weapon Category','Weapon Group','Armor Category','Armor Group','Ammunition','Range','Reload','Check Penalty','Speed Penalty','Strength','Dex Cap','Damage Type','Category','Group','Type','Source'];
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
  const sections=splitItemSections(item?.RawMD??item?.rawMD??item?.Description??item?.Summary);
  const root=sections[0];
  const parent=parseItemMarkup(root.raw);
  const structuredLevel=field(item,'Level');
  const exact=sections.slice(1).filter(s=>nameKey(s.name)===nameKey(name));
  const selected=exact.find(s=>s.level===structuredLevel)||(exact.length===1?exact[0]:null);
  const variant=selected?parseItemMarkup(selected.raw):null;
  const fields={...parent.fields,...variant?.fields};
  const level=selected?.level||parent.fields.item||root.level||structuredLevel;
  const levelLabel=level?(/^item\b/i.test(level)?level:'Item '+level):'Item';
  const traits=traitList(field(item,'Rarity'),field(item,'Traits'),...parent.traits,...(variant?.traits||[]));
  const rows=[];
  const add=(label,...values)=>addRow(rows,label,values.find(v=>v!==undefined&&v!==null&&String(v).trim()!=='')||'');
  add('Price',variant?.fields.price,field(item,'PriceText'),parent.fields.price,copperPrice(field(item,'PriceCp')));
  add('Bulk',fields.bulk,field(item,'BulkText'),field(item,'BulkValue'));
  add('Usage',fields.usage,field(item,'Usage'));
  add('Hands',fields.hands,field(item,'Hands'));
  add('Weapon Category',fields['weapon category'],field(item,'WeaponCategory'));
  add('Weapon Group',fields['weapon group'],field(item,'WeaponGroup'));
  add('Damage',fields.damage,field(item,'Damage'),[field(item,'DamageDie'),field(item,'DamageType')].filter(Boolean).join(' '));
  add('Ammunition',fields.ammunition,field(item,'AmmunitionText'));
  add('Armor Category',fields['armor category'],field(item,'ArmorCategory'));
  add('Armor Group',fields['armor group'],field(item,'ArmorGroupText'));
  // Negative numeric AC values in catalog records are not a valid item AC bonus.
  const ac=field(item,'AC');
  add('AC',fields.ac,/^-\d+$/.test(ac)?'':ac);
  const body=[...parent.bodyRows,...(variant?.bodyRows||[])];
  const defenseText=(variant?.bodyRows||parent.bodyRows).map(r=>r.value).join(' ');
  const shield=defenseText.match(/\bHardness\s+(\d+),\s*HP\s+(\d+),\s*and\s+BT\s+(\d+)\b/i);
  add('Hardness',fields.hardness,field(item,'HardnessText','Hardness'),shield?.[1]);
  add('HP',fields.hp,field(item,'HPText','HP'),shield?.[2]);
  add('Broken Threshold',fields['broken threshold'],fields.bt,field(item,'BrokenThreshold','BT'),shield?.[3]);
  add('Base Item',fields['base item'],fields['base shield'],fields['base weapon'],fields['base armor'],field(item,'BaseItemText'));
  add('Capacity',fields.capacity);
  const consumed=new Set(['item','traits','price','bulk','usage','hands','weapon category','weapon group','damage','ammunition','armor category','armor group','ac','hardness','hp','bt','broken threshold','base item','base shield','base weapon','base armor','capacity','source']);
  for(const [key,value] of Object.entries(fields))if(!consumed.has(key))add(key.replace(/\b\w/g,c=>c.toUpperCase()),value);
  rows.push(...body);
  // A family record without a selected concrete variant retains each tier separately.
  if(!selected)for(const sec of sections.slice(1)){
    const parsed=parseItemMarkup(sec.raw);
    rows.push({label:sec.name+(sec.level?' — Item '+sec.level:''),value:'',kind:'item-section'});
    for(const [key,value] of Object.entries(parsed.fields))if(!['item','traits','source'].includes(key))addRow(rows,key.replace(/\b\w/g,c=>c.toUpperCase()),value,'item-detail');
    rows.push(...parsed.bodyRows);
  }
  return {name,creature:levelLabel,traits,rows,source:sourceText(item)||variant?.source||parent.source};
}
export async function buildPf2EquipmentStatCardSvg(item,artFile) {
  const model=equipmentModel(item);
  return renderStatCardSvgFile({name:model.name,rows:statCardRowsFromModel(model),artFile,width:700,rulesCard:true,source:model.source});
}
