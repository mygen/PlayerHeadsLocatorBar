import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import archiver from 'archiver';
import { PassThrough } from 'stream';
import sharp from 'sharp';
import { fetchHeadTexture, TEXTURE_SIZE } from './renderFetcher.js';
import * as templates from './templates.js';

export const VERSION = templates.VERSION;

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = join(__dirname, '..', 'assets');

/**
 * Version for a rebuild. Packs from an older generator snap to the current
 * generator version; packs already there (or past it) patch-bump so repeated
 * rebuilds still register as updates in Minecraft.
 */
export function nextPackVersion(prev) {
  if (!Array.isArray(prev) || prev.length !== 3 || compareVersions(prev, VERSION) < 0) {
    return [...VERSION];
  }
  return [prev[0], prev[1], prev[2] + 1];
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function dataUriToBuffer(uri) {
  const m = /^data:image\/png;base64,(.+)$/s.exec(uri || '');
  return m ? Buffer.from(m[1], 'base64') : null;
}

/** Textures in the pack must be exactly TEXTURE_SIZE square PNGs. */
async function normalizeTexture(buffer) {
  const meta = await sharp(buffer).metadata();
  if (meta.format === 'png' && meta.width === TEXTURE_SIZE && meta.height === TEXTURE_SIZE) return buffer;
  return sharp(buffer).ensureAlpha().resize(TEXTURE_SIZE, TEXTURE_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
}

/** Pack icon: a 2x2 collage of the first four heads on a dark tile. */
async function buildPackIcon(textures) {
  const size = 256;
  const faces = textures.slice(0, 4);
  const cell = faces.length > 1 ? size / 2 : size;
  const pad = Math.round(cell * 0.08);
  const composites = [];
  for (let i = 0; i < faces.length; i++) {
    const resized = await sharp(faces[i]).resize(cell - pad * 2, cell - pad * 2, { kernel: sharp.kernel.nearest }).png().toBuffer();
    composites.push({
      input: resized,
      left: (i % 2) * cell + pad,
      top: Math.floor(i / 2) * cell + pad,
    });
  }
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 28, g: 30, b: 36, alpha: 255 } } })
    .composite(composites)
    .png()
    .toBuffer();
}

/**
 * Build a .mcaddon.
 * @param {Array<{gamertag: string, platform: 'bedrock'|'java', texture?: string, source?: string, capturedAt?: string}>} members
 *        `texture` is a data URI already fetched by the browser; members
 *        without one are rendered here.
 * @param {object|null} packInfo - UUIDs + version of an uploaded pack to update
 * @param {object} options - see templates.normalizeOptions
 * @param {function} onProgress - ({ current, total, gamertag, phase })
 * @returns {Promise<{ buffer: Buffer, version: number[] }>}
 */
export async function buildAddon(members, packInfo = null, options = {}, onProgress = null) {
  if (!Array.isArray(members) || members.length === 0) {
    throw new Error('At least one player is required');
  }

  // Every texture path derives from the sanitized gamertag, so two tags that
  // sanitize alike would overwrite each other. Refuse rather than guess.
  const byId = new Map();
  for (const m of members) {
    const id = templates.sanitize(m.gamertag);
    if (!id) throw new Error(`'${m.gamertag}' has no usable characters for a texture name`);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(m.gamertag);
  }
  const clashes = [...byId.values()].filter((tags) => tags.length > 1);
  if (clashes.length > 0) {
    const detail = clashes.map((tags) => tags.map((t) => `'${t}'`).join(' and ')).join('; ');
    throw new Error(`These gamertags can't share a pack because they produce the same texture name: ${detail}.`);
  }

  const opts = templates.normalizeOptions(options);
  const version = packInfo ? nextPackVersion(packInfo.version) : [...VERSION];
  const uuids = packInfo
    ? {
        rpHeader: packInfo.rpHeaderUuid,
        rpModule: packInfo.rpModuleUuid || randomUUID(),
        bpHeader: packInfo.bpHeaderUuid,
        bpScript: packInfo.bpScriptUuid || randomUUID(),
      }
    : { rpHeader: randomUUID(), rpModule: randomUUID(), bpHeader: randomUUID(), bpScript: randomUUID() };

  // ── Textures ─────────────────────────────────────────────────────────
  const CONCURRENCY = 2; // be polite to the render service
  const textures = new Array(members.length);
  let completed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < members.length) {
      const i = cursor++;
      const m = members[i];
      const supplied = dataUriToBuffer(m.texture);
      if (supplied) {
        textures[i] = await normalizeTexture(supplied);
      } else {
        const { buffer, capturedAt } = await fetchHeadTexture(m.gamertag, m.platform);
        textures[i] = buffer;
        m.capturedAt = capturedAt.toISOString();
        m.source = 'render';
      }
      completed++;
      onProgress?.({ current: completed, total: members.length, gamertag: m.gamertag, phase: 'textures' });
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, members.length) }, worker));

  // ── Files ────────────────────────────────────────────────────────────
  const files = [];
  const addJson = (arcPath, data) => files.push({ arcPath, content: JSON.stringify(data, null, 2) });
  const addBuffer = (arcPath, buf) => files.push({ arcPath, content: buf });

  const { rpManifest, bpManifest } = templates.buildManifests(version, uuids, members.length);
  addJson(`${templates.RP_NAME}/manifest.json`, rpManifest);
  addJson(`${templates.BP_NAME}/manifest.json`, bpManifest);

  files.push({ arcPath: `${templates.BP_NAME}/scripts/main.js`, content: templates.buildMainJs(members, version, opts) });
  const license = templates.buildLicense();
  files.push({ arcPath: `${templates.RP_NAME}/LICENSE`, content: license });
  files.push({ arcPath: `${templates.BP_NAME}/LICENSE`, content: license });
  addJson(`${templates.BP_NAME}/data/members.json`, templates.buildMembersManifest(members, version, opts));

  members.forEach((m, i) => {
    addBuffer(`${templates.RP_NAME}/${templates.TEXTURE_DIR}/${templates.sanitize(m.gamertag)}.png`, textures[i]);
  });
  addBuffer(`${templates.RP_NAME}/${templates.TEXTURE_DIR}/_fallback.png`, readFileSync(join(ASSETS_DIR, `${opts.fallback}.png`)));
  addBuffer(`${templates.RP_NAME}/${templates.TEXTURE_DIR}/_dot.png`, readFileSync(join(ASSETS_DIR, 'dot.png')));

  const icon = await buildPackIcon(textures);
  addBuffer(`${templates.RP_NAME}/pack_icon.png`, icon);
  addBuffer(`${templates.BP_NAME}/pack_icon.png`, icon);

  onProgress?.({ current: members.length, total: members.length, phase: 'packaging' });

  // ── Zip ──────────────────────────────────────────────────────────────
  const buffer = await zipFiles(files);
  return { buffer, version };
}

function zipFiles(files) {
  return new Promise((resolve, reject) => {
    const archive = archiver('zip', { zlib: { level: 9 } });
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
    archive.pipe(out);
    for (const f of files) archive.append(f.content, { name: f.arcPath });
    archive.finalize();
  });
}
