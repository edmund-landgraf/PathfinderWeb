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

// Same bold-label split as item cards. Header labels stay out of the body.
function parseRulesMarkup(raw, headerLabels) {
  const fields = {};
  const bodyRows = [];
  let pending = null;
  const header = new Set(headerLabels.map((label) => label.toLowerCase()));
  function flush() {
    if (!pending) return;
    const value = cleanStatText(pending.parts.join(' ').replace(/;\s*$/, ''));
    if (value) {
      if (pending.kind === 'field') fields[pending.label.toLowerCase()] = value;
      else bodyRows.push({ label: pending.label, value, kind: pending.kind });
    }
    pending = null;
  }
  const lines = String(raw ?? '').replace(/\r/g, '').split('\n');
  for (const line of lines) {
    if (/^\s*---\s*$/.test(line) || /^\s*#\s+/.test(line)) { flush(); continue; }
    if (!line.trim()) { flush(); continue; }
    const bold = line.match(/^\s*\*\*([^*]+)\*\*\s*(.*)$/);
    if (bold) {
      const label = bold[1].trim();
      const key = label.toLowerCase();
      const headerKey = [...header].find((name) => key === name || key.startsWith(`${name} `) || key.startsWith(`${name}(`));
      const activation = /^activate(?:\s*[-—–:].*)?$/i.test(label);
      const detail = /^(frequency|trigger|requirements|effect|special|critical success|success|failure|critical failure)$/i.test(key);
      if (headerKey || activation || detail) {
        flush();
        pending = {
          label: headerKey ? titleCase(label) : label,
          parts: [bold[2]],
          kind: activation ? 'item-activation' : detail ? 'item-detail' : 'field'
        };
        continue;
      }
    }
    if (!pending) pending = { label: '', parts: [], kind: 'item-prose' };
    pending.parts.push(line.trim());
  }
  flush();
  return { fields, bodyRows };
}

const FEAT_HEADER = ['Prerequisites', 'Frequency', 'Trigger', 'Requirements', 'Action'];
const SPELL_HEADER = ['Traditions', 'Cast', 'Range', 'Area', 'Targets', 'Defense', 'Duration', 'Saving Throw', 'Heightened'];

export function featModel(feat) {
  const markup = parseRulesMarkup(feat?.RawMD ?? feat?.rawMD ?? feat?.Summary, FEAT_HEADER);
  const level = feat?.Level ?? feat?.level;
  const traits = traitList([
    field(feat, 'Rarity'),
    field(feat, 'FeatType'),
    markup.fields.traits || field(feat, 'Traits')
  ].filter(Boolean).join(', '));
  const rows = [];
  addRow(rows, 'Prerequisites', markup.fields.prerequisites || field(feat, 'Prerequisites'));
  addRow(rows, 'Action', markup.fields.action || field(feat, 'Action'));
  rows.push(...markup.bodyRows.filter((row) => row.kind !== 'field'));
  return {
    name: field(feat, 'Name') || 'Feat',
    creature: level != null && String(level).trim() !== '' ? `Feat ${level}` : 'Feat',
    traits,
    rows
  };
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
  let cast=f.cast||markup.cast||field(spell,'Actions');
  cast=cast.replace(/^(?:Single|One) Action to Three Actions?\b/i,'One to Three Actions');
  const components=f.components||field(spell,'Components');
  if(components&&!cast.toLowerCase().includes(components.toLowerCase()))cast=[cast,'('+components+')'].filter(Boolean).join(' ');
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
    width: 700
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

function spellRowsHtml(model) {
  return model.rows.map(row=>{
    const label=row.label||'';
    const value=actionGlyphs(row.value,/^cast$/i.test(label));
    if(/^heightened\b/i.test(label))return '<div class="aon-spell-heightened"><div class="aon-spell-heightened-label">'+escapeHtml(label)+'</div><p>'+escapeHtml(value)+'</p></div>';
    if(/^(critical success|success|failure|critical failure)$/i.test(label))return '<div class="aon-degree"><span class="aon-degree-label">'+escapeHtml(label)+'</span><span>'+escapeHtml(value)+'</span></div>';
    if(row.kind==='item-action-tier')return '<p class="aon-stat-line"><strong>'+escapeHtml(actionGlyphs(label,true))+'</strong> '+escapeHtml(value)+'</p>';
    if(row.kind==='item-section')return '<p class="aon-stat-line"><strong>'+escapeHtml(label)+'</strong></p>';
    if(row.kind==='item-table-header')return '<p class="aon-stat-line"><strong>'+escapeHtml(label+' | '+value)+'</strong></p>';
    if(!label)return '<p class="aon-spell-text">'+escapeHtml(value)+'</p>';
    let body=escapeHtml(value);
    if(/^traditions$/i.test(label))body='<span class="aon-spell-traditions">'+escapeHtml(titleCase(value))+'</span>';
    if(/^cast$/i.test(label)){
      const m=value.match(/^(◆{1,3}|◇|↺|1–3)(?:\s*(.*))?$/);
      if(m)body=escapeHtml(m[1])+(m[2]?' ('+escapeHtml(m[2].replace(/^\(|\)$/g,''))+')':'');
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
    ${kind==='spell'?spellRowsHtml(model):[...lines,...prose.slice(0,1),degrees.length?`<div class="aon-degrees">${degrees.join('')}</div>`:'',...prose.slice(1),...special,...heightened].join('\n')}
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
