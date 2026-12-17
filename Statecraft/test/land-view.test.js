// The map's front glides: between updates the line and the occupied ground slide from where they were to where
// they now are, with no jump, and a province changing hands doesn't change the picture.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { startWar } from '../public/js/engine/diplomacy.js';
import { CELLS_OF, REG, GW, CELL, neighbours4, isLand, holderAt } from '../public/js/engine/land.js';
import { ORDER } from '../public/js/engine/data/geo.js';
import { LandView } from '../public/js/ui/land-view.js';

const INDEX = Object.fromEntries(ORDER.map((id, i) => [id, i]));
const clone = (x) => JSON.parse(JSON.stringify(x));

// Germany at war with Poland, as the German leader's browser sees it, and the Polish ground along the border
function setup() {
  const g = Game.create({ seed: 9 });
  g.setLeader('deu', 'Tester');
  startWar(g.s, 'deu', 'pol');
  const s0 = clone(g.view('deu'));
  const border = [...CELLS_OF['pol-wp'], ...CELLS_OF['pol-lw']].filter((i) => neighbours4(i).some((j) => isLand(j) && holderAt(g.s, j) === 'deu'));
  return { s0, border, s: g.s };
}

// Germany takes these Polish cells
const taking = (s0, cells) => {
  const s1 = clone(s0);
  s1.occ = [...s0.occ, ...cells.map((i) => [i, 1, 'deu'])];
  s1.occRev = s0.occRev + 1;
  return s1;
};

const points = (tiles) => {
  const out = [];
  for (const d of tiles.values()) {
    const a = d.match(/-?\d+(\.\d+)?/g).map(Number);
    for (let k = 0; k < a.length; k += 2) out.push([a[k], a[k + 1]]);
  }
  return out;
};
// How far the line moved: the furthest any point of b is from the nearest point of a
const moved = (a, b) => {
  let worst = 0;
  for (const [x, y] of b) {
    let m = Infinity;
    for (const [u, v] of a) m = Math.min(m, Math.hypot(u - x, v - y));
    worst = Math.max(worst, m);
  }
  return worst;
};

test('the front slides over a step rather than jumping a cell, and settles where the ground now is', () => {
  const { s0, border } = setup();
  assert.ok(border.length >= 4, 'a stretch of border to take');
  const s1 = taking(s0, border);
  const lv = new LandView();
  lv.sync(s0, { now: 0, dur: 1000 });
  const before = points(lv.frame(s0, 0).fronts);
  assert.ok(before.length > 10, 'a front is drawn along the border');
  lv.sync(s1, { now: 1000, dur: 1000 });
  assert.ok(lv.busy(1001), 'the ground is sliding');
  // At the moment of the update nothing has moved yet
  assert.ok(moved(before, points(lv.frame(s1, 1000).fronts)) < 0.01, 'no jump when the update arrives');
  // Frame by frame, it moves a little at a time; halfway, it is neither where it was nor where it ends
  let prev = points(lv.frame(s1, 1000).fronts);
  let worst = 0;
  for (let t = 1016; t <= 2000; t += 16) {
    const now = points(lv.frame(s1, t).fronts);
    worst = Math.max(worst, moved(prev, now));
    prev = now;
  }
  assert.ok(worst < CELL / 2, `never more than half a cell in a frame (at most ${worst.toFixed(2)} map units)`);
  const after = points(lv.frame(s1, 2100).fronts);
  assert.equal(lv.busy(2100), false, 'it has settled');
  assert.ok(moved(before, after) >= CELL * 0.75, 'and the line has moved forward by about a cell');
  const fresh = new LandView();
  fresh.sync(s1, { now: 5000, dur: 1000 });
  assert.ok(moved(points(fresh.frame(s1, 5000).fronts), after) < 0.01, 'to where the ground now is');
});

test('the occupied ground is drawn as closed shapes, in the occupier\'s name, inside the provinces it lies in', () => {
  const { s0, border } = setup();
  const s1 = taking(s0, border);
  const lv = new LandView();
  lv.sync(s0, { now: 0, dur: 1000 });
  lv.sync(s1, { now: 1000, dur: 1000 });
  for (const t of [1000, 1300, 1700, 2100]) {
    const g = lv.frame(s1, t);
    assert.ok(g.fills.has('deu'), 'Germany\'s occupied ground');
    for (const d of g.fills.values()) assert.equal(d.split('M').length, d.split('Z').length, 'every shape is closed');
    assert.ok(g.regions.has(INDEX['pol-wp']), 'clipped to the province it lies in');
  }
});

test('a province changing hands looks the same the moment it does', () => {
  const { s0, border } = setup();
  const id = 'pol-wp';
  const k = INDEX[id];
  const cells = [...CELLS_OF[id]];
  // Germany holds most of it (by the cells nearest Germany), then it is captured
  const near = cells.sort((a, b) => (a % GW) - (b % GW)).slice(0, Math.ceil(cells.length * 0.6));
  const s1 = taking(s0, [...new Set([...border, ...near])]);
  const held = new Set(s1.occ.filter((r) => r[2] === 'deu').flatMap(([i, n]) => Array.from({ length: n }, (_, j) => i + j)));
  const s2 = clone(s1);
  s2.regions[k][1] = 'deu';
  // As the engine rewrites it (land.js rebase): the cells Poland still holds are now Poland's occupied ground
  s2.occ = [...s1.occ.filter(([i]) => REG[i] !== k), ...cells.filter((i) => !held.has(i)).map((i) => [i, 1, 'pol'])];
  s2.occRev = s1.occRev + 1;
  const lv = new LandView();
  lv.sync(s1, { now: 0, dur: 1000 });
  const look = (g, s) => cells.map((i) => {
    const x = ((i % GW) + 0.5) * CELL;
    const y = (Math.floor(i / GW) + 0.5) * CELL;
    let c = s.regions[REG[i]][1];
    if (g.regions.has(REG[i])) for (const [h, d] of g.fills) if (inside(d, x, y)) c = h;
    return c;
  });
  const a = look(lv.frame(s1, 5000), s1);
  lv.sync(s2, { now: 5000, dur: 1000 });
  const b = look(lv.frame(s2, 5000), s2);
  assert.ok(a.some((c) => c === 'deu') && a.some((c) => c === 'pol'), 'both sides hold some of it');
  assert.deepEqual(b, a, 'every cell keeps its colour');
});

// Whether a point is inside a path's shapes (even-odd)
function inside(d, x, y) {
  let c = false;
  for (const sub of d.split('M').slice(1)) {
    const a = sub.match(/-?\d+(\.\d+)?/g).map(Number);
    const n = a.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi, xj, yj] = [a[2 * i], a[2 * i + 1], a[2 * j], a[2 * j + 1]];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}
