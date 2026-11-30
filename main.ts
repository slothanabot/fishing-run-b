// A make-minecraft-01 entry (Node 22, standard library only).
//
// The game itself is this directory's game/ folder: plain static files a
// desktop browser loads offline (game/index.html and its one ES module, with
// three.js vendored under game/vendor/). This program hands the entry in: it
// copies game/ and screenshots/ beside this file to /output and writes
// /output/dossier.json, the summary the judge reads, using the vendored
// make.fun library.
//
// Serve it locally with `node serve.ts`, then open http://localhost:8080.
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const GAME_INDEX = join(here, 'game', 'index.html');
const startedAt = Date.now();

// A short, readable packaging summary: the entry's size is easy to check here
// before the dossier is built.
function folderSummary(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    files += 1;
    bytes += statSync(join(entry.parentPath, entry.name)).size;
  }
  return { files, bytes };
}

function kib(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

// Refuse early, with a plain explanation, if the game page a judge opens is
// not there: a dossier without a playable game/index.html is not an entry.
if (!existsSync(GAME_INDEX) || !statSync(GAME_INDEX).isFile()) {
  console.error('Fishing Run cannot be packaged: game/index.html is missing.');
  console.error(`Looked for ${GAME_INDEX}. Keep the game/ folder beside main.ts.`);
  process.exit(1);
}

console.log(`Packaging Fishing Run into ${out}`);
mkdirSync(out, { recursive: true });
try {
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }
} catch (err) {
  const reason = err instanceof Error ? err.message : String(err);
  console.error(`Fishing Run could not copy its files into ${out}: ${reason}`);
  console.error('Check that the output directory is writable and has free space.');
  process.exit(1);
}

const gameSummary = folderSummary(join(out, 'game'));
const shotSummary = folderSummary(join(out, 'screenshots'));
console.log(`  game/         ${gameSummary.files} files, ${kib(gameSummary.bytes)}`);
console.log(`  screenshots/  ${shotSummary.files} files, ${kib(shotSummary.bytes)}`);

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the
// dossier bytes; the others refuse an entry the scorer would refuse (more than
// four screenshots or one over 256 KiB; more than 993 entries in game/ or 48 MiB
// of game files, or a path under game/ over 1000 bytes).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`wrote ${join(out, 'dossier.json')} in ${Date.now() - startedAt} ms`);
  console.log(`Fishing Run is ready: ${gameSummary.files} game files, ${shotSummary.files} screenshots.`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`dossier refused${err.limit ? ` (${err.limit})` : ''}: ${err.message}`);
  console.error('The game and screenshots were copied, but the entry has no dossier.');
  process.exitCode = 1;
}
