// What a player sends can't stop the server or slow it to a crawl, abandoned games close, and long solo games
// still fit in the browser's storage.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Rooms } from '../lib/rooms.js';
import { SPEEDS } from '../public/js/engine/room.js';
import { Game } from '../public/js/engine/game.js';
import { packSave } from '../public/js/engine/save.js';

// Timers that go off when the test says so
function clock() {
  const list = new Map();
  let id = 0;
  let now = 1_000_000;
  return {
    now: () => now,
    pass: (ms) => { now += ms; },
    every: () => ++id,
    stop: () => {},
    set: (fn, ms) => { list.set(++id, { fn, ms }); return id; },
    clear: (i) => list.delete(i),
    run() { for (const [i, t] of [...list]) if (list.delete(i)) t.fn(); },
    waits: () => [...list.values()].map((t) => t.ms),
  };
}

function client(rooms) {
  const inbox = [];
  const session = rooms.connect({ send: (m) => inbox.push(m), close: () => inbox.push({ type: 'closed' }) });
  return {
    inbox,
    send: (m) => session.message(JSON.stringify(m)),
    close: () => session.close(),
    last: (type) => inbox.filter((m) => m.type === type).at(-1),
    count: (type) => inbox.filter((m) => m.type === type).length,
  };
}

const NASTY = { toString: 1, valueOf: 1 };

test('the server survives malformed messages and addresses', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), ALLOWED_ORIGINS: '', NODE_TEST_CONTEXT: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await once(child.stdout, 'data');
    const reply = await new Promise((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1', () => sock.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      let text = '';
      sock.on('data', (d) => { text += d; });
      sock.on('close', () => resolve(text));
      sock.on('error', reject);
    });
    assert.match(reply, /^HTTP\/1\.1 400/);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await once(ws, 'open');
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(d)));
    const say = (m) => ws.send(JSON.stringify(m));
    say({ type: 'create', name: NASTY });
    say({ type: 'join', code: NASTY, name: 'A' });
    say({ type: 'resume', code: NASTY, token: NASTY });
    say({ type: 'create', name: 'Ana' });
    say({ type: 'chat', ch: 'world', text: NASTY });
    say({ type: 'start' });
    say({ type: 'group', name: NASTY, members: [NASTY] });
    say({ type: 'cmd', req: 1, cmd: { type: NASTY } });
    say({ type: 'cmd', req: 2, cmd: { type: 'ration', on: true } });
    while (!got.some((m) => m.type === 'cmdResult' && m.req === 2)) await once(ws, 'message');
    assert.equal(got.find((m) => m.type === 'cmdResult' && m.req === 2).error, null, 'the game goes on');
    const health = await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
    assert.equal(health.games, 1);
    ws.terminate();
  } finally {
    child.kill();
  }
});

test('a game speed is one of the speeds on offer, not any name an object happens to have', () => {
  const t = clock();
  const rooms = new Rooms({ timers: t, now: t.now });
  const a = client(rooms);
  a.send({ type: 'create', name: 'A' });
  for (const speed of ['constructor', '__proto__', 'toString', 5]) a.send({ type: 'settings', speed });
  assert.equal(a.last('lobby').settings.speed, 'normal');
  a.send({ type: 'settings', speed: 'fast' });
  assert.equal(a.last('lobby').settings.speed, 'fast');
  assert.ok(SPEEDS.fast);
});

test('a game closes when the only player left in it had already lost their connection', () => {
  const t = clock();
  const rooms = new Rooms({ timers: t, now: t.now });
  const [a, b] = [client(rooms), client(rooms)];
  a.send({ type: 'create', name: 'A' });
  const { code } = a.last('joined');
  b.send({ type: 'join', code, name: 'B' });
  const { token } = b.last('joined');
  a.send({ type: 'start' });
  b.close();
  a.send({ type: 'leave' });
  assert.equal(rooms.stats.rooms, 1, 'it waits for B at first');
  assert.ok(t.waits().includes(20 * 60_000));
  const back = client(rooms);
  back.send({ type: 'resume', code, token });
  t.run();
  assert.equal(rooms.stats.rooms, 1, 'B came back: it stays open');
  back.close();
  t.run();
  assert.equal(rooms.stats.rooms, 0);
});

test('a flood of orders is turned down, and does not send everyone a new picture for each one', () => {
  const t = clock();
  const rooms = new Rooms({ timers: t, now: t.now });
  const [a, b] = [client(rooms), client(rooms)];
  a.send({ type: 'create', name: 'A' });
  b.send({ type: 'join', code: a.last('joined').code, name: 'B' });
  a.send({ type: 'start' });
  t.pass(1000);
  const before = [a.count('state'), b.count('state')];
  for (let i = 1; i <= 35; i++) a.send({ type: 'cmd', req: i, cmd: { type: 'ration', on: i % 2 === 1 } });
  assert.equal(a.count('cmdResult'), 35, 'every order gets an answer');
  assert.equal(a.inbox.filter((m) => m.type === 'cmdResult' && m.error === null).length, 30);
  assert.match(a.last('cmdResult').error, /Too many orders/);
  assert.equal(a.count('closed'), 0, 'the connection stays');
  assert.equal(a.count('state') - before[0], 1, 'the first order shows at once');
  t.run();
  assert.equal(a.count('state') - before[0], 2, 'and the rest together');
  assert.equal(b.count('state') - before[1], 1);
  assert.equal(a.last('state').you.ration, false, 'as things stand after the last order carried out');
  t.pass(11_000);
  a.send({ type: 'cmd', req: 99, cmd: { type: 'ration', on: true } });
  assert.equal(a.last('cmdResult').error, null, 'a moment later orders go through again');
});

test('when two leaders give orders at the same moment, each sees what the other did', () => {
  const t = clock();
  const rooms = new Rooms({ timers: t, now: t.now });
  const [a, b] = [client(rooms), client(rooms)];
  a.send({ type: 'create', name: 'A' });
  b.send({ type: 'join', code: a.last('joined').code, name: 'B' });
  a.send({ type: 'start' });
  t.pass(1000);
  a.send({ type: 'cmd', req: 1, cmd: { type: 'ration', on: true } });
  const seen = a.count('state');
  b.send({ type: 'cmd', req: 1, cmd: { type: 'policy', tax: 11 } });
  t.run();
  assert.equal(a.count('state'), seen + 1);
  assert.equal(a.last('state').countries[b.last('state').me].tax, 11);
});

test('one connection can only start a few games a minute', () => {
  const t = clock();
  const rooms = new Rooms({ timers: t, now: t.now });
  const a = client(rooms);
  for (let i = 0; i < 6; i++) a.send({ type: 'create', name: 'A' });
  assert.equal(a.count('joined'), 5);
  assert.equal(a.last('error').code, 'busy');
  t.pass(61_000);
  a.send({ type: 'create', name: 'A' });
  assert.equal(a.count('joined'), 6);
});

/* ---------- Solo saves ---------- */

test('a save leaves out what no one reads, and the game plays on exactly as it would have', () => {
  const g = Game.create({ seed: 12 });
  g.setLeader('fra', 'Ana');
  for (let w = 0; w < 40; w++) { g.tick(); g.drain(); }
  const full = JSON.stringify({ ...g.s, fresh: [] });
  const text = packSave(g.s, 3);
  assert.ok(text.length < full.length * 0.95, `smaller: ${text.length} of ${full.length}`);
  const packed = JSON.parse(text);
  assert.equal(packed.v, 3);
  assert.deepEqual(packed.state.countries.fra, JSON.parse(full).countries.fra, 'our own country is kept whole');
  assert.ok(g.s.countries.deu.inbox.length || g.s.countries.deu.history.debt.length, 'the running game keeps everything');

  const [a, b] = [new Game(JSON.parse(full)), new Game(packed.state)];
  for (let w = 0; w < 15; w++) {
    for (const x of [a, b]) { x.step(0.5); x.tick(); x.drain(); }
  }
  assert.equal(packSave(b.s, 3, 0), packSave(a.s, 3, 0));
});

test('a solo player is told when the game can no longer be saved, and when it can again', async () => {
  let full = true;
  const kept = new Map();
  globalThis.localStorage = {
    getItem: (k) => kept.get(k) ?? null,
    removeItem: (k) => kept.delete(k),
    setItem(k, v) { if (full) throw new Error('QuotaExceededError'); kept.set(k, v); },
  };
  try {
    const { LocalLink, loadSolo } = await import('../public/js/net.js');
    const said = [];
    const link = new LocalLink(() => {}, (s) => said.push(s));
    link.open({ name: 'Ana', pool: 7 });
    link.save();
    assert.deepEqual(said.filter((s) => s.startsWith('save')), ['save-failed'], 'once, not every week');
    full = false;
    link.save();
    assert.equal(said.at(-1), 'save-ok');
    assert.ok(Object.values(loadSolo().state.countries).some((c) => c.human?.name === 'Ana'));
    link.leave();
  } finally {
    delete globalThis.localStorage;
  }
});
