// Hand-in entry for "When the Mountain Calls": copies the game and its screenshots into the output
// directory, then writes dossier.json from them with the shared make.fun dossier builder.
//
//   node main.ts
//
// The output directory is $MAKEFUN_OUTPUT_DIR (default /output). game/ and screenshots/ are copied
// whole, non-destructively, beside each other in that directory; dossier.json is built from those
// copies, so the dossier describes exactly the tree that was handed in. Any refusal from the
// builder is reported on stderr and exits non-zero. Node 22, the standard library only.

import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

/** The caps the bounty's grader holds the hand-in to (its gate.json, verbatim). */
const CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

/** This script's directory: where game/ and screenshots/ sit, and where the output goes by default. */
const entryRoot = import.meta.dirname;

/** Where the hand-in is written: $MAKEFUN_OUTPUT_DIR, or /output. */
const outputDir = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

/** Copy the entry's game/ and screenshots/ into the output directory, creating it as needed. */
function copyEntry(): void {
  for (const name of ['game', 'screenshots']) {
    const from = join(entryRoot, name);
    if (!existsSync(from)) {
      throw new Error(`main.ts: ${name}/ is missing beside main.ts: an entry hands in both game/ and screenshots/`);
    }
    cpSync(from, join(outputDir, name), { recursive: true, force: true });
  }
}

/** Copy, build the dossier from the copies, and write it. */
function main(): void {
  process.stderr.write(`main.ts: copying game/ and screenshots/ to ${outputDir}\n`);
  copyEntry();

  let dossier: Uint8Array;
  try {
    dossier = buildDossier(outputDir, CAPS);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`main.ts: buildDossier refused the entry: ${message}\n`);
    process.exitCode = 1;
    return;
  }

  const path = join(outputDir, 'dossier.json');
  writeFileSync(path, dossier);
  process.stderr.write(`main.ts: wrote ${path} (${dossier.byteLength} bytes)\n`);
}

main();
