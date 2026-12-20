// New pipelines between any two countries: the route the computer finds, the consent of everyone on it, building,
// transit fees and transit closures, and the real pipelines carrying on as before.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import {
  findPipelineRoute, worldOf, pipelineShare, pipelineFlows, pipelineQuote, transitHolders, energyView, pipelineDef,
} from '../public/js/engine/energy.js';

function game(seed = 1, leader = 'deu') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}
// Let a country be answered for by the test, as a human leader would
const human = (s, ...ids) => { for (const id of ids) s.countries[id].human = { name: id }; };
const ownerOf = (s, id) => s.regions[id].ctrl;
const request = (s, by) => s.pipeRequests.filter((r) => r.by === by).at(-1);

test('the route finder goes round countries at war with either end and those we avoid', () => {
  const g = game();
  const s = g.s;
  const world = worldOf(s);
  const plain = findPipelineRoute(world, { seller: 'rus', buyer: 'deu', res: 'gas' });
  assert.ok(plain, 'a route from Russia to Germany');
  assert.equal(ownerOf(s, plain.from), 'rus');
  assert.equal(ownerOf(s, plain.to), 'deu');
  assert.ok(plain.km > 1000 && plain.km < 5000, `${plain.km} km`);
  assert.equal(plain.pts.length, plain.via.length + 2);
  for (const t of plain.transit) assert.ok(plain.via.some((r) => ownerOf(s, r) === t), `${t} holds part of the route`);

  // Whoever the plain route crosses first is now at war with Russia: the route must not touch its land
  const foe = plain.transit[0];
  assert.ok(foe, 'the plain route crosses another country');
  const warWorld = { ...world, war: (a, b) => (a === foe && b === 'rus') || (a === 'rus' && b === foe) };
  const round = findPipelineRoute(warWorld, { seller: 'rus', buyer: 'deu', res: 'gas' });
  assert.ok(round, 'there is still a way');
  assert.ok(!round.via.some((r) => ownerOf(s, r) === foe), `no province of ${foe} on the route`);
  assert.ok(!round.transit.includes(foe));

  // Avoiding everyone in between forces the line under the Baltic, as Nord Stream does
  const avoid = ['m-belarus', 'm-ukraine', 'pol', 'm-lithuania', 'm-latvia', 'm-estonia', 'fin', 'swe', 'dnk'];
  const stream = findPipelineRoute(world, { seller: 'rus', buyer: 'deu', res: 'gas', avoid });
  assert.ok(stream, 'an undersea route');
  assert.ok(stream.undersea && stream.seaKm > 300, `${stream.seaKm} km under the sea`);
  for (const t of stream.transit) assert.ok(!avoid.includes(t), `${t} was to be avoided`);
  assert.ok(stream.pts.some((p) => p[2] === 1), 'the undersea stretch is marked');

  // Overland only, with everyone avoided, there is no way
  assert.equal(findPipelineRoute(world, { seller: 'rus', buyer: 'deu', res: 'gas', avoid: [...avoid, 'm-georgia', 'm-azerbaijan', 'kaz', 'chn', 'm-mongolia', 'nor'], sea: false }), null);

  // Norway to Britain has no land route at all: it goes under the North Sea, crossing no one
  const north = findPipelineRoute(world, { seller: 'nor', buyer: 'gbr', res: 'gas' });
  assert.ok(north?.undersea, 'under the North Sea');
  assert.deepEqual(north.transit, []);

  // Longer and undersea lines cost more and take longer
  const q1 = pipelineQuote(plain, 'medium');
  const q2 = pipelineQuote(plain, 'large');
  assert.ok(q2.cost > q1.cost && q2.share > q1.share);
  assert.ok(q1.weeks >= 52 && q1.weeks <= 208);
});

test('a new pipeline needs the other end and every country on the way; it is built and then flows', () => {
  const g = game(2, 'deu');
  const s = g.s;
  const route = findPipelineRoute(worldOf(s), { seller: 'rus', buyer: 'deu', res: 'gas' });
  human(s, 'rus', ...route.transit);
  const before = pipelineShare(s, 'deu', 'gas');
  const cash = s.countries.deu.treasury;
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'rus', role: 'buy', size: 'medium', pay: 'us', fee: 0.6 }), null);
  const req = request(s, 'deu');
  assert.ok(req, 'the request is waiting');
  assert.deepEqual(Object.keys(req.answers).sort(), ['rus', ...route.transit].sort(), 'Russia and every transit country are asked');
  assert.equal(req.fee, 0.6);
  assert.ok(s.countries.rus.inbox.some((m) => m.kind === 'proposal' && /pipeline/.test(m.text)), 'Russia is told');
  assert.ok(s.countries.deu.treasury >= cash - 0.01, 'nothing is charged before everyone agrees');

  // Only those involved see it
  assert.ok(energyView(s, 'rus').pipeRequests.some((r) => r.id === req.id));
  assert.ok(!energyView(s, 'jpn').pipeRequests.some((r) => r.id === req.id));

  // Russia agrees, but the transit countries haven't yet: nothing is built
  assert.equal(g.command('rus', { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  assert.equal(g.command('rus', { type: 'pipelineAnswer', id: req.id, yes: true }), 'We have already answered.');
  assert.ok(s.pipeRequests.includes(req));
  assert.equal(g.command('jpn', { type: 'pipelineAnswer', id: req.id, yes: true }), 'No such request.', 'an outsider has no say');
  for (const t of route.transit.slice(0, -1)) assert.equal(g.command(t, { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  assert.ok(!s.pipelines.some((p) => p.def?.seller === 'rus' && p.def.buyers.includes('deu')), 'still waiting on the last');
  const last = route.transit.at(-1);
  const t0 = s.countries[last].treasury;
  assert.equal(g.command(last, { type: 'pipelineAnswer', id: req.id, yes: true }), null);

  const p = s.pipelines.find((x) => x.def?.seller === 'rus' && x.def.buyers.includes('deu'));
  assert.ok(p, 'work has started');
  assert.equal(p.status, 'building');
  assert.ok(!s.pipeRequests.includes(req));
  assert.ok(s.countries.deu.treasury < cash - req.cost * 0.4, 'Germany paid for it');
  assert.equal(pipelineDef(p.id, s).name, p.def.name, 'its definition is found from the state');

  // It opens when the work is done, and fuel flows to Germany past anything at sea
  p.left = 1;
  g.tick();
  assert.equal(p.status, 'open');
  assert.ok(pipelineFlows(s, p, 'deu'));
  assert.ok(pipelineShare(s, 'deu', 'gas') > before + 0.15, `share up from ${before} to ${pipelineShare(s, 'deu', 'gas')}`);

  // Each transit country is paid its fee while it flows
  const paid = p.paid ?? 0;
  g.tick();
  assert.ok((p.paid ?? 0) - paid > (0.6 / 52) * route.transit.length * 0.99, 'a week of fees');
  assert.ok(s.countries[last].treasury !== t0);

  // A transit country closes the flow through its land; only it can open it again
  assert.equal(g.command(last, { type: 'pipeline', id: p.id, shut: true }), null);
  assert.deepEqual(transitHolders(s, p.def).includes(last), true);
  assert.equal(pipelineFlows(s, p, 'deu'), false);
  assert.ok(pipelineShare(s, 'deu', 'gas') < before + 0.01, 'Germany loses that gas');
  const unpaid = p.paid;
  g.tick();
  assert.equal(p.paid, unpaid, 'no fees while it is closed');
  assert.equal(g.command('rus', { type: 'pipeline', id: p.id, shut: false }), null, 'the seller can reopen its own end');
  assert.equal(pipelineFlows(s, p, 'deu'), false, 'but the transit closure still stands');
  assert.equal(g.command(last, { type: 'pipeline', id: p.id, shut: false }), null);
  assert.ok(pipelineFlows(s, p, 'deu'));

  // Sabotage works on it too
  s.countries.jpn.treasury = 1000;
  for (let i = 0; i < 8 && p.status === 'open'; i++) g.command('jpn', { type: 'pipelineSabotage', id: p.id });
  assert.equal(p.status, 'sabotaged');
});

test('one refusal sinks the request, and it can be sent again round the country that refused', () => {
  const g = game(3, 'deu');
  const s = g.s;
  const route = findPipelineRoute(worldOf(s), { seller: 'rus', buyer: 'deu', res: 'gas' });
  human(s, 'rus', ...route.transit);
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'rus', role: 'buy', size: 'small', pay: 'us' }), null);
  const req = request(s, 'deu');
  const no = route.transit[0];
  assert.equal(g.command('rus', { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  assert.equal(g.command(no, { type: 'pipelineAnswer', id: req.id, yes: false }), null);
  assert.ok(req.failed, 'the request has failed');
  assert.deepEqual(req.failed.refused, [no]);
  assert.ok(s.countries.deu.inbox.some((m) => m.kind === 'bad' && m.text.includes(s.countries[no].name)), 'we are told who refused');
  assert.ok(!s.pipelines.some((p) => p.def?.seller === 'rus' && p.def.buyers.includes('deu')), 'nothing is built');
  assert.equal(g.command(route.transit.at(-1), { type: 'pipelineAnswer', id: req.id, yes: true }), 'No such request.', 'too late to answer');

  // Again, round the country that said no
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'rus', role: 'buy', size: 'small', pay: 'us', avoid: [no] }), null);
  const again = request(s, 'deu');
  assert.notEqual(again, req);
  assert.ok(!Object.hasOwn(again.answers, no), `${no} is not asked this time`);
  assert.ok(!again.def.via.some((r) => ownerOf(s, r) === no));

  // The proposer can withdraw it, and clear away the failed one
  assert.equal(g.command('deu', { type: 'pipelineCancel', id: again.id }), null);
  assert.equal(g.command('deu', { type: 'pipelineCancel', id: req.id }), null);
  assert.equal(s.pipeRequests.filter((r) => r.by === 'deu').length, 0);
});

test('computer-run countries answer for themselves, and an unanswered request expires', () => {
  const g = game(4, 'deu');
  const s = g.s;
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'nor', role: 'buy', size: 'medium', pay: 'split' }), null);
  const req = request(s, 'deu');
  assert.ok(Object.hasOwn(req.answers, 'nor'));
  g.tick();
  g.tick();
  const settled = req.failed || !s.pipeRequests.includes(req);
  assert.ok(settled, 'Norway and any transit countries have answered');
  if (!req.failed) {
    const p = s.pipelines.find((x) => x.def?.seller === 'nor' && x.def.buyers.includes('deu'));
    assert.ok(p, 'built when everyone agreed');
    assert.deepEqual(Object.keys(p.payers).sort(), ['deu', 'nor'], 'the cost is split');
  }

  // A human who never answers lets it lapse
  human(s, 'fra');
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'fra', role: 'sell', size: 'small' }), null);
  const lapsed = request(s, 'deu');
  for (let w = 0; w < 6; w++) g.tick();
  assert.ok(lapsed.failed && /no answer/.test(lapsed.failed.why), lapsed.failed?.why);
});

test('the real pipelines carry on as before, and a planned one needs the consent of those on its route', () => {
  const g = game(5, 'rus');
  const s = g.s;
  assert.ok(pipelineShare(s, 'chn', 'gas') > 0, 'Power of Siberia flows');
  const druzhba = s.pipelines.find((p) => p.id === 'druzhba');
  assert.ok(pipelineFlows(s, druzhba, 'deu'), 'Druzhba flows');
  assert.equal(druzhba.def, undefined, 'the real ones keep their definitions in the data');

  // Belarus, which Druzhba crosses, can close it; Russia can't open it again over its head
  assert.ok(transitHolders(s, pipelineDef('druzhba')).includes('m-belarus'));
  assert.equal(g.command('m-belarus', { type: 'pipeline', id: 'druzhba', shut: true }), null);
  assert.equal(pipelineFlows(s, druzhba, 'deu'), false);
  assert.match(g.command('jpn', { type: 'pipeline', id: 'druzhba', shut: true }), /Only whoever holds .*, or a country it crosses/);
  assert.equal(g.command('m-belarus', { type: 'pipeline', id: 'druzhba', shut: false }), null);
  assert.ok(pipelineFlows(s, druzhba, 'deu'));

  // Power of Siberia 2 crosses Mongolia: China and Mongolia must both agree
  human(s, 'chn', 'm-mongolia');
  assert.equal(g.command('rus', { type: 'pipelineBuild', id: 'pos2' }), null);
  const req = request(s, 'rus');
  assert.equal(req.project, 'pos2');
  assert.deepEqual(Object.keys(req.answers).sort(), ['chn', 'm-mongolia']);
  assert.equal(req.roles['m-mongolia'], 'transit');
  assert.equal(g.command('chn', { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  assert.ok(!s.pipelines.some((p) => p.id === 'pos2'));
  assert.equal(g.command('m-mongolia', { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  const pos2 = s.pipelines.find((p) => p.id === 'pos2');
  assert.equal(pos2?.status, 'building');
  assert.deepEqual(pos2.transit, ['m-mongolia']);
  assert.equal(pos2.def, undefined, 'a planned one keeps its definition in the data');
});

test('old saves without pipeline requests still load and tick', () => {
  const g = game(6, 'deu');
  delete g.s.pipeRequests;
  for (const p of g.s.pipelines) { delete p.closed; delete p.fee; }
  const back = new Game(JSON.parse(JSON.stringify(g.s)));
  back.tick();
  assert.ok(Array.isArray(back.s.pipeRequests));
  assert.ok(pipelineShare(back.s, 'chn', 'gas') > 0);
});
