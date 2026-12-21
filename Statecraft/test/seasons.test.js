// Mud seasons, weather at sea and in the air, generals who learn in the field, and each country's story.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../public/js/engine/game.js';
import { mudAt, seaWeather } from '../public/js/engine/climate.js';
import { marchSpeed, mudSlow, airWeather, gainExperience, preparedness, breakthroughOf, XP_PER_LEVEL } from '../public/js/engine/military.js';
import { stormSlow, fleetWeather } from '../public/js/engine/navy.js';
import { startWar, makePeace } from '../public/js/engine/diplomacy.js';

function setup(leader = 'deu') {
  const g = Game.create({ seed: 4 });
  g.setLeader(leader, 'Tester');
  const s = g.s;
  s.countries[leader].treasury += 100;
  return { g, s };
}
const armyOf = (g, s, cid, region, troops = 100, tanks = 0) => {
  assert.equal(g.command(cid, { type: 'armyCreate', region, troops, tanks }), null);
  return Object.values(s.armies).filter((a) => a.owner === cid).at(-1);
};

test('the spring thaw and autumn rains bog down every army on the northern plains, tanks worst', () => {
  const { g, s } = setup();
  assert.ok(mudAt(s, 'rus-mo', 14) > 0.6, 'April near Moscow is mud');
  assert.ok(mudAt(s, 'rus-mo', 41) > 0.5, 'so is October');
  assert.equal(mudAt(s, 'rus-mo', 28), 0, 'July is dry');
  const foot = armyOf(g, s, 'deu', 'deu-be', 100, 0);
  const tanks = armyOf(g, s, 'deu', 'deu-be', 100, 300);
  for (const a of [foot, tanks]) a.region = 'rus-mo';
  s.week = 28;
  const dry = marchSpeed(s, foot);
  s.week = 14;
  assert.ok(marchSpeed(s, foot) < dry * 0.8, 'it slows in the mud');
  assert.ok(mudSlow(s, tanks) < mudSlow(s, foot), 'tanks sink deeper');
  // Gear does nothing for mud
  foot.kit = { winter: 1e9, heat: 1e9 };
  assert.ok(marchSpeed(s, foot) < dry * 0.8);
  const view = g.view('deu').armies.find((x) => x.id === foot.id);
  assert.ok(view.weather.mud > 0.2, 'the leader sees the mud');
});

test('storms at sea slow fleets and can wreck ships; fair seas don\'t', () => {
  const { s } = setup('gbr');
  assert.equal(seaWeather(s, 'atl', 700, 180, 0)?.kind, 'gale', 'the North Atlantic in January');
  assert.equal(seaWeather(s, 'atl', 700, 180, 28), null, 'and calm in July');
  assert.equal(seaWeather(s, 'ind', 1350, 480, 28)?.kind, 'monsoon');
  assert.equal(seaWeather(s, 'eas', 1570, 400, 36)?.kind, 'typhoon');
  assert.equal(seaWeather(s, 'atl', 480, 420, 36)?.kind, 'hurricane');
  const f = Object.values(s.fleets).find((x) => x.owner === 'gbr');
  f.x = 700; f.y = 180; f.at = 'atl';
  s.week = 0;
  assert.ok(fleetWeather(s, f));
  assert.ok(stormSlow(s, f) < 0.85, 'a winter gale slows it');
  s.week = 28;
  assert.equal(stormSlow(s, f), 1);
});

test('winter grounds aircraft, less so for the most advanced air forces', () => {
  const { s } = setup();
  s.week = 0;
  const weak = airWeather(s, 'deu', 'rus-mo');
  assert.ok(weak < 0.9, 'snow and cloud over Moscow in January');
  s.countries.deu.tech.air = 2;
  assert.ok(airWeather(s, 'deu', 'rus-mo') < weak, 'older aircraft are grounded more');
  s.week = 28;
  assert.equal(airWeather(s, 'deu', 'rus-mo'), 1, 'clear summer skies');
});

test('generals learn from battle: promotions, then traits from what they fought through', () => {
  const { s, g } = setup();
  const a = armyOf(g, s, 'deu', 'deu-be');
  a.region = 'rus-mo';
  a.gen.skill = 5; // nothing left to learn in skill: every promotion teaches a trait
  s.week = 0;
  const before = preparedness(s, a, 'winter');
  gainExperience(s, [a], XP_PER_LEVEL, { role: 'attack', weather: 'winter' });
  assert.deepEqual(a.gen.earned, ['winter'], 'a winter campaign makes a winter warrior');
  assert.ok(preparedness(s, a, 'winter') > before, 'and the army suffers less from the cold');
  assert.ok(s.countries.deu.inbox.some((m) => /Winter warrior/.test(m.text)));
  assert.ok(s.countries.deu.story.some((e) => e.kind === 'general'), 'it goes into the country\'s story');
  const bt = breakthroughOf(s, a);
  gainExperience(s, [a], XP_PER_LEVEL * 2, { role: 'attack', shock: true });
  assert.ok(a.gen.earned.includes('shock'));
  assert.ok(breakthroughOf(s, a) > bt);
  assert.ok(a.gen.earned.length <= 3);

  // A general below five stars gains a star first
  const b = armyOf(g, s, 'deu', 'deu-be');
  b.gen.skill = 2;
  gainExperience(s, [b], XP_PER_LEVEL, { role: 'defend' });
  assert.equal(b.gen.skill, 3);
  assert.equal(b.gen.earned?.length ?? 0, 0);
});

test('each country keeps its story: wars, peace, and its economy quarter by quarter', () => {
  const { g, s } = setup();
  startWar(s, 'deu', 'pol');
  makePeace(s, 'deu', 'pol');
  const story = s.countries.deu.story.map((e) => e.kind);
  assert.ok(story.includes('war') && story.includes('peace'));
  assert.ok(s.countries.pol.story.some((e) => e.kind === 'war'), 'both sides remember');
  for (let i = 0; i < 14; i++) g.tick();
  const me = g.view('deu').you;
  assert.ok(me.annals.length >= 2, 'quarterly snapshots');
  assert.equal(me.annals[0].length, 4);
  assert.ok(me.story.length >= 2);
});
