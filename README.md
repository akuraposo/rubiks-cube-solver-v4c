# Rubik's Cube Solver — hybrid two-phase, two axes

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/akuraposo/rubiks-cube-solver-v4c/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/akuraposo/rubiks-cube-solver-v4c/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A from-scratch hybrid Rubik's Cube solver for the make.fun bounty
**"Build the best Rubik's Cube solver"**. One program (`main.ts`, Node 22,
stdlib only) answers all 10 cubes of a set in a single run, well inside the
60-second wall budget, deterministically: the search is cut off only by a
fixed node budget, never by the wall clock, so two runs write byte-identical
solutions.

## Approach C: hybrid two-phase, budget by need

- **Two-phase (Kociemba).** Phase 1 reaches the subgroup H (all corners and
  edges oriented, the four middle-slice edges in the middle layer), pruned by
  three combined BFS tables — twist+flip, twist+slice, flip+slice — and run
  as iterative deepening up to depth 18. Phase 2 solves inside H with the 10
  moves {U, D}×{, 2, '} + {R2, L2, F2, B2}, pruned by two combined tables
  (slice+corner, slice+edge) and run as iterative deepening, so the suffix
  found for each subgroup state is its shortest.
- **Two axes.** The same search runs on the cube as-is (U/D phase-1 axis)
  and on a face-relabeled copy (F/B axis). Relabeling is a whole-cube
  rotation plus a colour renaming, derived from the net geometry, so the
  solved cube stays solved and the cube group maps to itself; a solution of
  the relabeled cube maps back through the inverse move map. Each axis
  explores a different population of subgroup states.
- **Budget by need.** Each axis gets one call with its full budget, and
  cubes are weighted by their phase-1 lower bound, so harder cubes get more
  nodes; leftover nodes sweep the worst cubes again with a reversed move
  order. A compression pass merges adjacent same-face moves and every
  solution is verified by replay before it is written.

Things tried and measured (practice set; v3 baseline 719,562):

| variant | score | verdict |
| --- | --- | --- |
| 3 axes + probe/deepen + phase-2 TT (32-bit hash key) | 711,750 | worse — a 3rd axis dilutes per-axis depth; the probe re-spends nodes and misranks axes |
| TT off / TT with exact 64-bit key | 711,750 | no effect — phase-2 TT prunes nothing useful here |
| 2 axes + probe/deepen | 719,562 | ties v3 |
| 2 axes, no probe, h0-weighted cubes (shipped) | 719,562 | ties v3 |
| 600M nodes instead of 450M | 719,562 | no effect — the search saturates |
| FWD 60% + reversed-order 40% per axis | 681,194 | much worse — the reversed split loses deep solutions |
| middle-out phase-1 level order | 719,562 | no effect |
| full-cube IDA* improvement search | — | not built: the v2c ablation (670,078) already showed a PDB-guided full-cube search underperforms two-phase at this budget |

## Local results

Graded locally with the kit scorer on the practice set and on extra sets
drawn with the kit's own generator. Scores are out of 1,000,000 (house
baseline two-phase 1.0.0: 564,967; previous best entry v3: 719,562). The
shipped entry ties v3 on the practice set and on every generated set tried
(mean over the 7 generated sets below: 730,761 — identical to v2a/v3 on
each of them).

| set | score | avg moves |
| --- | --- | --- |
| practice (kit) | 719,562 | 18.50 |
| gen-a (generated) | 725,490 | 18.90 |
| gen-b (generated) | 702,134 | 18.90 |
| s1 (generated) | 741,204 | 18.30 |
| s2 (generated) | 719,115 | 19.00 |
| s3 (generated) | 714,398 | 19.10 |
| set-a (generated) | 725,687 | 19.00 |
| set-b (generated) | 787,300 | 18.10 |

One run takes ~25 s of CPU time (450M search nodes for the set), well inside
the 60-second wall budget; two runs write byte-identical solutions
(deterministic).

## Files

- `main.ts` — the whole solver (entrypoint, run as `node /bot/main.ts`).
- `bench/` — local benchmark harness (kit scorer + set generator; not part
  of the graded entry's runtime, kept here for transparency). Extra practice
  sets are drawn with it from the kit's own generator; they are not shipped.
- `LICENSE` — MIT.
- `.makefun/owner.json` — claim file naming the payout wallet.
