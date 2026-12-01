// Token Radar — radar-3: the entrypoint that turns the sealed DefiLlama snapshot into
// the ranked board, the dashboard data and the dossier the judge reads.
//
//   node main.ts [--input <snapshot.json|directory>] [--output <directory>]
//
// The snapshot defaults to /input (the grader's mount) and the output to /output, or
// to MAKEFUN_OUTPUT_DIR when that is set, so the same file runs unchanged in the
// grader's container and on a developer machine. Everything it writes lands in the
// output directory; the repository itself is only read, never written, so the run is
// safe on a read-only mount. Node 22, standard library only, no network, no clock:
// run it twice and every byte it writes is the same.
//
// Flow: read the snapshot, score it with the radar-3 model in lib/model.ts, refuse a
// board the gate would refuse, write board.json and data.js, copy dashboard/ and
// screenshots/ across, and write dossier.json last from the finished output tree,
// because the dossier is built from that tree and must match it byte for byte.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
  type BoardRow,
  type RadarData,
} from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The repository root: the directory this file lives in, whatever the cwd is. */
const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the dossier's bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Write a message to stderr and stop with the given status. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/**
 * The value of `--name <value>` or `--name=<value>` on the command line, or the
 * fallback when the flag is absent.
 */
function cliValue(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const joined = process.argv.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

/** The snapshot file: a --input file as given, or snapshot.json inside a --input directory. */
function snapshotPath(): string {
  const given = cliValue('input', '/input');
  return given.endsWith('.json') ? given : join(given, 'snapshot.json');
}

/** The output directory: --output, else MAKEFUN_OUTPUT_DIR, else the grader's /output. */
function outputDir(): string {
  return cliValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/**
 * Copy one directory's regular files into `to`, skipping names that start with a dot,
 * and return the names copied, in directory order.
 */
function copyFiles(from: string, to: string): string[] {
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

/** The screenshots a hand-in needs: at least three, each with a dossier-safe name. */
function checkShots(names: string[]): void {
  if (names.length < 3) {
    fail(
      `screenshots/ holds ${names.length} image${names.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`,
      1,
    );
  }
  for (const name of names) {
    if (!IMAGE_NAME.test(name)) {
      fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }
}

/** Write the ranked board as one JSON object with a trailing newline. */
function writeBoard(out: string, board: BoardRow[]): void {
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
}

/** Write the dashboard's data script from the same radar the board was scored with. */
function writeData(out: string, radar: RadarData): void {
  writeFileSync(join(out, 'data.js'), dataScript(radar));
}

/** Write the dossier from the finished output tree: the scorer rebuilds it from that tree and compares bytes, so it goes last. */
function writeDossier(out: string): void {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: DASHBOARD_CAPS,
    }),
  );
}

/** The run: snapshot in, board and dashboard data out, dossier last. */
function main(): void {
  const inputFile = snapshotPath();
  if (!existsSync(inputFile)) {
    fail(
      `no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`,
      2,
    );
  }
  const out = outputDir();

  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    fail(`the model wrote a board the gate refuses: ${issue}`, 1);
  }

  mkdirSync(out, { recursive: true });
  writeBoard(out, board);
  writeData(out, radar);

  const pages = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
  const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
  checkShots(shots);

  // The dossier is written last: the scorer rebuilds it from this output tree and
  // compares bytes, so it must see the finished dashboard and screenshots.
  writeDossier(out);

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${pages.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

main();
