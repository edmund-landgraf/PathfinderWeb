/** AMBA reference: AdventureMakerByAct src/server/services/aon/aonStatBlockHtml.ts (skillsLine, hpValue). */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { creatureCardModel } from './buildPf2StatCard.js';

let cachedAmbaHtml = null;

export function findAmbaPf2LookupPath() {
  if (process.env.AMBA_PF2_LOOKUP_PATH && existsSync(process.env.AMBA_PF2_LOOKUP_PATH)) {
    return process.env.AMBA_PF2_LOOKUP_PATH;
  }
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 12; depth += 1) {
    const candidate = resolve(dir, 'amba-editor-test', 'samples', 'pf2-lookup.js');
    if (existsSync(candidate)) return candidate;
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function loadAmbaStatBlockHtml() {
  if (cachedAmbaHtml) return cachedAmbaHtml;
  const lookupPath = findAmbaPf2LookupPath();
  if (!lookupPath) {
    const err = new Error('amba-editor-test/samples/pf2-lookup.js not found (set AMBA_PF2_LOOKUP_PATH)');
    err.code = 'AMBA_LOOKUP_MISSING';
    throw err;
  }
  const source = readFileSync(lookupPath, 'utf8');
  const sandbox = {
    window: {},
    document: { querySelectorAll: () => [], addEventListener: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({ ok: false }),
    Image: function Image() {},
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'pf2-lookup.js' });
  cachedAmbaHtml = sandbox.window.ambaPf2StatBlockHtml;
  if (typeof cachedAmbaHtml !== 'function') {
    throw new Error('ambaPf2StatBlockHtml missing after loading pf2-lookup.js');
  }
  return cachedAmbaHtml;
}

export function htmlToPlainText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&middot;/g, ' · ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function ambaStrongLabels(html) {
  const labels = [];
  for (const match of String(html).matchAll(/<strong>([^<]+)<\/strong>/gi)) {
    labels.push(match[1].trim());
  }
  return labels;
}

export function pf2ModelText(record) {
  const model = creatureCardModel(record);
  const lines = model.rows
    .map((row) => {
      const label = row.label ? `${row.label}: ` : '';
      return `${label}${row.value ?? ''}`.trim();
    })
    .filter(Boolean);
  return { model, text: lines.join('\n'), labels: model.rows.map((r) => r.label).filter(Boolean) };
}

export function missingPatterns(text, patterns) {
  const missing = [];
  for (const p of patterns) {
    const re = typeof p === 'string' ? new RegExp(p, 'i') : p;
    if (!re.test(text)) missing.push(String(p));
  }
  return missing;
}

export function labelDelta(ambaLabels, pf2Labels) {
  const amba = new Set(ambaLabels.map((l) => l.toLowerCase()));
  const pf2 = new Set(pf2Labels.map((l) => l.toLowerCase()));
  return {
    onlyAmba: ambaLabels.filter((l) => !pf2.has(l.toLowerCase())),
    onlyPf2: pf2Labels.filter((l) => !amba.has(l.toLowerCase())),
  };
}

const FORMAT_CHECKS = [
  { id: 'amba-title-source-run-together', test: (ambaText) => /Creature \d+Source:/i.test(ambaText) },
  { id: 'amba-missing-saves-line', test: (ambaText, pf2Text, mustSaves) => mustSaves && /Fort\s*\+/i.test(pf2Text) && !/Fort\s*\+/i.test(ambaText) },
  { id: 'amba-missing-ability-scores', test: (ambaText, pf2Text) => /\bStr:\s*[+-]?\d/i.test(pf2Text) && !/\bStr\b.*[+-]\d/i.test(ambaText) },
  { id: 'pf2-loses-column-perception', test: (ambaText, pf2Text, record) => record?.Perception != null && record?.RawMD && /Perception.*\+8/i.test(record.RawMD) && /Perception.*\+5/i.test(ambaText) && /Perception:\s*\+8/i.test(pf2Text) },
  { id: 'pf2-drops-second-creature', test: (_a, pf2Text, _record, tier) => tier?.id === '05-second-creature-in-rawmd' && !/spear \+18/i.test(pf2Text) && !/longspear \+20/i.test(pf2Text) },
];

export function compareCreatureFixture(record, tier) {
  const statBlockHtml = loadAmbaStatBlockHtml();
  const ambaHtml = statBlockHtml(record, { art: false });
  const ambaText = htmlToPlainText(ambaHtml);
  const ambaLabels = ambaStrongLabels(ambaHtml);
  const { text: pf2Text, labels: pf2Labels, model: pf2Model } = pf2ModelText(record);
  const must = tier.mustContain ?? [];
  const delta = labelDelta(ambaLabels, pf2Labels);
  const formatIssues = [];
  for (const check of FORMAT_CHECKS) {
    if (check.test(ambaText, pf2Text, record, tier)) formatIssues.push(check.id);
  }
  return {
    tier: tier.id,
    name: tier.name,
    recordName: record.Name,
    mustContain: must,
    ambaMissing: missingPatterns(ambaText, must),
    pf2Missing: missingPatterns(pf2Text, must),
    ambaLabels,
    pf2Labels,
    labelDelta: delta,
    formatIssues,
    ambaText,
    pf2Text,
    pf2RowCount: pf2Model.rows.length,
    pf2SourceStatus: pf2Model.sourceStatus,
  };
}

export function writeParityReport(results, { appRoot }) {
  const outDir = resolve(appRoot, '.statblock-compare');
  mkdirSync(outDir, { recursive: true });
  const path = resolve(outDir, 'fixture-parity-report.json');
  writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  return path;
}