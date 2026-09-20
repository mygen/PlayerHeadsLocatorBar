import express from 'express';
import multer from 'multer';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { fetchHeadTexture, skinToTexture, validateGamertag } from './lib/renderFetcher.js';
import { buildAddon, VERSION } from './lib/addonBuilder.js';
import { parseMcaddon } from './lib/addonParser.js';
import { FALLBACKS } from './lib/templates.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// ── Stats ────────────────────────────────────────────────────────────────
const STATS_FILE = join(__dirname, 'data', 'stats.json');

function loadStats() {
  try {
    if (existsSync(STATS_FILE)) return JSON.parse(readFileSync(STATS_FILE, 'utf8'));
  } catch {}
  return { addonsGenerated: 0, totalPlayers: 0 };
}

function saveStats(stats) {
  mkdirSync(dirname(STATS_FILE), { recursive: true });
  writeFileSync(STATS_FILE, JSON.stringify(stats));
}

function recordBuild(playerCount) {
  try {
    const stats = loadStats();
    stats.addonsGenerated++;
    stats.totalPlayers += playerCount;
    saveStats(stats);
  } catch (e) {
    console.error('Stats update failed:', e.message);
  }
}

app.use(express.json({ limit: '50mb' }));
app.use(express.static(join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res, path) => {
    if (/\.(html|js|css)$/.test(path)) {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
  },
}));

app.get('/api/stats', (req, res) => res.json(loadStats()));

// ── POST /api/lookup ─────────────────────────────────────────────────────
// Body: { gamertag, platform?: 'bedrock'|'java', fresh?: boolean }
// Renders the head and returns it as a data URI for the browser to preview
// and later hand back to /api/build (so the build never re-renders).
app.post('/api/lookup', async (req, res) => {
  const platform = req.body?.platform === 'java' ? 'java' : 'bedrock';
  const gamertag = String(req.body?.gamertag || '').trim();
  const error = validateGamertag(gamertag, platform);
  if (error) return res.status(400).json({ error });

  try {
    const { buffer, capturedAt, cached } = await fetchHeadTexture(gamertag, platform, { fresh: req.body?.fresh === true });
    res.json({
      gamertag,
      platform,
      texture: `data:image/png;base64,${buffer.toString('base64')}`,
      source: 'render',
      capturedAt,
      cached,
    });
  } catch (err) {
    console.error(`Lookup failed for '${gamertag}' (${platform}):`, err.message);
    res.status(404).json({ error: err.message });
  }
});

// ── POST /api/upload-skin ────────────────────────────────────────────────
// Multipart: skin (PNG) + gamertag. For players the render service can't
// find. The face is cropped straight from the skin file.
const skinUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

app.post('/api/upload-skin', (req, res, next) => {
  skinUpload.single('skin')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large. Maximum size is 2MB.' : 'File upload failed. Please try again.';
      return res.status(400).json({ error: msg });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No skin file uploaded' });
  const gamertag = String(req.body?.gamertag || '').trim();
  const error = validateGamertag(gamertag, 'bedrock');
  if (error) return res.status(400).json({ error });
  try {
    const buffer = await skinToTexture(req.file.buffer);
    res.json({
      gamertag,
      platform: 'bedrock',
      texture: `data:image/png;base64,${buffer.toString('base64')}`,
      source: 'uploaded',
      capturedAt: new Date(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ── POST /api/upload ─────────────────────────────────────────────────────
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

app.post('/api/upload', (req, res, next) => {
  upload.single('mcaddon')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large. Maximum size is 50MB.' : 'File upload failed. Please try again.';
      return res.status(400).json({ error: msg });
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  try {
    res.json(await parseMcaddon(req.file.buffer));
  } catch (err) {
    console.error('Upload parse failed:', err.message);
    res.status(400).json({ error: err.message || 'Failed to parse .mcaddon file' });
  }
});

// ── Build ────────────────────────────────────────────────────────────────
const MAX_MEMBERS = 500;

function normalizeMembers(body) {
  const raw = body?.members;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('At least one player is required');
  if (raw.length > MAX_MEMBERS) throw new Error(`Maximum ${MAX_MEMBERS} players per pack`);

  const members = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item.gamertag !== 'string') continue;
    const platform = item.platform === 'java' ? 'java' : 'bedrock';
    const gamertag = item.gamertag.trim();
    const error = validateGamertag(gamertag, platform);
    if (error) throw new Error(`${gamertag || '(blank)'}: ${error}`);
    const key = `${platform}:${gamertag.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const m = { gamertag, platform };
    if (typeof item.texture === 'string' && item.texture.startsWith('data:image/png;base64,')) m.texture = item.texture;
    if (item.source) m.source = String(item.source);
    if (item.capturedAt) m.capturedAt = String(item.capturedAt);
    members.push(m);
  }
  if (members.length === 0) throw new Error('No valid players provided');
  return members;
}

function normalizePackInfo(packInfo) {
  if (!packInfo || typeof packInfo !== 'object') return null;
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(packInfo.rpHeaderUuid || '') || !uuid.test(packInfo.bpHeaderUuid || '')) return null;
  return {
    rpHeaderUuid: packInfo.rpHeaderUuid,
    bpHeaderUuid: packInfo.bpHeaderUuid,
    rpModuleUuid: uuid.test(packInfo.rpModuleUuid || '') ? packInfo.rpModuleUuid : undefined,
    bpScriptUuid: uuid.test(packInfo.bpScriptUuid || '') ? packInfo.bpScriptUuid : undefined,
    version: Array.isArray(packInfo.version) ? packInfo.version.map((n) => parseInt(n, 10) || 0) : null,
  };
}

const pendingBuilds = new Map(); // buildId → { buffer, filename, expires }
setInterval(() => {
  const now = Date.now();
  for (const [id, b] of pendingBuilds) if (now > b.expires) pendingBuilds.delete(id);
}, 5 * 60 * 1000);

// ── POST /api/build-stream ───────────────────────────────────────────────
// Streams progress as SSE, then hands back a one-shot download token.
app.post('/api/build-stream', async (req, res) => {
  let members;
  try {
    members = normalizeMembers(req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const packInfo = normalizePackInfo(req.body.packInfo);
  const options = req.body.options && typeof req.body.options === 'object' ? req.body.options : {};

  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    console.log(`Building pack for ${members.length} player(s): ${members.map((m) => m.gamertag).join(', ')}`);
    send({ type: 'start', total: members.length });
    const { buffer, version } = await buildAddon(members, packInfo, options, (p) => send({ type: 'progress', ...p }));
    recordBuild(members.length);

    const buildId = Math.random().toString(36).slice(2, 10);
    const filename = `PlayerHeadsLocatorBar_v${version.join('.')}.mcaddon`;
    pendingBuilds.set(buildId, { buffer, filename, expires: Date.now() + 5 * 60 * 1000 });
    send({ type: 'complete', buildId, filename, version });
  } catch (err) {
    console.error('Build failed:', err);
    send({ type: 'error', error: err.message || 'Failed to build addon' });
  }
  res.end();
});

app.get('/api/build-download/:id', (req, res) => {
  const build = pendingBuilds.get(req.params.id);
  if (!build) return res.status(404).json({ error: 'Build not found or expired' });
  pendingBuilds.delete(req.params.id);
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${build.filename}"`,
    'Content-Length': build.buffer.length,
  });
  res.send(build.buffer);
});

app.get('/api/meta', (req, res) => res.json({ version: VERSION, fallbacks: FALLBACKS }));

app.listen(PORT, () => {
  console.log(`PlayerHeadsLocatorBar server running at http://localhost:${PORT}`);
});
