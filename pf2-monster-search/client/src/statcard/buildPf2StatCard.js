import { apiStatCardModel, findStatBlockStart, rawMdStatCardModel, statCardRowsFromModel } from './statCardModel.js';
import { splitCreatureCardMarkdown } from '../markdownExtract.js';
import { renderStatCardSvgFile } from './statCardImage.js';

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
  return {
    ...model,
    name: model.name || prepared.Name || 'Creature',
    creature: model.creature || (prepared.Level != null ? `Creature ${prepared.Level}` : ''),
    traits
  };
}

export async function buildPf2StatCardSvg(monster, artFile) {
  const model = creatureCardModel(monster);
  return renderStatCardSvgFile({
    name: model.name,
    rows: statCardRowsFromModel(model),
    artFile,
    source: model.source,
    creatureCard: true,
    width: 700
  });
}
