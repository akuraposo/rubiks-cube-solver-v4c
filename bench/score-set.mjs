// Run the solver on a set dir (input/ + reference/manifest.json) and score it
// with the kit scorer. Usage: node score-set.mjs <setdir> [label]
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
const setdir = process.argv[2];
const label = process.argv[3] || setdir;
const kit = '/home/hatch/workspace/makefun/rubiks-cube-solver-01-run-20261129-kit';
const bot = '/home/hatch/workspace/makefun/bot-rubiks-v4-c';
const outdir = '/tmp/bench-out';
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });
const t0 = Date.now();
const run = spawnSync('node', [bot + '/main.ts'], {
  env: { ...process.env, MAKEFUN_INPUT_DIR: setdir + '/input', MAKEFUN_OUTPUT_DIR: outdir },
  stdio: 'inherit',
});
const wallMs = Date.now() - t0;
if (run.status !== 0) { console.error('solver exited', run.status); process.exit(1); }
// Determinism: second run, byte-compare.
const outdir2 = '/tmp/bench-out2';
rmSync(outdir2, { recursive: true, force: true });
mkdirSync(outdir2, { recursive: true });
spawnSync('node', [bot + '/main.ts'], {
  env: { ...process.env, MAKEFUN_INPUT_DIR: setdir + '/input', MAKEFUN_OUTPUT_DIR: outdir2 },
  stdio: 'ignore',
});
const diff = spawnSync('diff', ['-r', outdir, outdir2], { encoding: 'utf8' });
const deterministic = diff.status === 0;
const scoresDir = '/tmp/bench-scores';
rmSync(scoresDir, { recursive: true, force: true });
mkdirSync(scoresDir, { recursive: true });
const sc = spawnSync('node', [kit + '/program/scorer/score.ts'], {
  env: { ...process.env, MAKEFUN_OUTPUT_DIR: outdir, MAKEFUN_REFERENCE_DIR: setdir + '/reference', MAKEFUN_SCORES_DIR: scoresDir },
  encoding: 'utf8',
});
if (sc.status !== 0) { console.error('scorer failed', sc.stderr); process.exit(1); }
const scores = JSON.parse(readFileSync(scoresDir + '/scores.json', 'utf8'));
const checks = JSON.parse(readFileSync(scoresDir + '/checks.json', 'utf8'));
const manifest = JSON.parse(readFileSync(setdir + '/reference/manifest.json', 'utf8'));
const moves = [];
for (const inst of manifest.instances) {
  const sol = readFileSync(`${outdir}/${inst.id}/solution.txt`, 'utf8').trim();
  moves.push(sol === '' ? 0 : sol.split(/\s+/).length);
}
const avgMoves = (moves.reduce((a, b) => a + b, 0) / moves.length).toFixed(2);
console.log(`\n== ${label} ==`);
console.log(`score=${scores.score} passed=${scores.passed} answered=${scores.answered} avgMoves=${avgMoves} wallMs=${wallMs} deterministic=${deterministic}`);
for (let i = 0; i < 10; i++) {
  const inst = manifest.instances[i];
  console.log(`  ${inst.id} L=${inst.key.L} par=${inst.key.par} moves=${moves[i]} points=${scores[inst.id]}`);
}
