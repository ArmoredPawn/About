import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { buildTrack, TRACKS } from '../public/js/tracks.js';
import { BoatPhysics } from '../public/js/physics.js';

globalThis.window ??= { addEventListener() {} };
const { Game } = await import('../public/js/game.js');

const noop = () => {};
const stub = (props = {}) => new Proxy(props, { get: (o, k) => (k in o ? o[k] : noop) });
const players = [
  { id: 'a', name: 'A', color: '#00f5d4', model: 'viper' },
  { id: 'b', name: 'B', color: '#ff0054', model: 'mako' },
];

function newGame({ isHost = true, bots = 2, online = true } = {}) {
  const game = new Game(stub(), stub({ isHost }), stub());
  game.initRace('coral_atoll', 'mayhem', 1, bots, 7, players, 'a', online);
  return game;
}

// Puts a boat on the centreline and lets it notice where it is
function place(boat, track, index, side = 0) {
  const n = track.path.points.length;
  const p = track.path.points[((index % n) + n) % n];
  boat.x = p.x + p.nx * side;
  boat.y = p.y + p.ny * side;
  boat.updateRaceProgress(track);
}

test('Progress always rises along the course, and laps count at the finish line', () => {
  for (const id of Object.keys(TRACKS)) {
    const track = buildTrack(id, 'standard', 1);
    const n = track.path.points.length;
    const boat = new BoatPhysics();
    let last = -Infinity;
    for (let i = -15; i <= 2 * n + 2; i++) {
      place(boat, track, i, 60 * Math.sin(i / 9));
      assert.ok(boat.progress > last, `${id}: progress fell at sample ${i}`);
      last = boat.progress;
      if (i % n < n - 1 && i % n > 1) assert.equal(boat.lap, Math.floor(i / n) + 1, `${id}: wrong lap at sample ${i}`);
    }
    assert.equal(boat.lap, 3);
  }
});

test('Reversing off the grid does not gain places', () => {
  const track = buildTrack('coral_atoll', 'standard', 1);
  const boat = new BoatPhysics();
  for (let i = -4; i > -30; i--) {
    place(boat, track, i);
    assert.ok(boat.progress < 0);
  }
});

test('The boat in front ranks first, even between the same two checkpoints', () => {
  const game = newGame();
  place(game.localBoat.physics, game.track, 5);
  place(game.remoteBoats.get('b').physics, game.track, 8);
  place(game.botRacers[0].physics, game.track, 11);
  place(game.botRacers[1].physics, game.track, 2);
  assert.deepEqual(game.standings().map(b => b.id), ['bot_1', 'b', 'a', 'bot_2']);
});

test('Finishers rank by time, ahead of anyone still racing', () => {
  const game = newGame();
  game.localBoat.finishTime = 61;
  game.recordFinish({ id: 'b', totalTime: 60.5, stats: { maxSpeed: 1, obstaclesHit: 2 } });
  game.botRacers[0].physics.progress = 1e9;
  assert.deepEqual(game.standings().map(b => b.id), ['b', 'a', 'bot_1', 'bot_2']);
});

test('Guests see the bots where the host has them', () => {
  const host = newGame();
  const guest = newGame({ isHost: false });
  assert.equal(host.simulatesBots(), true);
  assert.equal(guest.simulatesBots(), false);
  const bot = host.botRacers[1];
  place(bot.physics, host.track, 40);
  bot.finishTime = 33;
  const bots = host.botRacers.map(b => ({ ...host.packBoat(b.physics), finishTime: b.finishTime, stats: b.stats }));
  guest.syncRemoteBoat('b', { ...host.packBoat(host.localBoat.physics), bots });
  assert.equal(guest.botRacers[1].physics.progress, bot.physics.progress);
  assert.equal(guest.botRacers[1].finishTime, 33);
});

test('Bots only take free grid slots', () => {
  assert.equal(newGame({ bots: 8 }).botRacers.length, 6);
});

test('Server: results carry real times, and leavers do not hold up the race', async (t) => {
  const port = 34567;
  const server = spawn(process.execPath, ['server.js'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, PORT: String(port) },
  });
  t.after(() => server.kill());
  await once(server.stdout, 'data');

  const connect = async () => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    const inbox = [];
    const waiting = [];
    ws.on('message', (raw) => {
      inbox.push(JSON.parse(raw));
      waiting.splice(0).forEach(f => f());
    });
    await once(ws, 'open');
    return {
      ws,
      send: (m) => ws.send(JSON.stringify(m)),
      async next(type) {
        for (;;) {
          const i = inbox.findIndex(m => m.type === type);
          if (i >= 0) return inbox.splice(i, 1)[0];
          await new Promise(r => waiting.push(r));
        }
      },
    };
  };

  const [a, b, c] = [await connect(), await connect(), await connect()];
  t.after(() => [a, b, c].forEach(p => p.ws.terminate()));
  a.send({ type: 'create_room', name: 'A', color: '"><img src=x>' });
  const { code, roomState } = await a.next('room_joined');
  assert.equal(roomState.players[0].color, '#00e5ff');
  b.send({ type: 'join_room', code, name: 'B' });
  const { playerId: bId } = await b.next('room_joined');
  c.send({ type: 'join_room', code, name: 'C' });
  await c.next('room_joined');

  a.send({ type: 'start_race' });
  assert.equal((await b.next('race_starting')).countdownMs, 3500);
  await b.next('race_started');
  a.send({ type: 'finish_race', totalTime: 50.25, bestLap: 24, stats: { maxSpeed: 600 } });
  assert.equal((await b.next('player_finished')).entry.totalTime, 50.25);
  b.send({ type: 'finish_race', totalTime: 49.5, bestLap: 23 });
  await b.next('player_finished');
  c.ws.close();
  const { results } = await b.next('race_finished');
  assert.deepEqual(results.map(r => [r.rank, r.name, r.totalTime]), [[1, 'B', 49.5], [2, 'A', 50.25]]);

  a.ws.close();
  let left = await b.next('player_left');
  while (left.name !== 'A') left = await b.next('player_left');
  assert.equal(left.roomState.hostId, bId);
});
