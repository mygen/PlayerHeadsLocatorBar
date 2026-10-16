// Head textures, made in the browser. Renders come straight from
// minecraftrender.com's template API (it allows cross-origin requests); skin
// files are cut up locally. Every texture ends up a TEXTURE_SIZE square PNG.

// The template is a straight-on head shot; the API auto-crops to the content
// so the PNG's aspect varies slightly per player (hat layers stick out).
const RENDER_BASE_URL = 'https://minecraftrender.com';
const RENDER_TEMPLATE = 'qkirkt';

export const TEXTURE_SIZE = 64;

const BEDROCK_GAMERTAG = /^[A-Za-z0-9 ]{1,16}$/;
const JAVA_USERNAME = /^[A-Za-z0-9_]{1,16}$/;

export function validateGamertag(gamertag, platform) {
  const tag = String(gamertag || '').trim();
  if (!tag) return 'Gamertag is required';
  if (platform === 'java') {
    if (!JAVA_USERNAME.test(tag)) return 'Java usernames are 1-16 letters, numbers or underscores';
  } else if (!BEDROCK_GAMERTAG.test(tag)) {
    return 'Bedrock gamertags are 1-16 letters, numbers or spaces';
  }
  return null;
}

/** minecraftrender expects Bedrock names prefixed with "." (Floodgate style). */
export function renderIdentifier(gamertag, platform) {
  return platform === 'bedrock' ? `.${gamertag}` : gamertag;
}

export function renderUrl(gamertag, platform) {
  const id = encodeURIComponent(renderIdentifier(gamertag, platform));
  return `${RENDER_BASE_URL}/api/render/${id}/${RENDER_TEMPLATE}?format=png`;
}

// ── Canvas helpers ───────────────────────────────────────────────────────

function canvas(width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function toDataUrl(c) {
  return c.toDataURL('image/png');
}

export async function loadImage(src, error = 'Not a valid image file') {
  const blob = src instanceof Blob ? src : null;
  const url = blob ? URL.createObjectURL(blob) : src;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error(error);
  } finally {
    if (blob) URL.revokeObjectURL(url);
  }
}

/** Bounding box of the pixels with alpha above threshold, or null if none. */
function opaqueBounds(img, threshold = 10) {
  const c = canvas(img.naturalWidth, img.naturalHeight);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= threshold) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Turn a render into a TEXTURE_SIZE square texture that the head fills
 * edge to edge. The icon can't be drawn larger than a vanilla dot (the API
 * caps iconWidth/iconHeight at 1.0), so the only way to make heads read
 * bigger is to waste no texture pixels on margin: trim the transparent
 * padding, scale the narrower axis to the full size and crop the overflow.
 * Tall renders (big hair) are anchored at the bottom so the chin always
 * survives and only the top of the hair is clipped; wide ones (headphones,
 * ears) are centred.
 */
export function toTexture(img) {
  const box = opaqueBounds(img);
  if (!box) throw new Error('Render is not a valid image');
  const scale = TEXTURE_SIZE / Math.min(box.w, box.h);
  const w = box.w * scale, h = box.h * scale;
  const dx = (TEXTURE_SIZE - w) / 2;
  const dy = box.h >= box.w ? TEXTURE_SIZE - h : (TEXTURE_SIZE - h) / 2;
  const c = canvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, box.x, box.y, box.w, box.h, dx, dy, w, h);
  return toDataUrl(c);
}

/**
 * Build a head texture from a skin file (64x64 or legacy 64x32): the 8x8
 * face with the hat layer composited on top, upscaled 8x.
 */
export async function skinToTexture(file) {
  if (file.type && file.type !== 'image/png') throw new Error('Skin must be a 64x64 (or 64x32) PNG');
  if (file.size > 2 * 1024 * 1024) throw new Error('File is too large. Maximum size is 2MB.');
  const img = await loadImage(file);
  if (img.naturalWidth !== 64 || (img.naturalHeight !== 64 && img.naturalHeight !== 32)) {
    throw new Error('Skin must be a 64x64 (or 64x32) PNG');
  }
  const c = canvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const k = TEXTURE_SIZE / 8;
  g.drawImage(img, 8, 8, 8, 8, 0, 0, 8 * k, 8 * k);
  g.drawImage(img, 40, 8, 8, 8, 0, 0, 8 * k, 8 * k);
  return toDataUrl(c);
}

/** Textures in the pack must be exactly TEXTURE_SIZE square PNGs. */
export async function normalizeTexture(dataUrl) {
  const img = await loadImage(dataUrl, 'A head texture is not a valid image');
  if (dataUrl.startsWith('data:image/png') && img.naturalWidth === TEXTURE_SIZE && img.naturalHeight === TEXTURE_SIZE) return dataUrl;
  const scale = Math.min(TEXTURE_SIZE / img.naturalWidth, TEXTURE_SIZE / img.naturalHeight);
  const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
  const c = canvas(TEXTURE_SIZE, TEXTURE_SIZE);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (TEXTURE_SIZE - w) / 2, (TEXTURE_SIZE - h) / 2, w, h);
  return toDataUrl(c);
}

/**
 * Fetch a player's head texture as a PNG data URI. minecraftrender.com
 * caches renders for an hour; `fresh` asks for a new one (Refresh).
 * Throws with a user-facing message when the player can't be rendered.
 */
export async function fetchHeadTexture(gamertag, platform, { fresh = false } = {}) {
  const url = renderUrl(gamertag, platform) + (fresh ? `&t=${Date.now()}` : '');
  let res;
  try {
    res = await fetch(url, { cache: fresh ? 'reload' : 'default', signal: AbortSignal.timeout(45_000) });
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'Render service took too long - try again in a moment' : 'Render service unreachable - check your connection');
  }

  if (res.status === 404) {
    throw new Error(`Could not find ${platform === 'bedrock' ? 'Bedrock' : 'Java'} player '${gamertag}'`);
  }
  if (res.status === 429 || res.status === 503) {
    throw new Error('Render service is busy - try again in a moment');
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error || ''; } catch {}
    throw new Error(detail || `Render failed (${res.status})`);
  }

  const img = await loadImage(await res.blob(), 'Render is not a valid image');
  return { texture: toTexture(img), capturedAt: new Date().toISOString() };
}
