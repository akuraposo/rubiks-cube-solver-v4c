// Rubik's Cube solver — hybrid two-phase (Kociemba), two axes, budget by need.
//
// Written from scratch for the make.fun bounty rubiks-cube-solver-01-run-20261129.
// Node 22, stdlib only, no network, no wall clock, no randomness: every cutoff is
// a fixed NODE budget, so two runs write byte-identical solutions.
//
// Method:
//  * Cubie model (cp/co/ep/eo). The 18 moves are the competition's own move
//    definitions (kit program/generator/subject/cube.mjs): the puzzle's rules.
//  * Phase 1 reaches the subgroup H (corners + edges oriented, the four
//    middle-slice edges in the middle layer). Coordinates twist (3^7), flip
//    (2^11), slice C(12,4). Heuristic = max of three combined BFS tables
//    (twist+flip, twist+slice, flip+slice).
//  * Phase 2 solves inside H with the 10 moves {U,D}x{,2,'} + {R2,L2,F2,B2},
//    pruned by two combined tables (slice+corner, slice+edge) and run as
//    iterative deepening, so the suffix found for each subgroup state is its
//    shortest. A sound phase-2 transposition table (exact state index as key)
//    is implemented and can be switched on; it measured no effect on the
//    practice set and is off by default. There is deliberately no phase-1
//    transposition table: phase 1 is bounded by an absolute depth, so
//    cross-depth pruning there silently drops solutions.
//  * Two axes: the same search runs on the cube as-is (U/D phase-1 axis) and
//    on a face-relabeled copy (F/B axis). A third axis (L/R) was tried and
//    dropped: at a fixed node budget it dilutes the per-axis depth more than
//    its extra population is worth (711,750 vs 719,562 on practice).
//    Relabeling is a whole-cube rotation plus a colour renaming, derived
//    from the net geometry, so the solved cube stays solved and the cube
//    group maps to itself; a solution of the relabeled cube maps back
//    through the inverse move map. Each axis explores a different population
//    of subgroup states.
//  * Budget by need. Each axis gets one call with its full budget (a probe
//    pass was tried and dropped: it spent the same nodes twice and misranked
//    axes). Cubes are weighted by their phase-1 lower bound, so harder cubes
//    get more nodes; leftover nodes sweep the worst cubes again with a
//    reversed move order, so the deep trees are explored from the other end.
//    A compression pass merges adjacent same-face moves and every solution
//    is verified by replay before it is written.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube definition (kit subject data: faces, cubie numbering, face turns)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet layout (Kociemba order, U R F D L B). Used to translate cube.txt
// into cubies and back.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// Apply one move (0..17) to a cubie state, in place: new[to] = old[face[to]].
function applyMoveInPlace(st, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = st.cp, co = st.co, ep = st.ep, eo = st.eo;
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = face.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + face.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = face.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + face.eo[to]) % 2; }
    st.cp = ncp; st.co = nco; st.ep = nep; st.eo = neo;
  }
}
function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}
function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }
function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneState(st) {
  return { cp: st.cp.slice(), co: st.co.slice(), ep: st.ep.slice(), eo: st.eo.slice() };
}
function verifyMoves(cube, moves) {
  const st = cloneState(cube);
  for (const m of moves) applyMoveInPlace(st, m);
  return isSolved(st);
}

// Merge adjacent same-face moves (saves a move across the phase boundary).
function compress(moves) {
  const out = [];
  for (const m of moves) {
    const top = out.length - 1;
    if (top >= 0 && ((out[top] / 3) | 0) === ((m / 3) | 0)) {
      const sum = (((out[top] % 3) + 1) + ((m % 3) + 1)) % 4;
      if (sum === 0) out.pop();
      else out[top] = ((m / 3) | 0) * 3 + (sum - 1);
    } else out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Axes: whole-cube rotations + colour renaming, derived from the net geometry
// ---------------------------------------------------------------------------
// 3D coordinates of each facelet (face f, row r, col c) and of each centre.
// A rotation R maps a facelet to the position with coords R(coords) and
// normal R(centre); the sticker's colour letter is renamed to the face its
// old centre rotated to, so the solved cube stays solved.
function faceCoords(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];
    case 1: return [1, 1 - r, 1 - c];
    case 2: return [c - 1, 1 - r, 1];
    case 3: return [c - 1, -1, 1 - r];
    case 4: return [-1, 1 - r, c - 1];
    default: return [1 - c, 1 - r, -1];
  }
}
const CENTRES = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const ROT_ID = (v) => [v[0], v[1], v[2]];
const ROT_X = (v) => [v[0], -v[2], v[1]];   // U -> F
const ROT_Z = (v) => [-v[1], v[0], v[2]];   // U -> L

function buildAxis(name, R) {
  const key = (v) => v.join(',');
  const posOf = new Map();
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
    posOf.set(key(faceCoords(f, r, c)) + '|' + key(CENTRES[f]), f * 9 + r * 3 + c);
  const perm = new Array(54); // perm[newPos] = oldPos
  const sigma = new Array(6); // sigma[oldFace] = newFace (letter index)
  for (let f = 0; f < 6; f++) {
    const nn = R(CENTRES[f]);
    let nf = -1;
    for (let g = 0; g < 6; g++) if (CENTRES[g][0] === nn[0] && CENTRES[g][1] === nn[1] && CENTRES[g][2] === nn[2]) nf = g;
    sigma[f] = nf;
  }
  for (let p = 0; p < 54; p++) {
    const f = (p / 9) | 0, r = ((p % 9) / 3) | 0, c = p % 3;
    const np = posOf.get(key(R(faceCoords(f, r, c))) + '|' + key(R(CENTRES[f])));
    perm[np] = p;
  }
  // Move map: fwd[m] is the move in the relabeled frame that does what m
  // does in the original frame (found by matching facelets, so quarter-turn
  // directions come out right whatever the rotation does to them).
  const fwd = new Array(18).fill(-1);
  for (let m = 0; m < 18; m++) {
    const a = solvedState(); applyMoveInPlace(a, m);
    const target = relabelString(toFacelets(a), perm, sigma);
    for (let mT = 0; mT < 18; mT++) {
      const b = solvedState(); applyMoveInPlace(b, mT);
      if (toFacelets(b) === target) { fwd[m] = mT; break; }
    }
    if (fwd[m] < 0) throw new Error('axis ' + name + ': no move map for ' + moveName(m));
  }
  const inv = new Array(18);
  for (let m = 0; m < 18; m++) inv[fwd[m]] = m;
  return { name, perm, sigma, fwd, inv };
}
function relabelString(s, perm, sigma) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[sigma[FACES.indexOf(s[perm[i]])]];
  return out.join('');
}
const AXES = [buildAxis('UD', ROT_ID), buildAxis('FB', ROT_X), buildAxis('LR', ROT_Z)];

function relabelCube(cube, ax) {
  if (ax === 0) return cube;
  const a = AXES[ax];
  const rel = fromFacelets(relabelString(toFacelets(cube), a.perm, a.sigma));
  if (rel === null) throw new Error('relabeling produced no cube');
  return rel;
}
function unmapMoves(moves, ax) {
  if (ax === 0) return moves;
  const inv = AXES[ax].inv;
  return moves.map((m) => inv[m]);
}

// ---------------------------------------------------------------------------
// Tunables (node budget is the only cutoff: deterministic by construction)
// ---------------------------------------------------------------------------

const MAX_D1 = 18;           // deepest phase-1 level tried
const MAX_D2 = 12;           // deepest phase-2 suffix in the main loop
const MAX_D2_FALLBACK = 16;  // deeper phase-2 suffix, only if nothing found
const TOTAL_NODES = 450_000_000; // search nodes for the whole set
const PROBE_NODES = 2_000_000;   // probe budget per axis per cube
const N_AXES = 2;            // axes tried: UD, FB, (LR if 3)
const USE_TT2 = false;       // phase-2 transposition table (exact-key)
const USE_PROBE = false;     // probe pass (see driver note)
const REV_SHARE = 0;         // share of each axis budget re-run with the
                             // reversed move order (0 = off; see driver note)
const D1_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
                             // order phase-1 levels are explored in
                             // (ascending by default; see solveAxis note)
const DEEPEN_SHARES = [0.5, 0.3, 0.2]; // deepen split by probe rank
const TT_BITS = 20;          // phase-2 transposition table: 2^20 slots

// ---------------------------------------------------------------------------
// Small combinatorics helpers
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (n < k) CNK[n][k] = 0;
    else if (n === k) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function perm8ToIndex(p) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[7 - i];
  }
  return idx;
}
function indexToPerm8(idx, out) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}
function perm4ToIndex(p) {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[3 - i];
  }
  return idx;
}
function indexToPerm4(idx, out) {
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail.splice(q, 1)[0];
  }
  return out;
}
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
// Slice: index of the 4 positions holding slice edges (ep value >= 8).
// Ranked on q = 11 - pos so the solved cube (slice edges at positions
// 8,9,10,11) has index 0, like every other coordinate.
function sliceOf(ep) {
  let idx = 0, k = 0;
  for (let pos = 11; pos >= 0; pos--) {
    if (ep[pos] >= 8) { idx += CNK[11 - pos][k + 1]; k++; }
  }
  return idx;
}
function slicePositions(idx, out) {
  let k = 4, n = 0;
  const qs = [];
  for (let q = 11; q >= 0 && k > 0; q--) {
    if (CNK[q][k] <= idx) { idx -= CNK[q][k]; qs[n++] = q; k--; }
  }
  for (let i = 0; i < 4; i++) out[i] = 11 - qs[3 - i];
  return out;
}

// ---------------------------------------------------------------------------
// Coordinate move tables (built once, from the face turns)
// ---------------------------------------------------------------------------

// Per-move cubie deltas for the 18 moves, derived by composing face turns.
const M_CP = new Int8Array(18 * 8), M_CO = new Int8Array(18 * 8);
const M_EP = new Int8Array(18 * 12), M_EO = new Int8Array(18 * 12);
{
  for (let m = 0; m < 18; m++) {
    const st = solvedState();
    applyMoveInPlace(st, m);
    for (let i = 0; i < 8; i++) { M_CP[m * 8 + i] = st.cp[i]; M_CO[m * 8 + i] = st.co[i]; }
    for (let i = 0; i < 12; i++) { M_EP[m * 12 + i] = st.ep[i]; M_EO[m * 12 + i] = st.eo[i]; }
  }
}

// Phase-2 moves (10): U,U2,U', D,D2,D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const FACE_OF = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE_OF[m] = (m / 3) | 0;

// Allowed next moves after a move of face prevFace: never the same face twice
// running; opposite faces only in increasing face order (U before D, R before
// L, F before B) to avoid duplicate sequences. The ORDER of the returned list
// is the DFS exploration order and is a search parameter (see buildAllow).
function buildAllow(order) {
  const a1 = [], a2 = [];
  for (let pf = -1; pf < 6; pf++) {
    const l1 = [], l2 = [];
    for (const m of order) {
      const f = FACE_OF[m];
      if (f === pf) continue;
      if (pf >= 0 && f === ((pf + 3) % 6) && f < pf) continue;
      l1.push(m);
    }
    for (const m of P2) {
      const f = FACE_OF[m];
      if (f === pf) continue;
      if (pf >= 0 && f === ((pf + 3) % 6) && f < pf) continue;
      l2.push(m);
    }
    a1[pf + 1] = l1;
    a2[pf + 1] = l2;
  }
  return { a1, a2 };
}
const ORDER_FWD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const ORDER_REV = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
const ALLOW_FWD = buildAllow(ORDER_FWD);
const ALLOW_REV = buildAllow(ORDER_REV);

let TW_MOVE, FL_MOVE, SL_MOVE;       // phase 1: [coord * 18 + m]
let CP_MOVE, EP_MOVE, SP_MOVE;       // phase 2: [coord * 10 + j]
let TF_PRUN, TS_PRUN, FS_PRUN, SC_PRUN, SE_PRUN; // pruning tables

function buildMoveTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  FL_MOVE = new Uint16Array(2048 * 18);
  SL_MOVE = new Uint16Array(495 * 18);
  CP_MOVE = new Uint16Array(40320 * 10);
  EP_MOVE = new Uint16Array(40320 * 10);
  SP_MOVE = new Uint8Array(24 * 10);

  const co = new Array(8), eo = new Array(12), ep = new Array(12);
  const cp = new Array(8), p8 = new Array(8), p4 = new Array(4), spos = new Array(4);
  for (let t = 0; t < 2187; t++) {
    let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const nco = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let to = 0; to < 8; to++) nco[to] = (co[M_CP[m * 8 + to]] + M_CO[m * 8 + to]) % 3;
      TW_MOVE[t * 18 + m] = twistOf(nco);
    }
  }
  for (let v = 0; v < 2048; v++) {
    let x = v, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const neo = new Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[M_EP[m * 12 + to]] + M_EO[m * 12 + to]) % 2;
      FL_MOVE[v * 18 + m] = flipOf(neo);
    }
  }
  for (let s = 0; s < 495; s++) {
    slicePositions(s, spos);
    let u2 = 0;
    for (let i = 0; i < 12; i++) ep[i] = -1;
    for (let k = 0; k < 4; k++) ep[spos[k]] = 8 + k;
    for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = u2++;
    for (let m = 0; m < 18; m++) {
      const nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[M_EP[m * 12 + to]];
      SL_MOVE[s * 18 + m] = sliceOf(nep);
    }
  }
  for (let c = 0; c < 40320; c++) {
    indexToPerm8(c, cp);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = cp[M_CP[m * 8 + to]];
      CP_MOVE[c * 10 + j] = perm8ToIndex(ncp);
    }
  }
  for (let e = 0; e < 40320; e++) {
    indexToPerm8(e, p8);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = p8[M_EP[m * 12 + to]];
      EP_MOVE[e * 10 + j] = perm8ToIndex(nep);
    }
  }
  for (let s = 0; s < 24; s++) {
    indexToPerm4(s, p4);
    for (let j = 0; j < 10; j++) {
      const m = P2[j];
      const nsp = new Array(4);
      for (let to = 0; to < 4; to++) nsp[to] = p4[M_EP[m * 12 + 8 + to] - 8];
      SP_MOVE[s * 10 + j] = perm4ToIndex(nsp);
    }
  }
}

// BFS distances over a coordinate product space: index = a*B + b.
function bfsCombined(A, B, nMoves, moveA, moveB) {
  const N = A * B;
  const dist = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const a = (s / B) | 0, b = s % B;
    const ab = a * nMoves, bb = b * nMoves;
    for (let j = 0; j < nMoves; j++) {
      const ns = moveA[ab + j] * B + moveB[bb + j];
      if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

function buildPruningTables() {
  TF_PRUN = bfsCombined(2187, 2048, 18, TW_MOVE, FL_MOVE);
  TS_PRUN = bfsCombined(2187, 495, 18, TW_MOVE, SL_MOVE);
  FS_PRUN = bfsCombined(2048, 495, 18, FL_MOVE, SL_MOVE);
  SC_PRUN = bfsCombined(24, 40320, 10, SP_MOVE, CP_MOVE);
  SE_PRUN = bfsCombined(24, 40320, 10, SP_MOVE, EP_MOVE);
}

// ---------------------------------------------------------------------------
// Search (IDA*, node budget only — deterministic)
// ---------------------------------------------------------------------------

const P2IDX = new Int8Array(18).fill(-1);
for (let j = 0; j < 10; j++) P2IDX[P2[j]] = j;

let nodes = 0;
let nodeLimit = 0;
let budgetOut = false;
let bestLen = 99;
let bestMoves = null;
let CUR_A1 = ALLOW_FWD.a1;
let CUR_A2 = ALLOW_FWD.a2;
let CUR_MAXD2 = MAX_D2;
let INIT = null;

const path1 = new Int8Array(24);
const path2 = new Int8Array(20);
// Phase-2 transposition table, direct-mapped. The key stored is the EXACT
// combined state index ((cp*40320+ep)*24+sp)*7+prev (< 2^38, exact in a
// double), so a lookup can only prune the very state it names: no hash
// collisions can ever prune a different state's subtree. (A 32-bit hash
// key was tried first and dropped: with millions of lookups it false-pruned
// thousands of subtrees, some holding real solutions.)
const TT_KEY = new Float64Array(1 << TT_BITS);
const TT_VAL = new Int8Array(1 << TT_BITS);
const TT_MASK = (1 << TT_BITS) - 1;

function ttIndex(cp, ep, sp, prev) {
  return ((cp * 40320 + ep) * 24 + sp) * 7 + prev;
}
function h2(cp, ep, sp) {
  const a = SC_PRUN[sp * 40320 + cp];
  const b = SE_PRUN[sp * 40320 + ep];
  return a > b ? a : b;
}

// Phase-2 DFS, depth-limited to maxDepth. Returns 1 when a solution was
// recorded, 0 when the tree was exhausted, -1 when the node budget ran out.
function dfs2Search(depth, maxDepth, cp, ep, sp, prevFace, d1) {
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return -1; }
  const h = h2(cp, ep, sp);
  if (h === 0) {
    const total = d1 + depth;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = Array.from(path1.slice(0, d1)).concat(Array.from(path2.slice(0, depth)));
    }
    return 1;
  }
  if (depth + h > maxDepth) return 0;
  if (depth === maxDepth) return 0;
  const togo = maxDepth - depth;
  if (USE_TT2) {
    const idx = ttIndex(cp, ep, sp, prevFace);
    const slot = idx & TT_MASK;
    if (TT_KEY[slot] === idx && TT_VAL[slot] >= togo) return 0;
  }
  const allowed = CUR_A2[prevFace + 1];
  for (let a = 0; a < allowed.length; a++) {
    const m = allowed[a];
    const j = P2IDX[m];
    path2[depth] = m;
    const r = dfs2Search(depth + 1, maxDepth, CP_MOVE[cp * 10 + j], EP_MOVE[ep * 10 + j], SP_MOVE[sp * 10 + j], FACE_OF[m], d1);
    if (r !== 0) return r;
    if (budgetOut) return -1;
  }
  if (!budgetOut && USE_TT2) {
    const idx = ttIndex(cp, ep, sp, prevFace);
    const slot = idx & TT_MASK;
    if (TT_KEY[slot] !== idx) { TT_KEY[slot] = idx; TT_VAL[slot] = togo; }
    else if (TT_VAL[slot] < togo) TT_VAL[slot] = togo;
  }
  return 0;
}

// Phase-2 search from a subgroup state: iterative deepening over the suffix
// length, so the first solution found is the SHORTEST suffix for this state.
function dfs2(cp, ep, sp, maxDepth, d1) {
  const h0 = h2(cp, ep, sp);
  for (let d2 = h0; d2 <= maxDepth; d2++) {
    const r = dfs2Search(0, d2, cp, ep, sp, -1, d1);
    if (r !== 0) return r;
    if (budgetOut) return -1;
  }
  return 0;
}

// Coordinates of the subgroup state reached by path1[0..d1).
const SG_CP = new Int8Array(8), SG_EP = new Int8Array(12);
const SG_T8 = new Int8Array(8), SG_T12 = new Int8Array(12);
function subgroupCoords(d1) {
  for (let i = 0; i < 8; i++) SG_CP[i] = INIT.cp[i];
  for (let i = 0; i < 12; i++) SG_EP[i] = INIT.ep[i];
  for (let k = 0; k < d1; k++) {
    const m = path1[k];
    for (let to = 0; to < 8; to++) SG_T8[to] = SG_CP[M_CP[m * 8 + to]];
    for (let to = 0; to < 8; to++) SG_CP[to] = SG_T8[to];
    for (let to = 0; to < 12; to++) SG_T12[to] = SG_EP[M_EP[m * 12 + to]];
    for (let to = 0; to < 12; to++) SG_EP[to] = SG_T12[to];
  }
  const cp = perm8ToIndex(SG_CP);
  const ep8 = SG_T8;
  for (let i = 0; i < 8; i++) ep8[i] = SG_EP[i];
  const ep = perm8ToIndex(ep8);
  const sp4 = SG_T12;
  for (let i = 0; i < 4; i++) sp4[i] = SG_EP[8 + i] - 8;
  const sp = perm4ToIndex(sp4);
  return { cp, ep, sp };
}

// Phase-1 DFS, iterative deepening: maxDepth is the current level d1.
// Phase 2 is attempted only at depth == maxDepth, on subgroup states: a
// subgroup state at a shallower depth was already tried at its own level
// (with a room at least as large), so retrying it here would be pure waste.
// Returns 1 when a solution was recorded, 0 when the level's tree was
// exhausted, -1 when the node budget ran out.
function dfs1(depth, maxDepth, tw, fl, sl, prevFace) {
  nodes++;
  if (nodes > nodeLimit) { budgetOut = true; return -1; }
  let h = TF_PRUN[tw * 2048 + fl];
  if (depth + h > maxDepth) return 0;
  const ts = TS_PRUN[tw * 495 + sl];
  if (ts > h) { h = ts; if (depth + h > maxDepth) return 0; }
  const fs = FS_PRUN[fl * 495 + sl];
  if (fs > h) { h = fs; if (depth + h > maxDepth) return 0; }
  if (depth === maxDepth) {
    if (h !== 0) return 0;
    const room = bestLen - 1 - depth;
    if (room < 0) return 0;
    const s = subgroupCoords(depth);
    const r = dfs2(s.cp, s.ep, s.sp, room < CUR_MAXD2 ? room : CUR_MAXD2, depth);
    if (r === -1) return -1;
    if (budgetOut) return -1;
    return 0; // recorded or not: keep exploring this level for a better one
  }
  const allowed = CUR_A1[prevFace + 1];
  const twB = tw * 18, flB = fl * 18, slB = sl * 18;
  for (let a = 0; a < allowed.length; a++) {
    const m = allowed[a];
    path1[depth] = m;
    const r = dfs1(depth + 1, maxDepth, TW_MOVE[twB + m], FL_MOVE[flB + m], SL_MOVE[slB + m], FACE_OF[m]);
    if (r === -1) return -1;
    if (budgetOut) return -1;
  }
  return 0;
}

// One two-phase search on one (possibly relabeled) cube. Only solutions
// strictly shorter than maxLen are recorded. Returns the best move list
// (in this axis's frame) or null, plus nodes spent and whether the search
// tree was fully explored inside the caps.
function solveAxis(cube, budget, maxLen, maxD1, maxD2, allow) {
  INIT = cube;
  nodes = 0;
  nodeLimit = budget;
  budgetOut = false;
  bestLen = maxLen;
  bestMoves = null;
  CUR_MAXD2 = maxD2;
  CUR_A1 = allow.a1;
  CUR_A2 = allow.a2;
  TT_KEY.fill(-1);
  TT_VAL.fill(-1);
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  let h0 = TF_PRUN[tw0 * 2048 + fl0];
  const ts0 = TS_PRUN[tw0 * 495 + sl0];
  if (ts0 > h0) h0 = ts0;
  const fs0 = FS_PRUN[fl0 * 495 + sl0];
  if (fs0 > h0) h0 = fs0;
  for (const d1 of D1_ORDER) {
    if (budgetOut) break;
    if (d1 < h0 || d1 > maxD1 || d1 >= bestLen) continue;
    dfs1(0, d1, tw0, fl0, sl0, -1);
  }
  return { moves: bestMoves, nodes, exhausted: !budgetOut };
}

// Try a candidate move list (in an axis frame): map it back, compress it,
// verify it on the original cube. Returns the verified move list or null.
function acceptCandidate(cube, movesAx, ax) {
  if (!movesAx) return null;
  const cand = unmapMoves(movesAx, ax);
  const comp = compress(cand);
  if (verifyMoves(cube, comp)) return comp;
  if (verifyMoves(cube, cand)) return cand;
  return null;
}

// Phase-1 lower bound of a cube: max of the three combined tables.
function h0Of(cube) {
  const tw0 = twistOf(cube.co), fl0 = flipOf(cube.eo), sl0 = sliceOf(cube.ep);
  let h0 = TF_PRUN[tw0 * 2048 + fl0];
  const ts0 = TS_PRUN[tw0 * 495 + sl0];
  if (ts0 > h0) h0 = ts0;
  const fs0 = FS_PRUN[fl0 * 495 + sl0];
  if (fs0 > h0) h0 = fs0;
  return h0;
}

// ---------------------------------------------------------------------------
// Driver: (probe,) deepen by need, sweep leftovers, emergency fallback
// ---------------------------------------------------------------------------
// NOTE on the probe pass (ablation result, practice set): the probe/deepen
// split measured WORSE than a single call per axis (711,750 vs 719,562).
// Two reasons: the deepen call re-explores the whole probe tree from scratch
// (the probe's nodes are spent twice, ~13% of the budget), and the probe
// misranks axes — an axis that needs more than the probe budget to find ANY
// solution looks bad even when it holds the shortest solution with a big
// budget (practice i004's 15-move solution lives on such an axis). So the
// probe is off by default: each axis gets one call with its full budget,
// cubes are weighted by their phase-1 lower bound h0 (computable instantly,
// no search spent), and the sweep pass still tries the reversed move order
// on the worst cubes with leftover nodes. The probe code stays behind the
// USE_PROBE flag for the record.


const DEBUG = !!process.env.MAKEFUN_DEBUG;
function dbg(s) { if (DEBUG) console.error(s); }

function main() {
  buildMoveTables();
  buildPruningTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const cubes = [];
  for (const id of ids) {
    let cube = null;
    try {
      cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    } catch (e) { cube = null; }
    cubes.push({ id, cube, best: null, bestLen: 99, axisLens: new Array(N_AXES).fill(null), bestAxis: 0 });
  }
  let spent = 0;

  // Pass A — probe: every axis, small fixed budget, any solution counts.
  // The probe budget is capped so the probe phase can never eat the whole
  // set budget (it stays a fixed share even if TOTAL_NODES is retuned).
  // Off by default (see the driver note above): a single call per axis
  // spends the same nodes once instead of twice.
  if (USE_PROBE) {
  for (let ci = 0; ci < cubes.length; ci++) {
    const c = cubes[ci];
    if (!c.cube) continue;
    const cubesLeft = cubes.length - ci;
    const pb = Math.min(PROBE_NODES, Math.max(200000, Math.floor((TOTAL_NODES - spent) / (cubesLeft * N_AXES))));
    for (let ax = 0; ax < N_AXES; ax++) {
      const r = solveAxis(relabelCube(c.cube, ax), pb, 99, MAX_D1, MAX_D2, ALLOW_FWD);
      spent += r.nodes;
      const acc = acceptCandidate(c.cube, r.moves, ax);
      if (acc) {
        c.axisLens[ax] = acc.length;
        if (acc.length < c.bestLen) { c.best = acc; c.bestLen = acc.length; c.bestAxis = ax; }
      }
    }
    dbg('[probe] ' + c.id + ' axes=' + JSON.stringify(c.axisLens) + ' best=' + c.bestLen + ' spent=' + spent);
  }
  }

  // Pass B — deepen: the whole remaining budget, split per cube by need
  // (harder cubes first, by h0 or by probe incumbent) and per axis by
  // probe rank (best axis gets most; equal split when there was no probe).
  let remaining = TOTAL_NODES - spent;
  if (remaining < 0) remaining = 0;
  const base = Math.floor(remaining * 0.5 / cubes.length);
  const pool = remaining - base * cubes.length;
  let wsum = 0;
  const weights = cubes.map((c) => {
    if (!c.cube) return 1;
    // With a probe, weight by the incumbent's deficit; without one, weight
    // by the phase-1 lower bound h0 (harder cubes get more nodes).
    const w = USE_PROBE
      ? (c.best ? Math.max(1, c.bestLen - 16) : 8)
      : Math.max(1, h0Of(c.cube) - 7);
    wsum += w;
    return w;
  });
  const shares = N_AXES === 2 ? [0.5, 0.5] : DEEPEN_SHARES;
  for (let ci = 0; ci < cubes.length; ci++) {
    const c = cubes[ci];
    if (!c.cube) continue;
    const budget = base + Math.floor(pool * weights[ci] / wsum);
    const order = Array.from({ length: N_AXES }, (_, i) => i).sort((a, b) => {
      const la = c.axisLens[a] === null ? 99 : c.axisLens[a];
      const lb = c.axisLens[b] === null ? 99 : c.axisLens[b];
      return la - lb;
    });
    for (let k = 0; k < N_AXES; k++) {
      const ax = order[k];
      const share = Math.floor(budget * shares[k]);
      if (share < 100000) continue;
      // The axis budget may be split: most of it with the forward move
      // order, the rest with the reversed order, which explores the deep
      // levels from the other end (a different DFS prefix of the same trees)
      // and only counts if it beats the incumbent.
      const revShare = Math.floor(share * REV_SHARE);
      const fwdShare = share - revShare;
      const r = solveAxis(relabelCube(c.cube, ax), fwdShare, c.bestLen, MAX_D1, MAX_D2, ALLOW_FWD);
      spent += r.nodes;
      const acc = acceptCandidate(c.cube, r.moves, ax);
      if (acc && acc.length < c.bestLen) { c.best = acc; c.bestLen = acc.length; c.bestAxis = ax; c.axisLens[ax] = acc.length; }
      if (revShare >= 100000) {
        const r2 = solveAxis(relabelCube(c.cube, ax), revShare, c.bestLen, MAX_D1, MAX_D2, ALLOW_REV);
        spent += r2.nodes;
        const acc2 = acceptCandidate(c.cube, r2.moves, ax);
        if (acc2 && acc2.length < c.bestLen) { c.best = acc2; c.bestLen = acc2.length; c.bestAxis = ax; c.axisLens[ax] = acc2.length; }
      }
    }
    dbg('[deepen] ' + c.id + ' best=' + c.bestLen + ' spent=' + spent);
  }

  // Pass C — sweep leftovers: worst cubes first, best axis, REVERSED move
  // order, so the deep trees are explored from the other end. Only strictly
  // shorter solutions count.
  let leftover = TOTAL_NODES - spent;
  if (leftover > 0) {
    const order = cubes.map((c, i) => i).sort((a, b) => cubes[b].bestLen - cubes[a].bestLen);
    for (const ci of order) {
      if (leftover <= 2000000) break;
      const c = cubes[ci];
      if (!c.cube || !c.best) continue;
      const share = Math.min(leftover, 8000000);
      const r = solveAxis(relabelCube(c.cube, c.bestAxis), share, c.bestLen, MAX_D1, MAX_D2, ALLOW_REV);
      spent += r.nodes;
      leftover -= r.nodes;
      const acc = acceptCandidate(c.cube, r.moves, c.bestAxis);
      if (acc && acc.length < c.bestLen) { c.best = acc; c.bestLen = acc.length; }
      dbg('[sweep] ' + c.id + ' best=' + c.bestLen + ' spent=' + spent);
    }
  }

  // Pass D — emergency: any cube still unsolved gets a big-budget pass on
  // the UD axis with a deeper phase-2 cap. (Should never trigger.)
  for (const c of cubes) {
    if (!c.cube || c.best) continue;
    for (let ax = 0; ax < 3 && !c.best; ax++) {
      const r = solveAxis(relabelCube(c.cube, ax), 20000000, 99, MAX_D1, MAX_D2_FALLBACK, ALLOW_FWD);
      spent += r.nodes;
      const acc = acceptCandidate(c.cube, r.moves, ax);
      if (acc) { c.best = acc; c.bestLen = acc.length; c.bestAxis = ax; }
    }
    dbg('[emergency] ' + c.id + ' best=' + c.bestLen + ' spent=' + spent);
  }

  dbg('[total] nodes=' + spent);
  for (const c of cubes) {
    const solution = c.best ? c.best.map(moveName).join(' ') : '';
    mkdirSync(join(O, c.id), { recursive: true });
    writeFileSync(join(O, c.id, 'solution.txt'), solution + '\n');
  }
}

main();
