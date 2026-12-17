// The front doesn't flicker: ground that has just changed hands holds for a moment, and a province changes colour
// only once one side clearly holds most of it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { takeCell, frontLocked, FRONT_HOLD_WEEKS, FLIP_SHARE, syncProvinces } from '../public/js/engine/military.js';
import { CELLS_OF, holderAt, cellRuns } from '../public/js/engine/land.js';
import { startWar } from '../public/js/engine/diplomacy.js';

function war(seed = 3) {
  const g = Game.create({ seed });
  g.setLeader('deu', 'Tester');
  startWar(g.s, 'deu', 'pol');
  return g;
}
const front = () => ({ taken: new Map(), changed: [] });

test('ground just taken cannot be retaken for half a week, then can', () => {
  const { s } = war();
  const cell = CELLS_OF['pol-wp'][3];
  s.stepped = 0.25;
  assert.equal(holderAt(s, cell), 'pol');
  assert.ok(takeCell(s, 'deu', cell, 'pol', front()), 'Germany takes the cell');
  assert.equal(holderAt(s, cell), 'deu');
  // Within the same real-time step the line may still be tidied up
  assert.equal(frontLocked(s, cell), false);
  // A moment later Poland can't take it straight back
  s.stepped = 0.25 + FRONT_HOLD_WEEKS / 4;
  assert.equal(frontLocked(s, cell), true);
  assert.equal(takeCell(s, 'pol', cell, 'deu', front()), false, 'no flip back');
  assert.equal(holderAt(s, cell), 'deu');
  // Half a week on, it can
  s.stepped = 0.25 + FRONT_HOLD_WEEKS + 0.01;
  assert.equal(frontLocked(s, cell), false);
  assert.ok(takeCell(s, 'pol', cell, 'deu', front()), 'retaken once the moment has passed');
  assert.equal(holderAt(s, cell), 'pol');
});

test('ground cut off in a pocket can change hands at once', () => {
  const { s } = war(4);
  const cell = CELLS_OF['pol-wp'][5];
  s.stepped = 0.1;
  assert.ok(takeCell(s, 'deu', cell, 'pol', front()));
  s.stepped = 0.2;
  assert.equal(frontLocked(s, cell), true);
  s.pocketList = { pk1: { id: 'pk1', holder: 'deu', sea: false, since: s.week, name: 'Test', main: 'pol-wp', runs: cellRuns([cell]) } };
  assert.equal(frontLocked(s, cell), false, 'a pocket is not held');
  assert.ok(takeCell(s, 'pol', cell, 'deu', front()));
});

test('a province changes hands only once clearly more than half of it is taken', () => {
  const { s } = war(5);
  const id = 'pol-wp';
  const cells = [...CELLS_OF[id]];
  const n = cells.length;
  assert.ok(n >= 20, 'a province big enough to measure');
  const take = (k) => { for (const i of cells.slice(0, k)) takeCell(s, 'deu', i, 'pol', front(), true); syncProvinces(s); };
  // Just over half: still Polish
  take(Math.floor(n * 0.52) + 1);
  assert.equal(s.regions[id].ctrl, 'pol', 'not at 52%');
  // Clearly most of it: German
  take(Math.ceil(n * (FLIP_SHARE + 0.02)));
  assert.equal(s.regions[id].ctrl, 'deu', 'captured past 55%');
  // Poland wins back a little, to just under half German: it stays German (it would take 55% Polish to flip back)
  const back = cells.slice(0, Math.ceil(n * (FLIP_SHARE + 0.02)) - Math.floor(n * 0.48));
  for (const i of back) takeCell(s, 'pol', i, 'deu', front(), true);
  syncProvinces(s);
  assert.equal(s.regions[id].ctrl, 'deu', 'no flip back around the halfway mark');
});
