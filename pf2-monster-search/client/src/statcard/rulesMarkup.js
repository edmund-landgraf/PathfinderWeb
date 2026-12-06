import { cleanStatText } from './statCardModel.js';
import { decodeHtmlEntities } from './pf2eActionIcons.js';
import { htmlStatBlockToText } from '../markdownExtract.js';

export function field(record, ...names) {
  for (const name of names) {
    const key=Object.keys(record ?? {}).find(k=>k.toLowerCase()===name.toLowerCase());
    const value=record?.[key];
    if(value==null || typeof value==='boolean') continue;
    let v=value;
    if(typeof v==='string') {
      try {const parsed=JSON.parse(v);if(parsed && typeof parsed==='object')v=parsed;} catch {}
    }
    const text=Array.isArray(v)?v.map(x=>typeof x==='object'?Object.entries(x).map(([k,v])=>k+' '+v).join(', '):x).join(', '):typeof v==='object'?Object.entries(v).map(([k,v])=>k+' '+v).join(', '):v;
    const result=cleanStatText(text);
    if(result && result!=='-') return result;
  }
  return '';
}
export function traitList(...values) {
  const seen=new Set();
  return values.flatMap(v=>String(v??'').split(/[,;]/)).map(v=>cleanStatText(v).trim()).filter(v=>{
    const key=v.toLowerCase();
    if(!v||key==='common'||seen.has(key))return false;
    seen.add(key);return true;
  }).map(v=>v.split(/\s+/).map(w=>w[0].toUpperCase()+w.slice(1)).join(' '));
}
export function sourceText(record) {
  const book=field(record,'SourceBook'),page=field(record,'SourcePage');
  return book?[book,page?'pg. '+page:''].filter(Boolean).join(' '):'';
}
// Preserve custom AoN title metadata and traits before stripping wrapper tags.
export function normalizeRulesMarkup(raw) {
  let s=String(raw??'').replace(/\r\n?/g,'\n');
  s=s.replace(/<title\b([^>]*)>([\s\S]*?)<\/title>/gi,(_,attrs,body)=>{
    const action=body.match(/<actions\b[^>]*\bstring\s*=\s*["']([^"']*)["'][^>]*\/?>/i)?.[1]||'';
    const depth=attrs.match(/\blevel\s*=\s*["'](\d+)["']/i)?.[1]||'1';
    const right=attrs.match(/\bright\s*=\s*["']([^"']+)["']/i)?.[1]||'';
    return '\n'+(depth==='1'?'#':'##')+' '+cleanStatText(body)+'\n'+(action?decodeHtmlEntities(action)+'\n':'')+decodeHtmlEntities(right)+'\n';
  });
  s=s.replace(/<actions\b[^>]*\bstring\s*=\s*["']([^"']*)["'][^>]*\/?>/gi,(_,value)=>' '+decodeHtmlEntities(value)+' ');
  s=s.replace(/<trait\b[^>]*\blabel\s*=\s*["']([^"']+)["'][^>]*\/?>/gi,(_,label)=>'\n- '+decodeHtmlEntities(label)+'\n');
  s=s.replace(/<\/?(?:traits|column|row)\b[^>]*>/gi,'\n');
  // Convert the supported HTML action spans and paragraph/strong markup.
  if(/<(?:p|div|span|strong|b|tooltip|br|hr|li)\b/i.test(s))s=htmlStatBlockToText(s);
  return s.trim();
}
// The latest imports can have no RawMD but retain full flattened RawText/RawHtml.
export function equipmentSource(record) {
  for(const key of ['RawMD','rawMD','RawHtml','RawText','Description','Summary']){
    const raw=record?.[key];
    if(typeof raw!=='string'||!raw.trim())continue;
    if(key==='RawMD'||key==='rawMD')return {raw,key};
    // Normalize the explicit separator and headings lost by flattened imports.
    let text=normalizeRulesMarkup(raw);
  // Flattened lists can place a bullet immediately before the next bold label.
  // Move the actual bullet to its own row rather than orphaning it on the prior effect.
  text=text.replace(/[ \t]+([-*])\s+(?=\*\*[^*\n]+\*\*)/g,'\n$1 ');
    const name=String(record.Name??'').trim();
    // When original variant headings lack levels, retain them as family tiers;
    // do not invent a level or select a tier solely from the parent's level.
    const escape=v=>v.replace(/[.*+?^$(){}|[\]\\]/g,c=>'\\'+c);
    if(name){
      const base=name.replace(/\s+\([^)]*\)$/,'');
      const variant=new RegExp('[ \\t]{2,}('+escape(base)+'\\s*\\([^\\n()]+\\))\\s+(?=\\*\\*Source\\*\\*)','gi');
      text=text.replace(variant,'\n\n## $1\n\n');
    }
    text=text.replace(/[ \t]+---[ \t]+/g,'\n\n---\n\n');
    text=text.replace(/^(\[[^\]\n]+\]\([^)\n]+\))[ \t]+(?:May contain spoilers from .*?[ \t]{2,})?(?=\*\*Source\*\*)/i,'# $1\n\n');
    return {raw:text,key};
  }
  return {raw:'',key:''};
}
export function splitItemSections(raw) {
  const lines=normalizeRulesMarkup(raw).split('\n');
  const result=[{name:'',level:'',kind:'Item',lines:[]}];
  let section=result[0];
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    const heading=line.match(/^(#{1,6})(?:\s+(.*))?$/);
    if(heading && heading[1].length<=2) {
      let title=heading[2]||'';
      let next=i+1;
      while(next<lines.length&&!lines[next].trim())next++;
      if(!title&&next<lines.length){title=lines[next].trim();next++;}
      while(next<lines.length&&!lines[next].trim())next++;
      const same=cleanStatText(title).match(/^(.*?)\s+(Item|Weapon|Armor|Shield)\s+(\d+\+?)$/i);
      const separate=lines[next]?.trim().match(/^(Item|Weapon|Armor|Shield)\s+(\d+\+?)$/i);
      const level=same?.[3]||separate?.[2]||'';
      const kind=same?.[2]||separate?.[1]||'Item';
      if(heading[1]==='#'||level||(heading[1]==='##'&&/^.+\s+\([^)]*\)$/.test(cleanStatText(title)))){
        if(heading[1]==='##'){section={name:'',level:'',lines:[]};result.push(section);}
        section.name=same?.[1]||cleanStatText(title);section.level=level;section.kind=kind;
        i=level&&!same?next:next-1;continue;
      }
    }
    const lv=line.match(/^(Item|Weapon|Armor|Shield)\s+(\d+\+?)$/i);
    if(lv){section.level=lv[2];section.kind=lv[1];continue;}
    section.lines.push(lines[i]);
  }
  return result.map(s=>({...s,raw:s.lines.join('\n')}));
}
const DETAILS=/^(?:Frequency|Trigger|Requirements?|Effect|Cost|Special|Critical Success|Success|Failure|Critical Failure|Saving Throw|Maximum Duration|Onset|Stage \d+(?:\s*\([^)]*\))?|Craft Requirements|Critical Effect|Benefit|Drawback|Destruction)$/i;
const TIER=/^(?:Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction)(?=\s|\(|$)/i;
const SPELL_ALIASES={tradition:'Traditions',bloodline:'Bloodlines',deity:'Deities',domain:'Domains',target:'Targets','spell list':'Spell Lists'};
const SPELL_EFFECT=/^(?:Willing Living Creature|Undead Creature|Dragon Breath|Tradition Resistance|Two Rounds|Three Rounds)$/i;
const ACTION=/^(?:Activate\b|Activation\b)/i;
export function parseCardMarkup(raw,headerLabels,{spell=false,feat=false}={}) {
  const fields={},bodyRows=[],traits=[];
  const header=new Set(headerLabels.map(x=>x.toLowerCase()));
  let pending=null,headerOpen=true,cast='',source='',level='';
  function flush(){
    if(!pending)return;
    let value=cleanStatText(pending.parts.join(' ').replace(/;\s*$/,'')).replace(/(\d)-\s+(?=foot\b|feet\b)/gi,'$1-');
    if(spell)value=value.replace(/([a-z)])\.(?=[A-Z]|\d+\s)/g,'$1. ').replace(/\bSingle Action(?=jaws\b)/gi,'Single Action ');
    const key=pending.label.toLowerCase();
    if(!value&&pending.kind==='item-activation')bodyRows.push({label:pending.label,value:'',kind:'item-section'});
    if(value){
      if(key==='traits')traits.push(value);
      else if(key==='source'){if(!source)source=value;}
      else if(pending.kind==='field'&&/^(?:item|spell|focus|cantrip)$/.test(key)) { level=value; fields[key]=value; }
      else if(pending.kind==='field'){
        // Keep repeated header labels rather than silently overwriting.
        if(fields[key]&&fields[key]!==value)fields[key]+='; '+value;
        else fields[key]=value;
      } else bodyRows.push({label:pending.label,value,kind:pending.kind});
    }
    pending=null;
  }
  let text=normalizeRulesMarkup(raw);
  if(spell)text=text.replace(/^(\s*\|[^\n]*\|\s*)\n\s*-\s*(\*\*Saving Throw\*\*)\s*\|\s*$/gim,(_,head,last)=>head.trim()+' '+last+' |');
  // Separate only explicit recognized labels. Inline emphasized spell names stay intact.
  text=text.replace(/\*\*([^*\n]+)\*\*/g,(whole,label,offset,str)=>{
    const key=label.trim().replace(/:$/,'').toLowerCase();
    const known=header.has(key)||(spell&&(header.has(SPELL_ALIASES[key]?.toLowerCase())||SPELL_EFFECT.test(label)))||DETAILS.test(label)||ACTION.test(label)||/^heightened\b/i.test(label)||(!spell&&/^(?:cantrips?|\d+(?:st|nd|rd|th))$/i.test(key));
    const prefix=str.slice(str.lastIndexOf('\n',offset-1)+1,offset);
    if(spell&&/^\s*\|/.test(prefix))return whole;
    return known&&offset>0&&prefix.trim()&&!/^\s*[-*]\s*$/.test(prefix)?'\n'+whole:whole;
  });
  const lines=text.split('\n');
  let tableHeader=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    if(!line){if(!pending||pending.parts.some(p=>p.trim()))flush();continue;}
    if(spell&&/^\|.*\|$/.test(line)){
      flush();headerOpen=false;
      const cells=line.slice(1,-1).split('|').map(c=>cleanStatText(c.trim()));
      if(cells.every(c=>/^:?-+:?$/.test(c)))continue;
      const explicitHeader=/^\|\s*\*\*/.test(line);
      const nextSeparator=/^\s*\|[\s:|-]+\|\s*$/.test(lines[i+1]||'');
      if(nextSeparator&&cells.join('|').toLowerCase()==='roll|result'&&lines[i+2]?.trim().startsWith('| **'))continue;
      if(explicitHeader||nextSeparator){
        tableHeader=cells;
        bodyRows.push({label:cells[0],value:cells.slice(1).join(' | '),kind:'item-table-header'});
        continue;
      }
      const value=tableHeader&&cells.length===tableHeader.length?cells.slice(1).map((cell,j)=>tableHeader[j+1]+': '+cell).join('; '):cells.slice(1).join(' | ');
      bodyRows.push({label:cells[0],value,kind:'item-table-row'});continue;
    }
    tableHeader=null;
    if(/^#{1,6}(?:\s|$)/.test(line)){
      flush();
      const title=line.replace(/^#+\s*/,'');
      // AoN often emits a bare # followed by a linked title and standalone action/rank.
      if(headerOpen){
        let titleLine=title;
        if(!title){while(i+1<lines.length&&!lines[i+1].trim())i++;if(i+1<lines.length)titleLine=lines[++i].trim();}
        if(feat||spell){
          const action=titleLine.match(/(?:\]\([^)]*\)|\s)(Single Action to Three Actions|One to Three Actions|Two Actions to 2 rounds|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction|\[(?:one-action|two-actions?|three-actions?|reaction|free-action)\])\s*$/i);
          if(action)cast=action[1];
        }
        continue;
      }
      if(title)bodyRows.push({label:title,value:'',kind:'item-section'});
      continue;
    }
    if(/^(?:---|\*\*\*|___)$/.test(line)){flush();headerOpen=false;continue;}
    if(headerOpen && /^-\s+\S/.test(line)){flush();traits.push(cleanStatText(line.replace(/^-\s+/,'')));continue;}
    if(headerOpen && /^(?:Item|Spell|Focus|Cantrip|Feat)\s*\d*\+?$/i.test(line)){flush();level=line;continue;}
    if(headerOpen && (spell||feat) && /^(?:Single Action to Three Actions|One to Three Actions|Two Actions to 2 rounds|Single Action|One Action|Two Actions?|Three Actions?|Reaction|Free Action|\[(?:one-action|two-actions?|three-actions?|reaction|free-action|one-to-three-actions?)\]|◆{1,3}|◇|↺)$/i.test(line)){flush();cast=line;continue;}
    const tier=spell&&!headerOpen&&line.match(/^(?:[-*]\s*)?(Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction)(?=\s|\()\s*(.+)$/i);
    if(tier){flush();pending={label:tier[1],parts:[tier[2]],kind:'item-action-tier'};continue;}
    const bold=line.match(/^(?:[-*]\s*)?\*\*([^*]+)\*\*\s*[:;]?\s*(.*)$/);
    if(bold){
      let label=bold[1].trim().replace(/:$/,'');
      if(spell)label=SPELL_ALIASES[label.toLowerCase()]||label;
      else if(/^Target$/i.test(label))label='Targets';
      const key=label.toLowerCase();
      const rankLine=!spell&&/^(?:cantrips?|\d+(?:st|nd|rd|th))$/i.test(key);
      const isHeader=!rankLine&&(!(spell||feat)||headerOpen)&&(header.has(key)||/^(?:traits|source|item|spell|focus|cantrip)$/.test(key));
      const detail=DETAILS.test(label),activation=ACTION.test(label),height=/^heightened\b/i.test(label);
      const spellDetail=spell&&!headerOpen&&(SPELL_EFFECT.test(label)||/^\s*[-*]\s+\*\*/.test(line)||header.has(key));
      const featDetail=feat&&!headerOpen&&(/^\[[^\]]+\]$/.test(label)||/^\s*[-*]\s+\*\*/.test(line)||header.has(key));
      if(isHeader||detail||activation||height||rankLine||spellDetail||featDetail){
        flush();
        const kind=activation?'item-activation':height?'item-heightened':rankLine||spellDetail||featDetail?'item-detail':detail&&!isHeader?'item-detail':'field';
        pending={label,parts:[bold[2]],kind};continue;
      }
    }
    if(/^[-*]$/.test(line))continue;
    if((spell||feat)&&!headerOpen&&/^[-*]\s+/.test(line)){
      flush();pending={label:'',parts:[line.replace(/^[-*]\s+/,'')],kind:'item-list'};continue;
    }
    if(!pending)pending={label:'',parts:[],kind:'item-prose'};
    pending.parts.push(line);
  }
  flush();
  return {fields,bodyRows,traits,cast,source,level};
}
export function addRow(rows,label,value,kind='field'){
  const v=cleanStatText(value);
  if(v&&v!=='-')rows.push({label,value:v,kind});
}
