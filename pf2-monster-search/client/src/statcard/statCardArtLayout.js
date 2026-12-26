const ALPHA_OPAQUE = 24;

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('stat card art failed to load'));
    img.src = dataUrl;
  });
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
  let transparent = false;
  const lineRightByY = new Array(innerH).fill(pageRight);
  const innerX = artBounds.x + pad;
  const textGap = 8;
  for (let y = 0; y < innerH; y += 1) {
    let minOpaqueX = innerW;
    let rowOpaque = false;
    for (let x = 0; x < innerW; x += 1) {
      const alpha = data[(y * innerW + x) * 4 + 3];
      if (alpha <= ALPHA_OPAQUE) continue;
      transparent = true;
      rowOpaque = true;
      if (x < minOpaqueX) minOpaqueX = x;
    }
    if (rowOpaque) {
      lineRightByY[y] = Math.min(pageRight, innerX + minOpaqueX - textGap);
    }
  }
  if (!transparent) return { transparent: false, lineRightByY: null, innerY0: artBounds.y + pad };
  return { transparent: true, lineRightByY, innerY0: artBounds.y + pad };
}

export function bodyLineRight(y, artBounds, topRight, pageRight, artWrap) {
  if (!artBounds) return pageRight;
  if (artWrap?.transparent && artWrap.lineRightByY) {
    const innerY = Math.min(artWrap.lineRightByY.length - 1, Math.max(0, Math.round(y - artWrap.innerY0)));
    const wrapped = artWrap.lineRightByY[innerY];
    if (wrapped < pageRight) return wrapped;
  }
  if (y < artBounds.y + artBounds.height + 8) return topRight;
  return pageRight;
}