// Token Radar — radar-4 entrypoint.
//
// Reads the sealed DefiLlama snapshot, scores it with the radar-4 model in
// lib/model.ts, and writes the entry's outputs: the ranked board, the
// dashboard's data script, the dashboard and its screenshots, and the
// dossier the kit library builds from them.
//
//   node main.ts --input <snapshot.json|directory>
//   MAKEFUN_OUTPUT_DIR=<dir> node main.ts
//
// No network, no clock, no randomness: run it twice and every byte it
// writes is the same. Paths come from import.meta.url and the arguments,
// never from the working directory, so the grader can run it from anywhere.
// Node 22, standard library only, erasable TypeScript.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from './lib/model.ts';
import type { BoardRow, RadarData, Snapshot } from './lib/model.ts';

/** The directory this file lives in: the repository root, wherever the
 *  process was started from. */
function repoRoot(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** The output directory: the environment's, or the sealed /output. */
function outputDir(): string {
  return resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** The --input argument, as `--input <path>` or `--input=<path>`, or the
 *  sealed /input/snapshot.json when the flag is absent. */
function inputFlag(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--input' && i + 1 < argv.length) return argv[i + 1]!;
    if (arg.startsWith('--input=')) return arg.slice('--input='.length);
  }
  return '/input/snapshot.json';
}

/** A snapshot path that may name the file itself or the directory holding
 *  it; a missing file is a plain error naming the flag that would fix it. */
function snapshotFile(input: string): string {
  let file = input;
  try {
    if (statSync(input).isDirectory()) file = join(input, 'snapshot.json');
  } catch {
    throw new Error(
      `token radar: no snapshot at ${input}: pass --input <snapshot.json|directory> or mount the sealed /input`,
    );
  }
  if (!existsSync(file)) {
    throw new Error(
      `token radar: no snapshot at ${input}: pass --input <snapshot.json|directory> or mount the sealed /input`,
    );
  }
  return file;
}

/** Read the sealed snapshot text into the shape the radar scores. */
function loadSnapshot(input: string): Snapshot {
  const text = readFileSync(snapshotFile(input), 'utf8');
  return parseSnapshot(text);
}

/** Score a snapshot into its board and its dashboard data, refusing a
 *  board the gate would refuse before anything is written. */
function scoreSnapshot(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(`token radar: ${issue}`);
  return { board, radar };
}

/** Empty the output directory's contents without removing the directory
 *  itself, so a stale file from an earlier run can never leak into the
 *  dossier or the board. */
function cleanOutput(out: string): void {
  mkdirSync(out, { recursive: true });
  for (const entry of readdirSync(out)) {
    rmSync(join(out, entry), { recursive: true, force: true });
  }
}

/** Copy one tree into the output, creating the destination first. */
function copyTree(source: string, destination: string): void {
  mkdirSync(destination, { recursive: true });
  cpSync(source, destination, { recursive: true });
}

/** How many plain files a copied tree holds, for the run's own log line. */
function fileCount(dir: string): number {
  let count = 0;
  const stack: string[] = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) stack.push(path);
      else if (entry.isFile()) count += 1;
    }
  }
  return count;
}

/** Write the board as one JSON line, the dashboard data beside it, then
 *  the dossier the kit library builds from the copied dashboard. */
function writeOutputs(
  out: string,
  board: BoardRow[],
  radar: RadarData,
): { boardPath: string; dataPath: string; dossierPath: string } {
  const boardPath = join(out, 'board.json');
  const dataPath = join(out, 'data.js');
  const dossierPath = join(out, 'dossier.json');
  writeFileSync(boardPath, `${JSON.stringify({ rows: board })}\n`, 'utf8');
  writeFileSync(dataPath, dataScript(radar), 'utf8');
  writeFileSync(dossierPath, buildDossier(out, { text_max_bytes: 65536 }));
  return { boardPath, dataPath, dossierPath };
}

/** Run the radar: read the snapshot, score it, and write the entry. */
function main(): void {
  const root = repoRoot();
  const out = outputDir();
  const snapshot = loadSnapshot(inputFlag(process.argv.slice(2)));
  const { board, radar } = scoreSnapshot(snapshot);
  console.log(
    `token radar: ${snapshot.protocols.length} protocols, ` +
      `${snapshot.watchlist.length} on the watchlist, ` +
      `${board.length} rows scored (${radar.early_size} early, ` +
      `${radar.live_size} live set aside)`,
  );
  cleanOutput(out);
  const dashboardOut = join(out, 'dashboard');
  const shotsOut = join(out, 'screenshots');
  copyTree(join(root, 'dashboard'), dashboardOut);
  copyTree(join(root, 'screenshots'), shotsOut);
  const { boardPath, dataPath, dossierPath } = writeOutputs(out, board, radar);
  console.log(
    `token radar: wrote ${boardPath}, ${dataPath}, ` +
      `${dashboardOut} (${fileCount(dashboardOut)} files), ` +
      `${shotsOut} (${fileCount(shotsOut)} images) and ${dossierPath}`,
  );
}

main();
