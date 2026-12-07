// The page: everything runs in the browser. Heads come from
// minecraftrender.com (js/heads.js); packs are read and built here.
import { buildAddon, nextPackVersion } from './builder.js';
import { parseMcaddon } from './parser.js';
import { COMPASS_STYLES, COMPASS_LETTERS } from './templates.js';
import { fetchHeadTexture, skinToTexture, validateGamertag } from './heads.js';

const players = []; // { gamertag, platform, texture, source, capturedAt, refreshing?, refreshError? }
let packInfo = null;
let hasUnsavedWork = false;

const $ = (id) => document.getElementById(id);
const input = $('gamertagInput');
const addBtn = $('addBtn');
const errorMsg = $('errorMsg');
const emptyState = $('emptyState');
const playerGrid = $('playerGrid');
const optionsSection = $('optionsSection');
const downloadSection = $('downloadSection');
const downloadBtn = $('downloadBtn');
const downloadError = $('downloadError');
const uploadInput = $('uploadInput');
const uploadArea = $('uploadArea');
const uploadSpinnerArea = $('uploadSpinnerArea');
const uploadError = $('uploadError');
const packInfoBanner = $('packInfoBanner');
const packVersionInfo = $('packVersionInfo');
const optDistanceScaling = $('optDistanceScaling');
const scaleSubOptions = $('scaleSubOptions');
const optCompass = $('optCompass');
const compassSubOptions = $('compassSubOptions');
const compassStyles = $('compassStyles');
const locatorBar = $('locatorBar');
const locatorHint = $('locatorHint');

// ── Locator bar mock ─────────────────────────────────────────────────────
// Scatters the added heads across the bar at fake distances so the user
// can see what the pack looks like, including the distance shrink.
function seeded(i) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Bar geometry as fractions of the HUD screenshot (608px wide): usable
// span x 35..575, and an icon is 8 game pixels = 24px at the 3x UI scale.
const BAR_LEFT = 35 / 608;
const BAR_SPAN = (575 - 35) / 608;
const ICON_W = 24 / 608;

function renderLocatorBar() {
  locatorBar.querySelectorAll('.head').forEach((el) => el.remove());
  // Compass letters sit behind the heads, where they'd be facing north-east.
  if (optCompass.checked) {
    [['w', 0.03], ['n', 0.36], ['e', 0.69]].forEach(([letter, at]) => {
      const img = document.createElement('img');
      img.src = `base/compass_${compassStyle()}_${letter}.png`;
      img.alt = letter.toUpperCase();
      img.className = 'head';
      img.style.left = `${(BAR_LEFT + at * BAR_SPAN) * 100}%`;
      img.style.width = `${ICON_W * 100}%`;
      locatorBar.appendChild(img);
    });
  }
  const scaling = optDistanceScaling.checked;
  const shown = players.slice(0, 24);
  shown.forEach((p, i) => {
    const pos = BAR_LEFT + (0.03 + seeded(i + 1) * 0.94) * BAR_SPAN;
    const dist = seeded(i + 101); // 0 near .. 1 far
    const scale = scaling ? [1, 0.75, 0.5, 0.25][Math.min(3, Math.floor(dist * 4))] : 1;
    const img = document.createElement('img');
    img.src = p.texture;
    img.alt = p.gamertag;
    img.title = p.gamertag;
    img.className = 'head' + (dist > 0.75 ? ' dim' : '');
    img.style.left = `${pos * 100}%`;
    img.style.width = `${ICON_W * scale * 100}%`;
    img.style.zIndex = String(100 - Math.round(dist * 100));
    locatorBar.appendChild(img);
  });
  locatorHint.textContent = players.length === 0
    ? "Add players below and they'll appear on the bar. Heads shrink with distance."
    : `${players.length} player${players.length === 1 ? '' : 's'} on the bar${players.length > shown.length ? ` (showing ${shown.length})` : ''}. Positions are just for show.`;
}

// ── Upload existing pack ─────────────────────────────────────────────────
uploadArea.addEventListener('click', () => uploadInput.click());
uploadArea.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); uploadInput.click(); } });
uploadArea.addEventListener('dragover', (e) => { e.preventDefault(); uploadArea.classList.add('drop-active'); });
uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drop-active'));
uploadArea.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadArea.classList.remove('drop-active');
  const file = e.dataTransfer.files[0];
  if (file) handleUpload(file);
});
uploadInput.addEventListener('change', () => {
  if (uploadInput.files[0]) handleUpload(uploadInput.files[0]);
  uploadInput.value = '';
});

function showUploadError(msg) { uploadError.textContent = msg; uploadError.classList.remove('hidden'); }
function clearUploadError() { uploadError.classList.add('hidden'); }

async function handleUpload(file) {
  clearUploadError();
  if (players.length > 0 && !confirm('Replace the players currently in the list with the ones from this pack?')) return;
  uploadArea.classList.add('hidden');
  uploadSpinnerArea.classList.remove('hidden');
  try {
    const data = await parseMcaddon(file);

    if (data.kind === 'playerheads') {
      offerImport(data.gamertags);
      return;
    }

    players.length = 0;
    for (const m of data.members) {
      players.push({ gamertag: m.gamertag, platform: m.platform, texture: m.texture, source: m.source, capturedAt: m.capturedAt, missing: !m.texture });
    }
    packInfo = data.packInfo;
    applyOptions(data.options || {});
    const v = packInfo.version;
    packVersionInfo.textContent = `v${v.join('.')} → v${nextPackVersion(v).join('.')}`;
    packInfoBanner.classList.remove('hidden');
    renderPlayers();

    // Anything whose texture was missing from the pack gets re-rendered.
    for (const p of players.filter((p) => p.missing)) refreshPlayer(p.gamertag, p.platform);
  } catch (err) {
    showUploadError(err.message || 'Failed to read pack');
  } finally {
    uploadArea.classList.remove('hidden');
    uploadSpinnerArea.classList.add('hidden');
  }
}

// ── Import from a Player Heads pack ──────────────────────────────────────
const importModal = $('importModal');
function showImportBody(name) {
  for (const b of ['importPromptBody', 'importProgressBody', 'importSummaryBody']) $(b).classList.toggle('hidden', b !== name);
  importModal.classList.remove('hidden');
}

function offerImport(gamertags) {
  const fresh = gamertags.filter((g) => !findPlayer(g, 'bedrock'));
  $('importPromptCount').textContent = fresh.length === gamertags.length
    ? `${gamertags.length} player${gamertags.length === 1 ? '' : 's'} found.`
    : `${gamertags.length} players found, ${fresh.length} not already in your list.`;
  $('importAccept').disabled = fresh.length === 0;
  $('importAccept').onclick = () => runImport(fresh);
  showImportBody('importPromptBody');
}

async function runImport(gamertags) {
  showImportBody('importProgressBody');
  const failed = [];
  for (let i = 0; i < gamertags.length; i++) {
    $('importProgressLabel').textContent = `${i + 1} of ${gamertags.length}: ${gamertags[i]}`;
    $('importProgressBar').style.width = `${Math.round(((i + 1) / gamertags.length) * 100)}%`;
    try {
      await addPlayer(gamertags[i], 'bedrock', { quiet: true });
    } catch {
      failed.push(gamertags[i]);
    }
  }
  const added = gamertags.length - failed.length;
  $('importSummaryLabel').textContent = failed.length
    ? `Added ${added}. Couldn't render ${failed.length}: ${failed.join(', ')}. You can upload a skin file for those.`
    : `Added ${added} player${added === 1 ? '' : 's'}.`;
  showImportBody('importSummaryBody');
}
$('importDecline').addEventListener('click', () => importModal.classList.add('hidden'));
$('importDone').addEventListener('click', () => importModal.classList.add('hidden'));

// ── Refresh all heads ────────────────────────────────────────────────────
let refreshingAll = false;
$('refreshAllBtn').addEventListener('click', async () => {
  if (refreshingAll) return;
  const targets = players.filter((p) => p.source !== 'uploaded');
  if (targets.length === 0) return;
  refreshingAll = true;
  $('refreshAllBtn').disabled = true;
  $('refreshAllProgress').classList.remove('hidden');
  let failed = 0;
  for (let i = 0; i < targets.length; i++) {
    const p = targets[i];
    $('refreshAllLabel').textContent = `Re-rendering ${p.gamertag}`;
    $('refreshAllCount').textContent = `${i + 1}/${targets.length}`;
    $('refreshAllBar').style.width = `${Math.round(((i + 1) / targets.length) * 100)}%`;
    await refreshPlayer(p.gamertag, p.platform);
    if (p.refreshError) failed++;
  }
  $('refreshAllLabel').textContent = failed ? `Done - ${failed} couldn't be re-rendered (kept their old head)` : 'All heads refreshed';
  $('refreshAllBtn').disabled = false;
  refreshingAll = false;
});

$('packInfoClear').addEventListener('click', () => {
  packInfo = null;
  packInfoBanner.classList.add('hidden');
  $('refreshAllProgress').classList.add('hidden');
});

// ── Options ──────────────────────────────────────────────────────────────
optDistanceScaling.addEventListener('change', () => {
  scaleSubOptions.classList.toggle('hidden', !optDistanceScaling.checked);
  renderLocatorBar();
});

// Compass letters: a style picker built from the styles the templates know.
compassStyles.innerHTML = COMPASS_STYLES.map((s, i) => `
  <label class="cursor-pointer" title="${s.label}">
    <input type="radio" name="compassStyle" value="${s.id}" ${i === 0 ? 'checked' : ''} class="sr-only">
    <span class="fallback-pick compass-pick">${COMPASS_LETTERS.map((l) => `<img src="base/compass_${s.id}_${l}.png" alt="" class="pixel">`).join('')}</span>
    <span class="sr-only">${s.label}</span>
  </label>`).join('');

function compassStyle() {
  return document.querySelector('input[name="compassStyle"]:checked')?.value || COMPASS_STYLES[0].id;
}

optCompass.addEventListener('change', () => {
  compassSubOptions.classList.toggle('hidden', !optCompass.checked);
  renderLocatorBar();
});
compassStyles.addEventListener('change', renderLocatorBar);

function readOptions() {
  return {
    fallback: document.querySelector('input[name="fallback"]:checked')?.value || 'steve',
    distanceScaling: optDistanceScaling.checked,
    scaleRange: parseInt($('optScaleRange').value, 10) || 256,
    showSneaking: $('optShowSneaking').checked,
    showInvisible: $('optShowInvisible').checked,
    showDead: $('optShowDead').checked,
    showSpectator: $('optShowSpectator').checked,
    playerCommand: $('optPlayerCommand').checked,
    compass: optCompass.checked,
    compassStyle: compassStyle(),
  };
}

function applyOptions(o) {
  const fb = document.querySelector(`input[name="fallback"][value="${o.fallback}"]`);
  if (fb) fb.checked = true;
  optDistanceScaling.checked = o.distanceScaling !== false;
  scaleSubOptions.classList.toggle('hidden', !optDistanceScaling.checked);
  if (o.scaleRange) $('optScaleRange').value = o.scaleRange;
  $('optShowSneaking').checked = o.showSneaking === true;
  $('optShowInvisible').checked = o.showInvisible === true;
  $('optShowDead').checked = o.showDead === true;
  $('optShowSpectator').checked = o.showSpectator === true;
  $('optPlayerCommand').checked = o.playerCommand !== false;
  optCompass.checked = o.compass === true;
  const cs = document.querySelector(`input[name="compassStyle"][value="${o.compassStyle}"]`);
  if (cs) cs.checked = true;
  compassSubOptions.classList.toggle('hidden', !optCompass.checked);
  renderLocatorBar();
}

// ── Add players ──────────────────────────────────────────────────────────
function showError(msg) { errorMsg.textContent = msg; errorMsg.classList.remove('hidden'); }
function clearError() { errorMsg.classList.add('hidden'); }
function setAddLoading(loading) {
  addBtn.disabled = loading;
  $('addBtnText').textContent = loading ? 'Rendering...' : 'Add Player';
  $('addBtnSpinner').classList.toggle('hidden', !loading);
}

function findPlayer(gamertag, platform) {
  return players.find((p) => p.platform === platform && p.gamertag.toLowerCase() === gamertag.toLowerCase());
}

async function lookup(gamertag, platform, fresh = false) {
  gamertag = gamertag.trim();
  const error = validateGamertag(gamertag, platform);
  if (error) throw new Error(error);
  const { texture, capturedAt } = await fetchHeadTexture(gamertag, platform, { fresh });
  return { gamertag, platform, texture, source: 'render', capturedAt };
}

async function addPlayer(gamertag, platform, { quiet = false } = {}) {
  gamertag = gamertag.trim();
  if (!gamertag) return false;
  if (findPlayer(gamertag, platform)) {
    if (!quiet) showError(`${gamertag} is already in the list`);
    return false;
  }
  try {
    const data = await lookup(gamertag, platform);
    if (findPlayer(data.gamertag, platform)) return false;
    players.push({ gamertag: data.gamertag, platform, texture: data.texture, source: data.source, capturedAt: data.capturedAt });
    renderPlayers();
    return true;
  } catch (err) {
    if (!quiet) showError(err.message);
    throw err;
  }
}

addBtn.addEventListener('click', async () => {
  clearError();
  const gamertag = input.value.trim();
  if (!gamertag) { showError('Please enter a gamertag'); return; }
  setAddLoading(true);
  try {
    if (await addPlayer(gamertag, 'bedrock')) { input.value = ''; input.focus(); }
  } catch {}
  finally { setAddLoading(false); }
});
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') addBtn.click(); });

// Skin file upload
const skinFileInput = $('skinFileInput');
const skinUploadError = $('skinUploadError');
function setSkinLoading(loading) {
  $('skinUploadBtn').disabled = loading;
  $('skinUploadBtnText').textContent = loading ? 'Processing...' : 'Upload Skin';
  $('skinUploadBtnSpinner').classList.toggle('hidden', !loading);
}
$('skinUploadBtn').addEventListener('click', () => {
  skinUploadError.classList.add('hidden');
  const gamertag = $('skinGamertag').value.trim();
  if (!gamertag) { skinUploadError.textContent = "Enter the player's gamertag first"; skinUploadError.classList.remove('hidden'); return; }
  const invalid = validateGamertag(gamertag, 'bedrock');
  if (invalid) { skinUploadError.textContent = invalid; skinUploadError.classList.remove('hidden'); return; }
  if (findPlayer(gamertag, 'bedrock')) { skinUploadError.textContent = `${gamertag} is already in the list`; skinUploadError.classList.remove('hidden'); return; }
  skinFileInput.click();
});
skinFileInput.addEventListener('change', async () => {
  const file = skinFileInput.files[0];
  skinFileInput.value = '';
  if (!file) return;
  const gamertag = $('skinGamertag').value.trim();
  setSkinLoading(true);
  try {
    const texture = await skinToTexture(file);
    players.push({ gamertag, platform: 'bedrock', texture, source: 'uploaded', capturedAt: new Date().toISOString() });
    renderPlayers();
    $('skinGamertag').value = '';
  } catch (err) {
    skinUploadError.textContent = err.message;
    skinUploadError.classList.remove('hidden');
  } finally {
    setSkinLoading(false);
  }
});

// Bulk add
const bulkArea = $('bulkArea');
$('bulkToggle').addEventListener('click', () => {
  bulkArea.classList.toggle('hidden');
  if (!bulkArea.classList.contains('hidden')) $('bulkInput').focus();
});
$('bulkAddBtn').addEventListener('click', async () => {
  const names = [...new Set($('bulkInput').value.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean))];
  if (names.length === 0) return;
  const platform = 'bedrock';
  const status = $('bulkStatus');
  const btn = $('bulkAddBtn');
  btn.disabled = true;
  $('bulkAddBtnSpinner').classList.remove('hidden');
  const failed = [];
  for (let i = 0; i < names.length; i++) {
    status.textContent = `Rendering ${i + 1} of ${names.length}: ${names[i]}`;
    try {
      await addPlayer(names[i], platform, { quiet: true });
    } catch (err) {
      failed.push(`${names[i]} (${err.message})`);
    }
  }
  $('bulkInput').value = failed.length ? failed.map((f) => f.split(' (')[0]).join('\n') : '';
  status.textContent = failed.length
    ? `Added ${names.length - failed.length}. Couldn't find: ${failed.join(', ')}`
    : `Added ${names.length} player${names.length === 1 ? '' : 's'}.`;
  btn.disabled = false;
  $('bulkAddBtnSpinner').classList.add('hidden');
});

// ── Player cards ─────────────────────────────────────────────────────────
function removePlayer(gamertag, platform) {
  const idx = players.findIndex((p) => p.gamertag === gamertag && p.platform === platform);
  if (idx !== -1) { players.splice(idx, 1); renderPlayers(); }
}

async function refreshPlayer(gamertag, platform) {
  const p = findPlayer(gamertag, platform);
  if (!p || p.refreshing || p.source === 'uploaded') return;
  p.refreshing = true;
  p.refreshError = null;
  renderPlayers();
  try {
    const data = await lookup(p.gamertag, p.platform, true);
    p.texture = data.texture;
    p.source = data.source;
    p.capturedAt = data.capturedAt;
    p.missing = false;
  } catch (err) {
    p.refreshError = err.message;
  } finally {
    p.refreshing = false;
    renderPlayers();
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function relativeTime(dateStr) {
  if (!dateStr) return '';
  const mins = Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return days < 30 ? `${days}d ago` : new Date(dateStr).toLocaleDateString();
}

function renderPlayers() {
  hasUnsavedWork = players.length > 0;
  const empty = players.length === 0;
  emptyState.classList.toggle('hidden', !empty);
  playerGrid.classList.toggle('hidden', empty);
  optionsSection.classList.toggle('hidden', empty);
  downloadSection.classList.toggle('hidden', empty);
  $('playerCount').textContent = players.length;
  renderLocatorBar();
  if (empty) return;

  playerGrid.innerHTML = players.map((p) => {
    const g = escapeHtml(p.gamertag);
    const preview = p.texture
      ? `<img src="${p.texture}" alt="${g}" class="pixel head-tile w-16 h-16" draggable="false">`
      : `<div class="head-tile w-16 h-16 flex items-center justify-center text-muted-foreground text-xs">${p.refreshing ? '<span class="spinner"></span>' : '?'}</div>`;
    return `
    <div class="player-card p-3 flex flex-col items-center gap-2 group relative">
      <div class="absolute top-1.5 right-1.5 flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
        ${p.source === 'uploaded' ? '' : `<button data-action="refresh" data-tag="${g}" data-platform="${p.platform}" title="Re-render from current skin" ${p.refreshing ? 'disabled' : ''}
          class="w-6 h-6 rounded-full bg-background/90 border text-muted-foreground hover:text-primary hover:border-primary/50 flex items-center justify-center text-xs">${p.refreshing ? '<span class="spinner w-3 h-3"></span>' : '&#8635;'}</button>`}
        <button data-action="remove" data-tag="${g}" data-platform="${p.platform}" title="Remove"
          class="w-6 h-6 rounded-full bg-background/90 border text-muted-foreground hover:text-red-400 hover:border-red-400/50 flex items-center justify-center text-xs">&times;</button>
      </div>
      ${preview}
      <span class="text-xs font-medium text-center truncate w-full" title="${g}">${g}</span>
      <span class="text-[10px] text-muted-foreground -mt-1.5">${p.source === 'uploaded' ? 'uploaded skin' : (p.capturedAt ? relativeTime(p.capturedAt) : '')}</span>
      ${p.refreshError ? `<span class="text-[10px] text-red-400 -mt-1.5 text-center">${escapeHtml(p.refreshError)}</span>` : ''}
    </div>`;
  }).join('');
}

playerGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, tag, platform } = btn.dataset;
  if (action === 'remove') removePlayer(tag, platform);
  if (action === 'refresh') refreshPlayer(tag, platform);
});

window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedWork) { e.preventDefault(); e.returnValue = ''; }
});

// ── Build ────────────────────────────────────────────────────────────────
const buildProgress = $('buildProgress');
const buildProgressBar = $('buildProgressBar');
const buildProgressLabel = $('buildProgressLabel');
const buildProgressCount = $('buildProgressCount');

function setDownloadLoading(loading) {
  downloadBtn.disabled = loading;
  $('downloadBtnText').textContent = loading ? 'Building addon...' : 'Download .mcaddon';
  if (!loading) { buildProgress.classList.add('hidden'); buildProgressBar.style.width = '0%'; }
}

function updateProgress({ current, total, gamertag, phase }) {
  buildProgress.classList.remove('hidden');
  buildProgressBar.style.width = `${total ? Math.round((current / total) * 100) : 0}%`;
  buildProgressCount.textContent = `${current}/${total}`;
  buildProgressLabel.textContent = phase === 'packaging' ? 'Packaging addon...' : `Added ${gamertag}`;
}

downloadBtn.addEventListener('click', async () => {
  downloadError.classList.add('hidden');
  setDownloadLoading(true);
  try {
    const members = players.map((p) => ({ gamertag: p.gamertag, platform: p.platform, texture: p.texture, source: p.source, capturedAt: p.capturedAt }));
    const { blob, version, filename } = await buildAddon(members, packInfo, readOptions(), updateProgress);
    buildProgressBar.style.width = '100%';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    hasUnsavedWork = false;

    // The pack just downloaded is now the "existing" one, so a second
    // download in the same session bumps the version again.
    if (packInfo && version) {
      packInfo.version = version;
      packVersionInfo.textContent = `v${version.join('.')} → v${nextPackVersion(version).join('.')}`;
    }
  } catch (err) {
    downloadError.textContent = err.message || 'Build failed - please try again';
    downloadError.classList.remove('hidden');
  } finally {
    setDownloadLoading(false);
  }
});
