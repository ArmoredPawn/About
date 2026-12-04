// An army is as strong as the men it has: no hidden organisation, and no threshold below which it is "spent".
// Fighting, hunger and encirclement cost men; some of the wounded come back; only the odds decide a battle.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { createArmy, militaryTick, armyAttackEstimate } from '../public/js/engine/military.js';
import { startWar } from '../public/js/engine/diplomacy.js';
import { CELLS_OF, holderAt } from '../public/js/engine/land.js';

function game(seed = 1, leader = 'deu') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}
const army = (s, owner, region, troops = 40) => {
  assert.equal(createArmy(s, s.countries[owner], { region, troops }), null);
  return Object.values(s.armies).filter((a) => a.owner === owner && a.region === region).at(-1);
};

test('an army has no organisation: its fighting power is its men', () => {
  const g = game(1);
  const s = g.s;
  const a = army(s, 'deu', 'deu-be', 80);
  assert.equal(a.org, undefined, 'no organisation');
  assert.equal(a.full, 80, 'it remembers the men it was formed with, to show its losses');
  const whole = armyAttackEstimate(s, a, 'pol-wp');
  a.troops = 40;
  assert.ok(Math.abs(armyAttackEstimate(s, a, 'pol-wp') / whole - 0.5) < 1e-9, 'half the men, half the punch');
  // Reinforced, the new men fill the gaps in its ranks
  assert.equal(g.command('deu', { type: 'armyReinforce', id: a.id, troops: 40 }) ?? null, null);
  assert.equal(a.full, 80);
  const view = g.view('deu').armies.find((x) => x.id === a.id);
  assert.equal(view.org, undefined, 'the army card shows no organisation');
});

test('a battered army fights exactly as hard as a fresh one with the same men', () => {
  // The same battle twice, the only difference being that one defender has already lost half its men
  const battle = (battered) => {
    const g = game(5);
    const s = g.s;
    startWar(s, 'deu', 'pol');
    const d = army(s, 'deu', 'deu-be', 150);
    const p = army(s, 'pol', 'pol-wp', 60);
    if (battered) p.full = 120;
    p.op = { kind: 'hold', target: p.region, at: [p.x, p.y], aggr: 'balanced' };
    s.countries.pol.human = { name: 'Warsaw' };
    assert.equal(g.command('deu', { type: 'armyOrder', id: d.id, kind: 'attack', enemy: p.id }), null);
    for (let i = 0; i < 24; i++) g.step(0.125);
    const taken = [...CELLS_OF['pol-wp']].filter((i) => holderAt(s, i) === 'deu').length;
    return { taken, polish: s.armies[p.id]?.troops ?? 0, german: d.troops, fought: Boolean(s.battles && Object.keys(s.battles).length) || taken > 0 };
  };
  const fresh = battle(false);
  const battered = battle(true);
  assert.ok(fresh.fought, 'they fight');
  assert.deepEqual(battered, fresh, 'the same ground lost and the same losses on both sides');
});

test('hunger, no fuel and encirclement never weaken an army: they cost it men and tanks', () => {
  const g = game(6);
  const s = g.s;
  startWar(s, 'deu', 'pol');
  const a = army(s, 'deu', 'deu-be', 100);
  a.tanks = 200;
  const fit = armyAttackEstimate(s, a, 'pol-wp');
  // Starving, out of fuel and surrounded: it still fights as the men and tanks it has
  a.supply = 0.1;
  s.countries.deu.short = { ...(s.countries.deu.short ?? {}), oil: 1 };
  a.pocket = 'pk-test';
  assert.ok(Math.abs(armyAttackEstimate(s, a, 'pol-wp') - fit) < 1e-9, 'the same fighting power');
  a.pocket = null;
  // But the week costs it men and tanks
  const men = a.troops;
  const tanks = a.tanks;
  militaryTick(s);
  a.supply = 0.1;
  assert.ok(a.troops < men, `men lost to hunger (${(men - a.troops).toFixed(1)}K)`);
  assert.ok(a.tanks < tanks, `tanks abandoned for want of fuel (${Math.round(tanks - a.tanks)})`);
});

test('battle costs both sides men, and some of the wounded come back to the ranks', () => {
  const g = game(2);
  const s = g.s;
  startWar(s, 'deu', 'pol');
  const d = army(s, 'deu', 'deu-be', 120);
  const p = army(s, 'pol', 'pol-wp', 60);
  p.op = { kind: 'hold', target: p.region, at: [p.x, p.y], aggr: 'balanced' };
  s.countries.pol.human = { name: 'Warsaw' };
  assert.equal(g.command('deu', { type: 'armyOrder', id: d.id, kind: 'attack', enemy: p.id }), null);
  for (let i = 0; i < 40 && !d.battle; i++) g.step(0.125);
  assert.ok(d.battle, 'they fight');
  for (let i = 0; i < 4; i++) g.step(0.125);
  assert.ok(d.troops < 120 && (!s.armies[p.id] || p.troops < 60), 'both sides lose men');
  assert.ok(d.wounded > 0, `the attacker has wounded (${d.wounded.toFixed(1)}K)`);
  // Out of the battle and supplied, the wounded come back over the next weeks
  d.battle = null;
  d.supply = 1;
  const men = d.troops;
  const wounded = d.wounded;
  militaryTick(s);
  if (s.armies[d.id]) {
    assert.ok(d.troops > men * 0.99 && d.wounded < wounded, `wounded rejoin (${(wounded - d.wounded).toFixed(2)}K back)`);
  }
});

test('a huge army overwhelms a small one within days, and losses show in the counts', () => {
  for (const small of [10, 100]) {
    const g = game(3);
    const s = g.s;
    startWar(s, 'deu', 'pol');
    s.countries.deu.troops += 5000;
    const big = army(s, 'deu', 'deu-be', 4000);
    const p = army(s, 'pol', 'pol-wp', small);
    p.op = { kind: 'hold', target: p.region, at: [p.x, p.y], aggr: 'balanced' };
    s.countries.pol.human = { name: 'Warsaw' };
    assert.equal(g.command('deu', { type: 'armyOrder', id: big.id, kind: 'attack', enemy: p.id }), null);
    let i = 0;
    for (; i < 16 && s.armies[p.id]; i++) g.step(0.125);
    assert.ok(!s.armies[p.id], `${small}K against 4M is gone within two weeks (took ${i} steps)`);
    assert.ok(big.troops > 3900, `the big army barely notices (${big.troops.toFixed(0)}K left)`);
    const told = s.news.filter((n) => n.text.includes('overwhelmed'));
    assert.equal(told.length, 1, 'its end is reported once');
    const texts = s.news.filter((n) => n.kind === 'war').map((n) => `${n.w}|${n.text}`);
    assert.equal(new Set(texts).size, texts.length, 'no report from the front appears twice in a week');
  }
});

test('a small army that attacks a huge one is shredded, and the huge one barely notices', () => {
  const g = game(4);
  const s = g.s;
  startWar(s, 'deu', 'pol');
  s.countries.deu.troops += 3000;
  s.countries.pol.troops += 300;
  const big = army(s, 'deu', 'deu-be', 3000);
  const small = army(s, 'pol', 'pol-wp', 200);
  s.countries.pol.human = { name: 'Warsaw' };
  assert.equal(g.command('pol', { type: 'armyOrder', id: small.id, kind: 'attack', enemy: big.id }), null);
  let fought = false;
  for (let i = 0; i < 12; i++) { g.step(0.125); fought ||= Boolean(big.battle); }
  assert.ok(fought, 'they fight');
  assert.ok(!s.armies[small.id] || small.troops < 40, `the attackers are cut to pieces (${(s.armies[small.id]?.troops ?? 0).toFixed(0)}K left of 200K)`);
  assert.ok(big.troops > 2995, `the defenders lose almost nothing (${(3000 - big.troops).toFixed(1)}K)`);
});

test('the square law: 3 million men destroy 200,000 for the loss of a few thousand', () => {
  const g = game(8);
  const s = g.s;
  startWar(s, 'deu', 'pol');
  s.countries.deu.troops += 3000;
  const big = army(s, 'deu', 'deu-be', 3000);
  const p = army(s, 'pol', 'pol-wp', 200);
  p.op = { kind: 'hold', target: p.region, at: [p.x, p.y], aggr: 'balanced' };
  s.countries.pol.human = { name: 'Warsaw' };
  assert.equal(g.command('deu', { type: 'armyOrder', id: big.id, kind: 'attack', enemy: p.id }), null);
  let i = 0;
  for (; i < 7 && s.armies[p.id]; i++) g.step(0.125);
  assert.ok(!s.armies[p.id], `200K against 3M are gone within days (${i} steps)`);
  assert.ok(3000 - big.troops < 10, `the attacker loses under 10,000 men (${(3000 - big.troops).toFixed(1)}K)`);
});

test('a huge army destroys a small one for almost nothing, and is not worn down just for being big', () => {
  const g = game(5, 'rus');
  const s = g.s;
  g.tick();
  const c = s.countries.rus;
  for (const a of Object.values(s.armies)) if (a.owner === 'rus' || a.owner === 'kaz') delete s.armies[a.id];
  // Eighty million men, far more than Russia's war industry can keep supplied
  c.troops += 80000;
  const big = army(s, 'rus', 'rus-ur', 80000);
  const kz = Object.keys(s.regions).find((r) => r.startsWith('kaz-'));
  s.countries.kaz.troops = Math.max(s.countries.kaz.troops, 300);
  const small = army(s, 'kaz', kz, 200);
  c.warCases = { kaz: { ready: 0, until: 99999, since: 0 } };
  assert.equal(g.command('rus', { type: 'war', target: 'kaz' }), null);
  assert.equal(g.command('rus', { type: 'armyOrder', id: big.id, kind: 'attack', enemy: small.id }), null);
  for (let w = 0; w < 2 && s.armies[small.id]; w++) { for (let i = 0; i < 8; i++) g.step(0.125); g.tick(); }
  assert.ok(!s.armies[small.id], 'the 200,000 are destroyed');
  assert.ok(c.logistics.factories < 0.1, 'more men than the factories can supply');
  assert.ok(big.troops > 80000 * 0.995, `the 80 million barely lose a man (${Math.round(80000 - big.troops)}K lost)`);
});
