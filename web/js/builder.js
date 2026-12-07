// Builds the .mcaddon in the browser: textures, manifests, script and the
// members manifest, zipped with js/zip.js.
import { fetchHeadTexture, normalizeTexture, loadImage } from './heads.js';
import { zip } from './zip.js';
import * as templates from './templates.js';

export const VERSION = templates.VERSION;
export const MAX_MEMBERS = 500;

const encoder = new TextEncoder();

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

function dataUrlToBytes(uri) {
  const m = /^data:image\/png;base64,(.+)$/s.exec(uri || '');
  if (!m) throw new Error('A head texture is not a PNG');
  return Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
}

async function fetchBase(path) {
  const res = await fetch(`base/${path}`);
  if (!res.ok) throw new Error(`Couldn't load ${path} from the site. Refresh the page and try again.`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Pack icon: a 2x2 collage of the first four heads on a dark tile. */
async function buildPackIcon(textures) {
  const size = 256;
  const faces = textures.slice(0, 4);
  const cell = faces.length > 1 ? size / 2 : size;
  const pad = Math.round(cell * 0.08);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(28, 30, 36)';
  g.fillRect(0, 0, size, size);
  g.imageSmoothingEnabled = false;
  for (let i = 0; i < faces.length; i++) {
    const img = await loadImage(faces[i]);
    g.drawImage(img, (i % 2) * cell + pad, Math.floor(i / 2) * cell + pad, cell - pad * 2, cell - pad * 2);
  }
  return dataUrlToBytes(c.toDataURL('image/png'));
}

/**
 * Build a .mcaddon.
 * @param {Array<{gamertag: string, platform: 'bedrock'|'java', texture?: string, source?: string, capturedAt?: string}>} members
 *        `texture` is a PNG data URI already made by the page; members
 *        without one are rendered here.
 * @param {object|null} packInfo - UUIDs + version of an uploaded pack to update
 * @param {object} options - see templates.normalizeOptions
 * @param {function} onProgress - ({ current, total, gamertag, phase })
 * @returns {Promise<{ blob: Blob, version: number[], filename: string }>}
 */
export async function buildAddon(members, packInfo = null, options = {}, onProgress = null) {
  if (!Array.isArray(members) || members.length === 0) {
    throw new Error('At least one player is required');
  }
  if (members.length > MAX_MEMBERS) throw new Error(`Maximum ${MAX_MEMBERS} players per pack`);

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
  const uuid = () => crypto.randomUUID();
  const uuids = packInfo
    ? {
        rpHeader: packInfo.rpHeaderUuid,
        rpModule: packInfo.rpModuleUuid || uuid(),
        bpHeader: packInfo.bpHeaderUuid,
        bpScript: packInfo.bpScriptUuid || uuid(),
      }
    : { rpHeader: uuid(), rpModule: uuid(), bpHeader: uuid(), bpScript: uuid() };

  // ── Textures ─────────────────────────────────────────────────────────
  const CONCURRENCY = 2; // be polite to the render service
  const textures = new Array(members.length);
  let completed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < members.length) {
      const i = cursor++;
      const m = members[i];
      if (m.texture) {
        textures[i] = await normalizeTexture(m.texture);
      } else {
        const { texture, capturedAt } = await fetchHeadTexture(m.gamertag, m.platform);
        textures[i] = texture;
        m.capturedAt = capturedAt;
        m.source = 'render';
      }
      completed++;
      onProgress?.({ current: completed, total: members.length, gamertag: m.gamertag, phase: 'textures' });
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, members.length) }, worker));

  // ── Files ────────────────────────────────────────────────────────────
  const [license, fallback, dot] = await Promise.all([
    fetchBase('LICENSE'), fetchBase(`${opts.fallback}.png`), fetchBase('dot.png'),
  ]);
  const files = {};
  const addText = (path, text) => { files[path] = encoder.encode(text); };
  const addJson = (path, data) => addText(path, JSON.stringify(data, null, 2));

  const { rpManifest, bpManifest } = templates.buildManifests(version, uuids, members.length);
  addJson(`${templates.RP_NAME}/manifest.json`, rpManifest);
  addJson(`${templates.BP_NAME}/manifest.json`, bpManifest);

  addText(`${templates.BP_NAME}/scripts/main.js`, templates.buildMainJs(members, version, opts));
  files[`${templates.RP_NAME}/LICENSE`] = license;
  files[`${templates.BP_NAME}/LICENSE`] = license;
  addJson(`${templates.BP_NAME}/data/members.json`, templates.buildMembersManifest(members, version, opts));

  members.forEach((m, i) => {
    files[`${templates.RP_NAME}/${templates.TEXTURE_DIR}/${templates.sanitize(m.gamertag)}.png`] = dataUrlToBytes(textures[i]);
  });
  files[`${templates.RP_NAME}/${templates.TEXTURE_DIR}/_fallback.png`] = fallback;
  files[`${templates.RP_NAME}/${templates.TEXTURE_DIR}/_dot.png`] = dot;
  if (opts.compass) {
    const letters = await Promise.all(templates.COMPASS_LETTERS.map((l) => fetchBase(`compass_${opts.compassStyle}_${l}.png`)));
    templates.COMPASS_LETTERS.forEach((l, i) => {
      files[`${templates.RP_NAME}/${templates.TEXTURE_DIR}/_compass_${l}.png`] = letters[i];
    });
  }

  const icon = await buildPackIcon(textures);
  files[`${templates.RP_NAME}/pack_icon.png`] = icon;
  files[`${templates.BP_NAME}/pack_icon.png`] = icon;

  onProgress?.({ current: members.length, total: members.length, phase: 'packaging' });

  return { blob: zip(files), version, filename: `PlayerHeadsLocatorBar_v${version.join('.')}.mcaddon` };
}
