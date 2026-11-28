// The ground as the map draws it: who holds each 50 km cell (the province's controller, unless an army has taken
// it), the occupied ground as shapes to fill, and the front lines between countries at war as smooth curves.
// Worked out again only when the ground changes hands (the state's occRev) or a war starts or ends.

import { REG, GW, GH, CELL } from '../engine/land.js';

export class LandView {
  constructor() {
    this.rev = null;
    this.occ = new Map();
    this.geomKey = null;
    this.geom = null;
  }

  // Take in the occupied cells from an update ([first cell, length, holder] runs)
  sync(s) {
    if (!s.occ || s.occRev === this.rev) return;
    this.rev = s.occRev;
    this.occ = new Map();
    for (const [i, n, h] of s.occ) for (let k = 0; k < n; k++) this.occ.set(i + k, h);
    this.geomKey = null;
  }

  holder(s, i) {
    return this.occ.get(i) ?? s.regions[REG[i]]?.[1] ?? null;
  }

  // The occupied cells as an object, for running the engine's own path-finding in the browser
  occObject() {
    return Object.fromEntries(this.occ);
  }

  // { fills: Map holder -> path data of the cells it occupies, regions: provinces with occupied ground,
  //   fronts: [[x, y]...] smoothed lines where countries at war meet }
  // In a war the ground changes hands every real-time step, so this runs every second or so: it works on a grid
  // of small numbers (who holds each cell) rather than looking every cell up by name.
  geometry(s) {
    const key = `${this.rev}|${s.wars.map((w) => `${w.a}|${w.b}`).join(',')}|${s.regions.map((r) => r[1]).join(',')}`;
    if (key === this.geomKey) return this.geom;
    this.geomKey = key;
    // Who holds each cell: -1 sea, 0 no one, otherwise an index into names
    const names = [null];
    const ids = new Map();
    const idOf = (h) => {
      if (h == null) return 0;
      let n = ids.get(h);
      if (n === undefined) { n = names.length; names.push(h); ids.set(h, n); }
      return n;
    };
    const ctrl = s.regions.map((r) => idOf(r?.[1]));
    const hold = new Int32Array(GW * GH);
    for (let i = 0; i < hold.length; i++) hold[i] = REG[i] >= 0 ? ctrl[REG[i]] ?? 0 : -1;
    const regions = new Set();
    const rows = new Map();
    for (const [i, h] of this.occ) {
      const n = idOf(h);
      hold[i] = n;
      regions.add(REG[i]);
      (rows.get(n) ?? rows.set(n, []).get(n)).push(i);
    }
    // Which holders are at war with which
    const N = names.length;
    const foe = new Uint8Array(N * N);
    for (const w of s.wars) {
      const a = ids.get(w.a);
      const b = ids.get(w.b);
      if (a !== undefined && b !== undefined) foe[a * N + b] = foe[b * N + a] = 1;
    }
    // Occupied ground: smooth shapes rather than 50 km squares, so they meet the (equally smoothed) front line. Each
    // holder's cells are grown by one into the sea and into ground it already holds, so the rounding never leaves
    // a gap at the coast or the old border (the fill is clipped to the land of the provinces anyway).
    const fills = new Map();
    for (const [n, cells] of rows) {
      const shape = new Set(cells);
      for (const i of cells) {
        const gx = i % GW;
        const gy = Math.floor(i / GW);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || x >= GW || y < 0 || y >= GH) continue;
          const j = y * GW + x;
          if (hold[j] < 0 || hold[j] === n) shape.add(j);
        }
      }
      fills.set(names[n], outline(shape).map((loop) => {
        const pts = smoothLoop(loop, 3);
        return `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
      }).join(''));
    }
    // Fronts: every edge between two cells held by countries at war with each other, as pairs of grid corners, kept
    // apart by the pair of countries either side so each stretch of front is smoothed on its own
    const V = GW + 1;
    const pairs = new Map();
    const edge = (a, b, c0, c1) => {
      const k = a < b ? a * N + b : b * N + a;
      let list = pairs.get(k);
      if (!list) pairs.set(k, (list = []));
      list.push(c0, c1);
    };
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const i = gy * GW + gx;
        const h = hold[i];
        if (h <= 0) continue;
        if (gx + 1 < GW) { const o = hold[i + 1]; if (o > 0 && o !== h && foe[h * N + o]) edge(h, o, gy * V + gx + 1, (gy + 1) * V + gx + 1); }
        if (gy + 1 < GH) { const o = hold[i + GW]; if (o > 0 && o !== h && foe[h * N + o]) edge(h, o, (gy + 1) * V + gx, (gy + 1) * V + gx + 1); }
      }
    }
    const fronts = [];
    for (const segs of pairs.values()) {
      for (const line of chain(segs)) fronts.push(smooth(line.map((c) => [(c % V) * CELL, Math.floor(c / V) * CELL]), 3));
    }
    this.geom = { fills, regions, fronts };
    return this.geom;
  }
}

// Joins edge segments (a flat list of grid corner pairs) end to end into lines of corners
function chain(segs) {
  const n = segs.length / 2;
  const at = new Map();
  for (let k = 0; k < n; k++) {
    for (const c of [segs[2 * k], segs[2 * k + 1]]) {
      const list = at.get(c);
      if (list) list.push(k); else at.set(c, [k]);
    }
  }
  const used = new Uint8Array(n);
  const walk = (line, c) => {
    for (;;) {
      let next = -1;
      for (const m of at.get(c)) if (!used[m]) { next = m; break; }
      if (next < 0) return;
      used[next] = 1;
      c = segs[2 * next] === c ? segs[2 * next + 1] : segs[2 * next];
      line.push(c);
    }
  };
  const lines = [];
  for (let k = 0; k < n; k++) {
    if (used[k]) continue;
    used[k] = 1;
    const line = [segs[2 * k], segs[2 * k + 1]];
    walk(line, line[1]);
    const back = [line[0]];
    walk(back, line[0]);
    lines.push([...back.slice(1).reverse(), ...line]);
  }
  return lines;
}

// Rounds the staircase of cell edges into a natural line (Chaikin's corner cutting)
function smooth(line, rounds) {
  let pts = line;
  for (let r = 0; r < rounds; r++) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

// The outline of a set of cells as closed loops of grid corners (in map units), each running clockwise round
// the cells (so holes run the other way)
function outline(cells) {
  const V = GW + 1;
  const next = new Map();
  const add = (ax, ay, bx, by) => {
    const k = ay * V + ax;
    (next.get(k) ?? next.set(k, []).get(k)).push(by * V + bx);
  };
  for (const i of cells) {
    const gx = i % GW;
    const gy = Math.floor(i / GW);
    const has = (x, y) => x >= 0 && x < GW && y >= 0 && y < GH && cells.has(y * GW + x);
    if (!has(gx, gy - 1)) add(gx, gy, gx + 1, gy);
    if (!has(gx + 1, gy)) add(gx + 1, gy, gx + 1, gy + 1);
    if (!has(gx, gy + 1)) add(gx + 1, gy + 1, gx, gy + 1);
    if (!has(gx - 1, gy)) add(gx, gy + 1, gx, gy);
  }
  const loops = [];
  for (const [start, outs] of next) {
    while (outs.length) {
      const loop = [start];
      let at = outs.pop();
      for (let guard = 0; at !== start && guard < 1e6; guard++) {
        loop.push(at);
        const o = next.get(at);
        if (!o?.length) break;
        at = o.pop();
      }
      if (loop.length >= 3) loops.push(loop.map((k) => [(k % V) * CELL, Math.floor(k / V) * CELL]));
    }
  }
  return loops;
}

// Rounds a closed loop of grid corners (Chaikin's corner cutting, all the way round)
function smoothLoop(pts, rounds) {
  for (let r = 0; r < rounds; r++) {
    const out = [];
    for (let k = 0; k < pts.length; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[(k + 1) % pts.length];
      out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    pts = out;
  }
  return pts;
}
