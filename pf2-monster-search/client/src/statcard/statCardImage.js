import { spellRankLines } from './spellRankLines.js';
import { RULE_SUBLABEL } from './ruleSublabels.js';
import { actionIconGroup, iconLayoutSize, tokenizeStatValue } from "./pf2eActionIcons.js";
import { bodyLineRight, buildArtWrapProfile } from './statCardArtLayout.js';
import { creatureArtBounds } from './statCardLayout.js';

const INK = "#171412";
const PAPER = "#f6f2e9";
const RULE = "#615a52";
const CHIP_COLORS = ["#77716b", "#8a847e", "#514b46", "#6f6963", "#5e5852"];
const BODY_SIZE = 16;
const BODY_LINE_HEIGHT = 21;
const ABILITY_BODY_INDENT = 22;

function escapeXml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function estimateTextWidth(text, size, bold = false) {
  return String(text ?? "").length * size * (bold ? 0.6 : 0.57);
}

function canvasTextWidth() {
  if (typeof document === "undefined") return null;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  return (text, size, bold = false) => {
    context.font = `${bold ? "700" : "400"} ${size}px Arial, Helvetica, sans-serif`;
    return context.measureText(String(text ?? "")).width;
  };
}

function textNode({ x, y, text, size = BODY_SIZE, weight = "400", anchor = "start", fill = INK }) {
  return "<text x=\"" + x + "\" y=\"" + y + "\" text-anchor=\"" + anchor + "\" font-family=\"Arial, Helvetica, sans-serif\" font-size=\"" + size + "\" font-weight=\"" + weight + "\" fill=\"" + fill + "\">" + escapeXml(text) + "</text>";
}

function lineNode(x1, y, x2, width = 1.1) {
  return "<line x1=\"" + x1 + "\" y1=\"" + y + "\" x2=\"" + x2 + "\" y2=\"" + y + "\" stroke=\"" + RULE + "\" stroke-width=\"" + width + "\" />";
}

function imageNode(href, x, y, width, height) {
  if (!href) return "";
  return "<image href=\"" + escapeXml(href) + "\" x=\"" + x + "\" y=\"" + y + "\" width=\"" + width + "\" height=\"" + height + "\" preserveAspectRatio=\"xMidYMid meet\" />";
}

async function embeddedImage(file) {
  if (!file) return null;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const type = file.type || "image/png";
    return `data:${type};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

function chipText(value) {
  const seen = new Set();
  return String(value ?? "")
    .replace(/^(?:Creature\s+\(level unknown\)|(?:Creature|Item|Weapon|Armor|Shield|Feat|Spell|Focus)\s+[-+]?\d+\+?|Cantrip(?:\s+\d+)?|Item|Weapon|Armor|Shield|Feat|Spell|Focus)(?=\s*,|$)\s*,?\s*/i, "")
    .split(/,\s*/)
    .map((part) => part.trim())
    .filter((part) => {
      if (!part || /^Recall$/i.test(part) || /^Knowledge$/i.test(part) || /^Recall Knowledge/i.test(part)) return false;
      const key = part.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function styledUnits(fragments, creatureCard = false) {
  const units = [];
  for (const fragment of fragments) {
    if (fragment.break) {
      units.push({ break: true });
      continue;
    }
    const raw = String(fragment.text ?? "");
    if (/^\s/.test(raw) && units.length && !/^\s+$/.test(units.at(-1)?.text ?? "")) {
      units.push({ text: " ", bold: fragment.bold });
    }
    for (const token of tokenizeStatValue(raw, { context: creatureCard ? (fragment.actionHeading ? "heading" : "prose") : "legacy" })) {
      if (token.icon) units.push(token);
      else {
        const text = String(token.text ?? "");
        const parts = fragment.keepModifier
          ? (text.match(/\S+\s+[+−-]\d+[,;]?|\s+|\S+/g) || [])
          : text.split(/(\s+)/).filter(Boolean);
        for (const part of parts) units.push({ text: part, bold: fragment.bold });
      }
    }
    if (/\s$/.test(raw) && units.length && !/^\s+$/.test(units.at(-1)?.text ?? "")) {
      units.push({ text: " ", bold: fragment.bold });
    }
  }
  return units;
}

function unitWidth(unit, size, widthOf) {
  if (unit.break) return 0;
  return unit.icon ? iconLayoutSize(size) + size * 0.12 : widthOf(unit.text, size, unit.bold);
}

function wrapUnits(units, maxWidth, size, widthOf) {
  const lines = [];
  let current = [];
  let width = 0;
  for (const unit of units) {
    if (unit.break) {
      if (current.length) lines.push(current);
      current = [];
      width = 0;
      continue;
    }
    if (!unit.icon && /^\s+$/.test(unit.text) && current.length === 0) continue;
    const nextWidth = unitWidth(unit, size, widthOf);
    if (current.length && width + nextWidth > maxWidth) {
      lines.push(current);
      current = [];
      width = 0;
      if (!unit.icon && /^\s+$/.test(unit.text)) continue;
    }
    if (!unit.icon && nextWidth > maxWidth) {
      // Hard-wrap exceptionally long words without dropping characters.
      for (const character of Array.from(unit.text)) {
        const piece = { ...unit, text: character };
        const pieceWidth = unitWidth(piece, size, widthOf);
        if (current.length && width + pieceWidth > maxWidth) {
          lines.push(current);
          current = [];
          width = 0;
        }
        current.push(piece);
        width += pieceWidth;
      }
    } else {
      current.push(unit);
      width += nextWidth;
    }
  }
  if (current.length) lines.push(current);
  return lines.length ? lines : [[]];
}

function wrapUnitsDynamic(units, startY, maxWidthAtY, size, widthOf) {
  const layout = [];
  let y = startY;
  let index = 0;
  while (index < units.length) {
    if (units[index]?.break) {
      index += 1;
      continue;
    }
    const maxWidth = Math.max(48, maxWidthAtY(y));
    const lineUnits = [];
    let width = 0;
    while (index < units.length) {
      const unit = units[index];
      if (unit.break) break;
      if (!unit.icon && /^\s+$/.test(unit.text) && lineUnits.length === 0) {
        index += 1;
        continue;
      }
      const nextWidth = unitWidth(unit, size, widthOf);
      if (lineUnits.length && width + nextWidth > maxWidth) break;
      if (!unit.icon && nextWidth > maxWidth) {
        for (const character of Array.from(unit.text)) {
          const piece = { ...unit, text: character };
          const pieceWidth = unitWidth(piece, size, widthOf);
          if (lineUnits.length && width + pieceWidth > maxWidth) break;
          lineUnits.push(piece);
          width += pieceWidth;
        }
        index += 1;
        break;
      }
      lineUnits.push(unit);
      width += nextWidth;
      index += 1;
    }
    if (!lineUnits.length) break;
    layout.push({ units: lineUnits, y });
    y += BODY_LINE_HEIGHT;
  }
  return { layout, endY: y };
}

function renderUnits(parts, units, x, y, size, widthOf) {
  let cursor = x;
  let run = [];
  const flushText = () => {
    if (!run.length) return;
    const content = run.map((unit) => `<tspan font-weight="${unit.bold ? "700" : "400"}" xml:space="preserve">${escapeXml(unit.text)}</tspan>`).join("");
    parts.push(`<text x="${cursor}" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" fill="${INK}">${content}</text>`);
    cursor += run.reduce((width, unit) => width + widthOf(unit.text, size, unit.bold), 0);
    run = [];
  };
  for (const unit of units) {
    if (!unit.icon) { run.push(unit); continue; }
    flushText();
    const iconSize = iconLayoutSize(size);
    parts.push(actionIconGroup(unit.icon, cursor, y - iconSize + 3, iconSize));
    cursor += iconSize + size * 0.12;
  }
  flushText();
}

function headerLayout(name, maxWidth, widthOf) {
  for (let size = 25; size >= 18; size -= 1) {
    if (widthOf(name, size, true) <= maxWidth) return { lines: [name], size };
  }
  const lines = wrapUnits(String(name ?? "").split(/(\s+)/).filter(Boolean).map((text) => ({ text, bold: true })), maxWidth, 18, widthOf)
    .map((units) => units.map((unit) => unit.text).join("").trimEnd());
  return { lines: lines.filter(Boolean), size: 18 };
}

const DEFENSE_LABELS = new Set(["HP", "Hardness", "Thresholds", "Immunities", "Weaknesses", "Resistances"]);
function defenseFragments(rows) {
  const fragments = [];
  let hpSeen = false;
  for (const row of rows) {
    if (!DEFENSE_LABELS.has(row.label) || !String(row.value ?? "").trim()) continue;
    if (fragments.length) fragments.push(row.label === "HP" && hpSeen ? { break: true } : { text: "; " });
    fragments.push({ text: row.label + " ", bold: true }, { text: String(row.value) });
    if (row.label === "HP") hpSeen = true;
  }
  return fragments;
}

function displayRows(rows, creatureCard = false) {
  const result = [];
  const defenses = defenseFragments(rows);
  let defensesAdded = false;
  for (const row of rows) {
    const label = row.label;
    const value = String(row.value ?? "").trim();
    if ((!value && !['passive','item-section'].includes(row.kind)) || label === "Type" || label === "Flavor") continue;
    if (DEFENSE_LABELS.has(label)) {
      if (!defensesAdded && defenses.length) {
        result.push({ label: "", fragments: defenses, kind: "defense" });
        defensesAdded = true;
      }
      continue;
    }
    if (label === "Abilities") {
      result.push({ label: "", value: value.replace(/,\s*(?=(?:Str|Dex|Con|Int|Wis|Cha)\b)/g, "; "), kind: "abilities" });
      continue;
    }
    if (creatureCard && /\b(?:Spells|Rituals)$/i.test(label)) {
      spellRankLines(value).forEach((part, index) => result.push({
        label: index === 0 ? label : "",
        value: part,
        kind: "spell-list",
        rankContinuation: index > 0,
      }));
      continue;
    }
    if (!creatureCard && /\b(?:Spells|Rituals)$/i.test(label)) {
      spellRankLines(value).forEach((part, index) => result.push({
        label: index === 0 ? label : "",
        value: part,
        kind: row.kind ?? "spell-list",
        rankContinuation: index > 0,
      }));
      continue;
    }
    result.push({ label, value, kind: row.kind ?? (label ? label.toLocaleLowerCase() : "ability") });
  }
  return result;
}

function proseFragments(value) {
  const pieces = [];
  const marker = /\b(Critical Success|Critical Failure|Success|Failure|Frequency|Effect)\b/g;
  let cursor = 0;
  for (const match of value.matchAll(marker)) {
    const index = match.index ?? 0;
    if (index > cursor) pieces.push({ text: value.slice(cursor, index) });
    pieces.push({ break: true }, { text: match[0] + " ", bold: true });
    cursor = index + match[0].length;
  }
  if (cursor < value.length) pieces.push({ text: value.slice(cursor) });
  return pieces;
}

function rowFragments(row, creatureCard = false, rulesCard = false) {
  if (row.fragments) return row.fragments;
  const fragments = [];
  if (rulesCard && row.kind === 'item-action-tier') fragments.push({text:row.label+' ', actionHeading:true});
  else if (row.label) fragments.push({ text: row.label + " ", bold: true });
  if (creatureCard || rulesCard) {
    const heading = row.kind === "action" || ["Melee", "Ranged"].includes(row.label) || (rulesCard && (row.kind === "item-activation" || /^(Cast|Action)$/i.test(row.label)));
    const marker = /^(\[(?:one-action|two-actions?|three-actions?|free-action|reaction|one-to-three-actions?)\]|One to Three Actions?|Single Action|One Action|Two Actions?|Three Actions?|Free Action|Reaction|◆{1,3}|◇|↺|↻|>{1,3}|[123])(?=\s|$)/i;
    let body = rulesCard ? row.value.replace(/^(?:Single|One) Action to Three Actions?\b/i,'One to Three Actions') : row.value;
    const match=heading&&!(rulesCard&&/^(?:[123]\s+(?:rounds?|minutes?|hours?|days?|weeks?|months?|years?)\b|Single Action or more Actions\b)/i.test(body))?body.match(marker):null;
    if (match) {
      fragments.push({ text: match[0] + " ", actionHeading: true });
      body = body.slice(match[0].length).trimStart();
    }
    for (const part of body.split(/(\*\*[^*]+\*\*)/g).filter(Boolean)) {
      if (part.startsWith("**") && part.endsWith("**")) {
        const label = part.slice(2, -2);
        if (RULE_SUBLABEL.test(label)) fragments.push({ break: true });
        fragments.push({ text: label, bold: true });
      } else fragments.push({ text: part, keepModifier: row.label === "Skills" });
    }
    return fragments;
  }
  if (!row.label) {
    const actionMatch = row.value.match(/^(.{1,72}?)\s+((?:>{1,3}|◆{1,3}|◇|↻|↺|[123]|Single Action|Two Actions|Three Actions|Free Action|Reaction))(\s*\([^)]*\))?\s*(.*)$/);
    if (actionMatch) {
      fragments.push(
        { text: actionMatch[1], bold: true },
        { text: " " + actionMatch[2] + (actionMatch[3] ?? "") }
      );
      if (actionMatch[4]) fragments.push({ break: true }, ...proseFragments(actionMatch[4]));
      return fragments;
    }
    const match = row.value.match(/^(.{1,64}?)(?=\s+(?:>{1,3}|◆{1,3}|◇|↻|↺|[123]|Single Action|Two Actions|Three Actions|Free Action|Reaction))/);
    if (match) {
      fragments.push({ text: match[1], bold: true }, { text: row.value.slice(match[1].length) });
      return fragments;
    }
  }
  fragments.push({ text: row.value });
  return fragments;
}

export async function renderStatCardSvgFile({ header, name, rows, tokenFile, artFile, source, creatureCard = false, rulesCard = false, width = 1400, measureText } = {}) {
  const widthOf = measureText ?? canvasTextWidth() ?? estimateTextWidth;
  const tokenData = await embeddedImage(tokenFile);
  const artData = await embeddedImage(artFile);
  const left = 18;
  const right = width - 18;
  const typeValue = String(rows.find((row) => row.label === "Type")?.value ?? "");
  const framedArt = /^(?:Item|Weapon|Armor|Shield|Feat|Spell|Focus|Cantrip)(?:\s|,|$)/i.test(typeValue);
  const itemArtSize = Math.min(226, Math.floor(width * 0.32));
  const artBounds = artData ? (framedArt ? { x: right - itemArtSize, y: 18, width: itemArtSize, height: itemArtSize } : creatureArtBounds(width)) : null;
  const topRight = artBounds ? artBounds.x - 16 : right;
  const artWrap = artData ? await buildArtWrapProfile(artData, artBounds, right) : null;
  const showArtFrame = Boolean(artData && !artWrap?.transparent);
  const typeRow = rows.find((row) => row.label === "Type");
  const creatureType = String(typeRow?.value ?? "").match(/^(?:Creature(?:\s+[-+]?\d+|\s+\(level unknown\))|(?:Item|Weapon|Armor|Shield)(?:\s+[-+]?\d+\+?)?|Feat(?:\s+[-+]?\d+)?|Spell(?:\s+[-+]?\d+)?|Focus(?:\s+[-+]?\d+)?|Cantrip(?:\s+\d+)?)(?=\s*,|$)/i)?.[0] ?? "";
  const traits = chipText(typeRow?.value);
  const bodyRows = displayRows(rows, creatureCard);
  const content = [];
  const lineRightAt = (y) => bodyLineRight(y, artBounds, topRight, right, artWrap);

  if (artData) {
    if (showArtFrame) {
      content.push("<rect id=\"stat-card-art-frame\" x=\"" + artBounds.x + "\" y=\"" + artBounds.y + "\" width=\"" + artBounds.width + "\" height=\"" + artBounds.height + "\" fill=\"#faf8f2\" stroke=\"" + RULE + "\" stroke-width=\"1.5\" />");
    }
    content.push(imageNode(artData, artBounds.x + 6, artBounds.y + 6, artBounds.width - 12, artBounds.height - 12).replace("<image ", "<image id=\"stat-card-art\" "));
  }
  if (tokenData) content.push(imageNode(tokenData, 18, 17, 44, 44).replace("<image ", "<image id=\"stat-card-badge\" "));

  const titleLeft = tokenData ? 72 : left;
  const creatureSize = 20;
  const creatureWidth = creatureType ? widthOf(creatureType.toUpperCase(), creatureSize, true) : 0;
  const title = headerLayout(String(name ?? "").toUpperCase(), Math.max(50, topRight - titleLeft - creatureWidth - 14), widthOf);
  if (header) content.push(textNode({ x: titleLeft, y: 20, text: header, size: 12, weight: "700" }));
  title.lines.forEach((line, index) => content.push(`<text id="${index ? "stat-card-title-continuation-" + index : "stat-card-title"}" x="${titleLeft}" y="${45 + index * 22}" font-family="Arial, Helvetica, sans-serif" font-size="${title.size}" font-weight="700" fill="${INK}">${escapeXml(line)}</text>`));
  if (creatureType) content.push(`<text id="stat-card-creature" x="${topRight}" y="45" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-size="${creatureSize}" font-weight="700" fill="${INK}">${escapeXml(creatureType.toUpperCase())}</text>`);

  let y = 72 + Math.max(0, title.lines.length - 1) * 22;
  if (traits.length) {
    content.push("<g id=\"stat-card-traits\">");
    let x = left;
    for (const [index, raw] of traits.entries()) {
      const label = raw.toUpperCase();
      const chipWidth = Math.max(31, widthOf(label, 11, true) + 13);
      const traitRight = lineRightAt(y + 4);
      if (x > left && x + chipWidth > traitRight) {
        x = left;
        y += 24;
      }
      content.push("<rect x=\"" + x + "\" y=\"" + (y - 16) + "\" width=\"" + chipWidth + "\" height=\"19\" fill=\"" + CHIP_COLORS[index % CHIP_COLORS.length] + "\" />");
      content.push(textNode({ x: x + 6, y, text: label, size: 11, weight: "700", fill: "#fffdf7" }));
      x += chipWidth + 4;
    }
    content.push("</g>");
    y += 18;
  }
  content.push(lineNode(left, y - 3, lineRightAt(y), 1.8));
  y += 25;

  for (const row of bodyRows) {
    const ruleRight = lineRightAt(y);
    if (row.kind === "item-activation" || row.kind === 'item-section') {
      y += 6;
      content.push(lineNode(left, y - 10, ruleRight));
      y += 8;
    }
    if (["abilities", "ac", "speed"].includes(row.kind) || (creatureCard && row.label === "Speed")) {
      content.push(lineNode(left, y - 8, ruleRight));
      y += 12;
    }
    const firstIndent = creatureCard && row.rankContinuation ? 18 : 0;
    const continuationIndent = row.kind === "item-prose" ? 0 : row.kind.startsWith("item-") ? 12 : row.kind === "ability" ? ABILITY_BODY_INDENT : 26;
    const units = styledUnits(rowFragments(row, creatureCard, rulesCard), creatureCard || rulesCard);
    const useDynamicWrap = Boolean(artWrap?.transparent);
    if (useDynamicWrap) {
      const firstLineY = y;
      const wrapped = wrapUnitsDynamic(units, y, (lineY) => {
        const indent = lineY === firstLineY ? firstIndent : continuationIndent;
        return lineRightAt(lineY) - left - indent;
      }, BODY_SIZE, widthOf);
      for (let index = 0; index < wrapped.layout.length; index += 1) {
        const indent = index === 0 ? firstIndent : continuationIndent;
        const entry = wrapped.layout[index];
        renderUnits(content, entry.units, left + indent, entry.y, BODY_SIZE, widthOf);
      }
      y = wrapped.endY;
    } else {
      const lineWidth = ruleRight - left - Math.max(firstIndent, continuationIndent);
      const lines = wrapUnits(units, lineWidth, BODY_SIZE, widthOf);
      for (let index = 0; index < lines.length; index += 1) {
        renderUnits(content, lines[index], left + (index > 0 ? continuationIndent : firstIndent), y, BODY_SIZE, widthOf);
        y += BODY_LINE_HEIGHT;
      }
    }
    if (["ability", "action", "passive"].includes(row.kind)) y += 3;
    if (row.kind === "item-prose") y += 5;
    if (row.kind === "speed") {
      content.push(lineNode(left, y - 7, right));
      y += 10;
    }
  }

  if ((creatureCard || rulesCard) && source) {
    y = Math.max(y, artBounds ? artBounds.y + artBounds.height + 18 : y);
    y += 8;
    const lines = wrapUnits(styledUnits([{ text: "Source: " + source }], true), right - left, 12, widthOf);
    for (const line of lines) { renderUnits(content, line, left, y, 12, widthOf); y += 16; }
  }
  const minimumHeight = artBounds ? artBounds.y + artBounds.height + 18 : 170;
  const height = Math.max(minimumHeight, Math.ceil(y + 36));
  content.push("<line id=\"stat-card-final-rule\" x1=\"" + left + "\" y1=\"" + (height - 18) + "\" x2=\"" + right + "\" y2=\"" + (height - 18) + "\" stroke=\"" + RULE + "\" stroke-width=\"1.1\" />");
  const parts = [
    "<svg id=\"stat-card\" xmlns=\"http://www.w3.org/2000/svg\" width=\"" + width + "\" height=\"" + height + "\" viewBox=\"0 0 " + width + " " + height + "\"" + (artWrap?.transparent ? " data-art-wrap=\"transparent\"" : "") + ">",
    "<rect x=\"0\" y=\"0\" width=\"" + width + "\" height=\"" + height + "\" fill=\"" + PAPER + "\" />",
    "<rect x=\"1.5\" y=\"1.5\" width=\"" + (width - 3) + "\" height=\"" + (height - 3) + "\" rx=\"4\" fill=\"none\" stroke=\"" + RULE + "\" stroke-width=\"2\" />",
    ...content,
    "</svg>",
  ];
  const file = new File([parts.join("\n")], "stat-card.svg", { type: "image/svg+xml" });
  file.statCardWidth = width;
  file.statCardHeight = height;
  return file;
}

export const rasterizeStatCardPng = renderStatCardSvgFile;
