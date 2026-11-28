// The ground as the map draws it: who holds each 50 km cell (the province's controller, unless an army has taken
// it), the occupied ground as shapes to fill, and the front lines between countries at war as smooth curves.
// Worked out again only when the ground changes hands (the state's occRev) or a war starts or ends.

import { REG, GW, GH, CELL, isLand } from '../engine/land.js';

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
  //   fronts: [[x, y]...] smoothed lines where countries at war meet, lines: the same as { a, b, pts } with the
  //   two countries either side }
  geometry(s) {
    const wars = new Set(s.wars.flatMap((w) => [`${w.a}|${w.b}`, `${w.b}|${w.a}`]));
    const key = `${this.rev}|${[...wars].join(',')}|${s.regions.map((r) => r[1]).join(',')}`;
    if (key === this.geomKey) return this.geom;
    this.geomKey = key;
    // Occupied ground: one rectangle per run of cells along a row
    const fills = new Map();
    const regions = new Set();
    const rows = new Map();
    for (const [i, h] of this.occ) {
      regions.add(REG[i]);
      const list = rows.get(h) ?? rows.set(h, []).get(h);
      list.push(i);
    }
    // Occupied ground: smooth shapes rather than 50 km squares, so they meet the (equally smoothed) front line. Each
    // holder's cells are grown by one into the sea and into ground it already holds, so the rounding never leaves
    // a gap at the coast or the old border (the fill is clipped to the land of the provinces anyway).
    for (const [h, cells] of rows) {
      const shape = new Set(cells);
      for (const i of cells) {
        const gx = i % GW;
        const gy = Math.floor(i / GW);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || x >= GW || y < 0 || y >= GH) continue;
          const j = y * GW + x;
          if (!isLand(j) || this.holder(s, j) === h) shape.add(j);
        }
      }
      fills.set(h, outline(shape).map((loop) => {
        const pts = smoothLoop(loop, 3);
        return `M${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
      }).join(''));
    }
    // Fronts: every edge between two cells held by countries at war with each other, kept apart by the pair of
    // countries either side, so each stretch of front knows who faces whom
    const pairs = new Map();
    const hostile = (a, b) => a && b && a !== b && wars.has(`${a}|${b}`);
    const edge = (a, b, seg) => {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      (pairs.get(key) ?? pairs.set(key, []).get(key)).push(seg);
    };
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const i = gy * GW + gx;
        if (!isLand(i)) continue;
        const h = this.holder(s, i);
        if (gx + 1 < GW && isLand(i + 1)) { const o = this.holder(s, i + 1); if (hostile(h, o)) edge(h, o, [(gx + 1) * CELL, gy * CELL, (gx + 1) * CELL, (gy + 1) * CELL]); }
        if (gy + 1 < GH && isLand(i + GW)) { const o = this.holder(s, i + GW); if (hostile(h, o)) edge(h, o, [gx * CELL, (gy + 1) * CELL, (gx + 1) * CELL, (gy + 1) * CELL]); }
      }
    }
    const lines = [];
    for (const [key, segs] of pairs) {
      const [a, b] = key.split('|');
      for (const line of chain(segs)) lines.push({ a, b, pts: smooth(line, 3) });
    }
    this.geom = { fills, regions, fronts: lines.map((l) => l.pts), lines };
    return this.geom;
  }
}

// Joins edge segments end to end into lines
function chain(segs) {
  const key = (x, y) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const at = new Map();
  segs.forEach((sg, n) => {
    for (const k of [key(sg[0], sg[1]), key(sg[2], sg[3])]) (at.get(k) ?? at.set(k, []).get(k)).push(n);
  });
  const used = new Uint8Array(segs.length);
  const lines = [];
  const walk = (line, x, y) => {
    for (;;) {
      const next = (at.get(key(x, y)) ?? []).find((n) => !used[n]);
      if (next == null) return;
      used[next] = 1;
      const sg = segs[next];
      const forward = key(sg[0], sg[1]) === key(x, y);
      [x, y] = forward ? [sg[2], sg[3]] : [sg[0], sg[1]];
      line.push([x, y]);
    }
  };
  for (let n = 0; n < segs.length; n++) {
    if (used[n]) continue;
    used[n] = 1;
    const sg = segs[n];
    const line = [[sg[0], sg[1]], [sg[2], sg[3]]];
    walk(line, sg[2], sg[3]);
    const back = [[sg[0], sg[1]]];
    walk(back, sg[0], sg[1]);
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
