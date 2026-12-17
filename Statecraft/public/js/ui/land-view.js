// The ground as the map draws it: who holds each 50 km cell (the province's controller, unless an army has taken
// it), the occupied ground as shapes to fill, and the front lines between countries at war as smooth curves.
//
// The front glides rather than jumping a cell at a time, the way the lines move on a history-map video. Each side's
// ground is treated as a field over the grid, +1 on its cells and -1 elsewhere, and the edge of its ground is
// where that field crosses zero, found square by square between cell centres (marching squares) and rounded off.
// When cells change hands, their value slides from one side to the other over about one real-time step (the
// cells nearest the old line first, so a deep advance rolls on rather than appearing at once), and the edge with
// it. The occupied fills and the front lines come from the same fields, so they always meet exactly.
//
// The grid is scanned once per update for the squares the edges can pass through; frames between updates look at
// those squares only, and only while ground is still sliding.

import { REG, GW, GH, CELL } from '../engine/land.js';

const N = GW * GH;
// Cells changing hands in one update beyond this many (a peace treaty, an annexation) change at once
const MAX_ANIM = 6000;
// How many cells deep an advance in one step is rolled on in turn
const MAX_DEPTH = 8;

// The land cells, and for every cell within two of the coast the nearest land cell (itself for land; -1 out at sea).
// A sea cell takes the side of the land beside it, so the shapes reach the coast (they are clipped to it).
const LAND = (() => {
  const out = [];
  for (let i = 0; i < N; i++) if (REG[i] >= 0) out.push(i);
  return Int32Array.from(out);
})();
const NEAR = (() => {
  const near = new Int32Array(N).fill(-1);
  const d2 = new Uint8Array(N).fill(255);
  for (const i of LAND) { near[i] = i; d2[i] = 0; }
  for (const i of LAND) {
    const gx = i % GW;
    const gy = (i - gx) / GW;
    for (let dy = -2; dy <= 2; dy++) {
      const y = gy + dy;
      if (y < 0 || y >= GH) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const x = gx + dx;
        if (x < 0 || x >= GW) continue;
        const j = y * GW + x;
        const d = dx * dx + dy * dy;
        if (d < d2[j]) { d2[j] = d; near[j] = i; }
      }
    }
  }
  return near;
})();
// The cells the shapes look at: land, and sea within two cells of it
const COAST = (() => {
  const out = [];
  for (let i = 0; i < N; i++) if (NEAR[i] >= 0) out.push(i);
  return Int32Array.from(out);
})();

// How far a cell changing hands has got (0 to 1) as the value of the side giving it up (+1 to -1). The curve makes
// the edge cross the cell at an even pace: with the cells either side at +1 and -1, the zero crossing (linear
// between cell centres) moves from one side of the cell to the other in step with p.
function slide(p) {
  if (p <= 0) return 1;
  if (p >= 1) return -1;
  return p <= 0.5 ? (0.5 - p) / (0.5 + p) : -(p - 0.5) / (1.5 - p);
}

export class LandView {
  constructor() {
    this.rev = null;
    this.occ = new Map();
    // Holders as small numbers (kept for good, so a cell changing hands is known by them across updates)
    this.names = [null];
    this.ids = new Map();
    // Who holds each land cell now (-1: sea, 0: no one), and the last update's, kept to be reused
    this.lab = null;
    this.spare = null;
    // The same for every cell the shapes look at (a coastal sea cell takes its nearest land's), whether it is
    // sliding, and from whom
    this.elab = new Int32Array(N).fill(-1);
    this.eon = new Uint8Array(N);
    this.efrom = new Int32Array(N);
    // The band round each occupier's ground: a cell is in it when it holds the plan's number
    this.bandPool = new Map();
    this.planNo = 0;
    // Cells sliding from one holder to another: from, to, start and end (ms)
    this.animF = new Int32Array(N);
    this.animT = new Int32Array(N);
    this.animA = new Float64Array(N);
    this.animB = new Float64Array(N);
    this.animOn = new Uint8Array(N);
    this.animList = [];
    this.animEnd = 0;
    this.key = null;
    this.warKey = null;
    this.plan = null;
    this.out = null;
    this.outRev = 0;
  }

  #id(h) {
    if (h == null) return 0;
    let n = this.ids.get(h);
    if (n === undefined) { n = this.names.length; this.names.push(h); this.ids.set(h, n); }
    return n;
  }

  // Take in the ground from an update (occupied cells as [first cell, length, holder] runs, and who controls each
  // province). Cells that changed hands start sliding at `now` and are there `dur` ms later.
  sync(s, { now = 0, dur = 0 } = {}) {
    if (s.occ && s.occRev !== this.rev) {
      this.rev = s.occRev;
      this.occ = new Map();
      for (const [i, n, h] of s.occ) for (let k = 0; k < n; k++) this.occ.set(i + k, h);
    }
    const key = `${this.rev}|${s.regions.map((r) => r?.[1]).join(',')}`;
    const warKey = s.wars.map((w) => `${w.a}|${w.b}`).join(',');
    if (key === this.key && warKey === this.warKey && this.plan) return;
    const relabel = key !== this.key;
    this.key = key;
    this.warKey = warKey;
    if (relabel) this.#relabel(s, now, dur);
    this.#plan(s, now);
  }

  holder(s, i) {
    return this.occ.get(i) ?? s.regions[REG[i]]?.[1] ?? null;
  }

  // The occupied cells as an object, for running the engine's own path-finding in the browser
  occObject() {
    return Object.fromEntries(this.occ);
  }

  // Who holds each cell now, and which cells start sliding to it
  #relabel(s, now, dur) {
    this.ctrl = Int32Array.from(s.regions.map((r) => this.#id(r?.[1])));
    const lab = this.spare ?? new Int32Array(N).fill(-1);
    for (const i of LAND) lab[i] = this.ctrl[REG[i]] ?? 0;
    for (const [i, h] of this.occ) if (REG[i] >= 0) lab[i] = this.#id(h);
    const old = this.lab;
    this.lab = lab;
    this.spare = old;
    // Slides that have finished are over
    const keep = [];
    for (const i of this.animList) {
      if (this.animB[i] > now) keep.push(i);
      else this.animOn[i] = 0;
    }
    this.animList = keep;
    if (!old || !(dur > 0)) { this.#stopAll(); return; }
    const changed = [];
    for (const i of LAND) if (lab[i] !== old[i]) changed.push(i);
    if (!changed.length) return;
    if (changed.length > MAX_ANIM) { this.#stopAll(); return; }
    // How deep each cell lies in the ground just taken: the ones touching ground the new holder already had first
    const depth = new Map();
    const isNew = new Set(changed);
    let ring = [];
    for (const i of changed) {
      const to = lab[i];
      if (neighbours(i).some((j) => !isNew.has(j) && REG[j] >= 0 && lab[j] === to)) { depth.set(i, 1); ring.push(i); }
    }
    for (let d = 2; ring.length; d++) {
      const next = [];
      for (const i of ring) for (const j of neighbours(i)) {
        if (isNew.has(j) && !depth.has(j) && lab[j] === lab[i]) { depth.set(j, d); next.push(j); }
      }
      ring = next;
    }
    const deepest = Math.min(MAX_DEPTH, Math.max(1, ...depth.values()));
    for (const i of changed) {
      const to = lab[i];
      if (this.animOn[i]) {
        const p = Math.min(1, Math.max(0, (now - this.animA[i]) / (this.animB[i] - this.animA[i] || 1)));
        if (to === this.animF[i]) {
          // Going back the way it came: from where it has got to
          this.animF[i] = this.animT[i];
          this.animT[i] = to;
          this.animA[i] = now - (1 - p) * dur;
          this.animB[i] = this.animA[i] + dur;
          this.animEnd = Math.max(this.animEnd, this.animB[i]);
          continue;
        }
        this.animF[i] = this.animT[i];
      } else {
        this.animF[i] = old[i];
        this.animOn[i] = 1;
        this.animList.push(i);
      }
      this.animT[i] = to;
      const d = Math.min(deepest, depth.get(i) ?? 1);
      this.animA[i] = now + ((d - 1) / deepest) * dur;
      this.animB[i] = now + (d / deepest) * dur;
      this.animEnd = Math.max(this.animEnd, this.animB[i]);
    }
  }

  #stopAll() {
    for (const i of this.animList) this.animOn[i] = 0;
    this.animList = [];
    this.animEnd = 0;
  }

  // The squares the edges can pass through, worked out once per update: for each occupier, those where its
  // ground (and a band of its own ground round the occupied part, so the fill meets the old border without a gap)
  // starts or ends; for each pair of countries at war, those where only their two grounds meet.
  #plan(s, now) {
    const lab = this.lab;
    if (!lab) return;
    const ctrl = this.ctrl;
    const on = this.animOn;
    const stamp = ++this.planNo;
    // Occupiers (holding ground in a province someone else controls, before or after a slide), the provinces
    // their ground lies in, and the band round it
    const regions = new Set();
    const occCells = new Map();
    const note = (i, h) => {
      if (!(h > 0) || h === ctrl[REG[i]]) return;
      regions.add(REG[i]);
      (occCells.get(h) ?? occCells.set(h, []).get(h)).push(i);
    };
    for (const i of LAND) {
      note(i, lab[i]);
      if (on[i]) note(i, this.animF[i]);
    }
    const bands = new Map();
    for (const [h, cells] of occCells) {
      let band = this.bandPool.get(h);
      if (!band) this.bandPool.set(h, (band = new Uint32Array(N)));
      for (const i of cells) {
        const gx = i % GW;
        const gy = (i - gx) / GW;
        for (let dy = -2; dy <= 2; dy++) {
          const y = gy + dy;
          if (y < 0 || y >= GH) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const x = gx + dx;
            if (x >= 0 && x < GW) band[y * GW + x] = stamp;
          }
        }
      }
      bands.set(h, band);
    }
    // Which holders are at war with which
    const foes = new Set();
    for (const w of s.wars) {
      const a = this.ids.get(w.a);
      const b = this.ids.get(w.b);
      if (a !== undefined && b !== undefined) { foes.add(a * 65536 + b); foes.add(b * 65536 + a); }
    }
    // Holders that matter here (by label + 1, so the open sea's -1 is 0): occupiers, for their fills, and countries
    // at war, for their fronts. Every other border in the world is passed over at once.
    const keen = new Uint8Array(this.names.length + 1);
    for (const h of bands.keys()) keen[h + 1] = 1;
    for (const k of foes) keen[Math.floor(k / 65536) + 1] = 1;
    // Each cell's holder as the shapes see it, at both ends of any slide, and the stretch of each row where a
    // holder that matters (or a slide) is found
    const elab = this.elab;
    const eon = this.eon;
    const efrom = this.efrom;
    const rowLo = new Int32Array(GH).fill(GW);
    const rowHi = new Int32Array(GH).fill(-1);
    for (const c of COAST) {
      const k = NEAR[c];
      const l = lab[k];
      elab[c] = l;
      const o = on[k];
      eon[c] = o;
      if (o) efrom[c] = this.animF[k];
      if (o || keen[l + 1]) {
        const y = (c / GW) | 0;
        const x = c - y * GW;
        if (x < rowLo[y]) rowLo[y] = x;
        if (x > rowHi[y]) rowHi[y] = x;
      }
    }
    const fills = new Map();
    for (const h of bands.keys()) fills.set(h, { sq: [], dyn: false });
    const bandOf = new Array(this.names.length).fill(null);
    for (const [h, band] of bands) bandOf[h] = band;
    // The band round an occupier's ground ends inside this square, which is all its own
    const bandEdge = (band, c0, c1, c2, c3) => {
      const n0 = band[NEAR[c0]] === stamp;
      return (band[NEAR[c1]] === stamp) !== n0 || (band[NEAR[c2]] === stamp) !== n0 || (band[NEAR[c3]] === stamp) !== n0;
    };
    const fronts = new Map();
    const labs = new Int32Array(8);
    for (let y = 0; y < GH - 1; y++) {
      const hi = Math.min(GW - 2, Math.max(rowHi[y], rowHi[y + 1]));
      for (let x = Math.max(0, Math.min(rowLo[y], rowLo[y + 1]) - 1); x <= hi; x++) {
        const c0 = y * GW + x;
        const c1 = c0 + 1;
        const c3 = c0 + GW;
        const c2 = c3 + 1;
        const l0 = elab[c0];
        const l1 = elab[c1];
        const l2 = elab[c2];
        const l3 = elab[c3];
        const anyOn = eon[c0] | eon[c1] | eon[c2] | eon[c3];
        if (!anyOn) {
          if (!keen[l0 + 1] && !keen[l1 + 1] && !keen[l2 + 1] && !keen[l3 + 1]) continue;
          if (l1 === l0 && l2 === l0 && l3 === l0) {
            const band = l0 > 0 ? bandOf[l0] : null;
            if (band && bandEdge(band, c0, c1, c2, c3)) fills.get(l0).sq.push(c0);
            continue;
          }
        }
        // Every holder seen at the square's corners, before and after any slide
        let n = 0;
        n = addLabel(labs, n, l0);
        if (eon[c0]) n = addLabel(labs, n, efrom[c0]);
        n = addLabel(labs, n, l1);
        if (eon[c1]) n = addLabel(labs, n, efrom[c1]);
        n = addLabel(labs, n, l2);
        if (eon[c2]) n = addLabel(labs, n, efrom[c2]);
        n = addLabel(labs, n, l3);
        if (eon[c3]) n = addLabel(labs, n, efrom[c3]);
        if (n < 2) {
          const band = l0 > 0 ? bandOf[l0] : null;
          if (band && bandEdge(band, c0, c1, c2, c3)) fills.get(l0).sq.push(c0);
          continue;
        }
        // A front: only two holders here, at war with each other
        if (n === 2 && labs[0] > 0 && labs[1] > 0 && foes.has(labs[0] * 65536 + labs[1])) {
          const a = Math.min(labs[0], labs[1]);
          const b = Math.max(labs[0], labs[1]);
          const k = a * 65536 + b;
          let f = fronts.get(k);
          if (!f) fronts.set(k, (f = { a, b, sq: [], dyn: false }));
          f.sq.push(c0);
          if (anyOn) f.dyn = true;
        }
        // The fills of the occupiers here, where their band reaches
        for (let m = 0; m < n; m++) {
          const h = labs[m];
          const band = h > 0 ? bandOf[h] : null;
          if (!band) continue;
          if (band[NEAR[c0]] !== stamp && band[NEAR[c1]] !== stamp && band[NEAR[c2]] !== stamp && band[NEAR[c3]] !== stamp) continue;
          const f = fills.get(h);
          f.sq.push(c0);
          if (anyOn) f.dyn = true;
        }
      }
    }
    this.plan = { fills, fronts, bands, regions, stamp };
    this.out = null;
  }

  // Whether the ground is still sliding at this moment
  busy(now) {
    return this.animList.length > 0 && now < this.animEnd + 50;
  }

  // The shapes to draw at this moment: { fills: Map holder -> path data of its occupied ground, fronts: Map tile ->
  // path data of the front lines there, regions: provinces with occupied ground (index numbers), rev: changes
  // whenever any of it does }
  frame(s, now) {
    if (!this.plan) this.sync(s);
    const plan = this.plan;
    if (!plan) return { fills: new Map(), fronts: new Map(), regions: new Set(), rev: 0 };
    // Once everything has slid into place, the slides are over: the squares are worked out again without them
    if (this.animList.length && now >= this.animEnd) {
      this.#stopAll();
      this.#plan(s, now);
      return this.frame(s, now);
    }
    const first = !this.out;
    const out = this.out ?? (this.out = { fills: new Map(), frontParts: new Map(), fronts: new Map(), regions: plan.regions, rev: 0 });
    let changed = first;
    const value = (c, h) => {
      const k = NEAR[c];
      if (k < 0) return -1;
      if (this.animOn[k]) {
        const v = slide((now - this.animA[k]) / (this.animB[k] - this.animA[k] || 1));
        if (this.animF[k] === h) return v;
        if (this.animT[k] === h) return -v;
        return -1;
      }
      return this.lab[k] === h ? 1 : -1;
    };
    for (const [h, f] of plan.fills) {
      if (!first && !f.dyn) continue;
      const band = plan.bands.get(h);
      const stamp = plan.stamp;
      const d = loops(contour(f.sq, (c) => (band[NEAR[c]] === stamp ? value(c, h) : -1), false));
      const name = this.names[h];
      if (out.fills.get(name) !== d) { out.fills.set(name, d); changed = true; }
    }
    let frontsChanged = first;
    for (const [k, f] of plan.fronts) {
      if (!first && !f.dyn) continue;
      const tiles = lines(contour(f.sq, (c) => value(c, f.a), true));
      const was = out.frontParts.get(k);
      if (!was || !sameTiles(was, tiles)) { out.frontParts.set(k, tiles); frontsChanged = true; }
    }
    if (frontsChanged) {
      const all = new Map();
      for (const tiles of out.frontParts.values()) for (const [tk, d] of tiles) all.set(tk, (all.get(tk) ?? '') + d);
      out.fronts = all;
      changed = true;
    }
    if (changed) out.rev = ++this.outRev;
    return out;
  }
}

// Adds a holder to the first n of a short list unless it is there already; the new length
function addLabel(labs, n, a) {
  for (let m = 0; m < n; m++) if (labs[m] === a) return n;
  labs[n] = a;
  return n + 1;
}

// The four cells beside a cell
function neighbours(i) {
  const gx = i % GW;
  const out = [];
  if (gx > 0) out.push(i - 1);
  if (gx < GW - 1) out.push(i + 1);
  if (i >= GW) out.push(i - GW);
  if (i < N - GW) out.push(i + GW);
  return out;
}

// The edge pieces in a list of squares (each named by its top-left cell) where val crosses zero, as
// { keys, pts }: each piece's two ends, keyed by the grid edge they lie on (so pieces can be joined), at map
// coordinates. A square's corners are the centres of its four cells. land: a front line, which stops at the coast
// rather than running out to sea.
function contour(squares, val, land) {
  const keys = [];
  const pts = [];
  let loose = -1;
  const v = [0, 0, 0, 0];
  const c = [0, 0, 0, 0];
  for (const c0 of squares) {
    c[0] = c0; c[1] = c0 + 1; c[2] = c0 + 1 + GW; c[3] = c0 + GW;
    for (let k = 0; k < 4; k++) v[k] = val(c[k]);
    const idx = (v[0] > 0 ? 1 : 0) | (v[1] > 0 ? 2 : 0) | (v[2] > 0 ? 4 : 0) | (v[3] > 0 ? 8 : 0);
    if (idx === 0 || idx === 15) continue;
    const gx = c0 % GW;
    const gy = (c0 - gx) / GW;
    // Where val crosses zero on each side of the square (0 top, 1 right, 2 bottom, 3 left), in the square's own
    // coordinates (0 to 1 across, from its top-left corner)
    const at = (e) => {
      const [a, b] = EDGE[e];
      const t = v[a] / (v[a] - v[b]);
      const [ax, ay] = CORNER[a];
      const [bx, by] = CORNER[b];
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    };
    const edgeKey = (e) => (e === 0 ? 2 * c0 : e === 1 ? 2 * (c0 + 1) + 1 : e === 2 ? 2 * (c0 + GW) : 2 * c0 + 1);
    let pairs = CASES[idx];
    // Two opposite corners inside: joined through the middle if it is inside too (a tie joins them, so two sides'
    // fills overlap there rather than leaving a gap)
    if (idx === 5 || idx === 10) pairs = v[0] + v[1] + v[2] + v[3] >= 0 ? SADDLE_JOINED[idx] : SADDLE_APART[idx];
    // A front square with sea at a corner: only the part over land (the land corners' half or quarter)
    let box = null;
    if (land && (REG[c[0]] < 0 || REG[c[1]] < 0 || REG[c[2]] < 0 || REG[c[3]] < 0)) {
      box = [1, 1, 0, 0];
      for (let k = 0; k < 4; k++) {
        if (REG[c[k]] < 0) continue;
        const [x, y] = CORNER[k];
        box[0] = Math.min(box[0], Math.max(0, x - 0.5));
        box[1] = Math.min(box[1], Math.max(0, y - 0.5));
        box[2] = Math.max(box[2], Math.min(1, x + 0.5));
        box[3] = Math.max(box[3], Math.min(1, y + 0.5));
      }
    }
    for (let p = 0; p < pairs.length; p += 2) {
      let [x0, y0] = at(pairs[p]);
      let [x1, y1] = at(pairs[p + 1]);
      let k0 = edgeKey(pairs[p]);
      let k1 = edgeKey(pairs[p + 1]);
      if (box) {
        const cut = clip(x0, y0, x1, y1, box);
        if (!cut) continue;
        const [t0, t1] = cut;
        const ox = x0;
        const oy = y0;
        const dx = x1 - x0;
        const dy = y1 - y0;
        if (t0 > 1e-9) { k0 = loose--; x0 = ox + dx * t0; y0 = oy + dy * t0; }
        if (t1 < 1 - 1e-9) { k1 = loose--; x1 = ox + dx * t1; y1 = oy + dy * t1; }
      }
      keys.push(k0, k1);
      pts.push((gx + 0.5 + x0) * CELL, (gy + 0.5 + y0) * CELL, (gx + 0.5 + x1) * CELL, (gy + 0.5 + y1) * CELL);
    }
  }
  return { keys, pts };
}

const CORNER = [[0, 0], [1, 0], [1, 1], [0, 1]];
const EDGE = [[0, 1], [1, 2], [3, 2], [0, 3]];
// The sides of the square the edge runs between, by which corners are inside (bit k: corner k)
const CASES = [
  [], [3, 0], [0, 1], [3, 1], [1, 2], null, [0, 2], [3, 2],
  [2, 3], [0, 2], null, [1, 2], [1, 3], [0, 1], [3, 0], [],
];
// Two opposite corners inside: joined through the middle, or apart
const SADDLE_JOINED = { 5: [0, 1, 2, 3], 10: [3, 0, 1, 2] };
const SADDLE_APART = { 5: [3, 0, 1, 2], 10: [0, 1, 2, 3] };

// The part of a segment inside a box, as [t0, t1] along it (null if none of it is)
function clip(x0, y0, x1, y1, [bx0, by0, bx1, by1]) {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  for (const [p, q] of [[-dx, x0 - bx0], [dx, bx1 - x0], [-dy, y0 - by0], [dy, by1 - y0]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return t1 - t0 > 1e-6 ? [t0, t1] : null;
}

// Joins edge pieces end to end into chains of points: [{ pts: [x0, y0, x1, y1, ...], closed }]
function chain({ keys, pts }) {
  const n = keys.length / 2;
  const at = new Map();
  for (let k = 0; k < keys.length; k++) {
    const list = at.get(keys[k]);
    if (list) list.push(k); else at.set(keys[k], [k]);
  }
  const used = new Uint8Array(n);
  // From end e of a piece (index into keys), the far end of the piece joined to it there, or -1
  const across = (e) => {
    for (const o of at.get(keys[e])) if (o !== e && !used[o >> 1]) return o;
    return -1;
  };
  const out = [];
  for (let s = 0; s < n; s++) {
    if (used[s]) continue;
    used[s] = 1;
    let fwd = [pts[4 * s], pts[4 * s + 1], pts[4 * s + 2], pts[4 * s + 3]];
    let closed = false;
    // Forward from the piece's second end
    for (let e = 2 * s + 1; ;) {
      const o = across(e);
      if (o < 0) { closed = keys[e] === keys[2 * s] && at.get(keys[e]).length > 1; break; }
      const p = o >> 1;
      used[p] = 1;
      const far = o ^ 1;
      fwd.push(pts[4 * p + (far & 1) * 2], pts[4 * p + (far & 1) * 2 + 1]);
      e = far;
    }
    if (!closed) {
      // Backward from its first end
      const back = [];
      for (let e = 2 * s; ;) {
        const o = across(e);
        if (o < 0) break;
        const p = o >> 1;
        used[p] = 1;
        const far = o ^ 1;
        back.push(pts[4 * p + (far & 1) * 2 + 1], pts[4 * p + (far & 1) * 2]);
        e = far;
      }
      if (back.length) fwd = back.reverse().concat(fwd);
    } else {
      // The last point is the first again
      fwd.length -= 2;
    }
    out.push({ pts: fwd, closed });
  }
  return out;
}

// Rounds a chain of points (Chaikin's corner cutting), all the way round a closed one
function round(pts, closed, rounds = 2) {
  for (let r = 0; r < rounds; r++) {
    const n = pts.length / 2;
    if (n < 3) return pts;
    const out = [];
    if (!closed) out.push(pts[0], pts[1]);
    const last = closed ? n : n - 1;
    for (let k = 0; k < last; k++) {
      const j = (k + 1) % n;
      const ax = pts[2 * k];
      const ay = pts[2 * k + 1];
      const bx = pts[2 * j];
      const by = pts[2 * j + 1];
      out.push(ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25, ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75);
    }
    if (!closed) out.push(pts[2 * n - 2], pts[2 * n - 1]);
    pts = out;
  }
  return pts;
}

const num = (v) => Math.round(v * 100) / 100;
function pathOf(pts, closed) {
  let d = `M${num(pts[0])} ${num(pts[1])}`;
  for (let k = 2; k < pts.length; k += 2) d += `L${num(pts[k])} ${num(pts[k + 1])}`;
  return closed ? `${d}Z` : d;
}

// Closed shapes for a fill (a chain cut off at the edge of the map is closed straight across)
function loops(segs) {
  let d = '';
  for (const c of chain(segs)) if (c.pts.length >= 6) d += pathOf(round(c.pts, true), true);
  return d;
}

// Open lines for a front, cut up by the tiles of the map they cross: Map tile -> path data. While the line moves,
// only the tiles where it moves are redrawn; the browser repaints everything under a shape whose outline changes,
// and one shape for a front across a continent meant repainting the whole screen every frame.
const TILE = CELL * 8;
function lines(segs) {
  const out = new Map();
  for (const c of chain(segs)) {
    if (c.pts.length < 4) continue;
    let pts = round(c.pts, c.closed);
    if (c.closed) pts = pts.concat([pts[0], pts[1]]);
    let from = 0;
    let tile = null;
    const flush = (to) => {
      if (tile == null || to <= from) return;
      out.set(tile, (out.get(tile) ?? '') + pathOf(pts.slice(2 * from, 2 * to + 2), false));
    };
    for (let k = 0; k + 1 < pts.length / 2; k++) {
      const mx = (pts[2 * k] + pts[2 * k + 2]) / 2;
      const my = (pts[2 * k + 1] + pts[2 * k + 3]) / 2;
      const tk = Math.floor(mx / TILE) * 4096 + Math.floor(my / TILE);
      if (tk !== tile) { flush(k); from = k; tile = tk; }
    }
    flush(pts.length / 2 - 1);
  }
  return out;
}

const sameTiles = (a, b) => {
  if (a.size !== b.size) return false;
  for (const [k, d] of a) if (b.get(k) !== d) return false;
  return true;
};
