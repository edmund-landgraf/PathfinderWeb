import { normalizePf2eActionTokens, decodeHtmlEntities } from "./pf2eActionIcons.js";
import { RULE_SUBLABEL } from "./ruleSublabels.js";

const ABILITY_LABELS = new Set(["Str", "Dex", "Con", "Int", "Wis", "Cha"]);
const SAVE_LABELS = new Set(["Fort", "Ref", "Will"]);
const FIELD_LABELS = new Set([
  "Perception", "Languages", "Skills", "Str", "Dex", "Con", "Int", "Wis", "Cha",
  "AC", "Fort", "Ref", "Will", "HP", "Immunities", "Weaknesses", "Resistances",
  "Speed", "Melee", "Ranged", "Items", "Spells", "Rituals", "Hardness", "Thresholds", "All Saves",
]);

function isFieldLabel(label) {
  return FIELD_LABELS.has(label) || /\b(?:Spells|Rituals)$/i.test(label);
}

export function tidyStatValue(value) {
  return decodeHtmlEntities(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, " ")
    .replace(/(?<=\d)\s+(?=(?:st|nd|rd|th)\b)/gi, "")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/[\uFF0C\u3001]/g, ",")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/,{2,}/g, ",")
    .replace(/;{2,}/g, ";")
    .replace(/\s+/g, " ")
    .replace(/^[:\s;,]+/, "")
    .replace(/[;,\s]+$/, "")
    .trim();
}

export function stripPf2Links(value) {
  return String(value ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, " $1 ")
    .replace(/https?:\/\/[^\s)]+/gi, " ")
    .replace(/\/?[A-Za-z0-9._/-]+\.aspx(?:\?[^\s)]+)?/gi, " ")
    .replace(/\]\([^)]*$/g, " ");
}

export function cleanStatText(value) {
  return tidyStatValue(stripPf2Links(decodeHtmlEntities(value).replace(/(?<=\d)\*\*(?=\d+d\d+\b)/gi,' **').replace(/(?<!\w)_\s*(\[[^\]]+\]\([^)]*\))\s*_(?!\w)/g,"$1")).replace(/<\/?[a-z][^>]*>/gi, " ").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "$1").replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1"));
}

function cleanInline(value) {
  return cleanStatText(value);
}

function titleCase(value) {
  return String(value ?? "").split(/\s+/).filter(Boolean).map((word) => /^(?:LG|NG|CG|LN|N|CN|LE|NE|CE)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1).toLocaleLowerCase()).join(" ");
}

function signed(value) {
  if (value == null || typeof value === "boolean" || String(value).trim() === "") return "";
  const number = Number(value);
  return Number.isFinite(number) ? (number >= 0 ? `+${number}` : String(number)) : tidyStatValue(value);
}

function readableValue(value) {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(readableValue).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const entries = Object.entries(value).filter(([, amount]) => amount != null && amount !== "");
    return entries.map(([name, amount]) => `${name} ${readableValue(amount)}`).join(", ");
  }
  const raw = String(value).trim();
  if (!raw || raw === "." || /^and weaknesses\.?$/i.test(raw) || raw === "{}") return "";
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return readableValue(parsed);
  } catch {
    // Plain stat text, not JSON.
  }
  return tidyStatValue(raw);
}

function addRow(rows, label, value, kind = "field") {
  const cleaned = cleanStatText(value);
  if (cleaned) rows.push({ label, value: cleaned, kind });
}

function model(name, creature, traits, source, rows) {
  return {
    name: String(name ?? "Monster"),
    creature: creature || "",
    traits: [...new Set(traits.filter(Boolean))],
    source: source || "",
    rows,
  };
}

export function structuredStatCardModel(row) {
  const traits = [row?.Rarity ?? row?.rarity, row?.Alignment ?? row?.alignment, row?.Size ?? row?.size, row?.Family ?? row?.family]
    .map((value) => readableValue(value))
    .filter(Boolean)
    .map(titleCase);
  const rows = [];
  addRow(rows, "Perception", [signed(row?.Perception ?? row?.perception), readableValue(row?.Senses ?? row?.senses)].filter(Boolean).join("; "));
  addRow(rows, "Languages", readableValue(row?.Languages ?? row?.languages));
  addRow(rows, "Skills", readableValue(row?.Skills ?? row?.skills));
  for (const label of ["Str", "Dex", "Con", "Int", "Wis", "Cha"]) addRow(rows, label, signed(row?.[`${label}Mod`] ?? row?.[`${label.toLowerCase()}Mod`]));
  addRow(rows, "AC", readableValue(row?.AC ?? row?.ac));
  addRow(rows, "Fort", signed(row?.Fortitude ?? row?.fortitude));
  addRow(rows, "Ref", signed(row?.Reflex ?? row?.reflex));
  addRow(rows, "Will", signed(row?.Will ?? row?.will));
  addRow(rows, "HP", readableValue(row?.HP ?? row?.hp));
  for (const label of ["Immunities", "Weaknesses", "Resistances", "Speed", "Items"]) {
    addRow(rows, label, readableValue(row?.[label] ?? row?.[label.toLowerCase()]));
  }
  const level = row?.Level ?? row?.level;
  const sourceBook = readableValue(row?.SourceBook ?? row?.sourceBook);
  const sourcePage = readableValue(row?.SourcePage ?? row?.sourcePage);
  return model(row?.Name ?? row?.name, level != null && String(level).trim() !== "" && Number.isFinite(Number(level)) ? `Creature ${level}` : "", traits, [sourceBook, sourcePage ? `pg. ${sourcePage}` : ""].filter(Boolean).join(" "), rows);
}

const MERGE_LIST_LABELS = new Set(["Skills", "Languages", "Speed", "Immunities", "Weaknesses", "Resistances", "Items"]);
const MERGE_QUALIFIER_LABELS = new Set(["Perception", "AC", "Fort", "Ref", "Will", "HP", ...MERGE_LIST_LABELS]);

function tokenizeMergeParts(value) {
  return String(value ?? "")
    .split(/[,;]/)
    .map((part) => tidyStatValue(part))
    .filter(Boolean);
}

function mergeTokenKey(part) {
  return tidyStatValue(part).toLowerCase().replace(/\s*[+\u2212\u2013-]\d+.*$/, "").trim();
}

function appendMissingListParts(markdown, column) {
  const md = tidyStatValue(markdown);
  const seen = new Set(tokenizeMergeParts(md).map(mergeTokenKey).filter(Boolean));
  const extras = tokenizeMergeParts(column).filter((part) => {
    const key = mergeTokenKey(part);
    return key && !seen.has(key) && !md.toLowerCase().includes(part.toLowerCase());
  });
  return extras.length ? `${md}, ${extras.join(", ")}` : md;
}

function hasStatModifier(value) {
  return /(?:^|[\s,;])[+\u2212\u2013-]\d/.test(String(value ?? ""));
}

function hasQualifier(value) {
  const text = String(value ?? "");
  return /[;(]/.test(text) || /\b(?:feet|foot|swim|fly|climb|burrow)\b/i.test(text);
}

/** Prefer markdown when it is richer; fill missing SQL tokens without dropping md qualifiers (AMBA skillsLine / hpValue). */
export function mergeColumnIntoMarkdown(label, markdown, column) {
  const md = tidyStatValue(markdown);
  const col = tidyStatValue(column);
  if (!col) return md;
  if (!md) return col;
  if (md === col) return md;
  const mdHasMod = hasStatModifier(md);
  const colHasMod = hasStatModifier(col);
  if (label === "Skills") {
    // AMBA skillsLine: RawMD wins when it carries modifiers.
    if (mdHasMod) return md;
    return colHasMod ? col : md;
  }
  if (label === "Perception") {
    if (hasQualifier(md) && md.length >= col.length) return md;
    if (!/;\s*\S/.test(md) && col.includes(";")) return md.includes(col) ? md : [md, col.replace(/^[+\u2212\u2013-]?\d+\s*;\s*/, "")].filter(Boolean).join("; ");
    const extra = tokenizeMergeParts(col.split(/;\s*/).slice(1).join("; ")).filter((part) => part && !md.toLowerCase().includes(part.toLowerCase()));
    if (extra.length && !hasQualifier(md)) return [md, ...extra].join("; ");
    return md;
  }
  if (MERGE_LIST_LABELS.has(label)) {
    if (/\b(?:Immunities|Weaknesses|Resistances|HP|AC|Speed)\b/i.test(col) && !new RegExp(`^${label}\\b`, "i").test(col)) {
      return md;
    }
    if (label === "Skills" && !mdHasMod && colHasMod) return col;
    const merged = appendMissingListParts(md, col);
    if (merged !== md) return merged;
    if (!hasQualifier(md) && !mdHasMod && (hasQualifier(col) || colHasMod) && col.length > md.length) return col;
    return md;
  }
  if (MERGE_QUALIFIER_LABELS.has(label)) {
    if (hasQualifier(md) || md.length > col.length) return md;
    if (hasQualifier(col) && !hasQualifier(md)) return col;
    return md;
  }
  return md;
}

export function apiStatCardModel(row) {
  const structured = structuredStatCardModel(row);
  const raw = rawMdStatCardModel(row?.RawMD ?? row?.rawMD, row?.Name ?? row?.name);
  if (!raw.rows.length) return structured;
  // Preserve the source stat block's ordering and qualifiers. Use structured
  // fields only to fill absent labels, not to replace more complete raw text.
  const seen = new Set(raw.rows.filter((entry) => entry.kind === "field").map((entry) => entry.label));
  const rows = [...raw.rows];
  const sensesFromColumn = readableValue(row?.Senses ?? row?.senses);
  const rawPerception = rows.find((entry) => entry.label === "Perception");
  if (rawPerception && sensesFromColumn && !rawPerception.value.includes(sensesFromColumn) && !/;\s*\S/.test(rawPerception.value)) {
    rawPerception.value = [rawPerception.value, sensesFromColumn].filter(Boolean).join("; ");
  }
  const structuredByLabel = new Map(structured.rows.filter((entry) => entry.kind === "field").map((entry) => [entry.label, entry]));
  const mergedLabels = new Set();
  for (const entry of rows) {
    if (entry.kind !== "field") continue;
    if (mergedLabels.has(entry.label)) continue;
    const column = structuredByLabel.get(entry.label);
    if (!column) continue;
    mergedLabels.add(entry.label);
    entry.value = mergeColumnIntoMarkdown(entry.label, entry.value, column.value);
  }
  for (const entry of structured.rows) {
    if (seen.has(entry.label)) continue;
    const index = rows.findIndex((existing) => {
      if (existing.kind !== "field") return false;
      const position = structured.rows.findIndex((candidate) => candidate.label === existing.label);
      return position > structured.rows.indexOf(entry);
    });
    if (index >= 0) rows.splice(index, 0, entry);
    else {
      const firstAttack = rows.findIndex((existing) => ["Melee", "Ranged"].includes(existing.label) || /\bSpells$/i.test(existing.label));
      if (firstAttack >= 0) rows.splice(firstAttack, 0, entry);
      else rows.push(entry);
    }
  }
  return { ...structured, name: row?.Name ?? row?.name ?? raw.name, creature: raw.creature || structured.creature, source: raw.source || structured.source, rows };
}

const LEVEL_NUMBER = "[-+\\u2212\\u2013]?\\d+";
const LEVEL_ON_HEADING = new RegExp(`\\b(?:Creature|Hazard|NPC)\\s+${LEVEL_NUMBER}\\b`, "i");
const LEVEL_ON_OWN_LINE = new RegExp(`^(?:Creature|Hazard|NPC|Level)\\s+${LEVEL_NUMBER}\\b`, "i");
const STAT_FIELD_LINE = /^\s*\*\*(?:Perception|Languages|Skills|Str|Dex|Con|Int|Wis|Cha|AC|Fort|Ref|Will|HP|Speed|Melee|Ranged|Source|Immunities|Weaknesses|Resistances)\*\*/i;

function nextContentIndex(lines, index) {
  let next = index + 1;
  while (next < lines.length && !lines[next].trim()) next += 1;
  return next;
}

export function statBlockHeadingDepth(lines, start) {
  const match = String(lines[start.index] ?? "").match(/^(#+)/);
  return match ? match[1].length : 2;
}

export function isPeerStatBlockHeading(line, depth) {
  const match = String(line ?? "").match(/^\s*(#{1,6})\s+/);
  return Boolean(match && match[1].length === depth && LEVEL_ON_HEADING.test(line));
}

export function findStatBlockStart(lines) {
  for (let index = 0; index < lines.length; index += 1) {
    if (/^#{1,3}\s+\S/.test(lines[index]) && LEVEL_ON_HEADING.test(lines[index])) return { index, levelLine: -1 };
  }
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^#{1,3}\s+\S/.test(lines[index])) continue;
    const levelLine = nextContentIndex(lines, index);
    if (LEVEL_ON_OWN_LINE.test(String(lines[levelLine] ?? "").trim())) return { index, levelLine };
  }
  const field = lines.findIndex((line) => STAT_FIELD_LINE.test(line) || /^\s*(?:---|\*\*\*|___)\s*$/.test(line));
  if (field < 0) return null;
  let index = field;
  for (let cursor = field; cursor >= 0; cursor -= 1) {
    if (/^#{1,3}\s+\S/.test(lines[cursor])) {
      index = cursor;
      break;
    }
  }
  return { index, levelLine: -1 };
}

function boldSegments(line) {
  line = line.replace(/\[\*\*([^*\n]+)\*\*\]\([^)\n]+\)/g,(_,label)=>' **'+label+'**');
  line = line.replace(/^\s*[-*]\s+(?=\*\*)/, "");
  if (!/^\s*\*\*[^*]+\*\*/.test(line)) return null;
  const parts = [];
  const marks = line.matchAll(/\*\*([^*]+)\*\*/g);
  let last = 0;
  for (const mark of marks) {
    if (parts.length) parts[parts.length - 1].value += line.slice(last, mark.index);
    parts.push({ label: mark[1], value: "" });
    last = mark.index + mark[0].length;
  }
  if (!parts.length) return null;
  parts[parts.length - 1].value += line.slice(last);
  return parts.map((part) => ({ label: cleanInline(part.label), value: cleanInline(part.value) }));
}

function actionKind(rest) {
  return /^(?:One to Three Actions?|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction|◆{1,3}|◇|↻|↺|>{1,3}|[123])(?=\s|$)/i.test(rest.trim()) ? "action" : "passive";
}

function parseHeader(line, fallbackName, followingLine = "") {
  const cleaned = cleanInline(line.replace(/^#{1,3}\s+/, ""));
  const creatureLine = cleanInline(followingLine);
  const combined = LEVEL_ON_OWN_LINE.test(creatureLine) ? `${cleaned} ${creatureLine}` : cleaned;
  const match = combined.match(new RegExp(`^(.*?)\\s+((?:Creature|Hazard|NPC)|Level)\\s+(${LEVEL_NUMBER})\\b`, "i"));
  const name = tidyStatValue(match?.[1] || fallbackName);
  const kind = /^level$/i.test(match?.[2] ?? "") ? "Creature" : (match?.[2] || "Creature");
  const level = match ? String(match[3]).replace(/[\u2212\u2013]/g, "-") : "";
  const creature = match ? `${kind.charAt(0).toUpperCase()}${kind.slice(1).toLowerCase()} ${level}` : "";
  return { name, creature };
}

function traitWords(text) {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 6 || text.length > 48 || /[.!?:]/.test(text)) return null;
  if (words.some((word) => !/^[A-Za-z][A-Za-z'-]*$/.test(word))) return null;
  return words.map(titleCase);
}

export function rawMdStatCardModel(rawMd, fallbackName) {
  const lines = String(rawMd ?? "").replace(/\r\n?/g, "\n").split("\n");
  const start = findStatBlockStart(lines);
  if (!start) return model(fallbackName, "", [], "", []);
  const hasHeading = /^#{1,3}\s+/.test(lines[start.index]);
  const header = hasHeading ? parseHeader(lines[start.index], fallbackName, start.levelLine >= 0 ? lines[start.levelLine] : "") : { name: fallbackName, creature: "" };
  const rows = [];
  const traits = [];
  let source = "";
  let beforeSource = true;
  let pending = null;
  let broke = false;

  function flush() {
    if (!pending) return;
    let value = tidyStatValue(pending.value);
    if (ABILITY_LABELS.has(pending.label) || SAVE_LABELS.has(pending.label)) value = value.replace(/(^|[\s,])(?:–|−)(?=\d)/g, "$1-");
    // AoN uses this spelling for activities with variable costs.
    value = value.replace(/^(?:Single|One) Action to Three Actions?\b/i, "One to Three Actions");
    if (pending.kind === "passive" && actionKind(normalizePf2eActionTokens(value)) === "action") pending.kind = "action";
    if (pending.kind === "action" || pending.kind === "passive") {
      // Compact HTML imports sometimes omit bold on explicitly delimited sublabels.
      value = value.replace(/^((?:One to Three Actions?|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction)(?:\s+\([^)]*\))?)\s+(Trigger|Requirements?|Frequency|Effect)\s+/i, "$1 **$2** ")
        .replace(/;\s+(Trigger|Requirements?|Frequency|Effect)\s+/g, "; **$1** ");
    }
    // Demiplane-style inline rows can have only the first label bold.
    const marker = ABILITY_LABELS.has(pending.label)
      ? /,\s*(Str|Dex|Con|Int|Wis|Cha)\s+(?=[+−–-]?\d)/g
      : /^(?:AC|Fort|Ref|Will|HP|Immunities|Weaknesses|Resistances|Hardness|Thresholds)$/.test(pending.label)
        ? /[;,]\s*(AC|Fort|Ref|Will|HP|Immunities|Weaknesses|Resistances|Hardness|Thresholds)\s+/g : null;
    let label = pending.label, cursor = 0, depth = 0, scanned = 0;
    function pushPart(label, text) {
      let part = tidyStatValue(text);
      if (ABILITY_LABELS.has(label) || SAVE_LABELS.has(label)) part = part.replace(/^[–−](?=\d)/, "-");
      if (SAVE_LABELS.has(label)) {
        const global = part.match(/^(.*?)[;\s]+([+−-]\d+\s+(?:(?:status|circumstance|item)\s+)?(?:bonus\s+)?(?:to|on)\s+all saves\b.*)$/i);
        if (global) {
          rows.push({label, value:tidyStatValue(global[1]), kind:pending.kind});
          rows.push({label:"All Saves", value:global[2], kind:"field"});
          return;
        }
      }
      if (part || pending.kind !== "field") rows.push({label, value:part, kind:pending.kind});
    }
    if (marker) for (const match of value.matchAll(marker)) {
      for (; scanned < match.index; scanned++) {
        if (value[scanned] === "(") depth++;
        else if (value[scanned] === ")") depth = Math.max(0, depth-1);
      }
      if (depth) continue;
      pushPart(label, value.slice(cursor, match.index));
      label = match[1]; cursor = match.index + match[0].length;
    }
    pushPart(label, value.slice(cursor));
    pending = null;
  }

  for (let index = start.index + (hasHeading ? 1 : 0); index < lines.length; index += 1) {
    const line = lines[index];
    if (index === start.levelLine) continue;
    if (index > start.index && /^\s*#{1,6}\s+(?:Description|Lore|Recall Knowledge)\b/i.test(line)) break;
    if (index > start.index && /^#{1,3}\s+/.test(line) && LEVEL_ON_HEADING.test(line)) break;
    const abilityHeading = line.match(/^(#{2,6})\s+(.+)$/);
    if (abilityHeading) {
      flush();
      const title = cleanInline(abilityHeading[2]);
      // An AoN creature's next peer heading is supplemental lore or a variant,
      // not another ability of the base creature. Keep same-name rule references.
      const headingDepth = lines[start.index].match(/^#+/)?.[0].length ?? 0;
      if (hasHeading && /^#{1,3}\s+\[/.test(lines[start.index]) && abilityHeading[1].length <= headingDepth) {
        if (rows.some(row => row.label.toLowerCase() === title.toLowerCase())) {
          const reference = [];
          for (let next = index + 1; next < lines.length && !/^#{1,6}\s+/.test(lines[next]); next++) {
            const text = cleanInline(lines[next]).replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " — ");
            if (text && !/^[-—:\s]+$/.test(text)) reference.push(text);
          }
          if (reference.length) rows.push({label:title + " (reference)",value:reference.join("; "),kind:"reference"});
        }
        break;
      }
      beforeSource = false;
      pending = {label:title, value:"", kind:"passive"};
      continue;
    }
    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      flush();
      continue;
    }
    if (!line.trim()) {
      broke = true;
      continue;
    }
    if (broke && pending && !/^\s*-\s+/.test(line) && !/^\s*\*\*/.test(line)) {
      const continued = cleanInline(line);
      if (continued) pending.value = `${pending.value}${pending.value ? " " : ""}${continued}`;
      broke = false;
      continue;
    }
    broke = false;
    const bullet = beforeSource && line.match(/^\s*-\s+(.+)$/);
    if (bullet) {
      traits.push(titleCase(cleanInline(bullet[1])));
      continue;
    }
    if (pending && /^One to Three Actions\b|^Single Action to Three Actions\b/i.test(pending.value)) {
      const tier = line.trim().match(/^(?:[-*]\s+)?(?:\*\*)?(Single Action|One Action|Two Actions|Three Actions)(?:\*\*)?\s+(.+)$/i);
      if (tier) {
        pending.value += " **" + tier[1] + "** " + cleanInline(tier[2]);
        continue;
      }
    }
    const segments = boldSegments(line);
    if (segments) {
      for (const segment of segments) {
        const canonical = [...FIELD_LABELS].find((field) => field.toLowerCase() === segment.label.replace(/:$/, "").toLowerCase());
        const label = canonical || segment.label.replace(/:$/, "");
        const value = segment.value;
        if (/^Traits$/i.test(label)) {
          flush();
          traits.push(...value.split(/[,;]/).map(part => titleCase(part.trim())).filter(Boolean));
          continue;
        }
        if (/^Source$/i.test(label)) {
          flush();
          source = value;
          beforeSource = false;
          continue;
        }
        beforeSource = false;
        if (/^Damage$/i.test(label) && pending && /^(Melee|Ranged)$/i.test(pending.label)) {
          pending.value = `${pending.value}${pending.value ? "; " : ""}Damage ${value}`;
          continue;
        }
        // Keep subordinate labels and inline emphasis attached to their owner.
        if (pending && /\b(?:Spells|Rituals)$/i.test(pending.label) && /^(?:\d+(?:st|nd|rd|th)|Cantrips?|Constant|At Will)\b/i.test(label)) {
          pending.value = tidyStatValue(pending.value) + " - " + label + (value ? " " + value : "");
          continue;
        }
        if (pending && (RULE_SUBLABEL.test(label) ||
            (segment !== segments[0] && !isFieldLabel(label)))) {
          pending.value += `${pending.value ? " " : ""}**${label}**${value ? " " + value : ""}`;
          continue;
        }
        flush();
        const actionInLabel = label.match(/\s+(\[(?:one-action|two-actions?|three-actions?|free-action|reaction|one-to-three-actions?)\]|◆{1,3}|◇|↻|↺|Single Action|Two Actions|Three Actions|Free Action|Reaction)$/i);
        const actualLabel = actionInLabel ? label.slice(0, actionInLabel.index).trim() : label;
        const actualValue = actionInLabel ? (actionInLabel[1] + " " + value).trim() : value;
        pending = { label: actualLabel, value: actualValue, kind: isFieldLabel(actualLabel) ? "field" : actionKind(normalizePf2eActionTokens(actualValue)) };
      }
      continue;
    }
    const text = cleanInline(line);
    if (!text) continue;
    if (beforeSource && !pending) {
      if (/^Source\s*:/i.test(text)) {
        source = text.replace(/^Source\s*:\s*/i, "");
        beforeSource = false;
        continue;
      }
      if (LEVEL_ON_OWN_LINE.test(text)) continue;
      if (/^(?:Variant\s+\S|Elite\s+\S)/i.test(text)) {
        rows.push({label:"Variant",value:text,kind:"reference"});
        continue;
      }
      const words = traitWords(text);
      if (words) {
        traits.push(...words);
        continue;
      }
    }
    if (pending) pending.value = `${pending.value}${pending.value ? " " : ""}${text}`;
  }
  flush();
  return model(header.name || fallbackName, header.creature, traits, source, rows);
}

function modifier(value) {
  const text = tidyStatValue(value);
  return /^\d/.test(text) ? `+${text}` : text;
}

function combineRows(rows) {
  const output = [];
  let abilities = [];
  let saves = [];
  let ac = null;
  const flushAbilities = () => {
    if (abilities.length) output.push({ label: "Abilities", value: abilities.map((row) => `${row.label} ${modifier(row.value)}`).join(", "), kind: "field" });
    abilities = [];
  };
  const flushDefense = () => {
    const saveValue = saves.map((row) => `${row.label} ${modifier(row.value)}`).join(", ");
    if (ac || saveValue) output.push({ label: ac ? "AC" : "", value: [ac ? tidyStatValue(ac.value) : "", saveValue].filter(Boolean).join("; "), kind: "ac" });
    ac = null;
    saves = [];
  };
  for (const row of rows) {
    if (ABILITY_LABELS.has(row.label)) {
      flushDefense();
      abilities.push(row);
      continue;
    }
    if (row.label === "AC") {
      flushAbilities();
      flushDefense();
      ac = row;
      continue;
    }
    if (SAVE_LABELS.has(row.label)) {
      flushAbilities();
      saves.push(row);
      continue;
    }
    flushAbilities();
    flushDefense();
    output.push(row);
  }
  flushAbilities();
  flushDefense();
  return output;
}

export function statCardRowsFromModel(card) {
  const type = [card?.creature, ...(card?.traits ?? [])].filter(Boolean).join(", ");
  return [type ? { label: "Type", value: type, kind: "type" } : null, ...combineRows(card?.rows ?? [])].filter(Boolean);
}
