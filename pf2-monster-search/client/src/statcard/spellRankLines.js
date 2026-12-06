// Shared presentation of rank lists for the HTML and SVG creature cards.
// Preserve spell text and parentheses; discard only rank-list separators.
export function spellRankLines(value) {
  const text = String(value ?? '').trim();
  const rank = /(?:\s*[-–—;,]\s*|\s+)(?=(?:\*\*)?(?:Cantrips?|Constant|At Will|\d+(?:st|nd|rd|th)(?!\s+rank\b))\b)/gi;
  let depth = 0, scanned = 0, cursor = 0;
  const parts = [];
  for (const match of text.matchAll(rank)) {
    for (; scanned < match.index; scanned++) {
      if (text[scanned] === '(') depth++;
      else if (text[scanned] === ')') depth = Math.max(0, depth - 1);
    }
    if (depth || match.index < cursor) continue;
    const part = text.slice(cursor, match.index).trim();
    if (part) parts.push(part);
    cursor = match.index + match[0].length;
  }
  const last = text.slice(cursor).trim();
  if (last) parts.push(last);
  return parts;
}
