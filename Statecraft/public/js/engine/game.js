// One game: the state plus the weekly tick, commands and what each leader is allowed to see.

import { ORDER } from './data/geo.js';
import { RESOURCES } from './data/regions.js';
import { ARMS, held } from './arms.js';
import { createState, promoteMinors, calibrateUpkeep } from './setup.js';
import { allied, nation, isMinor, dateLabel, news, enemiesOf } from './core.js';
import { marketTick, economyTick, debtRatio, debtLimit, upkeep, blockadeEffect } from './economy.js';
import { militaryTick, militaryStep, garrisons, marchSpeed, armyFuel, breakthroughOf, airliftCover, pocketsView, zocOf, syncProvinces, armyNeeds, abroad, lineRepairCost, GRACE_WEEKS, climateExposure, kitCost, KITS, mudSlow, airWeather } from './military.js';
import { hasNetwork, satCovers, spySats, warCaseOf } from './core.js';
import { occRuns } from './land.js';
import { initDoctrine, doctrineTick, doctrineView } from './doctrine.js';
import { diplomacyTick } from './diplomacy.js';
import { aiTick, militaryPower, lostShare } from './ai.js';
import { eventsTick } from './events.js';
import { runCommand } from './commands.js';
import { governmentTick, initGovernment } from './government.js';
import { tradeTick, marketView, initExchange, exchangeView } from './trade.js';
import { huntOptions, hunterOf, spawnOption } from './shipping.js';
import { canSeeCargo, cargoPrivate, seesDeal, dealEnds, cargoTick, neutralTo, seesPact, PACT_KINDS } from './cargo.js';
import { upgradeDeal, dealTerms } from './deals.js';
import { routeFor } from './trade.js';
import { spiesTick, initSpies } from './spies.js';
import { initRange } from './science.js';
import { initFleets, fleetsFor, applyFleets, placeFleets } from './navy.js';
import { initPeoples, peoplesTick, loyaltyTarget } from './peoples.js';
import { aidTick, aidFor } from './proxy.js';
import { initEnergy, energyTick, energyView } from './energy.js';
import { initClimate, climateTick, climateView, pledgePath } from './climate.js';
import { initSpace, spaceTick, spaceOf, satSees } from './space.js';
import { initFinance, financeTick, financeView, financeOwn } from './finance.js';
import { initCrises, crisesTick, crisesView } from './crises.js';
import { initCoups, coupsTick, coupView, coupOwn } from './coups.js';
import { decisionsTick } from './decisions.js';

// Under `node --test`, failures throw instead of being logged, so no bug hides behind the safety nets
const STRICT = typeof process !== 'undefined' && Boolean(process.env?.NODE_TEST_CONTEXT);

export class Game {
  constructor(state) {
    this.s = state;
    this.cache = null;
    upgrade(state);
    this.heal();
    this.good = structuredClone(state);
  }

  static create({ seed } = {}) {
    const s = createState({ seed });
    Object.values(s.countries).forEach((c, i) => { c.ai.next = i % 4; initGovernment(c); initSpies(c); initRange(c); initCoups(c); initDoctrine(c); });
    initFinance(s);
    initCrises(s);
    initFleets(s);
    applyFleets(s);
    initPeoples(s);
    initEnergy(s);
    initClimate(s);
    initSpace(s);
    news(s, `${dateLabel(0)}: a new year begins in a tense, divided world.`, 'info');
    return new Game(s);
  }

  setLeader(cid, name) {
    const c = this.s.countries[cid];
    // Only the 50 largest economies can be led by a person; every other nation is always run by the computer
    if (c && !(name && c.minor)) c.human = name ? { name } : null;
    this.cache = null;
  }

  // Many times a week: armies march and battles are fought in real time. dt is a fraction of a week; the
  // steps never run more than a week ahead of the weekly tick.
  step(dt) {
    const s = this.s;
    if (s.over) return;
    dt = Math.min(dt, 1 - (s.stepped ?? 0));
    if (!(dt > 0.0005)) return;
    try { militaryStep(s, dt); } catch (e) { this.fault('march', e); }
    s.stepped = (s.stepped ?? 0) + dt;
    this.heal();
    this.cache = null;
  }

  tick() {
    const s = this.s;
    if (s.over) return;
    s.week++;
    // Carry the unfinished fraction of last week into the march phase, and reset the clock so nowWeeks() doesn't
    // run a week ahead during the earlier phases
    const remaining = Math.max(0, 1 - (s.stepped ?? 0));
    s.stepped = 0;
    // Anything that went wrong since the last week (a command, a real-time step) is put right before it can spread
    this.heal();
    let world;
    // Each part of the week runs on its own: if one fails, it is logged and the rest of the world still moves
    const phases = [
      ['ai', () => aiTick(s)],
      ['diplomacy', () => diplomacyTick(s)],
      ['energy', () => energyTick(s)],
      ['market', () => { world = marketTick(s); }],
      ['economy', () => economyTick(s, world)],
      ['finance', () => financeTick(s)],
      ['crises', () => crisesTick(s)],
      ['trade', () => tradeTick(s)],
      ['cargo', () => cargoTick(s)],
      ['climate', () => climateTick(s)],
      ['space', () => spaceTick(s)],
      // Whatever part of the week the real-time steps didn't cover (all of it, without a running clock)
      ['march', () => militaryStep(s, remaining)],
      ['military', () => militaryTick(s)],
      ['doctrine', () => doctrineTick(s)],
      ['government', () => governmentTick(s, garrisons(s))],
      ['peoples', () => peoplesTick(s, garrisons(s))],
      ['aid', () => aidTick(s)],
      ['spies', () => spiesTick(s)],
      ['coups', () => coupsTick(s)],
      ['events', () => eventsTick(s)],
      ['decisions', () => decisionsTick(s)],
    ];
    for (const [name, run] of phases) {
      try { run(); } catch (e) { this.fault(name, e); }
    }
    s.stepped = 0;
    // Whatever the week's bills left unpaid is borrowed
    for (const c of Object.values(s.countries)) if (c.treasury < 0) { c.debt += -c.treasury; c.treasury = 0; }
    // There is no time limit: the game ends only when one country rules every province in the world
    const conqueror = worldConqueror(s);
    if (conqueror) this.finish(conqueror);
    this.heal();
    // The last good state, to put any figure that goes wrong back to
    this.good = structuredClone(s);
    this.cache = null;
  }

  // A part of the week failed. In the tests that is a bug to fix at once; in a game being played, the world
  // carries on and the error is logged.
  fault(phase, e) {
    if (STRICT) throw e;
    this.faults = (this.faults ?? 0) + 1;
    console.error(`Statecraft: week ${this.s.week}: the ${phase} update failed`, e);
  }

  // A safety net. A NaN (or an infinity) anywhere in the books spreads to every figure computed from it within
  // a week, and every number on the screen reads NaN. Any such value is put back to what it was at the end of the
  // last good week (or 0 if it is new) before anyone sees it, and logged so the cause can be found and fixed.
  heal() {
    const fixed = [];
    const path = [];
    const walk = (o, good) => {
      for (const k in o) {
        const v = o[k];
        if (typeof v === 'number') {
          if (Number.isFinite(v)) continue;
          const was = good?.[k];
          o[k] = typeof was === 'number' && Number.isFinite(was) ? was : 0;
          if (fixed.length < 12) fixed.push([...path, k].join('.'));
        } else if (v && typeof v === 'object') {
          path.push(k);
          walk(v, good && typeof good === 'object' ? good[k] : undefined);
          path.pop();
        }
      }
    };
    walk(this.s, this.good);
    if (fixed.length) {
      this.healed = (this.healed ?? 0) + fixed.length;
      console.warn(`Statecraft: week ${this.s.week}: repaired ${fixed.length} invalid figure(s): ${fixed.join(', ')}`);
    }
    return fixed;
  }

  finish(winner) {
    const s = this.s;
    if (s.over) return;
    s.over = true;
    s.winner = winner;
    s.final = rankings(s);
    news(s, `${dateLabel(s.week)}: ${nation(s, winner)?.name ?? winner} has conquered the entire world.`, 'info');
  }

  command(cid, cmd) {
    let err;
    try {
      err = runCommand(this.s, cid, cmd);
    } catch (e) {
      this.fault(`"${cmd?.type}" order`, e);
      err = 'That order could not be carried out.';
    }
    this.heal();
    this.cache = null;
    // Only ever a message goes back to the sender, never a piece of the world
    return err == null ? null : typeof err === 'string' ? err : 'That order could not be carried out.';
  }

  drain() {
    const fresh = this.s.fresh;
    this.s.fresh = [];
    return fresh;
  }

  shared() {
    if (!this.cache) this.cache = { gar: garrisons(this.s), ranks: rankings(this.s) };
    return this.cache;
  }

  view(cid) {
    return view(this.s, cid, this.shared());
  }

  // Between full updates: just the armies this leader can see and the battles, to animate the war in real time
  live(cid) {
    const s = this.s;
    const battles = [];
    ORDER.forEach((id, i) => {
      const b = s.regions[id].battle;
      if (b) battles.push([i, b.by, r0(b.prog), b.from ?? 0]);
    });
    // Only the fleets that are moving or fighting change between weekly updates: [id, x, y, sea, ships, battle].
    const changed = new Set(Object.values(s.fleets ?? {}).filter((f) => f.route?.length || f.reachedStep === s.stepNo).map((f) => f.id));
    const fleets = fleetsFor(s, cid, { seen: satSees(s, cid), look: fleetLook(s, cid) }).filter((f) => changed.has(f.id) || f.battle).map((f) => [f.id, f.x, f.y, f.at, f.ships, f.battle ? 1 : 0]);
    // Cargo ships at sea: [id, x, y], for the ones this leader can see
    const me = s.countries[cid];
    const sees = (id) => id === cid || (me && (me.intel[id] ?? -1) > s.week);
    const ships = (s.shipments ?? []).filter((x) => !x.done && x.x != null && cargoSeen(s, cid, x, sees))
      .map((x) => [x.id, x.x, x.y]);
    // The ground armies hold, only when it has changed since this leader's last update
    this.sentOcc ??= {};
    const occ = this.sentOcc[cid] === (s.occRev ?? 0) ? null : occRuns(s);
    this.sentOcc[cid] = s.occRev ?? 0;
    // Who controls each province travels with the ground: a province that changes hands mid-week is redrawn at once
    const ctrl = occ ? ORDER.map((id) => s.regions[id].ctrl) : null;
    return { type: 'live', week: s.week, armies: armiesFor(s, cid), fleetMoves: fleets, battles, ships, battleInfo: battleInfo(s), fights: fightsFor(s), occ, occRev: s.occRev ?? 0, ctrl, pockets: pocketsView(s) };
  }
}

// The battles going on now, where they are and how they go: { id, x, y, def, att, by, holder, ratio, trend, pincer, street }
function fightsFor(s) {
  return Object.values(s.battles ?? {}).filter((b) => b.started).map((b) => ({
    id: b.id, x: b.x, y: b.y, def: b.def, att: b.att, by: b.by, holder: b.holder, region: b.region, ratio: b.ratio, trend: b.trend,
    pincer: Boolean(b.pincer), street: b.street ?? null, militia: b.militia ?? 0, attackTroops: approx(b.attackTroops ?? 0, 5), defendTroops: approx(b.defendTroops ?? 0, 5),
  }));
}

// Can this leader see this cargo? A private one only by the two countries trading, spies inside either, spy
// satellites, and warships that have come close to it (cargo.js); deep intelligence inside either always does.
function cargoSeen(s, cid, x, knows) {
  return knows(x.buyer) || knows(x.seller) || canSeeCargo(s, cid, x);
}
// How a leader who isn't trading knows of a private cargo: 'spies', 'satellite' or 'ships'
function seenHow(s, cid, x) {
  if (!cargoPrivate(x) || !cid || x.buyer === cid || x.seller === cid) return null;
  if (x.sighted?.[cid] != null) return 'ships';
  if ((s.countries[cid]?.space?.sats?.spy ?? 0) >= 1) return 'satellite';
  return 'spies';
}

// What the map needs to show about each battle beyond the front line: a pincer, street fighting, the home guard
function battleInfo(s) {
  const out = {};
  for (const b of Object.values(s.battles ?? {})) {
    if (!b.started || !b.region) continue;
    const was = out[b.region];
    out[b.region] = { pincer: Boolean(b.pincer || was?.pincer), street: b.street ?? was?.street ?? null, militia: Math.max(b.militia ?? 0, was?.militia ?? 0), bt: b.bt ?? 0, trend: b.trend ?? null };
  }
  return out;
}

// Every army is on everyone's map: their own and their allies' in full, everyone else's in rough figures
// (exact figures with four spy satellites, everything with spies inside their government)
function armiesFor(s, cid) {
  const me = s.countries[cid] ?? null;
  const knows = (id) => id === cid || (me && (me.intel[id] ?? -1) > s.week);
  const friend = (id) => id === cid || (me && allied(s, cid, id));
  // Spy satellites count every army they pass over (all of them, with four or more), though they can't read its
  // orders; a spy network inside a country sees its armies' numbers and what they are running short of
  const seen = satSees(s, cid);
  const spied = new Map();
  const spiesIn = (id) => { if (!spied.has(id)) spied.set(id, Boolean(me) && hasNetwork(s, cid, id)); return spied.get(id); };
  return Object.values(s.armies).map((a) => {
    const own = friend(a.owner) || knows(a.owner);
    const supplies = (a.owner === cid || spiesIn(a.owner)) && !a.sea ? {
      needs: armyNeeds(a), out: a.out ?? {}, grace: GRACE_WEEKS,
      line: { cost: Math.round((a.lineCost ?? 0) * 10000) / 10000, cut: a.line?.cut ?? null, broke: Boolean(a.line?.broke), abroad: abroad(s, a), repair: a.line?.cut ? Math.round(lineRepairCost(s, a) * 1000) / 1000 : 0 },
    } : {};
    if (!own) {
      const exact = seen || spiesIn(a.owner) || (me && satCovers(s, cid, a.id));
      return { id: a.id, owner: a.owner, name: a.name, region: a.region, x: a.x, y: a.y, battle: a.battle ?? null, thrust: a.thrust ?? null, zoc: r1(zocOf(a)), troops: exact ? r0(a.troops) : approx(a.troops, 5), tanks: exact ? r0(a.tanks) : approx(a.tanks, 50), gen: { name: a.gen.name }, sea: a.sea ? { to: a.sea.to } : null, attacking: a.attacking, exact: false, seen: Boolean(exact), spied: spiesIn(a.owner), pocket: a.pocket ?? null, ...supplies, lineCut: Boolean(a.line?.cut), abroad: abroad(s, a) };
    }
    return own
      ? { id: a.id, owner: a.owner, name: a.name, region: a.region, x: a.x, y: a.y, battle: a.battle ?? null, thrust: a.thrust ?? null, troops: r1(a.troops), tanks: r0(a.tanks), full: r1(a.full ?? a.troops), wounded: r1(a.wounded ?? 0), supply: r1(a.supply), gen: a.gen, op: a.op, path: (a.path ?? []).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]), zoc: r1(zocOf(a)), speed: Math.round(marchSpeed(s, a) / 10) * 10, sea: a.sea ? { ...a.sea, left: Math.max(0, Math.ceil(a.sea.left * 10) / 10) } : null, status: a.status, attacking: a.attacking, exact: true,
        auto: Boolean(a.auto), assist: Boolean(a.assist), fuel: { now: armyFuel(a), hold: armyFuel(a, 'hold'), march: armyFuel(a, 'march'), fight: armyFuel(a, 'fight') },
        pocket: a.pocket ?? null, pocketSea: Boolean(a.pocketSea), pocketWeeks: a.pocketWeeks ?? 0, breakthrough: r1(breakthroughOf(s, a)), airlift: a.pocket ? r1(airliftCover(s, a)) : 0,
        lift: (s.countries[a.owner]?.airlifts ?? []).find((x) => x.army === a.id)?.aircraft ?? 0, breakout: (a.breakout ?? -1) > s.week, prepared: Boolean(a.assault?.prepared), ...supplies,
        ...(a.owner === cid ? { weather: armyWeather(s, a) } : {}) }
      : { id: a.id, owner: a.owner, name: a.name, region: a.region, x: a.x, y: a.y, battle: a.battle ?? null, thrust: a.thrust ?? null, zoc: r1(zocOf(a)), troops: seen ? r0(a.troops) : approx(a.troops, 5), tanks: seen ? r0(a.tanks) : approx(a.tanks, 50), gen: { name: a.gen.name }, sea: a.sea ? { to: a.sea.to } : null, attacking: a.attacking, exact: false, seen, pocket: a.pocket ?? null };
  });
}

// The weather where our army stands, how ready it is for it, and what the gear it lacks would cost
function armyWeather(s, a) {
  const e = a.sea ? { kind: null, sev: 0, prep: 1, exposure: 0 } : climateExposure(s, a);
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    kind: e.kind, sev: r2(e.sev), prep: r2(e.prep), exposure: r2(e.exposure), lost: r1(a.climateLost ?? 0),
    mud: a.sea ? 0 : r2(1 - mudSlow(s, a)), air: a.sea ? 1 : r2(airWeather(s, a.owner, a.region)),
    kit: Object.fromEntries(Object.keys(KITS).map((k) => [k, { share: r2(Math.min(1, (a.kit?.[k] ?? 0) / Math.max(1, a.troops))), cost: Math.round(kitCost(s, a, k) * 10000) / 10000 }])),
  };
}

// What our satellites and spies tell us about a foreign fleet: its exact size if a satellite is over it or our spies
// are inside its navy, and where about half of a spied country's fleets are bound
function fleetLook(s, cid) {
  if (!s.countries[cid]) return null;
  const nets = new Map();
  const spies = (id) => { if (!nets.has(id)) nets.set(id, hasNetwork(s, cid, id)); return nets.get(id); };
  return (f) => {
    const spy = spies(f.owner);
    let h = 0;
    for (let i = 0; i < f.id.length; i++) h = (h * 31 + f.id.charCodeAt(i)) >>> 0;
    return { exact: spy || satCovers(s, cid, f.id), heading: spy && h % 2 === 0 };
  };
}

// With a spy network inside a country: its weapon designs, its stockpiles, who it is building a case for war
// against, and where some of its fleets are headed. A spy satellite alone shows its fleets' and armies' numbers.
function spyView(s, cid, c) {
  const spies = hasNetwork(s, cid, c.id);
  if (!spies) return {};
  const pick = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
  const cases = Object.keys(c.warCases ?? {}).map((t) => ({ target: t, ...(warCaseOf(c, t) ?? {}) })).filter((w) => w.until > s.week);
  return {
    spied: {
      designs: Object.values(c.designs ?? {}).map((d) => ({ id: d.id, kind: d.kind, name: d.name, parts: d.parts, built: d.built ?? 0 })),
      stock: pick(c.stock),
      warCases: cases.map((w) => ({ target: w.target, ready: w.ready, until: w.until })),
      edge: c.edge ?? {},
      vehicles: Math.round(c.vehicles ?? 0),
    },
  };
}

/* ---------- Saved games from before a system existed ---------- */

// Adds whatever an older saved game is missing, so it carries on under the current rules
function upgrade(s) {
  promoteMinors(s);
  for (const c of Object.values(s.countries)) { c.destroyers ??= 0; initGovernment(c); initSpies(c); initRange(c); initCoups(c); initDoctrine(c); if (!c.minor) calibrateUpkeep(s, c); }
  initFinance(s);
  initCrises(s);
  if (!s.fleets) { initFleets(s); applyFleets(s); }
  else if (Object.values(s.countries).some((c) => c.minor && c.ships >= 3 && !Object.values(s.fleets).some((f) => f.owner === c.id))) initFleets(s);
  placeFleets(s);
  if (Object.values(s.regions).some((r) => r.people == null)) initPeoples(s);
  s.aid ??= [];
  if (!s.pipelines) initEnergy(s);
  initClimate(s);
  initSpace(s);
  // The resource exchange (saves from before it lose their estimated trade lanes, and their listings become asks)
  initExchange(s);
  // Saved before the front ran through provinces: ground is held cell by cell from now on
  s.occ ??= {};
  delete s.pockets;
  for (const reg of Object.values(s.regions)) if (reg.battle && reg.battle.fighting == null) reg.battle = null;
  syncProvinces(s, true);
  // Agreements signed before deliveries had a schedule (a yearly amount and price, a convoy every two weeks): the
  // same thing, every two weeks; proposals still waiting for an answer too
  for (const t of s.treaties ?? []) if (t.kind === 'deal') upgradeDeal(t, s.week);
  for (const p of Object.values(s.proposals ?? {})) if (p.kind === 'deal') p.terms = dealTerms(p.terms);
  // Deals agreed before their convoys' routes were planned: where those start and end
  for (const t of s.treaties ?? []) {
    if (t.kind !== 'deal' || t.ends !== undefined) continue;
    t.mode = routeFor(s, t.a, t.b)?.mode ?? 'sea';
    t.ends = dealEnds(s, t.a, t.b, t.mode);
    t.route ??= null;
  }
}

/* ---------- Rankings ---------- */

// The one country that owns every province on the map, if there is one
export function worldConqueror(s) {
  let owner = null;
  for (const reg of Object.values(s.regions)) {
    if (owner === null) owner = reg.owner;
    else if (reg.owner !== owner) return null;
  }
  return owner && s.countries[owner] ? owner : null;
}

export function rankings(s) {
  const list = Object.values(s.countries).filter((c) => !c.exile);
  const maxG = Math.max(...list.map((c) => c.gdp), 1);
  const maxM = Math.max(...list.map((c) => militaryPower(s, c.id)), 1);
  const startProvinces = {};
  for (const reg of Object.values(s.regions)) {
    if (isMinor(reg.id)) continue;
    const home = s.countries[reg.id] ? reg.id : reg.id.split('-')[0];
    startProvinces[home] = (startProvinces[home] ?? 0) + 1;
  }
  const rows = Object.values(s.countries).map((c) => {
    const held = Object.values(s.regions).filter((r) => r.owner === c.id).length;
    const power = c.exile ? 0 : 100 * (0.45 * Math.sqrt(c.gdp / maxG) + 0.35 * Math.sqrt(militaryPower(s, c.id) / maxM) + 0.1 * c.stability / 100 + 0.1 * c.rep / 100);
    return {
      id: c.id, power: Math.round(power * 10) / 10, gdp: Math.round(c.gdp), growth: Math.round((c.gdp / c.history.gdp[0] - 1) * 1000) / 10,
      provinces: held, gained: held - (startProvinces[c.id] ?? 0), human: c.human?.name ?? null, exile: c.exile,
    };
  });
  rows.sort((a, b) => b.power - a.power);
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

/* ---------- What one leader sees ---------- */

const r1 = (v) => Math.round(v * 10) / 10;
const r0 = (v) => Math.round(v);
const approx = (v, step) => Math.round(v / step) * step;

export function view(s, cid, { gar, ranks }) {
  const me = s.countries[cid] ?? null;
  const knows = (id) => id === cid || (me && (me.intel[id] ?? -1) > s.week);
  const friend = (id) => id === cid || (me && allied(s, cid, id));
  const countries = {};
  for (const c of Object.values(s.countries)) {
    const open = knows(c.id);
    countries[c.id] = {
      name: c.name, title: c.title, gov: c.gov, human: c.human?.name ?? null, exile: c.exile,
      gdp: r0(c.gdp), growth: r1(c.growth ?? c.trend), pop: r1(c.pop), infl: r1(c.infl), debt: r0(debtRatio(c)),
      approval: c.gov !== 'autocracy' || open ? r0(c.approval) : null,
      conscription: c.conscription, security: c.security, press: c.press, civilWar: Boolean(c.civilWar),
      protests: (c.protests ?? []).filter((p) => p.size >= 15 || open).map((p) => ({ cause: p.cause, size: r0(p.size) })),
      dead: r0(c.dead ?? 0),
      stability: open ? r0(c.stability) : null,
      rep: r0(c.rep), mob: c.mob, rate: c.rate, tax: c.tax,
      mil: { troops: r0(c.troops), tanks: r0(c.tanks), vehicles: r0(c.vehicles ?? 0), aircraft: r0(c.aircraft), ships: r0(c.ships), destroyers: r0(c.destroyers ?? 0), carriers: c.carriers, missiles: r0(c.missiles), nukes: c.nukes },
      nukeProgram: c.nukeProgram.on ? (open ? r1(c.nukeProgram.progress * 100) : true) : false,
      treasury: open ? r0(c.treasury) : null,
      tech: open || friend(c.id) ? c.tech : null,
      range: open || friend(c.id) ? c.range : null,
      research: open ? (c.research ?? []).map((x) => ({ field: x.field, level: x.level, left: Math.ceil(x.left) })) : null,
      queue: open && c.id !== cid ? c.queue.map((o) => ({ kind: o.kind, qty: o.qty, left: Math.ceil(o.left) })) : null,
      intel: open && c.id !== cid,
      // What our spies inside it (or our satellites) let us see
      ...(me && c.id !== cid ? spyView(s, cid, c) : {}),
      power: r0(militaryPower(s, c.id)),
      lost: r1(lostShare(s, c.id) * 100),
      blockaded: r0(blockadeEffect(s, c.id) * 100),
      space: spaceOf(c),
      fin: financeView(c), ...coupView(c, open),
      emissions: r1(c.emissions ?? 0), carbonTax: c.carbonTax ?? 0, pledge: c.pledge ? { cut: c.pledge.cut, year: c.pledge.year, done: c.pledge.done, onTrack: c.pledge.done ? null : (c.emissions ?? 0) <= (pledgePath(s, c) ?? Infinity) * 1.05 } : null,
    };
  }
  const minors = {};
  for (const m of Object.values(s.minors)) {
    minors[m.id] = { name: m.name, troops: r0(m.troops), gdp: r0(m.gdp), pop: r1(m.pop), puppetOf: m.puppetOf, capitulated: m.capitulated, annexed: m.annexed, guarantor: m.guarantor, nukes: m.nukes, settle: m.pendingSettle?.by === cid, home: m.home ?? null, breakaway: m.breakaway ?? null };
  }

  const regions = ORDER.map((id) => {
    const r = s.regions[id];
    const g = gar.get(id);
    return [r.owner, r.ctrl, r0(r.dmg * 100), r.infra, r.fort, r.battle?.by ?? 0, r0(r.battle?.prog ?? 0), r0(r.unrest), g ? r0(g.troops) : 0, r1(r.gdp), r1(r.pop), r.revolt ? r1(r.revolt.rebels) : 0, r.battle?.from ?? 0, r0(r.loyalty ?? 50), r.policy ?? 'integrate', r.people ?? r.owner, (r.fallout?.until ?? 0) > s.week ? r.fallout.until : 0, r.rail ?? 0];
  });
  const resources = {};
  for (const id of ORDER) {
    const r = s.regions[id];
    if (Object.keys(r.res).length) resources[id] = r.res;
  }

  const armies = armiesFor(s, cid);
  const fleets = fleetsFor(s, cid, { seen: satSees(s, cid), look: fleetLook(s, cid) });

  const mine = (t) => t.a === cid || t.b === cid;
  return {
    type: 'state',
    week: s.week, date: dateLabel(s.week), provinces: ORDER.length, over: s.over, winner: s.winner ?? null, final: s.final,
    me: cid,
    you: me ? own(s, me) : null,
    countries, minors, regions, resources, armies, fleets, ranks, crises: crisesView(s, cid), aid: aidFor(s, cid), ...energyView(s, cid), climate: climateView(s), space: { debris: Math.round((s.space?.debris ?? 0) * 100), firsts: s.space?.firsts ?? {} },
    wars: s.wars.map((w) => ({ id: w.id, a: w.a, b: w.b, since: w.since, goal: w.goal, lossA: r1(w.lossA), lossB: r1(w.lossB) })),
    alliances: Object.values(s.alliances).filter((al) => !al.secret || !me || al.members.includes(cid) || al.members.some((m) => knows(m))),
    // Secret agreements only to the two countries and spies inside either
    treaties: s.treaties.filter((t) => (['fta', 'nap', 'access', 'armistice'].includes(t.kind) && seesPact(s, cid, t)) || mine(t)),
    spiedPacts: me ? s.treaties.filter((t) => PACT_KINDS.includes(t.kind) && t.secret && !mine(t) && seesPact(s, cid, t)).map((t) => ({ id: t.id, kind: t.kind, a: t.a, b: t.b, amount: t.amount ?? null, exposed: Boolean(t.exposed), neutral: neutralTo(s, cid, t.a, t.b) })) : [],
    sanctions: Object.keys(s.sanctions).filter((k) => s.sanctions[k]),
    tariffs: s.tariffs,
    proposals: Object.values(s.proposals).filter((p) => p.to === cid || p.from === cid),
    un: s.un.map((r) => ({ ...r, votes: r.done ? r.votes : { [cid]: r.votes[cid] ?? null }, count: Object.keys(r.votes).length })),
    market: { price: s.market.price, history: s.market.history, offer: s.market.offer, bid: s.market.bid, sellers: me ? marketView(s, cid) : {}, exchange: me ? exchangeView(s, cid) : null },
    chokepoints: s.chokepoints,
    shipments: (s.shipments ?? []).filter((x) => !x.done && cargoSeen(s, cid, x, knows))
      .map((x) => ({
        id: x.id, seller: x.seller, buyer: x.buyer, res: x.res, qty: x.qty, cost: Math.round((x.cost || x.payment || 0) * 1000) / 1000, mode: x.mode, straits: x.straits, transit: x.transit,
        left: x.left, total: x.total, late: x.quoted != null && x.total > x.quoted + Math.max(1, x.quoted * 0.25), covert: x.covert, secret: x.secret, deal: Boolean(x.deal), lane: x.lane ?? null, x: x.x, y: x.y,
        // The way it goes: its planned checkpoints, if its seller planned them (else the lane between the ports)
        path: x.path ?? null, private: cargoPrivate(x), exposed: Boolean(x.exposed), seen: seenHow(s, cid, x),
        // Our fleets' chances against it, the one of ours already after it, and a new fleet from our nearest port
        ...(me && x.mode === 'sea' && x.buyer !== cid && x.seller !== cid && !allied(s, cid, x.buyer) && !allied(s, cid, x.seller)
          ? { hunter: hunterOf(s, cid, x), hunt: huntOptions(s, cid, x), spawn: spawnOption(s, cid, x) } : {}),
        ...(me && x.mode === 'land' && x.hunted?.some((h) => h.by === cid)
          ? { hunter: { fleet: null, name: 'Our border forces', how: x.hunted.find((h) => h.by === cid).how, weeks: x.left, waiting: true, land: true } } : {}),
      })),
    rel: me ? Object.fromEntries(Object.keys(s.countries).map((id) => [id, r0(s.rel[id < cid ? `${id}|${cid}` : `${cid}|${id}`] ?? (id === cid ? 100 : 0))])) : {},
    news: s.news.slice(-150),
    winter: s.winterUntil > s.week,
    nukesUsed: s.nukesUsed,
    // Other countries' secret deals our spies have found
    spiedDeals: me ? s.treaties.filter((t) => t.kind === 'deal' && !mine(t) && t.secret && seesDeal(s, cid, t)).map((t) => ({ id: t.id, a: t.a, b: t.b, res: t.res, qty: t.qty, price: t.price, every: t.every, times: t.times, left: t.left, next: t.next, pay: t.pay, payRes: t.payRes, payQty: t.payQty, secret: true, until: t.until, exposed: Boolean(t.exposed), mode: t.mode, neutral: neutralTo(s, cid, t.a, t.b) })) : [],
    pockets: pocketsView(s),
    battleInfo: battleInfo(s),
    fights: fightsFor(s),
    occ: occRuns(s),
    occRev: s.occRev ?? 0,
    doctrines: Object.fromEntries(Object.keys(s.countries).filter((id) => id === cid || enemiesOf(s, cid).has(id) || (me && (me.intel[id] ?? -1) > s.week)).map((id) => [id, doctrineView(s, cid, id)])),
  };
}

function own(s, c) {
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  const out = pick(c, [
    'id', 'name', 'gov', 'title', 'gdp', 'pot', 'pop', 'growth', 'trend', 'treasury', 'debt', 'milFunds', 'tax', 'spend', 'rate',
    'infl', 'bond', 'approval', 'stability', 'rep', 'base', 'mob', 'mobTroops', 'reserves', 'troops', 'tanks', 'aircraft', 'ships',
    'destroyers', 'carriers', 'missiles', 'nukes', 'losses', 'warWeariness', 'tech', 'focus', 'progress', 'stock', 'prod', 'demand', 'short', 'net',
    'queue', 'projects', 'nukeProgram', 'intel', 'cooldown', 'claims', 'electionWeek', 'exile', 'blockades', 'airOps', 'history',
    'deficit', 'revenue', 'spending', 'interest', 'upkeep', 'ration', 'martial', 'stimulus', 'readiness', 'rally', 'windfall',
    'conscription', 'conscripts', 'security', 'press', 'protests', 'threat', 'draftDrag', 'protestDrag', 'strike', 'civilWar', 'rebels',
    'research', 'range', 'rangeWork', 'counterIntel', 'caught', 'sweepUntil', 'logistics', 'offers', 'tollIncome', 'tollsPaid', 'ledger', 'dead', 'boost', 'warCases', 'blockadeCarriers',
    'refugees', 'refugeeCost', 'refugeesFrom', 'borderClosed', 'railway', 'refitUntil', 'cartelCheat', 'cartelCaught', 'releasing', 'carbonTax', 'carbonEffect', 'carbonRevenue', 'emissions',
    'fuel', 'fuelShort', 'fuelCrisis', 'lines', 'neglect', 'powerSharing', 'airlifts', 'innovations', 'designs', 'edge', 'vehicles', 'armyNeeds', 'story', 'annals',
  ]);
  out.free = Object.fromEntries(ARMS.map((r) => [r, held(s, c.id, r)])); // weapons not in use: what it can sell
  out.spies = Object.fromEntries(Object.entries(c.spies ?? {}).map(([k, n]) => [k, { agents: n.agents, since: n.since }]));
  out.reports = (c.reports ?? []).slice(-120).map(({ turned, ...r }) => r);
  out.inbox = c.inbox.slice(-80);
  // Why each of our provinces is as loyal as it is, and its referendum history
  out.provinces = {};
  for (const reg of Object.values(s.regions)) {
    if (reg.ctrl !== c.id) continue;
    const t = loyaltyTarget(s, reg);
    out.provinces[reg.id] = { target: r0(t.value), why: t.why.filter(([d]) => Math.abs(d) >= 1).map(([d, text]) => [r0(d), text]), referendumAt: reg.referendumAt ?? null, placatedUntil: reg.placatedUntil ?? null };
  }
  out.space = c.space ? { ...spaceOf(c), building: c.space.building.map((b) => ({ ...b })) } : null;
  out.pledgeDetail = c.pledge ? { ...c.pledge, path: pledgePath(s, c) } : null;
  out.debtRatio = r0(debtRatio(c));
  out.debtLimit = debtLimit(c);
  out.finance = financeOwn(s, c);
  out.power = coupOwn(s, c);
  out.decisions = c.decisions ?? [];
  out.pandemic = c.pandemic ?? null;
  out.weeklyUpkeep = upkeep(s, c);
  return out;
}

export { RESOURCES, nation };
