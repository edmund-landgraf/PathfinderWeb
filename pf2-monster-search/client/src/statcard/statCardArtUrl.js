/** Prefer transparent cutout art for Card 2 SVG wrap (#7); fall back to default portrait URL. */
export function monsterStatCardArtUrl(monster) {
  const transparent = String(monster?.ImageUrlTransparent ?? "").trim();
  if (transparent) return transparent;
  const url = String(monster?.ImageUrl ?? "").trim();
  if (!url) return "";
  const isUser = monster?.SourceType === "my monsters" || monster?.ContentType === "user generated";
  const localThumb = /\/image\/thumb(?:\?|$)/.test(url);
  if ((isUser || localThumb) && url.includes("/thumb")) {
    return url.replace("/image/thumb", "/image");
  }
  return url;
}