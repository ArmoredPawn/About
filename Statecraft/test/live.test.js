// The real-time steps of a war: what each leader is sent between weekly updates.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../public/js/engine/room.js';
import { news } from '../public/js/engine/core.js';
import { startWar } from '../public/js/engine/diplomacy.js';

const timers = { set: () => 0, clear: () => {}, every: () => 0, stop: () => {} };

function room() {
  const inbox = [];
  const r = new Room({ code: 'T', timers, seed: 7 });
  r.addPlayer({ id: 'p', token: 't', name: 'Ana', conn: { send: (m) => inbox.push(m) } });
  r.start();
  return { r, s: r.game.s, inbox };
}

test('news from the fighting goes out at once with the armies, not as a whole new picture of the game', () => {
  const { r, s, inbox } = room();
  startWar(s, 'deu', 'pol');
  inbox.length = 0;
  // Something newsworthy happens during the step (in a big war, nearly every step)
  const step = r.game.step.bind(r.game);
  r.game.step = (dt) => { step(dt); news(s, 'Germany takes Silesia.', 'war', ['deu', 'pol']); };
  r.step();
  const types = inbox.map((m) => m.type);
  assert.ok(types.includes('live'), `the armies and battles are sent (${types})`);
  assert.ok(!types.includes('state'), 'not the whole game');
  const item = inbox.find((m) => m.type === 'news' && m.item.text === 'Germany takes Silesia.')?.item;
  assert.ok(item, 'the news is sent');
  assert.ok(item.id != null, 'the news item can go straight into the news feed');
});

test('a war that ends during a step sends everyone the whole picture at once', () => {
  const { r, s, inbox } = room();
  startWar(s, 'deu', 'pol');
  inbox.length = 0;
  const step = r.game.step.bind(r.game);
  r.game.step = (dt) => { step(dt); s.wars = s.wars.filter((w) => !(w.a === 'deu' && w.b === 'pol')); };
  r.step();
  assert.ok(inbox.some((m) => m.type === 'state'), 'the map stops drawing a front that is gone');
});
