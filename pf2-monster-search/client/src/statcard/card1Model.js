import { creatureCardModel } from './buildPf2StatCard.js';
import { splitCreatureCardMarkdown } from '../markdownExtract.js';
import { tokenizeStatValue } from './pf2eActionIcons.js';

const CORE = new Set(['Perception','Languages','Skills','Str','Dex','Con','Int','Wis','Cha','Items','AC','Fort','Ref','Will','HP','Immunities','Weaknesses','Resistances','Speed']);
const ACTION_PREFIX = /^(\[(?:one-action|two-actions?|three-actions?|free-action|reaction|one-to-three-actions?)\]|One to Three Actions?|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction|◆{1,3}|◇|↻|↺|>{1,3}|[123])(?=\s|$)/i;
const ACTIONS = {one:['◆','One action'],two:['◆◆','Two actions'],three:['◆◆◆','Three actions'],free:['◇','Free action'],reaction:['↺','Reaction'],variable:['1–3','One to three actions']};

export function card1Row(row) {
  const value = String(row.value ?? '');
  const match = row.kind === 'action' || ['Melee','Ranged'].includes(row.label) ? value.match(ACTION_PREFIX) : null;
  const icon = match && tokenizeStatValue(match[0], {context:'heading'}).find(token => token.icon)?.icon;
  return {...row, action: ACTIONS[icon] || null, body: icon ? value.slice(match[0].length).trimStart() : value};
}

// Rank breaks are presentation only; never split on commas or inside parentheses.
export function spellRankLines(value) {
  const text = String(value ?? '');
  const breaks = /(?:^|[;\-–—]\s*|\s+)(?=(?:\*\*)?(?:Cantrips?|Constant|At Will|\d+(?:st|nd|rd|th))\b)/gi;
  let depth = 0, scanned = 0, cursor = 0;
  const parts = [];
  for (const match of text.matchAll(breaks)) {
    for (; scanned < match.index; scanned++) {
      if (text[scanned] === '(') depth++;
      if (text[scanned] === ')') depth = Math.max(0, depth-1);
    }
    if (depth || match.index === 0) continue;
    // Keep punctuation in the preceding line so no source text is discarded.
    const end = match.index + match[0].length;
    if (text.slice(cursor,end).trim()) parts.push(text.slice(cursor,end).trim());
    cursor = end;
  }
  if (text.slice(cursor).trim()) parts.push(text.slice(cursor).trim());
  return parts;
}

export function card1Model(monster) {
  const model = creatureCardModel(monster);
  const {description} = splitCreatureCardMarkdown(monster.RawMD ?? monster.rawMD ?? '');
  const rows = model.rows.map(card1Row);
  return {...model, description, rows,
    front: rows.filter(row => CORE.has(row.label)),
    back: rows.filter(row => !CORE.has(row.label))};
}
