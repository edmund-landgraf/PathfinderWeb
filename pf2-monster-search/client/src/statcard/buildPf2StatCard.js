import { cleanStatText, apiStatCardModel, findStatBlockStart, rawMdStatCardModel, statBlockHeadingDepth, statCardRowsFromModel } from './statCardModel.js';
import { splitCreatureCardMarkdown, looksLikeHtmlStatBlock, htmlStatBlockToText } from '../markdownExtract.js';
import { renderStatCardSvgFile } from './statCardImage.js';
import { CREATURE_STAT_CARD_WIDTH, creatureStatCardWidth } from './statCardLayout.js';
import { creatureSourceReference } from './creatureSourceReferences.js';

function withCreatureHeading(monster) {
  const raw = splitCreatureCardMarkdown(monster.RawMD ?? monster.rawMD ?? '').rules;
  if (findStatBlockStart(raw.split('\n'))) return raw;
  const name = monster.Name || monster.name || 'Creature';
  const level = monster.Level ?? monster.level ?? '?';
  let body = raw.replace(/^#\s+.*(?:\n+|$)/, '');
  const traits = [];
  body = body.replace(/^\*\*Traits\*\*\s*(.+)$/im, (_, list) => {
    String(list).split(/[,;]/).forEach((part) => {
      const trait = part.replace(/\*/g, '').trim();
      if (trait) traits.push(`- ${trait}`);
    });
    return '';
  });
  return `## ${name} Creature ${level}\n\n${traits.join('\n')}\n\n${body}`.trim();
}

// Peer sections are explicitly supplemental; never merge their attacks or defenses
// into the base stat block. Include pre-stat variants and post-stat sidebars.
export function creatureSupplementalSections(raw) {
  const text = looksLikeHtmlStatBlock(raw) ? htmlStatBlockToText(raw) : String(raw ?? '');
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const start = findStatBlockStart(lines);
  if (!start) return [];
  const depth = statBlockHeadingDepth(lines, start);
  const sections = [];
  let active = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (i === start.index) {
      active = null;
      continue;
    }
    const h = lines[i].match(/^\s*(#{1,6})\s+(.+)$/);
    if (h && h[1].length === depth) {
      active = { title: cleanStatText(h[2]), lines: [] };
      if (/^(?:Description|Lore|Recall Knowledge)$/i.test(active.title)) active = null;
      else sections.push(active);
    } else if (active) {
      if (i < start.index && /^\s*\*\*\[?(?:Recall Knowledge|Unspecific Lore|Specific Lore)\b/i.test(lines[i])) active = null;
      else active.lines.push(lines[i]);
    }
  }
  return sections.map((x) => ({ ...x, raw: x.lines.join('\n').trim() })).filter((x) => x.raw && (/\b\d+d\d+\b|\bDC\s*\d+|\b(?:Single Action|Two Actions|Three Actions|Reaction|Free Action)\b|\*\*(?:Melee|Ranged|Effect|Requirements?|Trigger|Frequency|AC|HP|Speed|Perception|Hardness)\*\*/i.test(x.raw) || /\b(?:variant|alternative|alternate|adaptation|glitches|aspects|armory)\b/i.test(x.title)));
}

export function supplementalSectionRows(section) {
  const block = `## ${section.title}\n\n${section.raw}`;
  return rawMdStatCardModel(block, section.title).rows.filter((row) => String(row.value ?? "").trim() || row.kind === "item-section");
}

function appendSupplementalRows(rows, section) {
  rows.push({ label: "Supplemental — " + section.title, value: "", kind: "item-section" });
  const peerCreature = /\b(?:Creature|Hazard|NPC)\s+[-−–]?\d+/i.test(section.title);
  const parsed = peerCreature ? supplementalSectionRows(section) : [];
  if (parsed.length) {
    rows.push(...parsed);
    return;
  }
  for (const paragraph of section.raw.split(/\n\s*\n/)) {
    const value = cleanStatText(paragraph.replace(/^#{1,6}\s+/gm, "").replace(/^\s*-\s+/gm, "").replace(/(?<=\S)(?=\*\*\d+d\d+\b)/g, " "));
    if (value) rows.push({ label: "", value, kind: "item-prose" });
  }
}

function incompleteDescription(raw) {
  return String(raw??'').replace(/\r\n?/g,'\n').split('\n')
    .filter(l=>l.trim()&&!/^\s*(?:#|-\s+|\*\*Source\*\*|---|!\[)/.test(l))
    .map(cleanStatText).filter(Boolean).join(' ');
}
export function creatureCardModel(monster) {
  const prepared = { ...monster, RawMD: withCreatureHeading(monster) };
  const model = apiStatCardModel(prepared);
  const raw = rawMdStatCardModel(prepared.RawMD, prepared.Name || prepared.name);
  const seen = new Set();
  const traits = [];
  for (const value of [...(raw.traits || []), ...(model.traits || [])]) {
    String(value ?? '').split(/[,;]/).forEach((part) => {
      const trait = part.replace(/\*/g, '').trim();
      const key = trait.toLowerCase();
      if (!trait || key === 'common' || seen.has(key)) return;
      seen.add(key);
      traits.push(trait);
    });
  }
  const original=monster.RawMD??monster.rawMD??'';
  const baseRows=model.rows;
  const hasMechanics=baseRows.some(r=>!['Variant','Source'].includes(r.label)&&r.value);
  const supplemental=creatureSupplementalSections(original);
  const rows=[...baseRows];
  let sourceStatus='complete';
  let sourceReference=null;
  if(!hasMechanics){
    sourceStatus='incomplete';
    const description=incompleteDescription(original);
    rows.push({label:'Source status',value:'Published combat statistics are not available in this record. Do not use as a complete combat stat block.',kind:'reference'});
    if(description)rows.push({label:'Published description / reference',value:description,kind:'reference'});
    const ref=creatureSourceReference(monster);
    if(ref){
      const {base,...metadata}=ref;
      sourceReference=metadata;
      rows.push({label:'Referenced base',value:ref.baseName+(ref.baseLevel!=null?' — Creature '+ref.baseLevel:'')+(ref.adjustment!=='none'?' ('+ref.adjustment+' adjustment)':''),kind:'reference'});
      if(ref.mismatch)rows.push({label:'Level conflict',value:'The referenced '+ref.adjustment+' creature would be level '+ref.expectedLevel+'; the named record lists level '+monster.Level+'. No adjustment applied.',kind:'reference'});
      if(Number(monster.MonsterId??monster.id)===7411)rows.push({label:'Level conflict',value:'The description lists level 0 but the catalog header lists level -1. The Servant base is not verified.',kind:'reference'});
      if(base){
        const baseModel=creatureCardModel(base);
        rows.push({label:'Supplemental — Published base: '+baseModel.name,value:'',kind:'item-section'});
        rows.push({label:'Reference only',value:'Unmodified published base statistics. Named NPC changes, if any, are not established by this record. Source: '+(baseModel.source||base.SourceBook||'catalog'),kind:'reference'});
        // Prefix every row to keep alternate statistics out of the named creature's core rows.
        for(const row of baseModel.rows)rows.push({...row,label:row.label?'Base '+row.label:'',kind:row.kind==='field'?'reference':row.kind});
      }else if(!ref.mismatch)rows.push({label:'Reference status',value:ref.adjustment==='none'?'Exact base stat block not verified.':'Use the published base and verify the named adjustment or variant before play.',kind:'reference'});
    }
  }
  for (const sec of supplemental) appendSupplementalRows(rows, sec);
  const levelKnown=(monster.Level!=null&&String(monster.Level).trim()!=='')||(monster.level!=null&&String(monster.level).trim()!=='')||Boolean(model.creature);
  return {
    ...model,rows,sourceStatus,levelKnown,sourceReference,
    name: model.name || prepared.Name || 'Creature',
    creature: model.creature || (prepared.Level != null ? `Creature ${prepared.Level}` : 'Creature (level unknown)'),
    traits
  };
}

export async function buildPf2StatCardSvg(monster, artFile, options = {}) {
  const model = creatureCardModel(monster);
  const width = creatureStatCardWidth(options.width ?? CREATURE_STAT_CARD_WIDTH);
  return renderStatCardSvgFile({
    name: model.name,
    rows: statCardRowsFromModel(model),
    artFile,
    source: model.source,
    creatureCard: true,
    width
  });
}
