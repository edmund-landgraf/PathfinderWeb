#!/usr/bin/env node
/**
 * Run AMBA editor-test statBlockHtml and PF2 Search stat-card models on the same custom creature.
 * Usage: node scripts/compare-custom-statblock.mjs [userMonsterId]
 * Writes HTML + text summaries under pf2-monster-search/.statblock-compare/
 */
import { config } from 'dotenv';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = resolve(serverRoot, '..');
const clientRoot = join(appRoot, 'client', 'src');
const ambaLookup = resolve(appRoot, '..', '..', '..', 'amba-editor-test', 'samples', 'pf2-lookup.js');
const outDir = join(appRoot, '.statblock-compare');

config({ path: resolve(serverRoot, '.env') });

const base = (process.env.SMOKE_API_BASE || 'http://localhost:3333').replace(/\/$/, '');
const adminSecret = process.env.ADMIN_UNLOCK_SECRET;

const ASHVINE_RAWMD = `# Ashvine Guardian
Creature 2

Medium Construct Plant

---
**Perception** +8; darkvision

**Skills** Acrobatics +8, Athletics +7, Stealth +8

**Str** +3, **Dex** +3, **Con** +2, **Int** -2, **Wis** +1, **Cha** -2

___

**AC** 18; **Fort** +8, **Ref** +10, **Will** +6

**HP** 30; **Immunities** mental, poison; **Resistances** physical 3 (except bludgeoning)

___

**Speed** 25 feet

**Melee** ◆ ash strike +10; **Damage** 1d6+3 bludgeoning

**Vinebound Movement** The guardian ignores difficult terrain.

**Vine Lash** ◆◆ The guardian makes an ash strike with a reach of 10 feet.

**Collapse** At 0 HP the guardian collapses into inert ash and brittle vines.
`;

async function api(path, { method = 'GET', cookie, body } = {}) {
  const headers = { 'x-forwarded-for': '203.0.113.99' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* binary */ }
  }
  return { response, text, json };
}

function adminCookieFrom(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : [setCookie].filter(Boolean);
  const line = list.find((item) => /^pf2_admin=/.test(String(item)));
  return line ? line.split(';')[0] : '';
}

function loadAmbaStatBlockHtml() {
  const source = readFileSync(ambaLookup, 'utf8');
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
  if (typeof sandbox.window.ambaPf2StatBlockHtml !== 'function') {
    throw new Error('ambaPf2StatBlockHtml not found after loading pf2-lookup.js');
  }
  return sandbox.window.ambaPf2StatBlockHtml;
}

function htmlToText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&middot;/g, '·')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function rowsToText(rows) {
  return rows
    .map((row) => {
      const label = row.label ? `${row.label}: ` : '';
      const value = row.value ?? row.body ?? '';
      return `${label}${value}`.trim();
    })
    .filter(Boolean)
    .join('\n');
}

function diffLines(a, b) {
  const left = a.split('\n');
  const right = b.split('\n');
  const max = Math.max(left.length, right.length);
  const onlyLeft = [];
  const onlyRight = [];
  const mismatched = [];
  for (let i = 0; i < max; i++) {
    const L = left[i] ?? '';
    const R = right[i] ?? '';
    if (L === R) continue;
    if (L && !R) onlyLeft.push(L);
    else if (R && !L) onlyRight.push(R);
    else mismatched.push({ line: i + 1, amba: L, pf2: R });
  }
  return { onlyLeft, onlyRight, mismatched };
}

async function ensureFixture(adminCookie, userMonsterId) {
  if (userMonsterId) {
    const got = await api(`/api/user-monsters/${userMonsterId}`);
    if (got.response.ok && got.json?.RawMD) return { id: userMonsterId, record: got.json, created: false };
  }
  const body = {
    name: 'Compare Ashvine (fixture)',
    level: 2,
    rarity: 'Uncommon',
    size: 'Medium',
    family: 'Construct',
    perception: 5,
    senses: 'low-light vision only in column',
    hp: 30,
    ac: 18,
    rawMD: ASHVINE_RAWMD
  };
  const created = await api('/api/user-monsters', { method: 'POST', cookie: adminCookie, body });
  if (created.response.status !== 201) {
    throw new Error(`Could not create fixture creature: ${created.text}`);
  }
  const id = created.json?.UserMonsterId ?? Math.abs(Number(created.json?.MonsterId));
  const got = await api(`/api/user-monsters/${id}`);
  return { id, record: got.json, created: true };
}

async function main() {
  if (!adminSecret || adminSecret.length < 16) {
    console.error('Set ADMIN_UNLOCK_SECRET in server/.env');
    process.exit(1);
  }
  const health = await api('/api/health');
  if (!health.json?.db) {
    console.error('API/database not ready at', base);
    process.exit(1);
  }

  const unlock = await api('/api/admin/unlock', { method: 'POST', body: { password: adminSecret } });
  if (unlock.response.status !== 200) {
    console.error('Admin unlock failed');
    process.exit(1);
  }
  const adminCookie = adminCookieFrom(unlock.response.headers.getSetCookie?.() ?? unlock.response.headers.get('set-cookie'));

  const argId = process.argv[2] ? Number(process.argv[2]) : null;
  const { id, record, created } = await ensureFixture(adminCookie, argId);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = join(outDir, `user-monster-${id}-${stamp}`);
  mkdirSync(runDir, { recursive: true });

  writeFileSync(join(runDir, 'api-record.json'), JSON.stringify(record, null, 2));

  const statBlockHtml = loadAmbaStatBlockHtml();
  const ambaHtml = statBlockHtml(record, { art: false });
  const ambaText = htmlToText(ambaHtml);

  const { card1Model } = await import(pathToFileURL(join(clientRoot, 'statcard', 'card1Model.js')));
  const { creatureCardModel, buildPf2StatCardSvg } = await import(pathToFileURL(join(clientRoot, 'statcard', 'buildPf2StatCard.js')));

  const card1 = card1Model(record);
  const card2Model = creatureCardModel(record);
  const card1Text = rowsToText(card1.rows.map((r) => ({ label: r.label, value: r.body ?? r.value })));
  const card2Text = rowsToText(card2Model.rows.map((r) => ({ label: r.label, value: r.value })));

  const svgFile = await buildPf2StatCardSvg(record, null);
  const svgMarkup = await svgFile.text();

  writeFileSync(join(runDir, 'amba-editor-test.html'), ambaHtml);
  writeFileSync(join(runDir, 'amba-editor-test.txt'), ambaText);
  writeFileSync(join(runDir, 'pf2-card1-rows.txt'), card1Text);
  writeFileSync(join(runDir, 'pf2-card2-creature-model-rows.txt'), card2Text);
  writeFileSync(join(runDir, 'pf2-card2.svg'), svgMarkup);

  const compareCard2 = diffLines(ambaText, card2Text);
  const compareCard1 = diffLines(ambaText, card1Text);

  const report = {
    userMonsterId: id,
    monsterId: record.MonsterId,
    name: record.Name,
    fixtureCreated: created,
    note: 'AMBA = amba-editor-test/samples/pf2-lookup.js statBlockHtml. PF2 Card1 = card1Model rows. PF2 Card2 = creatureCardModel rows (SVG uses same model).',
    intentionalColumnVsMarkdown: {
      perceptionInApi: record.Perception,
      sensesInApi: record.Senses,
      perceptionInRawMD: '+8; darkvision',
      pf2MergeBehavior: 'apiStatCardModel keeps RawMD Perception when present; structured fill only missing labels'
    },
    rowCounts: {
      ambaTextLines: ambaText.split('\n').length,
      card1Rows: card1.rows.length,
      card2Rows: card2Model.rows.length
    },
    card1Labels: card1.rows.map((r) => r.label).filter(Boolean),
    card2Labels: card2Model.rows.map((r) => r.label).filter(Boolean),
    card1VsAmba: compareCard1,
    card2VsAmba: compareCard2
  };
  writeFileSync(join(runDir, 'report.json'), JSON.stringify(report, null, 2));

  const summaryPath = join(runDir, 'SUMMARY.md');
  writeFileSync(summaryPath, `# Custom creature stat block comparison

- **Creature:** ${record.Name} (UserMonsterId ${id}, MonsterId ${record.MonsterId})
- **Output folder:** \`${runDir}\`

## Files
- \`amba-editor-test.html\` — AMBA TinyMCE / pf2-lookup pipeline
- \`pf2-card1-rows.txt\` — PF2 Search Card 1 (React card) row text
- \`pf2-card2-creature-model-rows.txt\` — PF2 Search Card 2 model (SVG source)
- \`pf2-card2.svg\` — rendered SVG card
- \`report.json\` — line diffs and label lists

## Quick read
Open \`amba-editor-test.html\` in a browser next to \`pf2-card2.svg\`.

### Label sets
**AMBA (from HTML structure):** traits + Perception/Skills/… + def/hp lines + RawMD extras

**PF2 Card1 labels:** ${report.card1Labels.join(', ') || '(none)'}

**PF2 Card2 labels:** ${report.card2Labels.join(', ') || '(none)'}

### Card2 vs AMBA text diff
- Lines only in AMBA: ${compareCard2.onlyLeft.length}
- Lines only in PF2 Card2: ${compareCard2.onlyRight.length}
- Same line index, different text: ${compareCard2.mismatched.length}

${compareCard2.mismatched.slice(0, 12).map((m) => `- L${m.line} AMBA: \`${m.amba}\` | PF2: \`${m.pf2}\``).join('\n')}
`);

  console.log(JSON.stringify({ ok: true, runDir, userMonsterId: id, created, summaryPath, ...report.rowCounts }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});