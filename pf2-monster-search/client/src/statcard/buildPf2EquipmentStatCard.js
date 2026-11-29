import { cleanStatText, statCardRowsFromModel } from './statCardModel.js';
import { renderStatCardSvgFile } from './statCardImage.js';

function field(item, name) {
  const value = item?.[name];
  if (value == null) return '';
  return cleanStatText(value);
}

function titleCase(value) {
  return String(value ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function addRow(rows, label, value, kind = 'field') {
  const cleaned = cleanStatText(value);
  if (cleaned && cleaned !== '-') rows.push({ label, value: cleaned, kind });
}

// Item description markup. A title line is ignored. **Label** value lines are fields.
// Item and Traits set the card header. A blank line ends a field. The rest is the body.
//
// **Item** 2
// **Traits** Uncommon, Fire, Magical, Invested
// **Price** 30 gp
// **Bulk** L
// **Usage** worn
// **Activate** [one-action] (concentrate); Frequency once per day; Effect ...
//
// A blackened copper pendant...
const MARKUP_FIELDS = /^(Item|Traits|Price|Bulk|Usage|Hands|Activate|Damage|AC|Hardness|HP)$/i;

export function parseItemMarkup(raw) {
  const fields = {};
  const bodyRows = [];
  let pending = null;
  function flush() {
    if (!pending) return;
    const value = cleanStatText(pending.parts.join(' ').replace(/;\s*$/, ''));
    if (value) {
      if (pending.kind === 'field') fields[pending.label.toLowerCase()] = value;
      else bodyRows.push({ label: pending.label, value, kind: pending.kind });
    }
    pending = null;
  }
  // Split only recognized bold labels, so emphasis inside ordinary prose is preserved.
  const lines = String(raw ?? '').replace(/\r/g, '')
    .replace(/([^\n])[^\S\n]*;?[^\S\n]*(?=\*\*(?:Price|Bulk|Usage|Hands|Frequency|Trigger|Requirements|Effect)\*\*)/gi, '$1\n')
    .split('\n');
  for (const line of lines) {
    if (/^\s*---\s*$/.test(line) || /^\s*#\s+/.test(line)) { flush(); continue; }
    const itemHeading = line.match(/^\s*Item\s+(\d+)\s*$/i);
    if (itemHeading) { flush(); fields.item = itemHeading[1]; continue; }
    if (!line.trim()) { flush(); continue; }
    const bold = line.match(/^\s*\*\*([^*]+)\*\*\s*(.*)$/);
    if (bold) {
      const label = bold[1].trim();
      const activation = /^Activate(?:\s*[-—–:]\s*.+)?$/i.test(label);
      const detail = /^(Frequency|Trigger|Requirements|Effect)$/i.test(label);
      if (activation || detail || MARKUP_FIELDS.test(label)) {
        flush();
        pending = { label, parts: [bold[2]], kind: activation ? 'item-activation' : detail ? 'item-detail' : 'field' };
        continue;
      }
    }
    if (!pending) pending = { label: '', parts: [], kind: 'item-prose' };
    pending.parts.push(line.trim());
  }
  flush();
  return { fields, bodyRows };
}

function traitList(value) {
  return String(value ?? '')
    .split(/[,;]/)
    .map((part) => titleCase(cleanStatText(part)))
    .filter((part) => part && part.toLowerCase() !== 'common');
}

export function equipmentModel(item) {
  const name = field(item, 'Name') || 'Item';
  const markup = parseItemMarkup(item?.RawMD ?? item?.rawMD ?? item?.Description ?? item?.Summary);
  const level = markup.fields.item ?? item?.Level ?? item?.level;
  const levelLabel = level != null && String(level).trim() !== ''
    ? (/^item\b/i.test(String(level)) ? titleCase(level) : `Item ${level}`)
    : 'Item';
  const traits = markup.fields.traits
    ? traitList(markup.fields.traits)
    : traitList([field(item, 'Rarity'), field(item, 'Traits'), field(item, 'ItemCategory'), field(item, 'ItemSubcategory')].filter(Boolean).join(', '));
  const rows = [];
  addRow(rows, 'Price', markup.fields.price || field(item, 'PriceText') || field(item, 'PriceCp'));
  addRow(rows, 'Bulk', markup.fields.bulk || field(item, 'BulkText') || field(item, 'BulkValue'));
  addRow(rows, 'Usage', markup.fields.usage || field(item, 'Usage'));
  addRow(rows, 'Hands', markup.fields.hands);
  addRow(rows, 'Damage', markup.fields.damage || field(item, 'Damage'));
  addRow(rows, 'AC', markup.fields.ac || field(item, 'AC'));
  addRow(rows, 'Hardness', markup.fields.hardness || field(item, 'Hardness'));
  addRow(rows, 'HP', markup.fields.hp || field(item, 'HP'));
  rows.push(...markup.bodyRows);
  return {
    name,
    creature: levelLabel,
    traits,
    rows
  };
}

export async function buildPf2EquipmentStatCardSvg(item, artFile) {
  const model = equipmentModel(item);
  return renderStatCardSvgFile({
    name: model.name,
    rows: statCardRowsFromModel(model),
    artFile,
    width: 700
  });
}
