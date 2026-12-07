// Writes a test pack straight into Minecraft's development pack folders,
// built from the same templates the site uses. No player heads are rendered
// (that needs the browser), so everyone shows as the fallback face.
//
//   node deploy/dev-sync.mjs [--style=classic|white|gold|tile] [--no-compass] [--no-debug]
//
// --no-debug leaves out the test-only /phlb:compassdist command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as templates from '../web/js/templates.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const comMojang = path.join(appData,'Minecraft Bedrock', 'Users', 'Shared', 'games', 'com.mojang');
const BP = path.join(comMojang, 'development_behavior_packs', 'PlayerHeadsLocatorBar');
const RP = path.join(comMojang, 'development_resource_packs', 'PlayerHeadsLocatorBar');

// Fixed so a re-sync updates the pack already applied to the test world.
const uuids = {
  rpHeader: '6c1f0c0e-6f0a-4c53-9d0e-1b7a54d2f101',
  rpModule: '6c1f0c0e-6f0a-4c53-9d0e-1b7a54d2f102',
  bpHeader: '6c1f0c0e-6f0a-4c53-9d0e-1b7a54d2f103',
  bpScript: '6c1f0c0e-6f0a-4c53-9d0e-1b7a54d2f104',
};

const args = process.argv.slice(2);
const style = args.find((a) => a.startsWith('--style='))?.slice(8);
const opts = templates.normalizeOptions({ compass: !args.includes('--no-compass'), compassStyle: style });
const debug = opts.compass && !args.includes('--no-debug');
const version = [...templates.VERSION];
const members = [];

// Test-only: change the compass distance in game without a rebuild.
const DEBUG_BLOCK = `
// ── TEST ONLY: /phlb:compassdist <blocks> ────────────────────────────────
system.beforeEvents.startup.subscribe((event) => {
  event.customCommandRegistry.registerCommand(
    {
      name: "phlb:compassdist",
      description: "TEST: how far from 0,0 the compass letters are placed.",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "blocks", type: CustomCommandParamType.Integer }]
    },
    (origin, blocks) => {
      system.run(() => {
        COMPASS_DISTANCE = blocks;
        for (const [dimensionId, waypoints] of compassWaypoints) {
          const dimension = world.getDimension(dimensionId);
          waypoints.forEach((w, i) => w.setDimensionLocation(compassLocation(dimension, COMPASS_POINTS[i])));
        }
      });
      return { status: CustomCommandStatus.Success, message: "Compass letters now " + blocks + " blocks from 0,0." };
    }
  );
});
`;

let mainJs = templates.buildMainJs(members, version, opts);
if (debug) {
  if (!mainJs.includes('const COMPASS_DISTANCE')) throw new Error('COMPASS_DISTANCE not found in the script');
  mainJs = mainJs.replace('const COMPASS_DISTANCE', 'let COMPASS_DISTANCE') + DEBUG_BLOCK;
}

const { rpManifest, bpManifest } = templates.buildManifests(version, uuids, members.length);
const base = (f) => fs.readFileSync(path.join(root, 'web', 'base', f));
const icon = fs.readFileSync(path.join(root, 'web', 'web-app-manifest-192x192.png'));
const json = (data) => JSON.stringify(data, null, 2);

const files = {
  [path.join(BP, 'manifest.json')]: json(bpManifest),
  [path.join(BP, 'scripts', 'main.js')]: mainJs,
  [path.join(BP, 'data', 'members.json')]: json(templates.buildMembersManifest(members, version, opts)),
  [path.join(BP, 'pack_icon.png')]: icon,
  [path.join(RP, 'manifest.json')]: json(rpManifest),
  [path.join(RP, 'pack_icon.png')]: icon,
  [path.join(RP, templates.TEXTURE_DIR, '_fallback.png')]: base(`${opts.fallback}.png`),
  [path.join(RP, templates.TEXTURE_DIR, '_dot.png')]: base('dot.png'),
};
if (opts.compass) {
  for (const l of templates.COMPASS_LETTERS) {
    files[path.join(RP, templates.TEXTURE_DIR, `_compass_${l}.png`)] = base(`compass_${opts.compassStyle}_${l}.png`);
  }
}

for (const dir of [BP, RP]) fs.rmSync(dir, { recursive: true, force: true });
for (const [file, data] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}
console.log(`Synced v${version.join('.')} (compass ${opts.compass ? opts.compassStyle : 'off'}${debug ? ', debug command' : ''}):\n  ${BP}\n  ${RP}`);
