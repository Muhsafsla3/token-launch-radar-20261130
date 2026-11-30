// Token Radar's entry point (model radar-2): read the sealed DefiLlama snapshot, score every
// pre-token protocol with lib/model.ts, and lay out the ranked board, the dashboard's data and
// the dossier the judge reads. The program itself never touches the network and never writes
// outside the output directory it is given: everything it produces lands under $MAKEFUN_OUTPUT_DIR
// (or --output), and every path it reads is resolved from this file's own location, never from
// the working directory it happens to be started in.
//
//   node main.ts --input <snapshot.json|directory> [--output <dir>]
//
// With no --input the sealed /input is used; with no --output the directory is
// $MAKEFUN_OUTPUT_DIR, falling back to /output. The board is written compact, on one line, with
// a trailing newline; the dashboard's data is one `window.RADAR = ...` script; the dossier is
// rebuilt from the finished output directory, so it always describes exactly what was written.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The caps the run is held to: the dossier's text cap, and the screenshot and dashboard caps. */
const TEXT_CAP_BYTES = 65_536;
const SHOT_CAP = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAP = { max_files: 400, max_bytes: 4_194_304 };
/** A screenshot's name: a letter, digit or _ first, then letters, digits and . _ -, 1 to 128 long. */
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** A `--name <value>` (or `--name=<value>`) flag out of the arguments, or the fallback. */
function flag(argv: string[], name: string, fallback: string): string {
  const key = `--${name}`;
  const at = argv.indexOf(key);
  if (at !== -1 && at + 1 < argv.length) return argv[at + 1]!;
  const glued = argv.find((a) => a.startsWith(`${key}=`));
  return glued === undefined ? fallback : glued.slice(key.length + 1);
}

/** The snapshot file to read: a --input file as given, or snapshot.json under a --input directory. */
function snapshotFile(argv: string[]): string {
  const inputArg = flag(argv, 'input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
    process.exit(2);
  }
  return inputFile;
}

/** The directory the run writes: --output, $MAKEFUN_OUTPUT_DIR, then /output. */
function outDir(argv: string[]): string {
  return flag(argv, 'output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyPlainDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** Refuse a screenshots set that cannot be handed in: fewer than three images, or a name the
 *  dossier refuses. The board, the detail view and the filtered view are all required. */
function checkShots(shots: string[]): void {
  if (shots.length < 3) {
    process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
    process.exit(1);
  }
  for (const name of shots) {
    if (!SHOT_NAME.test(name)) {
      process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
      process.exit(1);
    }
  }
}

/** Seal a finished output directory: write the dossier last, then say what the run wrote.
 *  The dossier is rebuilt by the scorer from this same directory and compared byte for byte,
 *  so it is written only once every other file is already in place. */
function sealOutput(
  out: string,
  snapshot: { protocols: unknown[]; watchlist: unknown[] },
  board: unknown[],
  radar: { early_size: number; live_size: number },
  shots: string[],
): void {
  // The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_CAP_BYTES, screenshots: SHOT_CAP, dashboard: DASHBOARD_CAP }));

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

/** The whole run: score the snapshot, write the board and the dashboard's data, copy the static
 *  page and its screenshots, and seal the output with the dossier. */
function run(): void {
  const argv = process.argv;
  const inputFile = snapshotFile(argv);
  const out = outDir(argv);

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
    process.exit(1);
  }

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(radar));

  copyPlainDir(join(here, 'dashboard'), join(out, 'dashboard'));
  const shots = copyPlainDir(join(here, 'screenshots'), join(out, 'screenshots'));
  checkShots(shots);

  sealOutput(out, snapshot, board, radar, shots);
}

run();
