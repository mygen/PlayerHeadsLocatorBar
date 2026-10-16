import { unzip } from './zip.js';
import { sanitize, TEXTURE_DIR } from './templates.js';

const decoder = new TextDecoder();
const text = (bytes) => decoder.decode(bytes);

function toDataUrl(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

/**
 * Parse an uploaded .mcaddon built by this generator. Returns the members
 * (with their textures as data URIs so nothing needs re-rendering), the pack
 * UUIDs/version to preserve, and the options it was built with.
 */
export async function parseMcaddon(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error('File is too large. Maximum size is 50MB.');
  let entries;
  try {
    entries = await unzip(await file.arrayBuffer());
  } catch (e) {
    throw new Error(e.message || 'File is not a valid ZIP archive. Please upload a .mcaddon file.');
  }
  if (entries.size === 0) {
    throw new Error('The uploaded file is empty.');
  }
  const files = Object.fromEntries(entries);

  // Manifests. Accept an optional wrapping folder so re-zipped packs work.
  let bpManifest = null;
  let rpManifest = null;
  let bpPrefix = '';
  let rpPrefix = '';
  for (const path of Object.keys(files)) {
    if (!/(^|\/)manifest\.json$/.test(path)) continue;
    let manifest;
    try {
      manifest = JSON.parse(text(files[path]));
    } catch {
      continue;
    }
    const types = (manifest?.modules || []).map((m) => m.type);
    if (types.includes('script') || types.includes('data')) {
      if (!bpManifest) { bpManifest = manifest; bpPrefix = path.slice(0, -'manifest.json'.length); }
    } else if (types.includes('resources')) {
      if (!rpManifest) { rpManifest = manifest; rpPrefix = path.slice(0, -'manifest.json'.length); }
    }
  }

  if (!bpManifest && !rpManifest) {
    throw new Error("This doesn't appear to be a .mcaddon file. No behavior or resource pack manifests found.");
  }
  if (!bpManifest) throw new Error('Missing behavior pack. Please upload the complete .mcaddon file.');
  if (!rpManifest) throw new Error('Missing resource pack. Please upload the complete .mcaddon file.');

  const membersPath = `${bpPrefix}data/members.json`;
  if (!files[membersPath]) {
    // Not ours - but a Player Heads pack carries the same gamertag list the
    // user would otherwise retype, so offer those names for import.
    const imported = playerHeadsGamertags(files, bpPrefix);
    if (imported) return { kind: 'playerheads', gamertags: imported };
    throw new Error("This pack wasn't built by the Locator Bar generator, so it can't be updated here.");
  }
  let membersManifest;
  try {
    membersManifest = JSON.parse(text(files[membersPath]));
  } catch {
    throw new Error('The pack member list is corrupted.');
  }

  const rpHeaderUuid = rpManifest.header?.uuid;
  const bpHeaderUuid = bpManifest.header?.uuid;
  if (!rpHeaderUuid || !bpHeaderUuid) {
    throw new Error('Pack manifests are missing UUIDs. The addon may be corrupted.');
  }

  const members = [];
  for (const m of membersManifest.members || []) {
    if (!m?.gamertag) continue;
    const id = m.id || sanitize(m.gamertag);
    const tex = files[`${rpPrefix}${TEXTURE_DIR}/${id}.png`];
    members.push({
      gamertag: m.gamertag,
      platform: m.platform === 'java' ? 'java' : 'bedrock',
      texture: tex ? toDataUrl(tex) : null,
      source: m.source || 'render',
      capturedAt: m.capturedAt || null,
    });
  }
  if (members.length === 0) {
    throw new Error('No players found in this pack.');
  }

  const version = bpManifest.header?.version;
  return {
    kind: 'locatorbar',
    members,
    packInfo: {
      rpHeaderUuid,
      rpModuleUuid: rpManifest.modules?.find((m) => m.type === 'resources')?.uuid,
      bpHeaderUuid,
      bpScriptUuid: bpManifest.modules?.find((m) => m.type === 'script')?.uuid,
      version: Array.isArray(version) && version.length === 3 ? version : [1, 0, 0],
    },
    options: membersManifest.options || {},
  };
}

/**
 * Gamertags from a BedrockPlayerHeads pack, or null if this isn't one.
 * Newer packs list them in data/head_manifest.json; older ones only in the
 * lang file (item.bph:<id>_head=<Name>'s Head).
 */
function playerHeadsGamertags(files, bpPrefix) {
  const names = new Map(); // lower id -> display name

  const manifestPath = `${bpPrefix}data/head_manifest.json`;
  if (files[manifestPath]) {
    try {
      const mf = JSON.parse(text(files[manifestPath]));
      for (const h of mf?.heads || []) {
        if (h?.id && h.displayName) names.set(h.id, h.displayName);
      }
    } catch {}
  }

  const langPath = Object.keys(files).find((f) => f.endsWith('texts/en_US.lang') && /^item\.bph:/m.test(text(files[f])));
  if (langPath) {
    for (const line of text(files[langPath]).split('\n')) {
      const m = line.match(/^item\.bph:([a-z0-9_]+)_head=(.+?)'s Head\s*$/i);
      if (m && !names.has(m[1])) names.set(m[1], m[2]);
    }
  }

  if (names.size === 0) return null;
  return [...names.values()];
}
