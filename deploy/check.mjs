// Pre-deploy check, run by `ops deploy locatorbar` from the project root.
// Refuses to ship when a script doesn't parse, a file the generator fetches is
// missing, the pack's LICENSE copy is out of date, or web/ has changes that
// aren't committed (ops records HEAD as the deployed commit, so it has to be
// what actually goes live).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const problems = [];

// The page's scripts are ES modules: check them as such.
const scratch = mkdtempSync(join(tmpdir(), 'locatorbar-check-'));
const scripts = readdirSync('web/js').filter((f) => f.endsWith('.js')).map((f) => `web/js/${f}`);
for (const file of scripts) {
  const copy = join(scratch, 'check.mjs');
  copyFileSync(file, copy);
  try { execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' }); }
  catch (error) { problems.push(`${file} doesn't parse:\n${String(error.stderr).trim()}`); }
}
rmSync(scratch, { recursive: true, force: true });

// Every file the builder fetches from base/ must exist.
const compass = ['classic', 'white', 'gold', 'tile'].flatMap((s) => ['n', 'e', 's', 'w'].map((l) => `compass_${s}_${l}.png`));
for (const file of ['LICENSE', 'steve.png', 'alex.png', 'dot.png', ...compass]) {
  if (!existsSync(`web/base/${file}`)) problems.push(`web/base/${file} is missing`);
}

// Packs ship web/base/LICENSE; it must match the project's own.
if (existsSync('web/base/LICENSE') && readFileSync('web/base/LICENSE', 'utf8') !== readFileSync('LICENSE', 'utf8')) {
  problems.push('web/base/LICENSE differs from LICENSE. Copy LICENSE over it.');
}

const dirty = execFileSync('git', ['status', '--porcelain', '--', 'web'], { encoding: 'utf8' }).trim();
if (dirty) problems.push(`web/ has uncommitted changes. Commit them first:\n${dirty}`);

if (problems.length) {
  console.error(problems.join('\n\n'));
  process.exit(1);
}
console.log(`Checked ${scripts.length} scripts and the base files. web/ is committed.`);
