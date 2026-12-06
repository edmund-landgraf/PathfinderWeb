// Read-only audit of the actual models and renderers. No DOM, art or network needed.
import { creatureCardModel, buildPf2StatCardSvg } from './buildPf2StatCard.js';
import { card1Model } from './card1Model.js';
import { equipmentModel, buildPf2EquipmentStatCardSvg } from './buildPf2EquipmentStatCard.js';
import { spellModel, featModel, buildAonSpellHtml, buildAonFeatHtml, buildPf2SpellStatCardSvg, buildPf2FeatStatCardSvg } from './buildPf2RulesStatCard.js';
import { cleanStatText } from './statCardModel.js';
import { splitItemSections, equipmentSource } from './rulesMarkup.js';
import { splitCreatureCardMarkdown, looksLikeHtmlStatBlock, htmlStatBlockToText } from '../markdownExtract.js';

export const CATALOG_TYPES=['monster','item','spell','feat'];
const builders={
  monster:[creatureCardModel,buildPf2StatCardSvg],
  item:[equipmentModel,buildPf2EquipmentStatCardSvg],
  spell:[spellModel,buildPf2SpellStatCardSvg,buildAonSpellHtml],
  feat:[featModel,buildPf2FeatStatCardSvg,buildAonFeatHtml]
};
const idFields={monster:'MonsterId',item:'EquipmentId',spell:'SpellId',feat:'FeatId'};
const compact=v=>String(v??'').normalize('NFKC').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/[–−]/g,'-').replace(/\s+/g,'').toLowerCase();
const dice=v=>[...new Set(String(v??'').match(/\b\d+d\d+(?:\s*[+-]\s*\d+)?\b/gi)||[])];
const svgText=svg=>[...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m=>m[1].replace(/<[^>]*>/g,'')).join(' ');
const htmlText=html=>html.replace(/<[^>]*>/g,' ');
const rawText=r=>[r.RawMD,r.rawMD,r.RawHtml,r.RawText,r.Description,r.Summary].find(v=>typeof v==='string'&&v.trim())||'';
const textOf=m=>[m.name,m.creature,...(m.traits||[]),...(m.rows||[]).map(r=>r.label+' '+r.value),m.source].join(' ');
const nameKey=v=>compact(cleanStatText(v));
function sourceScope(type,r,raw){
  if(type==='item'){
    const sections=splitItemSections(raw);
    const exact=sections.slice(1).filter(s=>nameKey(s.name)===nameKey(r.Name));
    const selected=exact.find(s=>s.level===String(r.Level))||(exact.length===1?exact[0]:null);
    return selected?[sections[0].raw,selected.raw].join('\n'):raw;
  }
  if(type==='monster')return splitCreatureCardMarkdown(raw).rules;
  return raw;
}
function occurrenceList(text,regex){return [...text.matchAll(regex)].map(x=>x[1].trim().toLowerCase());}

export async function auditCatalogRecord(type,record){
  const issues=[];
  const add=(severity,code,detail)=>issues.push({severity,code,detail});
  const id=record[idFields[type]]??record.id;
  const name=record.Name??record.name??'';
  if(!builders[type])throw Error('Unsupported catalog type '+type);
  const raw=type==='item'?equipmentSource(record).raw:rawText(record);
  // Monster detail API performs this exact HTML conversion. Other rules models
  // accept their source as-is; do not silently replace missing RawMD for them.
  let r=record;
  if(type==='monster'&&typeof r.RawMD==='string'&&looksLikeHtmlStatBlock(r.RawMD))r={...r,RawMD:htmlStatBlockToText(r.RawMD)};
  if(!String(record.RawMD??record.rawMD??'').trim()&&!(type==='item'&&['RawHtml','RawText'].includes(equipmentSource(record).key)))add('review','missing-raw-md',raw?'Alternate source available; check fallback.':'No textual source available.');
  try{
    const [modelBuilder,svgBuilder,htmlBuilder]=builders[type];
    const m=modelBuilder(r);
    if(!m||!Array.isArray(m.rows)||!Array.isArray(m.traits))throw Error('Invalid model structure');
    if(!name||m.name!==name)add('review','model-name',String(m.name)+' vs '+name);
    if(!m.creature)add('failure','missing-header','Model lacks type/rank header');
    if(m.sourceStatus==='incomplete')add('review','incomplete-source',m.sourceReference?'Named statistics absent; reference to '+m.sourceReference.baseName+(m.sourceReference.mismatch?' has a level conflict.':' retained; named-specific changes remain unverified.'):'No published combat statistics available; description/reference retained.');
    if(m.levelKnown===false)add('review','missing-level','Creature level is not published in this record.');
    if(!m.rows.length)add(raw?'failure':'review','empty-model','Model has no rules rows');
    if(m.rows.some(x=>typeof x.value!=='string'||typeof x.label!=='string'))add('failure','invalid-row','Non-string label or value');
    if(m.rows.some(x=>x.value==='-'||/\s-$/.test(x.value)))add('review','stray-list-marker','A row contains an isolated/trailing list marker');
    if(!m.source&&/\*\*Source\*\*/i.test(raw))add('review','missing-source','Explicit source not captured');
    const modelText=textOf(m);
    const file=await svgBuilder(r);
    const svg=await file.text();
    const visible=svgText(svg);
    const valid=svg.startsWith('<svg ')&&svg.endsWith('</svg>')&&Number.isFinite(file.statCardHeight)&&file.statCardHeight>0&&!/\b(?:NaN|Infinity)\b/.test(svg.match(/<svg[^>]+>/)?.[0]||'');
    if(!valid)add('failure','invalid-svg','Invalid SVG root or dimensions');
    if(!visible.trim()&&m.rows.length)add('failure','empty-svg','No visible text');
    const svgVisible=compact(visible);
    if(!svgVisible.includes(compact(m.creature)))add('failure','svg-header','Type/rank missing from SVG');
    for(const token of dice(modelText))if(!svgVisible.includes(compact(token)))add('failure','svg-dice-loss',token);
    if(htmlBuilder){
      const html=htmlBuilder(r),visibleHtml=compact(htmlText(html));
      if(!html.startsWith('<article ')||!html.endsWith('</article>'))add('failure','invalid-html','Invalid card article');
      if(!visibleHtml.includes(compact(m.creature)))add('failure','html-header','Type/rank missing from HTML');
      for(const token of dice(modelText))if(!visibleHtml.includes(compact(token)))add('failure','html-dice-loss',token);
    }
    if(type==='monster'){
      const c1=card1Model(r);
      if(JSON.stringify(c1.rows.map(({label,value,kind})=>({label,value,kind})))!==JSON.stringify(m.rows.map(({label,value,kind})=>({label,value,kind}))))add('failure','creature-card-parity','Card 1 and Card 2 mechanical rows differ');
    }
    const scope=sourceScope(type,r,raw);
    // A raw source can contain sidebars/alternate tiers or malformed imported data.
    // Missing source tokens are candidates, not automatic proof of parser failure.
    const normalizedSource=cleanStatText(scope);
    const haystack=compact(modelText);
    for(const token of dice(normalizedSource))if(!haystack.includes(compact(token)))add('review','source-dice-candidate',token);
    if(type==='spell'){
      const expected=occurrenceList(scope,/\*\*(Heightened[^*\n]*)\*\*/gi);
      const actual=m.rows.filter(x=>x.kind==='item-heightened').map(x=>x.label.trim().toLowerCase());
      if(expected.length&&JSON.stringify(expected)!==JSON.stringify(actual))add('review','heightening-mismatch',JSON.stringify({expected,actual}));
      const action=String(record.Actions??'').trim();
      if(action&&/^(?:Single Action|Two Actions|Three Actions|Reaction|Free Action|One Action)$/i.test(action)){
        const cast=m.rows.find(x=>x.label==='Cast')?.value||'';
        if(!cast.toLowerCase().startsWith(action.toLowerCase()))add('review','casting-cost-mismatch',action+' -> '+cast);
      }
    }
    const degrees=occurrenceList(scope,/^\s*(?:[-*]\s*)?\*\*(Critical Success|Success|Failure|Critical Failure)\*\*/gim);
    if((type==='spell'||type==='feat')&&degrees.length){
      const actual=m.rows.filter(x=>/^(Critical Success|Success|Failure|Critical Failure)$/i.test(x.label)).map(x=>x.label.toLowerCase());
      if(JSON.stringify(degrees)!==JSON.stringify(actual))add('review','outcome-mismatch',JSON.stringify({expected:degrees,actual}));
    }
    if(/<\/?(?:title|actions|trait|column|row)\b/i.test(modelText))add('failure','leaked-source-tag','AoN markup visible in model');
  }catch(err){add('failure','renderer-exception',String(err?.stack||err));}
  return {type,id,name,issues};
}
