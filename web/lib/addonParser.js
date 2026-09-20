import unzipper from 'unzipper';
import { sanitize, TEXTURE_DIR } from './templates.js';

/**
 * Parse an uploaded .mcaddon built by this generator. Returns the members
 * (with their textures as data URIs so nothing needs re-rendering), the pack
 * UUIDs/version to preserve, and the options it was built with.
 */
export async function parseMcaddon(mcaddonBuffer) {
  let directory;
  try {
    directory = await unzipper.Open.buffer(mcaddonBuffer);
  } catch {
    throw new Error('File is not a valid ZIP archive. Please upload a .mcaddon file.');
  }
  if (!directory.files || directory.files.length === 0) {
    throw new Error('The uploaded file is empty.');
  }

  const files = {};
  for (const entry of directory.files) {
    if (entry.type === 'File') files[entry.path.replace(/\\/g, '/')] = await entry.buffer();
  }

  // Manifests. Accept an optional wrapping folder so re-zipped packs work.
  let bpManifest = null;
  let rpManifest = null;
  let bpPrefix = '';
  let rpPrefix = '';
  for (const path of Object.keys(files)) {
    if (!/(^|\/)manifest\.json$/.test(path)) continue;
    let manifest;
    try {
      manifest = JSON.parse(files[path].toString('utf8'));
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
    membersManifest = JSON.parse(files[membersPath].toString('utf8'));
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
      texture: tex ? `data:image/png;base64,${tex.toString('base64')}` : null,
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
      const mf = JSON.parse(files[manifestPath].toString('utf8'));
      for (const h of mf?.heads || []) {
        if (h?.id && h.displayName) names.set(h.id, h.displayName);
      }
    } catch {}
  }

  const langPath = Object.keys(files).find((f) => f.endsWith('texts/en_US.lang') && /^item\.bph:/m.test(files[f].toString('utf8')));
  if (langPath) {
    for (const line of files[langPath].toString('utf8').split('\n')) {
      const m = line.match(/^item\.bph:([a-z0-9_]+)_head=(.+?)'s Head\s*$/i);
      if (m && !names.has(m[1])) names.set(m[1], m[2]);
    }
  }

  if (names.size === 0) return null;
  return [...names.values()];
}
