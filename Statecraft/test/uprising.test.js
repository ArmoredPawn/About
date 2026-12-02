// A conquered province rises up. A strong enough garrison puts the uprising down on its own; a weak one doesn't,
// and the ruler is warned, weeks ahead, before the province breaks away.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { startWar, makePeace } from '../public/js/engine/diplomacy.js';
import { startRevolt } from '../public/js/engine/government.js';

function conquered(troops) {
  const g = Game.create({ seed: 1 });
  g.setLeader('deu', 'Tester');
  const s = g.s;
  const take = Object.values(s.regions).filter((r) => r.owner === 'pol').map((r) => r.id).slice(0, 2);
  startWar(s, 'deu', 'pol');
  makePeace(s, 'deu', 'pol', { cede: take.map((region) => ({ region, to: 'deu' })) });
  const reg = s.regions[take[0]];
  g.tick();
  if (troops != null) s.countries.deu.troops = troops;
  startRevolt(s, reg, 'test');
  for (let w = 0; w < 14 && reg.ctrl === 'deu'; w++) g.tick();
  return { s, reg };
}

test('the garrison of a strong country puts down an uprising in a conquered province', () => {
  const { reg } = conquered();
  assert.equal(reg.ctrl, 'deu', 'the province is still ours');
  assert.equal(reg.revolt, null, 'the uprising is over');
});

test('a province about to break away is warned about weeks ahead', () => {
  const { s, reg } = conquered(25);
  assert.equal(reg.ctrl, 'pol', 'with too few troops, it goes back to Poland');
  const warnings = s.countries.deu.inbox.filter((x) => x.text.includes('will break away'));
  assert.deepEqual(warnings.map((x) => x.text.match(/in (\d) week/)[1]), ['4', '2', '1'], 'a countdown of warnings');
  assert.match(warnings[0].text, /Send an army of at least \d+K/);
});
