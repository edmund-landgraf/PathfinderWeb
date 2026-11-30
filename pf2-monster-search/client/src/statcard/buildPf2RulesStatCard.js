import { cleanStatText, statCardRowsFromModel } from './statCardModel.js';
import { renderStatCardSvgFile } from './statCardImage.js';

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
  const markup = parseRulesMarkup(spell?.RawMD ?? spell?.rawMD ?? spell?.Summary, SPELL_HEADER);
  const rank = spell?.Rank ?? spell?.rank;
  const spellType = field(spell, 'SpellType');
  const cantrip = /^cantrip$/i.test(spellType) || Number(rank) === 0;
  const traits = traitList([
    field(spell, 'Rarity'),
    spellType,
    markup.fields.traditions || field(spell, 'Traditions'),
    field(spell, 'Traits')
  ].filter(Boolean).join(', '));
  const rows = [];
  addRow(rows, 'Traditions', markup.fields.traditions || field(spell, 'Traditions'));
  addRow(rows, 'Cast', markup.fields.cast || field(spell, 'Actions'));
  addRow(rows, 'Range', markup.fields.range || field(spell, 'RangeText'));
  addRow(rows, 'Area', markup.fields.area || field(spell, 'Area'));
  addRow(rows, 'Targets', markup.fields.targets || field(spell, 'Targets'));
  addRow(rows, 'Defense', markup.fields.defense || markup.fields['saving throw'] || field(spell, 'Defense'));
  addRow(rows, 'Duration', markup.fields.duration || field(spell, 'Duration'));
  const used = new Set(rows.map((row) => row.label.toLowerCase()));
  for (const [key, value] of Object.entries(markup.fields)) {
    if (used.has(key)) continue;
    addRow(rows, titleCase(key), value);
  }
  rows.push(...markup.bodyRows.filter((row) => row.kind !== 'field'));
  return {
    name: field(spell, 'Name') || 'Spell',
    creature: cantrip ? 'Cantrip' : (rank != null && String(rank).trim() !== '' ? `Spell ${rank}` : 'Spell'),
    traits,
    rows
  };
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

function actionGlyphs(value) {
  return String(value ?? '')
    .replace(/\[three-actions\]/gi, '◆◆◆')
    .replace(/\[two-actions\]/gi, '◆◆')
    .replace(/\[one-action\]/gi, '◆')
    .replace(/\[reaction\]/gi, '↺')
    .replace(/\[free-action\]/gi, '◇');
}

function traitClass(name) {
  const key = name.toLowerCase();
  if (key === 'uncommon') return 'aon-trait aon-trait--uncommon';
  if (key === 'rare') return 'aon-trait aon-trait--rare';
  if (key === 'unique') return 'aon-trait aon-trait--unique';
  return 'aon-trait';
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
    const value = actionGlyphs(row.value);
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
      const components = value.replace(/^[◆◇↺\s]+/, '').trim();
      const glyphs = value.slice(0, value.length - components.length).trim();
      const wrapped = components ? ` (${components.replace(/^\(|\)$/g, '')})` : '';
      body = `${escapeHtml(glyphs)}${escapeHtml(wrapped)}`;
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
    ${lines.join('\n')}
    ${prose.slice(0, 1).join('\n')}
    ${degrees.length ? `<div class="aon-degrees">${degrees.join('')}</div>` : ''}
    ${prose.slice(1).join('\n')}
    ${special.join('\n')}
    ${heightened.join('\n')}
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
    width: 700
  });
}
