import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

// Head renders come from minecraftrender.com's template API. The template is
// a straight-on head shot; the API auto-crops to the content so the PNG's
// aspect varies slightly per player (hat layers stick out). We pad it to a
// square and shrink it to the locator-bar texture size.
const RENDER_BASE_URL = (process.env.RENDER_BASE_URL || 'https://minecraftrender.com').replace(/\/$/, '');
const RENDER_TEMPLATE = process.env.RENDER_TEMPLATE || 'qkirkt';

export const TEXTURE_SIZE = 64;

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(__dirname, '..', 'cache');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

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

function cachePath(gamertag, platform) {
  const key = createHash('sha1').update(`${platform}:${gamertag.toLowerCase()}`).digest('hex');
  return join(CACHE_DIR, `${key}.png`);
}

function readCache(path) {
  try {
    if (!existsSync(path)) return null;
    const st = statSync(path);
    if (Date.now() - st.mtimeMs > CACHE_TTL_MS) return null;
    return { buffer: readFileSync(path), capturedAt: st.mtime };
  } catch {
    return null;
  }
}

function writeCache(path, buffer) {
  try {
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(path, buffer);
  } catch (e) {
    console.warn(`Cache write failed for ${path}: ${e.message}`);
  }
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
export async function toTexture(renderBuffer) {
  let trimmed;
  try {
    trimmed = await sharp(renderBuffer).ensureAlpha().trim({ threshold: 10 }).png().toBuffer();
  } catch {
    throw new Error('Render is not a valid image');
  }
  const { width, height } = await sharp(trimmed).metadata();
  if (!width || !height) throw new Error('Render is not a valid image');

  const position = height >= width ? 'bottom' : 'centre';
  return sharp(trimmed)
    .resize(TEXTURE_SIZE, TEXTURE_SIZE, { fit: 'cover', position, kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();
}

/**
 * Build a head texture from an uploaded skin file (64x64 or legacy 64x32):
 * the 8x8 face with the hat layer composited on top, upscaled 8x.
 */
export async function skinToTexture(skinBuffer) {
  let meta;
  try {
    meta = await sharp(skinBuffer).metadata();
  } catch {
    throw new Error('Not a valid image file');
  }
  if (meta.format !== 'png' || meta.width !== 64 || (meta.height !== 64 && meta.height !== 32)) {
    throw new Error('Skin must be a 64x64 (or 64x32) PNG');
  }
  const face = await sharp(skinBuffer).ensureAlpha().extract({ left: 8, top: 8, width: 8, height: 8 }).png().toBuffer();
  const hat = await sharp(skinBuffer).ensureAlpha().extract({ left: 40, top: 8, width: 8, height: 8 }).png().toBuffer();
  return sharp(face)
    .composite([{ input: hat }])
    .resize(TEXTURE_SIZE, TEXTURE_SIZE, { kernel: sharp.kernel.nearest })
    .png()
    .toBuffer();
}

/**
 * Fetch a player's head texture. Resolves { buffer, capturedAt, cached }.
 * Throws with a user-facing message when the player can't be rendered.
 */
export async function fetchHeadTexture(gamertag, platform, { fresh = false } = {}) {
  const path = cachePath(gamertag, platform);
  if (!fresh) {
    const hit = readCache(path);
    if (hit) return { ...hit, cached: true };
  }

  const url = renderUrl(gamertag, platform);
  let res;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': 'PlayerHeadsLocatorBar/1.0 (+https://www.mygen.co.uk)' },
      signal: AbortSignal.timeout(45_000),
    });
  } catch (e) {
    throw new Error(`Render service unreachable: ${e.message}`);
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

  const raw = Buffer.from(await res.arrayBuffer());
  const buffer = await toTexture(raw);
  writeCache(path, buffer);
  return { buffer, capturedAt: new Date(), cached: false };
}
