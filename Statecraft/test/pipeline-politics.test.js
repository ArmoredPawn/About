// Pipeline politics: transit-fee demands (paid, refused, built round, hit back at), siphoning and how it is found
// out, enlarging a pipeline with the consent of those it crosses, LNG terminals and the gas they let in by sea, and
// the computer building round a strait a rival has closed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import {
  pipelineShare, pipelineFlows, energyView, transitFee, aiEnergy, gasBySea, lngImportCap, gasImportReach, findPipelineRoute, worldOf,
} from '../public/js/engine/energy.js';
import { sanctioning } from '../public/js/engine/core.js';

function game(seed = 1, leader = 'deu') {
  const g = Game.create({ seed });
  g.setLeader(leader, 'Tester');
  return g;
}
const human = (s, ...ids) => { for (const id of ids) s.countries[id].human = { name: id }; };
const pipe = (s, id) => s.pipelines.find((p) => p.id === id);
const decision = (s, cid, key) => (s.countries[cid].decisions ?? []).find((d) => d.key === key);

test('a transit country demands a higher fee: paid, the new fee flows to it each week', () => {
  const g = game(11, 'rus');
  const s = g.s;
  human(s, 'm-belarus');
  const druzhba = pipe(s, 'druzhba');
  assert.equal(transitFee(druzhba, 'm-belarus'), 0, 'no fee to begin with');
  assert.match(g.command('jpn', { type: 'pipelineFee', id: 'druzhba', fee: 1 }), /Only a country the pipeline crosses/);
  assert.equal(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 0.8 }), null);
  assert.match(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 1 }), /still waiting/);
  // Russia, the seller of a real pipeline, pays the fees and must answer
  const d = decision(s, 'rus', 'pipeFee');
  assert.ok(d, 'Russia is asked');
  assert.deepEqual(d.options.map((o) => o.id), ['pay', 'refuse', 'reroute', 'retaliate']);
  assert.ok(energyView(s, 'deu').pipeDisputes.length === 1, 'a buyer sees the dispute');
  assert.ok(energyView(s, 'jpn').pipeDisputes.length === 0, 'an outsider does not');
  assert.equal(g.command('rus', { type: 'decide', id: d.id, option: 'pay' }), null);
  assert.equal(transitFee(druzhba, 'm-belarus'), 0.8);
  assert.equal(s.pipeDisputes.length, 0);
  const by = s.countries['m-belarus'].treasury;
  const paid = druzhba.paid ?? 0;
  g.tick();
  assert.ok((druzhba.paid ?? 0) - paid >= 0.8 / 52 - 1e-9, 'a week of the new fee is paid');
  assert.ok(s.countries['m-belarus'].treasury > by - 5, 'Belarus is paid');
  assert.match(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 1.5 }), /only recently/, 'no new demand for half a year');
});

test('a computer-run payer pays a small rise; a refused demand can end with the pipeline closed', () => {
  const g = game(12, 'deu');
  const s = g.s;
  human(s, 'm-belarus');
  // Russia, run by the computer, pays a modest rise from a country it gets on with
  assert.equal(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 0.4 }), null);
  assert.equal(transitFee(pipe(s, 'druzhba'), 'm-belarus'), 0.4);

  // Human against human: Russia refuses, and Belarus closes its stretch
  human(s, 'rus');
  pipe(s, 'druzhba').asked['m-belarus'] = -100;
  assert.equal(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 3 }), null);
  const d = decision(s, 'rus', 'pipeFee');
  assert.equal(g.command('rus', { type: 'decide', id: d.id, option: 'refuse' }), null);
  assert.equal(transitFee(pipe(s, 'druzhba'), 'm-belarus'), 0.4, 'the old fee stands');
  const back = decision(s, 'm-belarus', 'pipeRefused');
  assert.ok(back, 'Belarus chooses what to do next');
  assert.equal(g.command('m-belarus', { type: 'decide', id: back.id, option: 'close' }), null);
  assert.equal(pipelineFlows(s, pipe(s, 'druzhba'), 'deu'), false, 'Druzhba is closed');

  // Retaliation: sanctions on the transit country
  assert.equal(g.command('m-belarus', { type: 'pipeline', id: 'druzhba', shut: false }), null);
  pipe(s, 'druzhba').asked['m-belarus'] = -100;
  assert.equal(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 4 }), null);
  const d2 = decision(s, 'rus', 'pipeFee');
  assert.equal(g.command('rus', { type: 'decide', id: d2.id, option: 'retaliate' }), null);
  assert.ok(sanctioning(s, 'rus', 'm-belarus'), 'Russia sanctions Belarus');

  // A computer-run transit country that is broke closes it when refused
  delete s.countries['m-belarus'].human;
  s.countries['m-belarus'].decisions = [];
  s.countries['m-belarus'].treasury = -5;
  pipe(s, 'druzhba').asked['m-belarus'] = -100;
  assert.equal(g.command('m-belarus', { type: 'pipelineFee', id: 'druzhba', fee: 5 }), null);
  const d3 = decision(s, 'rus', 'pipeFee');
  assert.equal(g.command('rus', { type: 'decide', id: d3.id, option: 'refuse' }), null);
  assert.ok(pipe(s, 'druzhba').closed.includes('m-belarus'), 'closed by the computer');
});

test('refusing by building round the transit country proposes a new route that avoids it', () => {
  const g = game(13, 'deu');
  const s = g.s;
  const route = findPipelineRoute(worldOf(s), { seller: 'rus', buyer: 'deu', res: 'gas' });
  human(s, 'rus', ...route.transit);
  assert.equal(g.command('deu', { type: 'pipelinePropose', res: 'gas', partner: 'rus', role: 'buy', size: 'small', pay: 'us', fee: 0.2 }), null);
  const req = s.pipeRequests.at(-1);
  for (const cid of Object.keys(req.answers)) assert.equal(g.command(cid, { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  const p = s.pipelines.find((x) => x.def?.seller === 'rus' && x.def.buyers.includes('deu'));
  p.status = 'open';
  const t = route.transit[0];
  assert.equal(g.command(t, { type: 'pipelineFee', id: p.id, fee: 2 }), null);
  const d = decision(s, 'deu', 'pipeFee');
  assert.ok(d, 'Germany paid to build it, so it answers');
  s.countries.deu.treasury = 1000;
  assert.equal(g.command('deu', { type: 'decide', id: d.id, option: 'reroute' }), null);
  const again = s.pipeRequests.filter((r) => r.by === 'deu' && !r.failed).at(-1);
  assert.ok(again && again !== req, 'a new request went out');
  assert.ok(!Object.hasOwn(again.answers, t), `${t} is not on the new route`);
  assert.deepEqual(again.avoid, [t]);
});

test('siphoning: the buyers get less, the transit country gains, and the meters find it out', () => {
  const g = game(14, 'deu');
  const s = g.s;
  human(s, 'm-belarus');
  const druzhba = pipe(s, 'druzhba');
  g.tick();
  const before = pipelineShare(s, 'deu', 'oil');
  const stock = s.countries['m-belarus'].stock.oil ?? 0;
  assert.equal(g.command('m-belarus', { type: 'pipelineSiphon', id: 'druzhba', on: true }), null);
  assert.ok(pipelineShare(s, 'deu', 'oil') < before - 0.05, `Germany's pipeline oil falls from ${before} to ${pipelineShare(s, 'deu', 'oil')}`);
  // Germany doesn't know who it is yet
  assert.deepEqual(energyView(s, 'deu').pipelines.find((p) => p.id === 'druzhba').siphon, []);
  assert.equal(energyView(s, 'm-belarus').pipelines.find((p) => p.id === 'druzhba').siphon[0].by, 'm-belarus');
  assert.deepEqual(energyView(s, 'jpn').pipelines.find((p) => p.id === 'druzhba').siphon, [], 'an outsider sees nothing');
  g.tick();
  assert.ok(druzhba.siphon['m-belarus'].taken > 0, 'Belarus has taken some oil');
  assert.ok((s.countries['m-belarus'].stock.oil ?? 0) > stock - 1, 'into its own stock');
  // Some weeks on, the buyers suspect; then it is found out
  druzhba.siphon['m-belarus'].since = s.week - 3;
  assert.equal(energyView(s, 'deu').pipelines.find((p) => p.id === 'druzhba').siphon[0].suspected, true);
  druzhba.siphon['m-belarus'].since = s.week - 20;
  g.tick();
  assert.ok(druzhba.siphon['m-belarus'].found != null, 'found out');
  assert.ok(s.news.some((n) => /siphoning oil from the Druzhba/.test(n.text)), 'it makes the news');
  assert.equal(energyView(s, 'deu').pipelines.find((p) => p.id === 'druzhba').siphon[0].by, 'm-belarus', 'now Germany knows who');
  // It stops, and the oil flows in full again
  assert.equal(g.command('m-belarus', { type: 'pipelineSiphon', id: 'druzhba', on: false }), null);
  assert.ok(Math.abs(pipelineShare(s, 'deu', 'oil') - before) < 1e-9);
});

test('enlarging a pipeline needs the consent of the countries it crosses, keeps it flowing and raises its share', () => {
  const g = game(15, 'deu');
  const s = g.s;
  human(s, 'm-belarus');
  const druzhba = pipe(s, 'druzhba');
  const before = pipelineShare(s, 'deu', 'oil');
  assert.match(g.command('jpn', { type: 'pipelineEnlarge', id: 'druzhba' }), /Only the seller or a buyer/);
  const cash = s.countries.deu.treasury;
  assert.equal(g.command('deu', { type: 'pipelineEnlarge', id: 'druzhba' }), null);
  const req = s.pipeRequests.at(-1);
  assert.equal(req.kind, 'enlarge');
  assert.deepEqual(Object.keys(req.answers), ['m-belarus'], 'Belarus must agree again');
  assert.equal(druzhba.enlarging, undefined, 'nothing happens before it agrees');
  assert.ok(s.countries.deu.treasury >= cash - 0.01);
  assert.equal(g.command('m-belarus', { type: 'pipelineAnswer', id: req.id, yes: true }), null);
  assert.ok(druzhba.enlarging, 'work has started');
  assert.ok(s.countries.deu.treasury < cash, 'Germany paid');
  assert.ok(pipelineFlows(s, druzhba, 'deu'), 'oil keeps flowing during the work');
  assert.match(g.command('deu', { type: 'pipelineEnlarge', id: 'druzhba' }), /already being enlarged/);
  druzhba.enlarging.left = 1;
  g.tick();
  assert.equal(druzhba.enlarging, undefined);
  assert.equal(druzhba.extra, 0.1);
  assert.ok(pipelineShare(s, 'deu', 'oil') > before + 0.09, 'Germany gets more by pipeline');
  assert.equal(energyView(s, 'deu').pipelines.find((p) => p.id === 'druzhba').share, 0.35);

  // A refusal stops it
  assert.equal(g.command('deu', { type: 'pipelineEnlarge', id: 'druzhba' }), null);
  const no = s.pipeRequests.at(-1);
  assert.equal(g.command('m-belarus', { type: 'pipelineAnswer', id: no.id, yes: false }), null);
  assert.ok(no.failed);
  assert.equal(druzhba.enlarging, undefined);
});

test('LNG: sea-borne gas needs terminals at both ends; an importer without one goes short until it builds one', () => {
  const g = game(16, 'jpn');
  const s = g.s;
  assert.ok(gasBySea(s, 'm-qatar', 'jpn'), 'Qatar to Japan by sea');
  assert.ok(gasBySea(s, 'usa', 'deu'), 'American LNG to Germany');
  assert.equal(gasBySea(s, 'irn', 'jpn'), false, 'Iran has no export terminal');
  assert.equal(gasBySea(s, 'm-qatar', 'm-cuba'), false, 'Cuba has no import terminal');
  g.tick();
  const jpn = s.countries.jpn;
  assert.equal(gasImportReach(s, 'jpn', jpn.prod.gas, jpn.demand.gas), 1, 'Japan can land all the gas it needs at the start');
  for (const id of ['usa', 'chn', 'deu', 'ind', 'kor', 'gbr', 'fra', 'ita']) {
    const c = s.countries[id];
    assert.equal(gasImportReach(s, id, c.prod.gas, c.demand.gas), 1, `${id} is not held back at the start`);
  }
  // Without its terminals, Japan's gas imports stop and it runs short
  const terminals = s.lng.jpn;
  s.lng.jpn = [];
  assert.equal(lngImportCap(s, 'jpn'), 0);
  assert.equal(gasBySea(s, 'm-qatar', 'jpn'), false);
  assert.equal(gasImportReach(s, 'jpn', jpn.prod.gas, jpn.demand.gas), 0);
  g.tick();
  const without = -jpn.net.gas;
  assert.ok(without < jpn.demand.gas * 0.05, `almost no gas arrives (${without} of ${jpn.demand.gas})`);
  // Building an import terminal fixes part of it
  jpn.treasury = Math.max(jpn.treasury, 100);
  assert.equal(g.command('jpn', { type: 'lngBuild', kind: 'import' }), null);
  assert.match(g.command('jpn', { type: 'lngBuild', kind: 'import' }), /already being built/);
  assert.equal(lngImportCap(s, 'jpn'), 0, 'not before it is finished');
  s.lng.jpn[0].left = 1;
  g.tick();
  assert.ok(Math.abs(lngImportCap(s, 'jpn') - 0.3) < 1e-9, 'it lands 30% of our need');
  g.tick();
  assert.ok(-jpn.net.gas > without + jpn.demand.gas * 0.1, `more gas arrives (${-jpn.net.gas})`);
  s.lng.jpn = terminals;
  // A country that produces no gas can't build an export terminal
  assert.match(g.command('jpn', { type: 'lngBuild', kind: 'export' }), /no gas/);
  const view = energyView(s, 'jpn');
  assert.ok(view.lng['m-qatar'].some((t) => t.kind === 'export' && t.works), 'everyone sees who has terminals');
  assert.equal(view.gasReach.overland, 0);
});

test('a computer-run exporter proposes a bypass when a rival closes its strait', () => {
  const g = game(17, 'deu');
  const s = g.s;
  g.tick();
  const kw = s.countries['m-kuwait'];
  kw.treasury = 500;
  kw.net.oil = Math.max(kw.net.oil ?? 0, 5);
  const bypass = () => s.pipeRequests.find((r) => r.by === 'm-kuwait' && r.def.bypass === 'hormuz');
  // An open strait: no reason to build round it
  for (let i = 0; i < 6; i++) { s.week += 4; aiEnergy(s, kw); }
  assert.equal(bypass(), undefined, 'nothing while Hormuz is open');
  // Iran closes Hormuz
  s.chokepoints.hormuz.closedBy = 'irn';
  for (let i = 0; i < 12 && !bypass(); i++) { s.week += 4; aiEnergy(s, kw); }
  const req = bypass();
  assert.ok(req, 'Kuwait proposes a way round');
  assert.ok(['sau-hj', 'are-db', 'm-oman', 'irn-km', 'tur-me', 'm-jordan', 'pak-ba'].includes(req.def.to), `to a coast beyond the strait (${req.def.to})`);
  assert.ok(!Object.keys(req.answers).includes('irn') && req.def.to !== 'irn-km', 'not through Iran, which closed it');
  assert.equal(req.def.seller, 'm-kuwait');
});
