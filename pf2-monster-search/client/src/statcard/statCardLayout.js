/** Default render width for creature Card 2 SVG (text area grows vs legacy 700px). */
export const CREATURE_STAT_CARD_WIDTH = 760;
/** Narrowest Card 2 reflow width (trait chips and wrap still fit). */
export const CREATURE_STAT_CARD_MIN_WIDTH = 420;

export function creatureStatCardWidth(availableWidth) {
  const n = Number(availableWidth);
  if (!Number.isFinite(n) || n <= 0) return CREATURE_STAT_CARD_WIDTH;
  return Math.max(CREATURE_STAT_CARD_MIN_WIDTH, Math.min(CREATURE_STAT_CARD_WIDTH, Math.floor(n)));
}
