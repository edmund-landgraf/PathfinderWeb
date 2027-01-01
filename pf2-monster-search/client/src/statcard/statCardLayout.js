/** Default render width for creature Card 2 SVG (text area grows vs legacy 700px). */
export const CREATURE_STAT_CARD_WIDTH = 760;
/** Narrowest Card 2 reflow width (trait chips and wrap still fit). */
export const CREATURE_STAT_CARD_MIN_WIDTH = 420;
/** Creature portrait size on the default 760px Card 2. */
export const CREATURE_ART_WIDTH = 296;
export const CREATURE_ART_HEIGHT = 202;
const CREATURE_ART_RIGHT_GUTTER = 18;
const CREATURE_ART_TEXT_GAP = 16;
const CREATURE_ART_MIN_TEXT = 160;

export function creatureStatCardWidth(availableWidth) {
  const n = Number(availableWidth);
  if (!Number.isFinite(n) || n <= 0) return CREATURE_STAT_CARD_WIDTH;
  return Math.max(CREATURE_STAT_CARD_MIN_WIDTH, Math.min(CREATURE_STAT_CARD_WIDTH, Math.floor(n)));
}

/** Scale creature art with Card 2 width so a narrow card still leaves a text column. */
export function creatureArtBounds(cardWidth) {
  const width = creatureStatCardWidth(cardWidth);
  const maxArt = Math.max(120, width - CREATURE_ART_RIGHT_GUTTER - CREATURE_ART_TEXT_GAP - CREATURE_ART_MIN_TEXT);
  const scaled = Math.round(CREATURE_ART_WIDTH * (width / CREATURE_STAT_CARD_WIDTH));
  const artWidth = Math.min(CREATURE_ART_WIDTH, maxArt, scaled);
  const artHeight = Math.round(CREATURE_ART_HEIGHT * (artWidth / CREATURE_ART_WIDTH));
  return {
    x: width - CREATURE_ART_RIGHT_GUTTER - artWidth,
    y: 18,
    width: artWidth,
    height: artHeight,
  };
}
