// Pack templates: manifests, the behavior-pack script, and the members
// manifest that lets an uploaded pack be re-opened later.

// Generator version. A pack built by an older generator snaps to this on
// rebuild so a rebuild that picks up script changes is labelled with the
// release that introduced them.
export const VERSION = [2, 1, 0];
export const ENGINE_VERSION = [1, 26, 40];
export const SERVER_MODULE_VERSION = '2.9.0';

export const RP_NAME = 'PlayerHeadsLocatorBar_RP';
export const BP_NAME = 'PlayerHeadsLocatorBar_BP';

// Texture folder inside the RP. Kept identical to the v1.0.x hand-built
// packs so old textures stay where they were.
export const TEXTURE_DIR = 'textures/locator_faces';

const AUTHORS = ["Rob 'myGen' Hall"];
const URL = 'https://www.mygen.co.uk';
const LICENSE = 'CC BY-NC-SA 4.0';

/**
 * Texture file id for a gamertag. Bedrock gamertags may contain spaces and
 * mixed case; texture paths in the RP are case-sensitive on some platforms
 * so everything is lowercased and spaces become underscores.
 */
export function sanitize(name) {
  return name
    .toLowerCase()
    .replace(/ /g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

/** Case-insensitive lookup key the script uses to match Player.name. */
export function memberKey(name) {
  return name.toLowerCase();
}

// ── Options ──────────────────────────────────────────────────────────────

export const FALLBACKS = ['steve', 'alex', 'dot'];
// Compass letter textures: base/compass_<style>_<letter>.png, drawn by
// deploy/compass-textures.mjs. The pack gets the chosen style's four as
// _compass_<letter>.png.
export const COMPASS_STYLES = [
  { id: 'classic', label: 'Classic: north in red' },
  { id: 'white', label: 'White' },
  { id: 'gold', label: 'Gold' },
  { id: 'tile', label: 'Tiles' },
];
export const COMPASS_LETTERS = ['n', 'e', 's', 'w'];

/**
 * Coerce user-supplied options to the shape the script template expects.
 * Every option has a default so an old pack rebuilt without options gets
 * the same behaviour the hand-built v1.0.x packs had.
 */
export function normalizeOptions(options = {}) {
  const fallback = FALLBACKS.includes(options.fallback) ? options.fallback : 'steve';
  return {
    fallback,
    distanceScaling: options.distanceScaling !== false,
    showSneaking: options.showSneaking === true,
    showInvisible: options.showInvisible === true,
    showDead: options.showDead === true,
    showSpectator: options.showSpectator === true,
    // Chat command (!heads on|dots|off) letting each player choose how they
    // see other players. Saved on the player so it sticks across sessions.
    playerCommand: options.playerCommand !== false,
    // Range (blocks) at which the icon reaches its smallest size. Scaling
    // steps are spread evenly across 0..range.
    scaleRange: Math.min(Math.max(parseInt(options.scaleRange, 10) || 256, 32), 2048),
    // N / E / S / W letters on the bar, like a compass strip.
    compass: options.compass === true,
    compassStyle: COMPASS_STYLES.some((s) => s.id === options.compassStyle) ? options.compassStyle : 'classic',
  };
}

// ── Manifests ────────────────────────────────────────────────────────────

export function buildManifests(version, uuids, memberCount) {
  const description = `Player heads on the locator bar - ${memberCount} player${memberCount === 1 ? '' : 's'} (myGen.co.uk)`;

  const rpManifest = {
    format_version: 2,
    header: {
      name: 'Player Heads Locator Bar Resources',
      description,
      uuid: uuids.rpHeader,
      version,
      min_engine_version: ENGINE_VERSION,
    },
    capabilities: ['pbr'],
    modules: [{ type: 'resources', uuid: uuids.rpModule, version }],
    dependencies: [{ uuid: uuids.bpHeader, version }],
    metadata: { authors: AUTHORS, license: LICENSE, url: URL, product_type: 'addon' },
  };

  const bpManifest = {
    format_version: 2,
    header: {
      name: 'Player Heads Locator Bar',
      description,
      uuid: uuids.bpHeader,
      version,
      min_engine_version: ENGINE_VERSION,
    },
    modules: [
      {
        type: 'script',
        uuid: uuids.bpScript,
        version,
        language: 'javascript',
        entry: 'scripts/main.js',
      },
    ],
    dependencies: [
      { module_name: '@minecraft/server', version: SERVER_MODULE_VERSION },
      { uuid: uuids.rpHeader, version },
    ],
    metadata: { authors: AUTHORS, license: LICENSE, url: URL, product_type: 'addon' },
  };

  return { rpManifest, bpManifest };
}

// ── Members manifest ─────────────────────────────────────────────────────

/**
 * Machine-readable record of what went into the pack. Minecraft ignores it;
 * the generator reads it back when the pack is uploaded for an update.
 */
export function buildMembersManifest(members, version, opts) {
  return {
    generator: 'PlayerHeadsLocatorBar',
    generatorVersion: VERSION,
    version,
    builtAt: new Date().toISOString(),
    options: opts,
    members: members.map((m) => ({
      gamertag: m.gamertag,
      platform: m.platform,
      id: sanitize(m.gamertag),
      source: m.source || 'render',
      capturedAt: m.capturedAt || null,
    })),
  };
}

// ── Script ───────────────────────────────────────────────────────────────

// iconWidth/iconHeight are clamped to 0..1 by the engine (1.0 = the size
// of a vanilla dot); anything larger fails waypoint creation outright.
function scaleBounds(opts) {
  if (!opts.distanceScaling) {
    return `    { lowerBound: 0, texture: { path, iconWidth: 1.0, iconHeight: 1.0 } }`;
  }
  // Four steps: full, 3/4, 1/2, 1/4. The last band is open-ended.
  const step = Math.round(opts.scaleRange / 4);
  const sizes = [1.0, 0.75, 0.5, 0.25];
  return sizes
    .map((s, i) => {
      const lower = i * step;
      const upper = i < sizes.length - 1 ? `, upperBound: ${(i + 1) * step}` : '';
      return `    { lowerBound: ${lower}${upper}, texture: { path, iconWidth: ${s.toFixed(2)}, iconHeight: ${s.toFixed(2)} } }`;
    })
    .join(',\n');
}

export function buildMainJs(members, version, opts) {
  const memberLines = members
    .map((m) => `  ${JSON.stringify(memberKey(m.gamertag))}: ${JSON.stringify(`${TEXTURE_DIR}/${sanitize(m.gamertag)}`)}`)
    .join(',\n');

  const commandBlock = opts.playerCommand ? `
// ── Per-player choice: /phlb:heads on | dots | off ───────────────────────
// A custom slash command (stable API, no cheats needed, so achievements
// stay on). The choice is saved as a dynamic property on the player so it
// survives leaving and rejoining. Command callbacks run read-only, so the
// bar changes happen on the next tick.
function setMode(player, mode) {
  player.setDynamicProperty(MODE_PROPERTY, mode === "heads" ? undefined : mode);
  // Drop everything we put on this bar, then re-add in the new style.
  for (const record of waypoints.values()) {
    try {
      if (record.waypoint.isValid && player.locatorBar.hasWaypoint(record.waypoint)) {
        player.locatorBar.removeWaypoint(record.waypoint);
      }
    } catch (_) {}
  }
  for (const other of world.getAllPlayers()) showOnBar(player, other);
}

system.beforeEvents.startup.subscribe((event) => {
  const registry = event.customCommandRegistry;
  registry.registerEnum("phlb:headsMode", ["on", "dots", "off"]);
  registry.registerCommand(
    {
      name: "phlb:heads",
      description: "Choose how other players appear on your locator bar: their heads, plain dots, or hidden.",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "phlb:headsMode", type: CustomCommandParamType.Enum }]
    },
    (origin, choice) => {
      const player = origin.sourceEntity;
      if (!player || player.typeId !== "minecraft:player") {
        return { status: CustomCommandStatus.Failure, message: "Only a player can use this command." };
      }
      const mode = { on: "heads", dots: "dots", off: "off" }[choice] ?? "heads";
      system.run(() => { if (player.isValid) setMode(player, mode); });
      return {
        status: CustomCommandStatus.Success,
        message: {
          heads: "Showing player heads on your locator bar.",
          dots: "Showing plain dots on your locator bar.",
          off: "Players hidden from your locator bar. Use /phlb:heads on to bring them back."
        }[mode]
      };
    }
  );
});
` : '';

  const modeBody = opts.playerCommand
    ? 'const m = viewer.getDynamicProperty(MODE_PROPERTY);\n  return m === "dots" || m === "off" ? m : "heads";'
    : 'return "heads";';

  const compassBlock = opts.compass ? `
// ── Compass letters: N / E / S / W ───────────────────────────────────────
// Four location waypoints per dimension, placed so far out along each axis
// that they sit at the same bearing for every player. The bar works out
// that bearing itself, so the letters slide along it as a player turns and
// nothing has to follow anyone around. Everyone in a dimension shares them.
const COMPASS_DISTANCE = 10000000;
const COMPASS_POINTS = [
  { texture: "${TEXTURE_DIR}/_compass_n", x: 0, z: -1 },
  { texture: "${TEXTURE_DIR}/_compass_e", x: 1, z: 0 },
  { texture: "${TEXTURE_DIR}/_compass_s", x: 0, z: 1 },
  { texture: "${TEXTURE_DIR}/_compass_w", x: -1, z: 0 }
];

// dimension id -> that dimension's four waypoints
const compassWaypoints = new Map();
// player id -> id of the dimension whose letters are on their bar
const compassShown = new Map();

function compassLocation(dimension, point) {
  return { dimension, x: point.x * COMPASS_DISTANCE, y: 64, z: point.z * COMPASS_DISTANCE };
}

function compassFor(dimension) {
  let waypoints = compassWaypoints.get(dimension.id);
  if (!waypoints?.every((w) => w.isValid)) {
    waypoints = COMPASS_POINTS.map((point) => new LocationWaypoint(compassLocation(dimension, point), {
      textureBoundsList: [{ lowerBound: 0, texture: { path: point.texture, iconWidth: 1.0, iconHeight: 1.0 } }]
    }));
    compassWaypoints.set(dimension.id, waypoints);
  }
  return waypoints;
}

// Put the letters for the player's current dimension on their bar, taking
// off the ones from the dimension they were in before.
function showCompass(player) {
  if (!player?.isValid) return;
  try {
    const bar = player.locatorBar;
    const dimension = player.dimension;
    const previous = compassShown.get(player.id);
    if (previous !== undefined && previous !== dimension.id) {
      for (const waypoint of compassWaypoints.get(previous) ?? []) {
        if (waypoint.isValid && bar.hasWaypoint(waypoint)) bar.removeWaypoint(waypoint);
      }
    }
    for (const waypoint of compassFor(dimension)) {
      if (!bar.hasWaypoint(waypoint)) bar.addWaypoint(waypoint);
    }
    compassShown.set(player.id, dimension.id);
  } catch (e) {
    console.warn(TAG + " Could not show the compass letters on " + player.name + "'s bar: " + e);
  }
}

world.afterEvents.playerSpawn.subscribe((event) => {
  if (event.initialSpawn) system.run(() => showCompass(event.player));
});

world.afterEvents.playerDimensionChange.subscribe((event) => {
  system.run(() => showCompass(event.player));
});

world.afterEvents.playerLeave.subscribe((event) => {
  compassShown.delete(event.playerId);
});

system.run(() => {
  for (const player of world.getAllPlayers()) showCompass(player);
});
` : '';

  const imports = ['world', 'system', 'PlayerWaypoint']
    .concat(opts.compass ? ['LocationWaypoint'] : [])
    .concat(opts.playerCommand ? ['CommandPermissionLevel', 'CustomCommandParamType', 'CustomCommandStatus'] : [])
    .join(', ');

  return `import { ${imports} } from "@minecraft/server";

// Player Heads Locator Bar v${version.join('.')}
// Generated by https://www.mygen.co.uk - rebuild this pack there to add players.
//
// Every player gets a waypoint on everyone else's locator bar. Players listed
// in MEMBERS show their own head; everyone else shows the fallback texture.
// Keys are lowercase gamertags (Player.name is matched case-insensitively).

const TAG = "[Player Heads Locator Bar]";

const MEMBERS = {
${memberLines}
};

const FALLBACK_TEXTURE = "${TEXTURE_DIR}/_fallback";
const DOT_TEXTURE = "${TEXTURE_DIR}/_dot";
const MODE_PROPERTY = "phlb:mode";

// Which players are visible on the bar. Mirrors the vanilla locator rules by
// default (sneaking / invisible / dead / spectating players are hidden).
const VISIBILITY = {
  showSneaking: ${opts.showSneaking},
  showInvisible: ${opts.showInvisible},
  showDead: ${opts.showDead},
  showHidden: false,
  showSpectator: ${opts.showSpectator},
  showSpectatorToSpectator: true
};

// "<style>:<playerId>" -> { waypoint, name, playerId }. A waypoint's texture
// is fixed, so a viewer who wants dots instead of heads needs a second
// waypoint per target; those are only created when someone asks for them.
const waypoints = new Map();

// How a viewer wants other players drawn: "heads" (default), "dots" or "off".
function modeFor(viewer) {
  ${modeBody}
}

function textureFor(target, style) {
  if (style === "dots") return DOT_TEXTURE;
  return MEMBERS[target.name.toLowerCase()] ?? FALLBACK_TEXTURE;
}

// Icon shrinks with distance so a crowd of far-away players doesn't fill
// the bar with full-size heads.
function textureSelector(path) {
  return {
    textureBoundsList: [
${scaleBounds(opts)}
    ]
  };
}

function getOrCreateWaypoint(target, style) {
  const key = style + ":" + target.id;
  const existing = waypoints.get(key);
  if (existing?.waypoint?.isValid) return existing.waypoint;

  const waypoint = new PlayerWaypoint(target, textureSelector(textureFor(target, style)), VISIBILITY);
  waypoints.set(key, { waypoint, name: target.name, playerId: target.id });
  return waypoint;
}

function showOnBar(viewer, target) {
  if (viewer.id === target.id || !viewer.isValid || !target.isValid) return;
  const style = modeFor(viewer);
  if (style === "off") return;
  let waypoint;
  try {
    waypoint = getOrCreateWaypoint(target, style);
  } catch (e) {
    console.warn(\`\${TAG} Could not create waypoint for \${target.name}: \${e}\`);
    return;
  }
  try {
    if (!viewer.locatorBar.hasWaypoint(waypoint)) viewer.locatorBar.addWaypoint(waypoint);
  } catch (e) {
    // Most likely WaypointLimitExceeded - the bar holds a fixed number of
    // custom waypoints per viewer. Nothing to do but say so once.
    console.warn(\`\${TAG} Could not show \${target.name} on \${viewer.name}'s bar: \${e}\`);
  }
}

// Wire a player into the bar in both directions: they see everyone already
// online, and everyone online sees them.
function connectPlayer(player) {
  if (!player?.isValid) return;
  for (const other of world.getAllPlayers()) {
    if (other.id === player.id) continue;
    showOnBar(player, other);
    showOnBar(other, player);
  }
}

function disconnectPlayer(playerId) {
  for (const [key, record] of waypoints) {
    if (record.playerId !== playerId) continue;
    try {
      if (record.waypoint.isValid) record.waypoint.remove();
    } catch (_) {}
    waypoints.delete(key);
  }
}

// Turn off the vanilla player dots so heads don't double up with them. The
// gamerule was renamed between releases, so try the current name first.
function disableVanillaDots() {
  const overworld = world.getDimension("overworld");
  for (const cmd of ["gamerule playerwaypoints off", "gamerule locatorbar false"]) {
    try {
      overworld.runCommand(cmd);
      return;
    } catch (_) {}
  }
  console.warn(\`\${TAG} Could not disable vanilla player waypoints - heads may appear next to the default dots.\`);
}
${commandBlock}${compassBlock}
world.afterEvents.playerSpawn.subscribe((event) => {
  // Respawns and dimension changes keep the existing waypoint: it's attached
  // to the Player entity and Bedrock tracks its position for us.
  if (!event.initialSpawn) return;
  system.run(() => connectPlayer(event.player));
});

world.afterEvents.playerLeave.subscribe((event) => {
  disconnectPlayer(event.playerId);
});

// One startup pass for players already in the world when the script loads
// (world load with players present, or /reload). No polling after this.
system.run(() => {
  disableVanillaDots();
  for (const player of world.getAllPlayers()) connectPlayer(player);
});
`;
}
