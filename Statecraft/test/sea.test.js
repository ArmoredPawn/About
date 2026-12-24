// Armies crossing the sea: an army sent anywhere it can't reach over land takes ship by itself, sails slower than a
// fleet, and lands; enemy fleets on the way sink transports. No build-up, no command of the sea, no range limit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { createArmy, transportSpeed, BOARDING } from '../public/js/engine/military.js';
import { startWar } from '../public/js/engine/diplomacy.js';
import { fleetSpeed, PORTS, routeLength, seaRoute } from '../public/js/engine/navy.js';
import { holderAt, cellAt } from '../public/js/engine/land.js';

function game(seed = 3, leader = 'mys') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}
const army = (s, owner, region, troops = 50) => {
  assert.equal(createArmy(s, s.countries[owner], { region, troops }), null);
  return Object.values(s.armies).filter((a) => a.owner === owner && a.region === region).at(-1);
};
// Steps until the army lands (or a limit), noting when it put to sea
function voyage(g, a, weeks = 12) {
  const s = g.s;
  let sailed = null;
  for (let i = 1; i <= weeks * 8; i++) {
    g.step(0.125);
    if ((s.stepped ?? 0) >= 0.999) g.tick();
    if (!s.armies[a.id]) return { sailed, landed: null, gone: true };
    if (a.sea && sailed == null) sailed = i / 8;
    if (sailed != null && !a.sea) return { sailed, landed: i / 8 };
  }
  return { sailed, landed: null };
}

test('the Suez Canal connects the Mediterranean to the Red Sea', () => {
  const from = PORTS['egy-al'];
  const to = PORTS['sau-hj'];
  const route = seaRoute(from, to);
  assert.ok(route, 'there is a navigable route');
  assert.ok(routeLength(from, route) < 120, 'ships cross the canal instead of sailing around Africa');
});

test('an army sent to our own ground across the sea takes ship by itself and lands there', () => {
  const g = game();
  const s = g.s;
  const a = army(s, 'mys', 'mys-kl');
  // Kuala Lumpur to Sabah, on Borneo: no way over land
  assert.equal(g.command('mys', { type: 'armyOrder', id: a.id, kind: 'go', target: 'mys-sb' }), null);
  assert.match(a.status, /take ship/);
  const v = voyage(g, a);
  assert.ok(v.sailed != null, 'it put to sea');
  assert.ok(v.landed != null, 'and landed');
  assert.equal(a.region, 'mys-sb', 'on Borneo');
  assert.equal(a.troops, 50, 'with nobody in the way, nobody is lost');
});

test('troop transports are slower than warships: the crossing takes longer than a fleet would', () => {
  const g = game();
  const s = g.s;
  assert.ok(transportSpeed(s, 'mys') < fleetSpeed(s, 'mys') * 0.7, 'transports sail well below a fleet\'s speed');
  const a = army(s, 'mys', 'mys-kl');
  assert.equal(g.command('mys', { type: 'armyOrder', id: a.id, kind: 'go', target: 'mys-sb' }), null);
  for (let i = 0; i < 40 && !a.sea; i++) g.step(0.125);
  assert.ok(a.sea, 'at sea');
  const fleetWeeks = (a.sea.total - BOARDING) * transportSpeed(s, 'mys') / fleetSpeed(s, 'mys');
  assert.ok(a.sea.total > fleetWeeks + BOARDING * 0.99, `the army takes ${a.sea.total.toFixed(2)} weeks; a fleet would take ${fleetWeeks.toFixed(2)}`);
});

test('an army sent to an enemy coast across the sea lands and takes the beach: Malaysia to Sumatra', () => {
  const g = game();
  const s = g.s;
  startWar(s, 'mys', 'idn');
  const a = army(s, 'mys', 'mys-kl');
  assert.equal(g.command('mys', { type: 'armyOrder', id: a.id, kind: 'go', target: 'idn-sm' }), null);
  const v = voyage(g, a);
  assert.ok(v.landed != null, 'it lands');
  assert.equal(a.region, 'idn-sm', 'on Sumatra');
  assert.equal(holderAt(s, cellAt(a.x, a.y)), 'mys', 'and holds the beach');
  assert.ok(s.news.some((n) => /troops land in Sumatra/.test(n.text)), 'the world hears of it');
});

test('enemy fleets in the waters it crosses sink transports', () => {
  const g = game();
  const s = g.s;
  startWar(s, 'mys', 'idn');
  const a = army(s, 'mys', 'mys-kl', 80);
  assert.equal(g.command('mys', { type: 'armyOrder', id: a.id, kind: 'go', target: 'idn-sm' }), null);
  for (let i = 0; i < 40 && !a.sea; i++) g.step(0.125);
  assert.ok(a.sea, 'at sea');
  // A strong Indonesian fleet right where the transports are
  const f = Object.values(s.fleets).find((x) => x.owner === 'idn');
  assert.ok(f, 'Indonesia has a fleet');
  Object.assign(f, { x: a.x, y: a.y, route: [], ships: 40 });
  const men = a.troops;
  g.step(0.125);
  assert.ok(a.troops < men, `men lost at sea (${(men - a.troops).toFixed(1)}K)`);
});

test('an army with no port on its side to sail from is refused, and no war is started over it', () => {
  const g = game(5, 'che');
  const s = g.s;
  s.countries.che.warCases = { gbr: { ready: 0, until: 99999, since: 0 } };
  const a = army(s, 'che', Object.keys(s.regions).find((id) => id.startsWith('che-')));
  const err = g.command('che', { type: 'armyOrder', id: a.id, kind: 'attack', target: 'gbr-ln', declare: true });
  assert.match(err ?? '', /no port/);
  assert.equal(s.wars.length, 0, 'an impossible attack does not start a war');
});
