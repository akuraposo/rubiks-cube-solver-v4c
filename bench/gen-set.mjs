// Generate a 10-cube set with the kit's own generator, from a 64-hex seed.
// Usage: node gen-set.mjs <seedhex> <outdir>
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const [seed, out] = process.argv.slice(2);
if (!/^[0-9a-f]{64}$/.test(seed || '')) { console.error('usage: gen-set.mjs <64-hex-seed> <outdir>'); process.exit(1); }
const kit = '/home/hatch/workspace/makefun/rubiks-cube-solver-01-run-20261129-kit';
mkdirSync('/tmp/genset-in', { recursive: true });
writeFileSync('/tmp/genset-in/seed.json', JSON.stringify({ schema: 'agent-fun/instance-seed/v1', seed }) + '\n');
const r = spawnSync('node', [kit + '/program/generator/draw.ts'], {
  env: { ...process.env, MAKEFUN_INPUT_DIR: '/tmp/genset-in', MAKEFUN_OUTPUT_DIR: out },
  stdio: 'inherit',
});
process.exit(r.status ?? 1);
