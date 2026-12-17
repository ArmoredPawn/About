// Asking several neutral countries at once to let one army through: it sets off over land once the last agrees.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { respond } from '../public/js/engine/diplomacy.js';

// France at war with Russia, an army in eastern France. Kaliningrad lies beyond Germany and Poland.
function setup() {
  const g = Game.create({ seed: 61 });
  g.setLeader('fra', 'Tester');
  const s = g.s;
  s.countries.fra.warCases = { rus: { ready: 0, until: 99999, since: 0 } };
  assert.equal(g.command('fra', { type: 'war', target: 'rus', goal: 'conquest' }), null);
  assert.equal(g.command('fra', { type: 'armyCreate', region: 'fra-es', troops: 60, tanks: 0 }), null);
  const army = Object.values(s.armies).find((a) => a.owner === 'fra');
  // Human leaders answer for themselves, so the computer doesn't answer for them in the test
  s.countries.deu.human = { name: 'Berlin' };
  s.countries.pol.human = { name: 'Warsaw' };
  const ask = (to) => {
    assert.equal(g.command('fra', { type: 'propose', to, kind: 'access', terms: { army: army.id, target: 'rus-kl' } }), null);
    return Object.values(s.proposals).find((p) => p.kind === 'access' && p.to === to).id;
  };
  const last = () => s.countries.fra.inbox.at(-1).text;
  return { g, s, army, ask, last };
}

test('an army sent round by sea switches to the land route only once every country asked has agreed', () => {
  const { g, army, ask, last } = setup();
  assert.equal(g.command('fra', { type: 'armyOrder', id: army.id, kind: 'go', target: 'rus-kl' }), null);
  assert.ok(army.op.voyage, 'Germany and Poland are in the way: it goes round by sea');
  const de = ask('deu');
  const pl = ask('pol');
  assert.equal(respond(g.s, 'deu', de, true), null);
  assert.match(last(), /Germany granted access\. Once Poland agrees too, .+ takes the land route\./);
  assert.ok(army.op.voyage, 'still on its way by sea while Poland thinks it over');
  assert.equal(respond(g.s, 'pol', pl, true), null);
  assert.match(last(), /Poland granted access: .+ is on its way\./);
  assert.ok(!army.op.voyage, 'now over land');
  assert.equal(army.op.target, 'rus-kl');
});

test('an army waiting for access waits for the last answer, with no warning', () => {
  const { s, army, ask, last } = setup();
  const de = ask('deu');
  const pl = ask('pol');
  assert.equal(respond(s, 'deu', de, true), null);
  assert.match(last(), new RegExp(`Germany granted access\\. ${army.name} waits for Poland's answer\\.`));
  assert.ok(!s.countries.fra.inbox.some((m) => /still can't reach/.test(m.text)), 'no warning');
  assert.notEqual(army.op?.target, 'rus-kl', 'it hasn\'t set off yet');
  assert.equal(respond(s, 'pol', pl, true), null);
  assert.match(last(), /Poland granted access: .+ is on its way\./);
  assert.equal(army.op.target, 'rus-kl');
  assert.ok(!army.op.voyage, 'over land');
});
