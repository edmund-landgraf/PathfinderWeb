const ALPHA_OPAQUE = 24;
const TEXT_GAP = 8;
const LINE_BAND = 16;

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('stat card art failed to load'));
    img.src = dataUrl;
  });
}

/** Scan RGBA for per-row wrap rights. Transparent = some pixels below alpha cutoff. */
export function wrapRightsFromAlpha(data, innerW, innerH, innerX, pageRight) {
  let hasTransparent = false;
  let hasOpaque = false;
  const lineRightByY = new Array(innerH).fill(pageRight);
  for (let y = 0; y < innerH; y += 1) {
    let minOpaqueX = innerW;
    for (let x = 0; x < innerW; x += 1) {
      const alpha = data[(y * innerW + x) * 4 + 3];
      if (alpha <= ALPHA_OPAQUE) {
        hasTransparent = true;
        continue;
      }
      hasOpaque = true;
      if (x < minOpaqueX) minOpaqueX = x;
    }
    if (minOpaqueX < innerW) {
      lineRightByY[y] = Math.min(pageRight, innerX + minOpaqueX - TEXT_GAP);
    }
  }
  return { hasTransparent, hasOpaque, lineRightByY };
}

export async function buildArtWrapProfile(dataUrl, artBounds, pageRight) {
  if (typeof document === 'undefined' || !dataUrl || !artBounds) return null;
  const pad = 6;
  const innerW = Math.max(1, artBounds.width - pad * 2);
  const innerH = Math.max(1, artBounds.height - pad * 2);
  const canvas = document.createElement('canvas');
  canvas.width = innerW;
  canvas.height = innerH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  let offsetX = 0;
  let offsetY = 0;
  try {
    const img = await loadImage(dataUrl);
    let drawW = innerW;
    let drawH = innerH;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      const scale = Math.min(innerW / img.naturalWidth, innerH / img.naturalHeight);
      drawW = img.naturalWidth * scale;
      drawH = img.naturalHeight * scale;
      offsetX = (innerW - drawW) / 2;
      offsetY = (innerH - drawH) / 2;
    }
    ctx.clearRect(0, 0, innerW, innerH);
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  } catch {
    return null;
  }
  const { data } = ctx.getImageData(0, 0, innerW, innerH);
  const scanned = wrapRightsFromAlpha(data, innerW, innerH, artBounds.x + pad, pageRight);
  const gif = /^data:image\/gif/i.test(String(dataUrl));
  const transparent = (scanned.hasTransparent && scanned.hasOpaque) || (gif && scanned.hasTransparent);
  if (!transparent) return { transparent: false, lineRightByY: null, innerY0: artBounds.y + pad };
  return { transparent: true, lineRightByY: scanned.lineRightByY, innerY0: artBounds.y + pad };
}

export function bodyLineRight(y, artBounds, topRight, pageRight, artWrap) {
  if (!artBounds) return pageRight;
  if (artWrap?.transparent && artWrap.lineRightByY) {
    let wrapped = pageRight;
    let hit = false;
    for (let dy = -2; dy < LINE_BAND; dy += 1) {
      const innerY = Math.round(y - artWrap.innerY0 + dy);
      if (innerY < 0 || innerY >= artWrap.lineRightByY.length) continue;
      hit = true;
      wrapped = Math.min(wrapped, artWrap.lineRightByY[innerY]);
    }
    if (hit && wrapped < pageRight) return wrapped;
  }
  if (y < artBounds.y + artBounds.height + 8) return topRight;
  return pageRight;
}
