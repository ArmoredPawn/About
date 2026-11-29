// A solo game can hand the player a country from the largest 50, 20 or 7 economies; computer-run countries invade
// across the sea when they have no other way at their enemy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, SOLO_POOLS, POOLS } from '../public/js/engine/room.js';
import { COUNTRY_IDS } from '../public/js/engine/data/countries.js';
import { Game } from '../public/js/engine/game.js';
import { startWar } from '../public/js/engine/diplomacy.js';

const timers = { set: () => 0, clear: () => {}, every: () => 0, stop: () => {} };

// Starts a solo room as the solo worker does, and returns the country the player was handed
function soloCountry(pool, seed) {
  const r = new Room({ code: 'SOLO', timers, seed });
  const p = r.addPlayer({ id: 'me', token: 'solo', name: 'You', conn: { send: () => {} } });
  r.settings.speed = 'normal';
  if (POOLS.includes(pool)) r.settings.pool = pool;
  r.start();
  return p.cid;
}

test('a solo game offers the top 50, top 20 or top 7 economies, and hands out a country from that group', () => {
  assert.deepEqual(SOLO_POOLS, [50, 20, 7]);
  for (const pool of SOLO_POOLS) {
    const top = new Set(COUNTRY_IDS.slice(0, pool));
    const got = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const cid = soloCountry(pool, seed);
      assert.ok(top.has(cid), `top ${pool}: ${cid} is one of the ${pool} largest economies`);
      got.add(cid);
    }
    assert.ok(got.size > 1, `top ${pool}: not always the same country (${[...got].join(', ')})`);
  }
  // The top 7: the United States, China, Germany, India, Japan, the United Kingdom and France
  assert.deepEqual(COUNTRY_IDS.slice(0, 7), ['usa', 'chn', 'deu', 'ind', 'jpn', 'gbr', 'fra']);
});

test('a computer-run country at war across the sea launches an invasion and lands its army', () => {
  const g = Game.create({ seed: 5 });
  g.setLeader('bra', 'Tester');
  const s = g.s;
  // China and Taiwan share no land: the only way at Taiwan is across the strait
  startWar(s, 'chn', 'twn');
  let launched = null;
  let landed = false;
  for (let w = 0; w < 10 && !landed; w++) {
    for (let i = 0; i < 8; i++) {
      g.step(0.125);
      launched ??= Object.values(s.armies).find((a) => a.owner === 'chn' && (a.sea || a.op?.voyage));
    }
    g.tick();
    landed = s.news.some((n) => /China's troops land in/.test(n.text));
  }
  assert.ok(launched, 'China sends an army across the sea');
  assert.match(launched.name, /^Expeditionary Force/);
  assert.ok(landed, 'and it lands on Taiwan');
  assert.ok(Object.values(s.regions).some((r) => r.owner === 'twn' && r.ctrl === 'chn') || Object.values(s.occ ?? {}).includes('chn'), 'and takes ground there');
});
