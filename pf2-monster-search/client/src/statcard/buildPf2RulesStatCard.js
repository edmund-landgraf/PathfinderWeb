import { cleanStatText, statCardRowsFromModel } from './statCardModel.js';
import { renderStatCardSvgFile } from './statCardImage.js';
import { parseCardMarkup, sourceText, field as structuredField } from './rulesMarkup.js';
import { tokenizeStatValue } from './pf2eActionIcons.js';

function field(record, name) {
  const value = record?.[name];
  if (value == null || value === false) return '';
  return cleanStatText(value);
}

function titleCase(value) {
  return String(value ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function traitList(value) {
  const seen = new Set();
  return String(value ?? '')
    .split(/[,;]/)
    .map((part) => titleCase(cleanStatText(part)))
    .filter((part) => {
      const key = part.toLowerCase();
      if (!part || key === 'common' || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function addRow(rows, label, value, kind = 'field') {
  const cleaned = cleanStatText(value);
  if (cleaned && cleaned !== '-') rows.push({ label, value: cleaned, kind });
}

export function featModel(feat) {
  const markup=parseCardMarkup(feat?.RawMD??feat?.rawMD??feat?.Summary,
    ['Prerequisites','Frequency','Trigger','Requirements','Action','Archetypes','Archetype','Access','Cost'],{feat:true});
  const level=feat?.Level??feat?.level??markup.level.match(/\d+/)?.[0];
  const sourceTraits=markup.traits.length?markup.traits:[field(feat,'FeatType'),structuredField(feat,'Traits')].filter(t=>!/^feat$/i.test(t));
  const traits=traitList([field(feat,'Rarity'),...sourceTraits].filter(Boolean).join(', '));
  const f=markup.fields,rows=[];
  addRow(rows,'Action',f.action||markup.cast||structuredField(feat,'Action','Actions'));
  for(const [label,keys] of Object.entries({Prerequisites:['Prerequisites'],Frequency:['Frequency','FrequencyText'],Trigger:['Trigger','TriggerText'],Requirements:['Requirements','RequirementsText'],Cost:['Cost'],Access:['Access'],Archetypes:['Archetypes','Archetype']})){
    addRow(rows,label,f[label.toLowerCase()]||(label==='Archetypes'?f.archetype:'')||structuredField(feat,...keys));
  }
  // Keep the feat effect and outcome rows in order. Supplemental related-feat
  // references are not part of the combat effect, and are labelled separately.
  let related=false;
  for(const row of markup.bodyRows){
    if(row.kind==='item-section'&&/leads to\b/i.test(row.label)){
      related=true;rows.push({label:'Related Feats',value:'',kind:'item-section'});continue;
    }
    rows.push(related&&row.kind==='item-prose'?{...row,kind:'item-reference'}:row);
  }
  return {name:field(feat,'Name')||'Feat',creature:level!=null&&String(level).trim()!==''?'Feat '+level:'Feat',traits,rows,source:markup.source||sourceText(feat)};
}

export function spellModel(spell) {
  const markup=parseCardMarkup(spell?.RawMD??spell?.rawMD??spell?.Summary,
    ['Traditions','Cast','Range','Area','Targets','Target','Defense','Duration','Saving Throw','Trigger','Requirements','Cost','Components','Bloodlines','Deities','Domains','Spell Lists','Mystery','Patron Theme','Frequency'],{spell:true});
  const rank=spell?.Rank??spell?.rank??markup.level.match(/\d+/)?.[0];
  const spellType=field(spell,'SpellType')||markup.level.split(/\s+/)[0];
  const cantrip=/^cantrip$/i.test(spellType)||(rank!=null&&Number(rank)===0);
  const traits=traitList([field(spell,'Rarity'),...(markup.traits.length?markup.traits:[structuredField(spell,'Traits')])].filter(Boolean).join(', '));
  const rows=[];
  const f=markup.fields;
  addRow(rows,'Traditions',f.traditions||structuredField(spell,'Traditions','Tradition'));
  const rawCast=f.cast||'';
  const isComponents=/^(?:material|somatic|verbal|focus)(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)(?:material|somatic|verbal|focus))*$/i.test(rawCast);
  const noComponents=v=>/^\(?\s*(?:none(?: printed)?|not printed)\s*\)?$/i.test(v);
  let cast=(isComponents||noComponents(rawCast)?'':rawCast)||markup.cast||field(spell,'Actions');
  cast=cast.replace(/^(?:Single|One) Action to Three Actions?\b/i,'One to Three Actions');
  const components=(isComponents?rawCast:f.components)||field(spell,'Components');
  if(components&&!noComponents(components)&&!cast.toLowerCase().includes(components.toLowerCase()))cast=[cast,'('+components+')'].filter(Boolean).join(' ');
  addRow(rows,'Cast',cast);
  addRow(rows,'Trigger',f.trigger||field(spell,'TriggerText'));
  addRow(rows,'Requirements',f.requirements||field(spell,'Requirements'));
  addRow(rows,'Cost',f.cost||field(spell,'Cost'));
  addRow(rows,'Range',f.range||field(spell,'RangeText'));
  // Numeric catalog area/duration fields do not encode shape or sustain conditions.
  // Do not fabricate those details when a source description is unavailable.
  const area=field(spell,'Area'),duration=field(spell,'Duration');
  addRow(rows,'Area',f.area||(/^\d+$/.test(area)?area+' (source area details unavailable)':area));
  addRow(rows,'Targets',f.targets||field(spell,'Targets')||field(spell,'Target'));
  addRow(rows,'Defense',f.defense||f['saving throw']||field(spell,'Defense'));
  addRow(rows,'Duration',f.duration||(/^\d+$/.test(duration)?duration+' (source duration details unavailable)':duration));
  for(const label of ['Frequency','Bloodlines','Deities','Domains','Spell Lists','Mystery','Patron Theme'])addRow(rows,label,f[label.toLowerCase()]);
  rows.push(...markup.bodyRows);
  return {name:field(spell,'Name')||'Spell',creature:cantrip?(rank!=null&&Number(rank)>0?'Cantrip '+rank:'Cantrip'):(rank!=null&&String(rank).trim()!==''?(/focus/i.test(spellType)?'Focus ':'Spell ')+rank:(/focus/i.test(spellType)?'Focus':'Spell')),traits,rows,source:markup.source||sourceText(spell)};
}

export function buildPf2FeatStatCardSvg(feat, artFile) {
  const model = featModel(feat);
  return renderStatCardSvgFile({
    name: model.name,
    rows: statCardRowsFromModel(model),
    artFile,
    width: 700,
    rulesCard: true,
    source: model.source
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function actionGlyphs(value, heading=false) {
  if(heading&&/^\s*\d+\s+(?:rounds?|minutes?|hours?|days?|weeks?)\b/i.test(value))return String(value);
  const raw=String(value??'').replace(/^(?:Single|One) Action to Three Actions?\b/i,'One to Three Actions');
  const glyph={one:'◆',two:'◆◆',three:'◆◆◆',free:'◇',reaction:'↺',variable:'1–3'};
  return tokenizeStatValue(raw,{context:heading?'heading':'prose'}).map(t=>t.icon?glyph[t.icon]:t.text).join('');
}
function traitClass(name) {
  const key = name.toLowerCase();
  if (key === 'uncommon') return 'aon-trait aon-trait--uncommon';
  if (key === 'rare') return 'aon-trait aon-trait--rare';
  if (key === 'unique') return 'aon-trait aon-trait--unique';
  return 'aon-trait';
}

function spellRowsHtml(model,kind='spell') {
  const rows=model.rows.filter(row=>kind!=='feat'||!/^Action$/i.test(row.label));
  const ordered=kind==='feat'?[...rows.filter(row=>!/^Special$/i.test(row.label)),...rows.filter(row=>/^Special$/i.test(row.label))]:rows;
  return ordered.map(row=>{
    const label=row.label||'';
    const value=actionGlyphs(row.value,/^cast$/i.test(label));
    if(/^heightened\b/i.test(label))return '<div class="aon-spell-heightened"><div class="aon-spell-heightened-label">'+escapeHtml(label)+'</div><p>'+escapeHtml(value)+'</p></div>';
    if(/^(critical success|success|failure|critical failure)$/i.test(label))return '<div class="aon-degree"><span class="aon-degree-label">'+escapeHtml(label)+'</span><span>'+escapeHtml(value)+'</span></div>';
    if(row.kind==='item-action-tier')return '<p class="aon-stat-line"><strong>'+escapeHtml(actionGlyphs(label,true))+'</strong> '+escapeHtml(value)+'</p>';
    if(row.kind==='item-section')return '<p class="aon-stat-line"><strong>'+escapeHtml(label)+'</strong></p>';
    if(row.kind==='item-table-header')return '<p class="aon-stat-line"><strong>'+escapeHtml(label+' | '+value)+'</strong></p>';
    if(kind==='feat'&&/^Special$/i.test(label))return '<p class="aon-feat-special"><strong>Special</strong> '+escapeHtml(value)+'</p>';
    if(!label)return '<p class="aon-'+kind+'-text">'+escapeHtml(value)+'</p>';
    let body=escapeHtml(value);
    if(/^traditions$/i.test(label))body='<span class="aon-spell-traditions">'+escapeHtml(titleCase(value))+'</span>';
    if(/^cast$/i.test(label)){
      const m=value.match(/^(◆{1,3}|◇|↺|1–3)(?:\s*(.*))?$/);
      if(m)body=escapeHtml(m[1])+(m[2]?(/^\s*(?:to|or)\b/i.test(m[2])?' '+escapeHtml(m[2]):' ('+escapeHtml(m[2].replace(/^\(|\)$/g,''))+')'):'');
    }
    return '<p class="aon-stat-line"><strong>'+escapeHtml(label)+'</strong> '+body+'</p>';
  }).join('\n');
}

function aonBlockHtml(kind, model, image) {
  const block = kind === 'feat' ? 'feat' : 'spell';
  const traditionWords = new Set(
    String((model.rows || []).find((row) => /^traditions$/i.test(row.label))?.value || '')
      .split(/[,;]/)
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean)
  );
  const traits = (model.traits || [])
    .filter((trait) => !traditionWords.has(trait.toLowerCase()))
    .filter((trait) => !/^(feat|spell|cantrip)(?:\s+\d+)?$/i.test(trait))
    .map((trait) => `<span class="${traitClass(trait)}">${escapeHtml(trait)}</span>`)
    .join('');
  const lines = [];
  const prose = [];
  const heightened = [];
  const special = [];
  const degrees = [];
  let actionGlyph = '';
  for (const row of model.rows || []) {
    const label = row.label || '';
    const value = actionGlyphs(row.value, /^(?:Action|Cast)$/i.test(label));
    if (/^action$/i.test(label)) {
      actionGlyph = value;
      continue;
    }
    if (/^(critical success|success|failure|critical failure)$/i.test(label)) {
      degrees.push(`<div class="aon-degree"><span class="aon-degree-label">${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`);
      continue;
    }
    if (/^special$/i.test(label)) {
      special.push(`<p class="aon-feat-special"><strong>Special</strong> ${escapeHtml(value)}</p>`);
      continue;
    }
    if (/^heightened\b/i.test(label)) {
      const rank = label.replace(/^heightened\s*/i, '').trim();
      heightened.push(`<div class="aon-spell-heightened"><div class="aon-spell-heightened-label">Heightened${rank ? ` ${escapeHtml(rank)}` : ''}</div><p>${escapeHtml(value)}</p></div>`);
      continue;
    }
    if (row.kind === 'item-prose' || !label) {
      prose.push(`<p class="aon-${block}-text">${escapeHtml(value)}</p>`);
      continue;
    }
    let body = escapeHtml(value);
    if (/^traditions$/i.test(label)) {
      body = `<span class="aon-spell-traditions">${escapeHtml(titleCase(value))}</span>`;
    } else if (/^cast$/i.test(label)) {
      const match=value.match(/^(◆{1,3}|◇|↺|1–3)(?:\s*(.*))?$/);
      const components=match?.[2]?.trim()||'';
      body=match?escapeHtml(match[1])+(components?' ('+escapeHtml(components.replace(/^\(|\)$/g,''))+')':''):escapeHtml(value);
    }
    lines.push(`<p class="aon-stat-line"><strong>${escapeHtml(label)}</strong> ${body}</p>`);
  }
  const art = image?.url
    ? `<img class="${image.gif ? 'aon-stat-block-cutout' : 'aon-art--boxed'}" src="${escapeHtml(image.url)}" alt="">`
    : '';
  return `<article class="aon-${block}-block">
  <header class="aon-${block}-block-banner">
    <h4>${escapeHtml(model.name)}${actionGlyph ? ` <span class="aon-action">${escapeHtml(actionGlyph)}</span>` : ''}</h4>
    <span class="aon-level-badge">${escapeHtml(model.creature)}</span>
  </header>
  <div class="aon-${block}-block-body">
    ${art}
    ${traits ? `<div class="aon-traits">${traits}</div>` : ''}
    ${spellRowsHtml(model,kind)}
    ${model.source?`<p class="aon-stat-line"><strong>Source</strong> ${escapeHtml(model.source)}</p>`:''}
  </div>
</article>`;
}

export function buildAonFeatHtml(feat, image) {
  return aonBlockHtml('feat', featModel(feat), image);
}

export function buildAonSpellHtml(spell, image) {
  return aonBlockHtml('spell', spellModel(spell), image);
}

export function buildPf2SpellStatCardSvg(spell, artFile) {
  const model = spellModel(spell);
  return renderStatCardSvgFile({
    name: model.name,
    rows: statCardRowsFromModel(model),
    artFile,
    width: 700,
    rulesCard: true,
    source: model.source
  });
}
