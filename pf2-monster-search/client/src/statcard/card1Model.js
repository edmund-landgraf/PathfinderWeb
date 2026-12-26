import { creatureCardModel } from './buildPf2StatCard.js';
import { findStatBlockStart, statBlockHeadingDepth } from './statCardModel.js';
import { splitCreatureCardMarkdown, looksLikeHtmlStatBlock, htmlStatBlockToText } from '../markdownExtract.js';
import { tokenizeStatValue } from './pf2eActionIcons.js';

const CORE = new Set(['Perception','Languages','Skills','Str','Dex','Con','Int','Wis','Cha','Items','AC','Fort','Ref','Will','HP','Hardness','Thresholds','All Saves','Immunities','Weaknesses','Resistances','Speed']);
const ACTION_PREFIX = /^(\[(?:one-action|two-actions?|three-actions?|free-action|reaction|one-to-three-actions?)\]|One to Three Actions?|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction|◆{1,3}|◇|↻|↺|>{1,3}|[123])(?=\s|$)/i;
const ACTIONS = {one:['◆','One action'],two:['◆◆','Two actions'],three:['◆◆◆','Three actions'],free:['◇','Free action'],reaction:['↺','Reaction'],variable:['1–3','One to three actions']};

export function card1Row(row) {
  const value = String(row.value ?? '');
  const match = row.kind === 'action' || ['Melee','Ranged'].includes(row.label) ? value.match(ACTION_PREFIX) : null;
  const icon = match && tokenizeStatValue(match[0], {context:'heading'}).find(token => token.icon)?.icon;
  return {...row, action: ACTIONS[icon] || null, body: icon ? value.slice(match[0].length).trimStart() : value};
}

export { spellRankLines } from './spellRankLines.js';

export function card1Model(monster) {
  const model = creatureCardModel(monster);
  const source = monster.RawMD ?? monster.rawMD ?? '';
  const raw = looksLikeHtmlStatBlock(source)?htmlStatBlockToText(source):source;
  const {description:leadDescription} = splitCreatureCardMarkdown(raw);
  // Preserve supplemental AoN text in the description view, not as base mechanics.
  const sourceLines = String(raw).replace(/\r\n?/g, '\n').split('\n');
  const start = findStatBlockStart(sourceLines);
  let supplemental = '';
  if (start) {
    const depth = statBlockHeadingDepth(sourceLines, start);
    const next = sourceLines.findIndex((line, index) => {
      if (index <= start.index) return false;
      const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
      if (!heading || heading[1].length !== depth) return false;
      const title = heading[2].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
      return !/^(?:Description|Lore|Recall Knowledge)\b/i.test(title);
    });
    if (next >= 0) supplemental = sourceLines.slice(next).join("\n").trim();
  }
  const description = [leadDescription, supplemental && !leadDescription.includes(supplemental) ? supplemental : ''].filter(Boolean).join('\n\n');
  const rows = model.rows.map(card1Row);
  return {...model, description, rows,
    front: rows.filter(row => CORE.has(row.label)),
    back: rows.filter(row => !CORE.has(row.label))};
}
