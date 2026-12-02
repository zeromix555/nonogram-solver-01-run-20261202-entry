// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving (forward/backward DP over block placements),
// full probing at the root (every unknown cell tried both ways; a value that
// contradicts is ruled out, cells both trials agree on are set), then
// depth-first search branching on whole line placements of the most
// constrained line (fewest placements), falling back to single-cell branching.
//
// Deterministic by construction: the search is budgeted by WORK (line solves),
// never by the wall clock; no randomness, no clock reads, no environment
// reads. Two runs on the same set write byte-identical outputs.
//
// MIT License. Written for this competition; no third-party solver code.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

class Solver {
  constructor(W, H, rows, cols) {
    this.W = W; this.H = H; this.rows = rows; this.cols = cols;
    this.maxL = Math.max(W, H);
    this.maxK = 0;
    for (const c of [...rows, ...cols]) if (c.length > this.maxK) this.maxK = c.length;
    const S = this.maxL + 2;
    this.S = S;
    this.fwd = new Uint8Array((this.maxK + 1) * S);
    this.bwd = new Uint8Array((this.maxK + 1) * S);
    this.cntF = new Float64Array((this.maxK + 1) * S);
    this.eb = new Int32Array(this.maxL + 1);
    this.fb = new Int32Array(this.maxL + 1);
    this.canEmpty = new Uint8Array(this.maxL);
    this.fillMark = new Int32Array(this.maxL + 1);
    this.lineBuf = new Int8Array(this.maxL);
    this.lineOut = new Int8Array(this.maxL);
    this.work = 0;
    this.nodes = 0;
    this.budget = 0;
  }

  // Exact line solve: line[0..L) against clue. Writes the cells every
  // placement agrees on into out. Returns false on contradiction.
  solveLine(line, clue, out, L) {
    const k = clue.length;
    const S = this.S, fwd = this.fwd, bwd = this.bwd;
    const eb = this.eb, fb = this.fb;
    eb[0] = 0; fb[0] = 0;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    const noFilled = (a, b) => fb[b] - fb[a] === 0;
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) fwd[j * S] = 0; // stale buffer: blocks never fit in 0 cells
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * S, prev = (j - 1) * S;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * S + L] !== 1) return false;
    const kBase = k * S;
    for (let i = 0; i <= L; i++) bwd[kBase + i] = noFilled(i, L) ? 1 : 0;
    for (let j = 0; j < k; j++) bwd[j * S + L] = 0; // stale buffer: blocks never fit past the end
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * S, next = (j + 1) * S;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[kBase + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) { this.canEmpty[c] = 0; continue; }
      let e = 0;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * S + c] === 1 && bwd[j * S + c + 1] === 1) { e = 1; break; }
      }
      this.canEmpty[c] = e;
    }
    const fm = this.fillMark;
    for (let i = 0; i <= L; i++) fm[i] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      const prev = j * S, next = (j + 1) * S;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? bwd[kBase + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        if (!right) continue;
        fm[s]++; fm[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fm[c];
      const f = run > 0, e = this.canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  // Count placements of a line, capped at cap.
  countPlacements(line, clue, L, cap) {
    const k = clue.length, S = this.S, cnt = this.cntF;
    const eb = this.eb, fb = this.fb;
    eb[0] = 0; fb[0] = 0;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    for (let i = 0; i <= L; i++) cnt[i] = fb[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * S, prev = (j - 1) * S;
      cnt[base] = 0;
      for (let i = 1; i <= L; i++) {
        let v = line[i - 1] !== FILLED ? cnt[base + i - 1] : 0;
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) v += cnt[s];
          else if (s >= 1 && line[s - 1] !== FILLED) v += cnt[prev + s - 1];
        }
        cnt[base + i] = v >= cap ? cap : v;
      }
    }
    return cnt[k * S + L];
  }

  // Enumerate all placements of a line (arrays of filled positions).
  // Caller ensures the count is small.
  enumPlacements(line, clue, L) {
    const k = clue.length;
    const out = [];
    const cur = new Int8Array(L);
    const rec = (j, pos) => {
      if (j === k) {
        for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
        out.push(cur.slice());
        return;
      }
      const len = clue[j];
      let rest = 0;
      for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
      for (let s = pos; s + len + rest <= L; s++) {
        if (s > pos && line[s - 1] === FILLED) break;
        let ok = true;
        for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { ok = false; break; }
        if (!ok) continue;
        if (s > 0 && line[s - 1] === FILLED) continue;
        for (let i = pos; i < s; i++) if (line[i] === FILLED) { ok = false; break; }
        if (!ok) continue;
        for (let i = s; i < s + len; i++) cur[i] = FILLED;
        rec(j + 1, s + len + 1);
        for (let i = s; i < s + len; i++) cur[i] = UNKNOWN;
        if (line[s] === FILLED) break;
      }
    };
    rec(0, 0);
    return out;
  }

  // Line-solve grid to a fixed point. Returns 'solved'|'stuck'|'contradiction'.
  // dirtyRows/dirtyCols seed the dirty sets (for cheap trials); null = all dirty.
  propagate(grid, dirtyRows = null, dirtyCols = null) {
    const W = this.W, H = this.H;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    const buf = this.lineBuf, out = this.lineOut;
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) { buf[x] = grid[y * W + x]; if (buf[x] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!this.solveLine(buf, this.rows[y], out, W)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (out[x] !== buf[x]) { grid[y * W + x] = out[x]; colDirty[x] = 1; more = true; }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) { buf[y] = grid[y * W + x]; if (buf[y] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!this.solveLine(buf, this.cols[x], out, H)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (out[y] !== buf[y]) { grid[y * W + x] = out[y]; rowDirty[y] = 1; more = true; }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  verify(grid) {
    const W = this.W, H = this.H;
    const clueOf = (cells) => {
      const o = []; let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) { o.push(run); run = 0; }
      }
      if (run > 0) o.push(run);
      return o;
    };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), this.rows[y])) return false;
    for (let x = 0; x < W; x++) {
      const col = new Int8Array(H);
      for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
      if (!same(clueOf(col), this.cols[x])) return false;
    }
    return true;
  }

  // Full probing: every unknown cell tried both ways; a contradicting value
  // is ruled out; cells both trials agree on are set. Repeats while it moves.
  probeFull(grid) {
    const W = this.W, H = this.H;
    let r = this.propagate(grid);
    if (r !== 'stuck') return r;
    for (let moved = true; moved;) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.work > this.budget) return 'stuck';
        const y = (cell / W) | 0, x = cell % W;
        const trials = [];
        let solvedGrid = null, contraF = false, contraE = false;
        for (let t = 0; t < 2; t++) {
          const g = grid.slice();
          g[cell] = t === 0 ? FILLED : EMPTY;
          const dr = new Uint8Array(H); dr[y] = 1;
          const dc = new Uint8Array(W); dc[x] = 1;
          const st = this.propagate(g, dr, dc);
          if (st === 'solved') { solvedGrid = g; break; }
          if (st === 'contradiction') { if (t === 0) contraF = true; else contraE = true; }
          trials.push(g);
        }
        if (solvedGrid) { grid.set(solvedGrid); return 'solved'; }
        if (contraF && contraE) return 'contradiction';
        let changed = false;
        if (contraF || contraE) {
          grid.set(trials[contraF ? 1 : 0]);
          changed = true;
        } else if (trials.length === 2) {
          const a = trials[0], b = trials[1];
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) { grid[i] = a[i]; changed = true; }
          }
          if (changed) {
            const st = this.propagate(grid);
            if (st !== 'stuck') return st;
          }
        }
        if (changed) moved = true;
        if (this.work > this.budget) return 'stuck';
      }
    }
    return 'stuck';
  }

  // Branch choice: count placements (cap 256) for the lines with fewest
  // unknowns; branch on the placements of the line with the fewest (>1).
  chooseBranch(grid) {
    const W = this.W, H = this.H;
    const buf = this.lineBuf;
    const cands = [];
    for (let y = 0; y < H; y++) {
      let unk = 0, first = -1;
      for (let x = 0; x < W; x++) {
        buf[x] = grid[y * W + x];
        if (buf[x] === UNKNOWN) { unk++; if (first < 0) first = y * W + x; }
      }
      if (unk > 0) cands.push({ isRow: true, idx: y, unk, first });
    }
    for (let x = 0; x < W; x++) {
      let unk = 0, first = -1;
      for (let y = 0; y < H; y++) {
        buf[y] = grid[y * W + x];
        if (buf[y] === UNKNOWN) { unk++; if (first < 0) first = y * W + x; }
      }
      if (unk > 0) cands.push({ isRow: false, idx: x, unk, first });
    }
    cands.sort((a, b) => a.unk - b.unk);
    const bestCell = cands[0].first;
    let best = null, bestCount = 257;
    for (const c of cands.slice(0, 8)) {
      if (c.isRow) {
        const y = c.idx;
        for (let x = 0; x < W; x++) buf[x] = grid[y * W + x];
        const n = this.countPlacements(buf, this.rows[y], W, 257);
        if (n > 1 && n < bestCount) { bestCount = n; best = { isRow: true, idx: y }; }
      } else {
        const x = c.idx;
        for (let y = 0; y < H; y++) buf[y] = grid[y * W + x];
        const n = this.countPlacements(buf, this.cols[x], H, 257);
        if (n > 1 && n < bestCount) { bestCount = n; best = { isRow: false, idx: x }; }
      }
    }
    if (best && bestCount <= 64) {
      if (best.isRow) {
        const y = best.idx;
        for (let x = 0; x < W; x++) buf[x] = grid[y * W + x];
        best.placements = this.enumPlacements(buf, this.rows[y], W).map((pl) => ({ isRow: true, idx: y, cells: pl }));
      } else {
        const x = best.idx;
        for (let y = 0; y < H; y++) buf[y] = grid[y * W + x];
        best.placements = this.enumPlacements(buf, this.cols[x], H).map((pl) => ({ isRow: false, idx: x, cells: pl }));
      }
      return best;
    }
    return { cell: bestCell };
  }

  dfs(grid) {
    if (this.work > this.budget) return null;
    this.nodes++;
    const st = this.propagate(grid);
    if (st === 'solved') return grid;
    if (st === 'contradiction' || this.work > this.budget) return null;
    const br = this.chooseBranch(grid);
    if (br.placements) {
      for (const pl of br.placements) {
        const g = grid.slice();
        if (pl.isRow) {
          const y = pl.idx;
          for (let x = 0; x < this.W; x++) if (pl.cells[x] === FILLED) g[y * this.W + x] = FILLED;
          for (let x = 0; x < this.W; x++) if (g[y * this.W + x] === UNKNOWN) g[y * this.W + x] = EMPTY;
        } else {
          const x = pl.idx;
          for (let y = 0; y < this.H; y++) if (pl.cells[y] === FILLED) g[y * this.W + x] = FILLED;
          for (let y = 0; y < this.H; y++) if (g[y * this.W + x] === UNKNOWN) g[y * this.W + x] = EMPTY;
        }
        const r = this.dfs(g);
        if (r) return r;
        if (this.work > this.budget) return null;
      }
      return null;
    }
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[br.cell] = v;
      const r = this.dfs(g);
      if (r) return r;
      if (this.work > this.budget) return null;
    }
    return null;
  }

  // Solve with a work budget. Returns {solution, partial, work, nodes}.
  // solution is the solved grid or null; partial is the best partial grid
  // (after root probing) to write when unsolved, so the answer stays in format.
  solve(budget) {
    this.budget = budget;
    this.work = 0; this.nodes = 0;
    const grid = new Int8Array(this.W * this.H);
    const st = this.probeFull(grid);
    const partial = grid.slice();
    if (st === 'solved') return { solution: grid, partial, work: this.work, nodes: this.nodes };
    if (st === 'contradiction') return { solution: null, partial, work: this.work, nodes: this.nodes };
    const r = this.dfs(grid);
    return { solution: r, partial, work: this.work, nodes: this.nodes };
  }
}

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(grid, width, height) {
  const out = [];
  for (let y = 0; y < height; y++) {
    let row = '';
    for (let x = 0; x < width; x++) row += grid[y * width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// One wall budget for the whole set, spent as WORK (line solves), never time:
// deterministic across runs. Per-instance caps by size; leftover work flows
// to later instances because `remaining` only shrinks by work actually spent.
const TOTAL_BUDGET = 1000000;
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
let remaining = TOTAL_BUDGET;
for (const id of readdirSync(I).sort()) {
  const { width, height, rows, cols } = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const cells = width * height;
  const cap = cells <= 900 ? 30000 : cells <= 2500 ? 200000 : 200000;
  const budget = Math.max(5000, Math.min(cap, remaining));
  const solver = new Solver(width, height, rows, cols);
  const { solution, partial, work } = solver.solve(budget);
  remaining -= work;
  const grid = solution ?? partial;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(grid, width, height));
}
