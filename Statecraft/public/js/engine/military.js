// War: army groups, operations, battles, supply, air and naval campaigns, missiles and nuclear weapons.
//
// Leaders point at the map ("go to the North Caucasus oil fields") and the army goes at once: marching through
// friendly ground, fighting through enemy ground, landing from the sea. Fronts move both ways: an attack that is
// thrown back invites a counter-attack. Computer-run generals still pick their moment and regroup.

import { GEO } from './data/geo.js';
import { TERRAIN } from './data/regions.js';
import { REGION_NAMES, MINOR_TERRAIN, MINOR_QUALITY } from './names.js';
import {
  clamp, rand, chance, pick, news, alert as briefing, nameOf, nation, isMinor, atWar, allied, enemiesOf, friendlyGround, fuelCut,
  onSameSide, addRel, nextId, troopsLabel, alive, money, warsAccepted, rel, warBetween, hasNetwork, chronicle,
} from './core.js';
import { navyStep, navyTick, controlAt, PORTS, OFF_COAST, fleetSpeed, seaRoute, KM_PER_PX, mapDistance } from './navy.js';
import { shippingStep } from './shipping.js';
import { citiesIn } from './cities.js';
import { fx as doctrineFx, matchup, noteFighting } from './doctrine.js';
import {
  cellAt, cellX, cellY, cellXY, regionAt, holderAt, setHolder, rebase, landPath, nearestLand, provinceCell, supplyMap, cutOff, CELLS_OF,
  CITIES_AT, dist, terrainAt, provinceShares, neighbours4, isLand, cellRuns, normaliseOcc, CELL as CELL_SIZE, GW as GRID_W, GH as GRID_H,
  railBoost, landmassOf,
} from './land.js';
import { gpsCoverage, commsReady, satSees } from './space.js';
import { PROVINCES } from './data/regions.js';
import { NATIONS as COUNTRIES } from './data/nations.js';
import { surpriseFeature } from './terrain.js';
import { rangeProblem } from './science.js';
import { edgeOf } from './designs.js';
import { weatherAt, climateBase, mudAt } from './climate.js';

// How well a country's vehicles cover its army: 0 to 1, full at ten vehicles for every thousand troops
export const trucksFor = (c) => Math.min(1, (c?.vehicles ?? 0) / Math.max(1, (c?.troops ?? 0) * 10));

// Every report from the front is marked as war news, so it also runs in the News section
const alert = (s, cid, text, kind, extra = {}) => briefing(s, cid, text, kind, { front: true, ...extra });
// Spies deep inside the enemy's government: our generals fight knowing its plans
const knowsPlans = (s, who, enemy) => (s.countries[who]?.intel?.[enemy] ?? -1) > s.week;
// Troop numbers as the other side would put them: to the nearest 5,000
const approx = (k) => Math.max(1, Math.round(k / 5) * 5);

export const MAX_ARMIES = 14;
export const TRAITS = {
  aggressive: { name: 'Aggressive', note: '+15% attack, heavier losses' },
  defensive: { name: 'Defensive', note: '+20% in defence' },
  logistician: { name: 'Logistician', note: 'Better supply, and the wounded back in the ranks sooner' },
  maneuver: { name: 'Maneuver', note: 'Moves faster, finds better routes' },
  cautious: { name: 'Cautious', note: 'Fewer losses, slower to attack' },
};
// Traits a general earns in the field: from fighting in the snow or the desert, in the streets, holding a line,
// attacking, or tearing through one. Each is learned once, up to three.
export const VETERAN_TRAITS = {
  winter: { name: 'Winter warrior', note: 'Half the toll of winter on the army' },
  heat: { name: 'Desert fox', note: 'Half the toll of heat on the army' },
  street: { name: 'Street fighter', note: '+20% in street fighting' },
  defend: { name: 'Iron wall', note: '+10% in defence' },
  attack: { name: 'Hard charger', note: '+10% attack' },
  shock: { name: 'Breakthrough artist', note: 'Breaks through lines far better' },
};
export const MAX_EARNED = 3;
export const XP_PER_LEVEL = 3; // about three weeks of winning battles
export const earned = (gen, k) => Boolean(gen?.earned?.includes(k));
export const AGGRESSION = {
  cautious: { name: 'Cautious', attackAt: 1.4, losses: 0.75 },
  balanced: { name: 'Balanced', attackAt: 0.9, losses: 1 },
  allout: { name: 'All-out', attackAt: 0, losses: 1.4 },
};

const TERRAIN_OF = Object.fromEntries(PROVINCES.map((p) => [p.id, p.terrain]));
export const terrainOf = (id) => TERRAIN[TERRAIN_OF[id] ?? MINOR_TERRAIN[id] ?? 'plains'];
export const regionName = (id) => REGION_NAMES[id] ?? id;

/* ---------- Measures ---------- */

const quality = (s, id) => (s.countries[id] ? 0.6 + 0.08 * s.countries[id].tech.army : MINOR_QUALITY[id] ?? 0.5);
// Big provinces take longer to overrun: there is more ground to cross and hold
const depth = (id) => clamp(Math.sqrt((GEO[id]?.area ?? 1500) / 1500), 0.7, 2.2);
// How big a province is next to an ordinary one (1), up to about 3 for Siberia or the Sahara
const size = (id) => depth(id) / 0.7;
const airQuality = (c) => (0.6 + 0.08 * c.tech.air) * edgeOf(c, 'aircraft');

export function distanceKm(a, b) {
  const ga = GEO[a];
  const gb = GEO[b];
  const toRad = Math.PI / 180;
  const dLat = (gb.lat - ga.lat) * toRad;
  const dLon = (gb.lon - ga.lon) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(ga.lat * toRad) * Math.cos(gb.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Forces a holder keeps at home, spread over the provinces it controls (more on fronts and around the capital)
export function garrisons(s) {
  const out = new Map();
  const holders = new Map();
  for (const reg of Object.values(s.regions)) {
    const list = holders.get(reg.ctrl) ?? holders.set(reg.ctrl, []).get(reg.ctrl);
    list.push(reg);
  }
  for (const [holder, regs] of holders) {
    const n = nation(s, holder);
    if (!n) continue;
    let troops = n.troops;
    let tanks = n.tanks;
    for (const a of Object.values(s.armies)) if (a.owner === holder) { troops -= a.troops; tanks -= a.tanks; }
    troops = Math.max(0, troops);
    tanks = Math.max(0, tanks);
    const enemies = enemiesOf(s, holder);
    const weights = regs.map((reg) => {
      const front = GEO[reg.id].adj.some((id) => enemies.has(s.regions[id]?.ctrl));
      const capital = PROVINCES.find((p) => p.id === reg.id)?.capital || reg.id === holder;
      // Troops are rushed to a province in revolt, to put the uprising down
      return 1 + (front ? 5 : 0) + (capital ? 2 : 0) + (reg.owner === holder ? 0 : 0.5) + (reg.revolt ? 4 : 0);
    });
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    regs.forEach((reg, i) => out.set(reg.id, { troops: (troops * weights[i]) / total, tanks: (tanks * weights[i]) / total, holder }));
  }
  return out;
}

// Fighting strength is numbers: men and tanks, and how good they are. Nothing weakens an army that still has its
// men: whatever wears it down (battle, hunger, short supply, no fuel, encirclement, bombing) costs it men and tanks,
// and a weakened army is simply a smaller one.
function power(troops, tanks, qual, terrain) {
  return (troops + tanks * 0.05 * terrain.armor) * qual;
}

// About this share of battle casualties are wounded who can come back to the ranks (see militaryTick)
const WOUNDED = 0.3;
const wound = (a, lost) => { a.wounded = (a.wounded ?? 0) + lost * WOUNDED; };

// What ground and fortifications add to a defence. They help, but they can't make up for being outnumbered
// three to one: mountains count about 1.55 times, a fully fortified line half as much again.
export const holdFactor = (terrain, fort = 0) => terrain.defend ** 0.75 * (1 + 0.1 * fort);

// Sheer mass: a side with two, five, fifteen times the men attacks everywhere at once, feeds in fresh units, goes
// round every flank and never lets the enemy rest. Worth nothing at even numbers, +19% at 2:1, +41% at 4:1, about
// double at 15:1 and triple at 80:1: no ground, fort or doctrine makes up for being swamped.
export const massBonus = (mine, theirs) => Math.max(1, Math.max(1, mine) / Math.max(1, theirs)) ** 0.25;

function genBonus(gen, role) {
  let m = 1 + 0.04 * (gen.skill - 1);
  if (gen.trait === 'aggressive' && role === 'attack') m *= 1.15;
  if (gen.trait === 'defensive' && role === 'defend') m *= 1.2;
  if (gen.trait === 'cautious' && role === 'attack') m *= 0.9;
  if (role === 'attack' && earned(gen, 'attack')) m *= 1.1;
  if (role === 'defend' && earned(gen, 'defend')) m *= 1.1;
  return m;
}

// Doctrine (doctrine.js): how each country's armies fight
const dfx = (s, id) => doctrineFx(s, id);
// Rough ground: hills, forests, mountains, marshes, jungle, cities
const rough = (terrain) => terrain.defend > 1.1;
// What a surrounded army gets in (before an airlift): it loses men and tanks for want of the rest
const POCKET_SUPPLY = 0.2;
// What a defender's doctrine adds to holding a province: fortifications count for more behind a fortified line
export const defendMul = (s, holder, terrain, fort) => holdFactor(terrain, fort * (1 + (dfx(s, holder).fort ?? 0))) * (1 + (dfx(s, holder).defend ?? 0));

// A rough strength guess for a province's defence, used by generals and the AI to plan
export function defenceEstimate(s, regionId, gar = garrisons(s)) {
  const reg = s.regions[regionId];
  const terrain = terrainOf(regionId);
  const g = gar.get(regionId) ?? { troops: 0, tanks: 0 };
  let p = power(g.troops, g.tanks, quality(s, reg.ctrl), terrain) + militiaPower(s, reg, terrain);
  for (const a of Object.values(s.armies)) {
    if (a.region === regionId && !a.sea && onSameSide(s, a.owner, reg.ctrl)) {
      p += power(a.troops, runningTanks(s, a) * (1 + (dfx(s, a.owner).armorDefend ?? 0)), quality(s, a.owner), terrain) * genBonus(a.gen, 'defend');
    }
  }
  return p * defendMul(s, reg.ctrl, terrain, reg.fort);
}

// Every tank an army has counts in full, however good its design: a shortage of fuel costs tanks (abandoned where
// they stand, see militaryTick and pocketTick), never the strength of the ones it still has
const runningTanks = (s, a) => a.tanks * edgeOf(s.countries[a.owner], 'tanks');

export function armyAttackEstimate(s, a, regionId) {
  const terrain = terrainOf(regionId);
  const d = dfx(s, a.owner);
  const tanks = runningTanks(s, a) * Math.max(0.3, 1 + (d.armor ?? 0));
  return power(a.troops, tanks, quality(s, a.owner), terrain) * genBonus(a.gen, 'attack')
    * (1 + (d.attack ?? 0) + (rough(terrain) ? d.roughAttack ?? 0 : 0));
}

// How well an army can break through a line and run on into the open behind it: mechanised (tanks per thousand
// men) and trained to it by its doctrine. 0 (foot infantry) to about 1.
export function breakthroughOf(s, a) {
  const armour = clamp(runningTanks(s, a) / Math.max(1, a.troops) / 3, 0, 1);
  const tech = 0.6 + 0.05 * (s.countries[a.owner]?.tech?.army ?? 4);
  return clamp(armour * 0.6 * tech + (dfx(s, a.owner).breakthrough ?? 0) * (0.4 + 0.6 * armour) + (earned(a.gen, 'shock') ? 0.2 : 0), 0, 1.2);
}

// The people of a province defending their own homeland take up arms: a home guard of about 4,000 for every
// million people, many times that under a people's war. It fights as the cities do, and is used up as they fall.
export function militiaOf(s, reg) {
  const holder = reg.ctrl;
  if (reg.owner !== holder || (reg.people ?? reg.owner) !== holder || !s.countries[holder]) return 0;
  const k = 1 + 2 * (dfx(s, holder).militia ?? 0);
  return Math.max(0, reg.pop * 4 * k - (reg.militiaLost ?? 0));
}
const militiaPower = (s, reg, terrain) => power(militiaOf(s, reg), 0, 0.4, terrain);

/* ---------- Fuel ---------- */

// Oil burned per week, in millions of barrels a day (the market's unit), per thousand troops and per tank.
// Fighting burns the most: tanks, trucks, generators and artillery tractors all running. About 0.3 barrels per
// soldier a day in battle, as in modern campaigns.
export const FUEL = { hold: [0.00005, 0.000001], march: [0.0002, 0.000006], fight: [0.0003, 0.00001] };
export const AIR_FUEL = 0.00003; // per aircraft flying a campaign
export const SHIP_FUEL = { underway: 0.0006, idle: 0.0001 }; // per warship (a carrier counts as eight)
export const armyMode = (a) => (a.battle ? 'fight' : a.path?.length || a.sea ? 'march' : 'hold');
export const armyFuel = (a, mode = armyMode(a)) => a.troops * FUEL[mode][0] + a.tanks * FUEL[mode][1];

// What an army consumes each week to keep going, in the market's units: oil (fuel), grain (food) and iron
// (munitions and spare parts; a battle burns six times what holding a line does). If its country runs out of one,
// or its supply line is cut, it lives off what it carries for GRACE_WEEKS; then it starts to fall apart fast.
export const GRACE_WEEKS = 2;
export const ARMY_RES = ['oil', 'food', 'iron'];
export function armyNeeds(a, mode = armyMode(a)) {
  const k = mode === 'fight' ? 6 : mode === 'march' ? 1.5 : 1;
  return { oil: armyFuel(a, mode), food: a.troops * 0.0006, iron: (a.troops * 0.0002 + a.tanks * 0.00002) * k };
}
// An army beyond our own country's ground: it lives at the end of a supply line
export function abroad(s, a) {
  if (a.sea || a.x == null) return false;
  const reg = s.regions[a.region];
  return reg?.owner !== a.owner || holderAt(s, cellAt(a.x, a.y)) !== a.owner;
}
// What its supply line costs each week ($ billions): trucks, rail, depots and guards, more the farther from home
export function supplyLineCost(s, a) {
  const c = s.countries[a.owner];
  if (!c || !abroad(s, a)) return 0;
  const cf = 0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60);
  const hops = hopsHome(s, a) ?? 8;
  return (a.troops * 0.0007 + a.tanks * 0.00009) * (1 + hops * 0.2) * cf;
}
// Rebuilding a line the enemy has cut: six weeks of its running cost (at least $50 million)
export const lineRepairCost = (s, a) => Math.max(0.05, supplyLineCost(s, a) * 6);

// Weeks to march along a path, and the oil it burns (plus a fortnight of fighting if it ends in an attack)
export function orderFuel(s, a, path, attack = false) {
  // The way as waypoints (map pixels, 20 km each), or the old way as province ids
  let km = 0;
  let from = a.x != null ? [a.x, a.y] : a.region;
  for (const p of path ?? []) {
    if (Array.isArray(p)) { const cell = cellAt(p[0], p[1]); km += Math.hypot(p[0] - from[0], p[1] - from[1]) * 20 * terrainAt(cell).move / railBoost(s, a.owner, cell); from = p; } else { km += moveCost(s, typeof from === 'string' ? from : a.region, p); from = p; }
  }
  const weeks = km / Math.max(50, marchSpeed(s, a));
  const oil = weeks * armyFuel(a, 'march') + (attack ? 2 * armyFuel(a, 'fight') : 0);
  return { weeks, oil };
}

// What a country's forces burn this week: { armies, garrisons, air, navy, total }
export function forcesFuel(s, c) {
  let armies = 0;
  let inArmies = 0;
  for (const a of Object.values(s.armies)) {
    if (a.owner !== c.id) continue;
    armies += armyFuel(a) * (1 + (dfx(s, c.id).fuel ?? 0));
    inArmies += a.troops;
  }
  const garrisons = Math.max(0, c.troops - inArmies) * FUEL.hold[0] + c.aircraft * 0.000004 + Math.max(0, c.tanks) * FUEL.hold[1] * 0.5;
  const air = (c.airOps ?? []).reduce((t, o) => t + o.aircraft * AIR_FUEL, 0);
  let navy = 0;
  for (const f of Object.values(s.fleets ?? {})) {
    if (f.owner !== c.id) continue;
    const ships = f.ships + (f.destroyers ?? 0) + (f.carriers ?? 0) * 8;
    navy += ships * (f.route?.length || f.mission === 'blockade' || f.mission === 'patrol' ? SHIP_FUEL.underway : SHIP_FUEL.idle);
  }
  return { armies, garrisons, air, navy, total: armies + garrisons + air + navy };
}

/* ---------- Routes ---------- */

// Cheapest route for an army: through friendly ground, and (for an offensive) through enemy provinces
export function route(s, owner, from, to, { offensive = true, maneuver = false } = {}) {
  if (from === to) return [];
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const open = [[0, from]];
  const done = new Set();
  while (open.length) {
    open.sort((a, b) => a[0] - b[0]);
    const [d, id] = open.shift();
    if (done.has(id)) continue;
    done.add(id);
    if (id === to) break;
    for (const next of GEO[id].adj) {
      const reg = s.regions[next];
      if (!reg) continue;
      const holder = reg.ctrl;
      const terrain = terrainOf(next);
      let cost;
      // Our land, an ally's, a puppet's, or a country that granted us access. Anyone else must be asked first.
      if (friendlyGround(s, owner, holder)) cost = 0.5 * moveCost(s, id, next) / 600;
      else if (offensive && atWar(s, owner, holder)) cost = 2 * terrain.move * terrain.defend + 1;
      else continue;
      if (maneuver) cost *= 0.8;
      const nd = d + cost;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        prev.set(next, id);
        open.push([nd, next]);
      }
    }
  }
  if (!prev.has(to)) return null;
  const path = [];
  for (let id = to; id !== from; id = prev.get(id)) path.unshift(id);
  return path;
}

// The neutral countries standing between an army and its objective (when there is no route without them)
export function blockers(s, owner, from, to) {
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const open = [[0, from]];
  const done = new Set();
  while (open.length) {
    open.sort((a, b) => a[0] - b[0]);
    const [d, id] = open.shift();
    if (done.has(id)) continue;
    done.add(id);
    if (id === to) break;
    for (const next of GEO[id].adj) {
      const reg = s.regions[next];
      if (!reg) continue;
      const holder = reg.ctrl;
      const friendly = friendlyGround(s, owner, holder);
      const cost = friendly ? 1 : atWar(s, owner, holder) ? 2 : 6;
      const nd = d + cost;
      if (nd < (dist.get(next) ?? Infinity)) { dist.set(next, nd); prev.set(next, id); open.push([nd, next]); }
    }
  }
  if (!prev.has(to)) return [];
  const out = new Set();
  for (let id = to; id && id !== from; id = prev.get(id)) {
    const h = s.regions[id].ctrl;
    if (!friendlyGround(s, owner, h) && !atWar(s, owner, h)) out.add(h);
  }
  return [...out];
}

export function noRouteReason(s, owner, from, to) {
  const holder = s.regions[to]?.ctrl;
  const block = blockers(s, owner, from, to).filter((h) => h !== holder);
  if (block.length) {
    const names = block.map((h) => nameOf(s, h)).join(' and ');
    return `The only way to ${regionName(to)} crosses ${names}, which ${block.length > 1 ? 'don\'t' : 'doesn\'t'} let our troops through. Ask for military access (Diplomacy), or declare war and fight through.`;
  }
  return `There is no land route to ${regionName(to)}.`;
}

/* ---------- Orders ---------- */

export const MIN_ARMY = 5;
// Training and kit for reservists called straight into an army, per thousand troops, before the country's cost level
export const DRAFT_COST = 0.006;
export const draftCost = (c, k) => k * DRAFT_COST * (0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60));

/* ---------- Climate: winter and heat ---------- */

// Cold-weather gear (winter clothing, tents and stoves, antifreeze, white camouflage, skis) and hot-weather gear
// (water bowsers, light uniforms, dust filters, shade), per thousand men, in billions
export const KITS = {
  winter: { name: 'Winter gear', icon: '❄', per: 0.0025, note: 'Winter clothing, heated tents, antifreeze for the engines and white camouflage.' },
  heat: { name: 'Desert gear', icon: '☀', per: 0.0015, note: 'Water bowsers, light uniforms, dust filters for the engines and shade for the men.' },
};
const kitFactor = (c) => 0.45 + 0.55 * Math.min(1, (c.gdp / Math.max(0.01, c.pop)) / 60);
// What it costs to equip the men in an army who don't have the gear yet
export function kitCost(s, a, kind) {
  const c = s.countries[a.owner];
  if (!c || !KITS[kind]) return 0;
  return Math.max(0, a.troops - (a.kit?.[kind] ?? 0)) * KITS[kind].per * kitFactor(c);
}

// How a country's own land prepares its soldiers for a kind of weather: the average harshness of its own provinces
const nativeCache = new Map();
function nativeClimate(s, cid, kind) {
  const key = `${cid}:${kind}`;
  const hit = nativeCache.get(key);
  if (hit && hit.w === s.week && hit.s === s) return hit.v;
  let sum = 0;
  let n = 0;
  for (const [id, reg] of Object.entries(s.regions)) if (reg.owner === cid) { sum += climateBase(id, kind); n++; }
  const v = n ? sum / n : 0;
  nativeCache.set(key, { w: s.week, s, v });
  return v;
}

// How ready an army is for the weather where it stands, 0 to 1: at home its men know the climate, and the country
// keeps them clothed for it; abroad they are as ready as their own country's weather has made them (Russians in a
// Russian winter, not Germans: an army from a land with milder weather is far less ready than the gap suggests) and
// as the gear they were issued covers them
export function preparedness(s, a, kind, regionId = a.region) {
  if (!kind) return 1;
  const gear = Math.min(1, (a.kit?.[kind] ?? 0) / Math.max(1, a.troops));
  if (s.regions[regionId]?.owner === a.owner) return 1;
  const here = climateBase(regionId, kind);
  const native = here > 0 ? Math.min(1, nativeClimate(s, a.owner, kind) / here) ** 2 : 1;
  const prep = Math.max(gear, native);
  // A general who has fought through it before knows how to keep the troops alive in it
  return earned(a.gen, kind) ? 1 - (1 - prep) * 0.5 : prep;
}

// The weather where an army stands and how hard it hits it: exposure 0 (ready, or mild weather) to 1 (unready in
// the bitterest cold or the worst heat)
export function climateExposure(s, a, regionId = a.region) {
  const w = weatherAt(s, regionId);
  if (!w.kind) return { kind: null, sev: 0, prep: 1, exposure: 0 };
  const prep = preparedness(s, a, w.kind, regionId);
  return { kind: w.kind, sev: w.sev, prep, exposure: w.sev * (1 - prep) };
}
// Freezing or heat-struck men fight up to 40% worse
export const climateCombat = (s, a, regionId) => 1 - 0.4 * climateExposure(s, a, regionId).exposure;

// Buys the gear for every man in the army who lacks it. It reaches them at once: it is carried with the army.
export function equipArmy(s, c, a, kind) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  if (!KITS[kind]) return 'Pick winter or desert gear.';
  const cost = kitCost(s, a, kind);
  if (cost <= 0) return `${a.name} already has ${KITS[kind].name.toLowerCase()} for every man.`;
  if (cost > c.milFunds + c.treasury) return `${KITS[kind].name} for ${a.name} costs ${money(cost)}; you have ${money(c.milFunds + c.treasury)}.`;
  const fromFunds = Math.min(c.milFunds, cost);
  c.milFunds -= fromFunds;
  c.treasury -= cost - fromFunds;
  a.kit = { ...(a.kit ?? {}), [kind]: a.troops };
  a.climateWarned = null;
  if (c.human) briefing(s, c.id, `${a.name} is issued ${KITS[kind].name.toLowerCase()} (${money(cost)}).`, 'good');
  return null;
}

function loseTroops(c, n) { if (c && n > 0) c.troops = Math.max(0, c.troops - n); }
function loseTanks(c, n) { if (c && n > 0) c.tanks = Math.max(0, c.tanks - n); }
// Keep committed aircraft within the country's surviving fleet
export function trimAircraft(c) {
  if (!c) return;
  let left = Math.max(0, Math.floor(c.aircraft ?? 0));
  for (const o of c.airOps ?? []) { const keep = Math.min(o.aircraft, left); o.aircraft = keep; left -= keep; }
  c.airOps = (c.airOps ?? []).filter((o) => o.aircraft > 0);
  for (const o of c.airlifts ?? []) { const keep = Math.min(o.aircraft, left); o.aircraft = keep; left -= keep; }
  c.airlifts = (c.airlifts ?? []).filter((o) => o.aircraft > 0);
}

// Once a week: men freeze or collapse in the heat, up to 2% a week, and engines fail; computer-run countries buy
// the gear when their armies need it
function weatherTick(s, a, c) {
  if (a.sea) return;
  let e = climateExposure(s, a);
  if (!c.human && e.exposure > 0.1) {
    const cost = kitCost(s, a, e.kind);
    if (cost > 0 && cost < 0.25 * (c.milFunds + c.treasury) && !equipArmy(s, c, a, e.kind)) e = climateExposure(s, a);
  }
  if (e.exposure < 0.02) { if (e.exposure <= 0) a.climateWarned = null; return; }
  const lost = a.troops * 0.02 * e.exposure;
  a.troops -= lost;
  loseTroops(c, lost);
  const lostTanks = a.tanks * 0.01 * e.exposure;
  a.tanks -= lostTanks;
  loseTanks(c, lostTanks);
  a.climateLost = (a.climateLost ?? 0) + lost;
  bury(s, a.owner, lost * 0.5);
  if (e.exposure >= 0.15 && a.climateWarned !== e.kind) {
    a.climateWarned = e.kind;
    briefing(s, a.owner, e.kind === 'winter'
      ? `${a.name} is freezing in ${regionName(a.region)}: it has no winter gear. Men are lost to frostbite, engines won't start, and it fights worse. Issue winter gear (Military → Armies).`
      : `${a.name} is wilting in the heat of ${regionName(a.region)}: it has no desert gear. Men collapse from heatstroke, engines clog with dust, and it fights worse. Issue desert gear (Military → Armies).`, 'bad', { region: a.region });
  }
}

// Forms an army group in a province. Troops beyond those free at home are drafted from the reserves on the spot.
export function createArmy(s, c, { region, troops, tanks = 0, name }) {
  const mine = Object.values(s.armies).filter((a) => a.owner === c.id);
  if (mine.length >= MAX_ARMIES) return `You can field at most ${MAX_ARMIES} army groups. Merge or disband one first.`;
  const reg = s.regions[region];
  if (!reg || reg.ctrl !== c.id) return 'Armies form in a province you control.';
  const spot = formingSpot(s, c.id, region);
  if (spot < 0) return 'Armies form on ground you hold.';
  const free = freeForces(s, c);
  troops = Math.floor(Number(troops));
  tanks = Math.floor(Number(tanks) || 0);
  if (!(troops >= MIN_ARMY)) return `An army group needs at least ${MIN_ARMY},000 troops.`;
  if (tanks < 0 || tanks > free.tanks) return `Only ${Math.floor(free.tanks)} tanks are free to assign.`;
  const draft = Math.max(0, troops - Math.floor(free.troops));
  if (draft > Math.floor(Math.max(0, c.reserves))) {
    return `Only ${troopsLabel(free.troops)} troops are free and ${troopsLabel(Math.max(0, c.reserves))} reservists can be drafted.`;
  }
  if (draft > 0) {
    const cost = draftCost(c, draft);
    if (cost > c.milFunds + c.treasury) return `Drafting ${troopsLabel(draft)} reservists costs ${money(cost)}; you have ${money(c.milFunds + c.treasury)}.`;
    const fromFunds = Math.min(c.milFunds, cost);
    c.milFunds -= fromFunds;
    c.treasury -= cost - fromFunds;
    c.reserveBase = (c.reserveBase ?? c.reserves + c.mobTroops) - draft;
    c.reserves -= draft;
    c.troops += draft;
    // A sudden call-up is unpopular, more so in a democracy, and most of all with no threat to explain it
    const share = draft / Math.max(1, c.troops);
    const reason = c.threat?.value ?? (enemiesOf(s, c.id).size ? 0.6 : 0);
    c.boost -= Math.min(10, share * (c.gov === 'autocracy' ? 6 : 14) * (1.2 - reason));
    c.recentDraft = (c.recentDraft ?? 0) + Math.min(40, share * 120 * (1 - reason));
    news(s, `${c.name} drafts ${troopsLabel(draft)} reservists into the army.`, 'war', [c.id]);
  }
  const id = nextId(s, 'a');
  s.armies[id] = {
    id, owner: c.id, name: String(name || `${ordinal(c.generalsUsed + 1)} Army`).slice(0, 28),
    // full: the strength it was formed with (plus reinforcements); wounded: casualties who may come back
    gen: newGeneral(s, c), region, troops, tanks, full: troops, wounded: 0, supply: 1,
    op: { kind: 'hold', target: region, at: cellXY(spot), aggr: 'balanced' }, path: [], move: null, sea: null, attacking: null, battle: null,
    status: `Forming up in ${regionName(region)}`,
  };
  placeArmy(s.armies[id], ...cellXY(spot));
  c.generalsUsed++;
  return null;
}

// Where in a province an army forms: at its heart, or the nearest ground of it we still hold (-1 if none)
function formingSpot(s, owner, region) {
  const spot = provinceCell(region);
  if (spot >= 0 && holderAt(s, spot) === owner) return spot;
  return [...(CELLS_OF[region] ?? [])].find((i) => holderAt(s, i) === owner) ?? -1;
}

// Where an army thrown at `target` with everything should form up: the province we hold that is nearest to it over
// land (through our side's ground and the enemy's, as if at war with its holder), favouring provinces on the front
// with that country. With no way over land, the nearest province we hold, on the coast if possible (the army goes by
// sea, or waits for access). Null if there is nowhere to form an army. Works on the game or on a player's view of it.
export function attackBase(s, owner, target) {
  const foe = s.regions[target]?.ctrl;
  if (!foe || !GEO[target]) return null;
  const world = friendlyGround(s, owner, foe) ? s : hypotheticalWar(s, owner, foe);
  const mine = new Set(Object.values(s.regions).filter((r) => r.ctrl === owner && GEO[r.id] && formingSpot(s, owner, r.id) >= 0).map((r) => r.id));
  if (!mine.size) return null;
  const FRONT = 0.8;
  const score = (id, km) => km * (GEO[id].adj.some((n) => s.regions[n]?.ctrl === foe) ? FRONT : 1);
  // Distances over land from the target outward, through ground an army could cross
  let best = null;
  let bestScore = Infinity;
  const dist = new Map([[target, 0]]);
  const open = [[0, target]];
  const done = new Set();
  while (open.length) {
    open.sort((a, b) => a[0] - b[0]);
    const [d, id] = open.shift();
    if (done.has(id)) continue;
    // Nothing further out can beat the best found, even with the front bonus
    if (d * FRONT >= bestScore) break;
    done.add(id);
    if (mine.has(id) && score(id, d) < bestScore) { best = id; bestScore = score(id, d); }
    for (const next of GEO[id].adj) {
      const holder = s.regions[next]?.ctrl;
      if (!holder || done.has(next) || !(friendlyGround(world, owner, holder) || atWar(world, owner, holder))) continue;
      const nd = d + distanceKm(id, next);
      if (nd < (dist.get(next) ?? Infinity)) { dist.set(next, nd); open.push([nd, next]); }
    }
  }
  if (best) return best;
  for (const id of mine) {
    const sc = distanceKm(id, target) * (GEO[id].coast ? 1 : 1.5);
    if (sc < bestScore) { best = id; bestScore = sc; }
  }
  return best;
}

export function freeForces(s, c) {
  let troops = c.troops;
  let tanks = c.tanks;
  for (const a of Object.values(s.armies)) if (a.owner === c.id) { troops -= a.troops; tanks -= a.tanks; }
  return { troops: Math.max(0, troops), tanks: Math.max(0, tanks) };
}

function newGeneral(s, c) {
  const names = COUNTRIES[c.id]?.generals ?? ['Smith'];
  const surname = names[c.generalsUsed % names.length];
  const rank = c.generalsUsed >= names.length ? ` ${['II', 'III', 'IV'][Math.floor(c.generalsUsed / names.length) - 1] ?? ''}` : '';
  const r = rand(s);
  return { name: `Gen. ${surname}${rank}`.trim(), skill: r < 0.15 ? 5 : r < 0.4 ? 4 : r < 0.75 ? 3 : 2, trait: pick(s, Object.keys(TRAITS)) };
}

// The world as it would be if `me` declared war on `foe` (leaving any alliance they share): for checking an attack first
export function hypotheticalWar(s, me, foe) {
  if (atWar(s, me, foe)) return s;
  const alliances = {};
  for (const [id, al] of Object.entries(s.alliances)) {
    alliances[id] = al.members.includes(foe) && al.members.includes(me) ? { ...al, members: al.members.filter((m) => m !== me) } : al;
  }
  return { ...s, alliances, wars: [...s.wars, { a: me, b: foe }] };
}

/* ---------- Crossing the sea ---------- */
//
// Any order an army can't carry out over land goes by sea. It marches to the best port its side holds on its own
// stretch of land, takes ship, sails the sea lanes to the port nearest where it is going (on that stretch of land),
// and lands there, storming the beaches if the coast is the enemy's; then it goes on to where it was sent. Troop
// transports are slower than warships, and loading and landing take time. Nothing stops a crossing: enemy fleets in
// the waters it crosses sink transports (men lost), and our own fleets there shield them.

// How fast troop transports sail, km a week: 60% of the country's warships
export const transportSpeed = (s, owner) => fleetSpeed(s, owner) * 0.6;
// Weeks to put an army on ships and to land it again
export const BOARDING = 0.5;

// The shore a port serves: the land cell of its province nearest the harbour
const SHORES = new Map();
function portShore(id) {
  if (!SHORES.has(id)) SHORES.set(id, PORTS[id] ? nearestLand(PORTS[id][0], PORTS[id][1], (i) => regionAt(i) === id) : -1);
  return SHORES.get(id);
}

// The length of a line of waypoints from a starting point, in km
function lineKm(from, pts) {
  let km = 0;
  let [x, y] = from;
  for (const [px, py] of pts) {
    km += Math.hypot(px - x, py - y);
    x = px;
    y = py;
  }
  return km * KM_PER_PX;
}

// A voyage for an army to a point it can't reach over land: { op, path, status } to march to the port and sail
// (or { embark } to sail at once), or { error } if there is no port to sail from or coast to land on.
// then: what to do once landed ({ kind, target, at, enemy }).
function planVoyage(s, c, army, p, then, aggr) {
  const goal = nearestLand(p.x, p.y);
  const mass = landmassOf(goal);
  // Where to land: the port nearest the destination on its stretch of land, on ground that is ours, a friend's,
  // or an enemy's (never a neutral's)
  let landing = null;
  for (const id of Object.keys(PORTS)) {
    const shore = portShore(id);
    if (shore < 0 || landmassOf(shore) !== mass || !s.regions[id]) continue;
    const h = holderAt(s, shore);
    if (!h || (!friendlyGround(s, c.id, h) && !atWar(s, c.id, h))) continue;
    const d = dist(cellX(shore), cellY(shore), p.x, p.y);
    if (!landing || d < landing.d) landing = { id, d };
  }
  if (!landing) return { error: `There is no coast near ${regionName(p.region)} that our troops could land on.` };
  // Where to sail from: a port our side holds on the army's own stretch of land. The few likeliest by a straight-line
  // guess, then the real roads and sea lanes decide.
  const here = nearestLand(army.x, army.y);
  const home = landmassOf(here);
  const march = Math.max(50, marchSpeed(s, army));
  const sail = transportSpeed(s, c.id);
  const lp = PORTS[landing.id];
  const ports = Object.keys(PORTS).filter((id) => {
    const shore = portShore(id);
    return shore >= 0 && landmassOf(shore) === home && friendlyGround(s, c.id, holderAt(s, shore));
  });
  if (!ports.length) return { error: `${army.name} has no port on our side to sail from.` };
  const guess = (id) => dist(army.x, army.y, cellX(portShore(id)), cellY(portShore(id))) * KM_PER_PX / march
    + mapDistance(PORTS[id][0], PORTS[id][1], lp[0], lp[1]) * KM_PER_PX / sail;
  let best = null;
  for (const id of ports.sort((a, b) => guess(a) - guess(b)).slice(0, 4)) {
    const shore = portShore(id);
    const near = dist(army.x, army.y, cellX(shore), cellY(shore)) < CELL_SIZE * 1.5;
    const walk = near ? [] : landPath(s, c.id, [army.x, army.y], cellXY(shore), { avoid: enemyZones(s, c.id) });
    if (!walk) continue;
    const route = id === landing.id ? [lp] : seaRoute(PORTS[id], lp);
    if (!route) continue;
    const weeks = lineKm([army.x, army.y], walk) / march + BOARDING + lineKm(PORTS[id], route) / sail;
    if (!best || weeks < best.weeks) best = { id, shore, walk, route, weeks };
  }
  if (!best) return { error: `There is no way by sea from our ports to ${regionName(landing.id)}.` };
  const voyage = { from: best.id, to: landing.id, route: best.route.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]), then };
  const weeks = Math.max(1, Math.round(best.weeks));
  if (!best.walk.length) return { embark: voyage, status: `Taking ship at ${regionName(best.id)} for ${regionName(landing.id)}, about ${weeks} week${weeks === 1 ? '' : 's'} away` };
  return {
    op: { kind: 'move', target: best.id, at: cellXY(best.shore), aggr, voyage },
    path: best.walk,
    status: `Marching to ${regionName(best.id)} to take ship for ${regionName(landing.id)} (about ${weeks} week${weeks === 1 ? '' : 's'} in all)`,
  };
}

// At the port: the army goes aboard and sails
function embark(s, a, c, voyage) {
  const km = lineKm(PORTS[voyage.from], voyage.route);
  const weeks = BOARDING + km / transportSpeed(s, c.id);
  placeArmy(a, ...PORTS[voyage.from]);
  a.sea = { from: voyage.from, to: voyage.to, route: voyage.route, left: weeks, total: weeks, then: voyage.then };
  a.op = { kind: 'hold', target: voyage.to, at: voyage.then?.at ?? cellXY(provinceCell(voyage.to)), aggr: a.op?.aggr ?? 'balanced' };
  a.path = [];
  a.battle = null;
  a.attacking = null;
  a.status = `At sea, bound for ${regionName(voyage.to)}`;
}

// Puts an army at sea a share of the way along its route
function placeAtSea(a, from, route, share) {
  const total = lineKm(from, route);
  let want = total * share;
  let [x, y] = from;
  for (const [px, py] of route) {
    const seg = Math.hypot(px - x, py - y) * KM_PER_PX;
    if (seg >= want && seg > 0) {
      const k = want / seg;
      placeArmy(a, x + (px - x) * k, y + (py - y) * k);
      return;
    }
    want -= seg;
    x = px;
    y = py;
  }
  placeArmy(a, x, y);
}

/* ---------- Automatic capture ---------- */

const CAPITAL_IDS = new Set(PROVINCES.filter((p) => p.capital).map((p) => p.id));

// The nearest province held (mostly) by a country at war with this army's owner that it can reach over land, or null
function nextConquest(s, a) {
  const owner = a.owner;
  const dist = new Map([[a.region, 0]]);
  const open = [[0, a.region]];
  const done = new Set();
  while (open.length) {
    open.sort((x, y) => x[0] - y[0]);
    const [d, id] = open.shift();
    if (done.has(id)) continue;
    done.add(id);
    if (id !== a.region && atWar(s, owner, s.regions[id].ctrl)) return id;
    for (const next of GEO[id].adj) {
      const reg = s.regions[next];
      if (!reg) continue;
      let cost;
      if (friendlyGround(s, owner, reg.ctrl)) cost = 0.5 * moveCost(s, id, next) / 600;
      else if (atWar(s, owner, reg.ctrl)) cost = 2 * terrainOf(next).move * terrainOf(next).defend + 1 - (CAPITAL_IDS.has(next) ? 1 : 0);
      else continue;
      const nd = d + Math.max(0.1, cost);
      if (nd < (dist.get(next) ?? Infinity)) { dist.set(next, nd); open.push([nd, next]); }
    }
  }
  return null;
}

export function setAuto(s, c, a, on) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  a.auto = Boolean(on);
  a.autoAt = 0;
  if (a.auto) briefing(s, c.id, `${a.gen.name} has orders to keep attacking: ${a.name} will push on into one enemy province after another until no enemy is left within reach, or it is destroyed.`, 'info');
  return null;
}

// An army on automatic capture with nothing to do picks its next objective: the nearest ground an enemy still
// holds, and on into it, about 400 km deep
function nextGround(s, a) {
  const start = cellAt(a.x, a.y);
  const seen = new Set([start]);
  const queue = [start];
  let hit = -1;
  for (let qi = 0; qi < queue.length && qi < 30000; qi++) {
    const i = queue[qi];
    const h = holderAt(s, i);
    if (i !== start && atWar(s, a.owner, h)) { hit = i; break; }
    for (const j of neighbours4(i)) {
      if (seen.has(j) || !isLand(j)) continue;
      const hj = holderAt(s, j);
      if (!hj || !(friendlyGround(s, a.owner, hj) || atWar(s, a.owner, hj))) continue;
      seen.add(j);
      queue.push(j);
    }
  }
  if (hit < 0) return null;
  // Deeper in: the enemy-held cell furthest from us within about 400 km of the first one
  const hx = cellX(hit);
  const hy = cellY(hit);
  let best = hit;
  let bd = 0;
  const r = 8;
  const gx0 = Math.floor(hx / CELL_SIZE);
  const gy0 = Math.floor(hy / CELL_SIZE);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const gy = gy0 + dy;
    if (gy < 0 || gy >= GRID_H) continue;
    const i = gy * GRID_W + ((gx0 + dx + GRID_W) % GRID_W);
    if (!isLand(i) || !atWar(s, a.owner, holderAt(s, i))) continue;
    const d = dist(a.x, a.y, cellX(i), cellY(i));
    if (d > bd && dist(hx, hy, cellX(i), cellY(i)) <= r * CELL_SIZE) { bd = d; best = i; }
  }
  return [cellX(best), cellY(best)];
}

function autoCapture(s, a, c) {
  // (not while it marches to a port to take ship: once ashore across the sea it carries on from there)
  if (!a.auto || a.sea || a.battle || a.op?.voyage) return;
  const busy = a.path.length && a.op.kind === 'advance';
  if (busy || (a.autoAt ?? 0) > (s.stepNo ?? 0)) return;
  a.autoAt = (s.stepNo ?? 0) + 4;
  const next = enemiesOf(s, a.owner).size ? nextGround(s, a) : null;
  if (!next) {
    a.status = enemiesOf(s, a.owner).size ? 'Automatic capture: no enemy within reach over land' : 'Automatic capture: no enemies left';
    return;
  }
  if (!orderArmy(s, c, a, { kind: 'advance', x: next[0], y: next[1], aggr: a.op.aggr ?? 'balanced' })) a.status = `Automatic capture: advancing on ${regionName(regionAt(cellAt(next[0], next[1])))}`;
}

/* ---------- Orders ---------- */
//
// An army stands at a point on the map, not in a province. It is told to go somewhere: a point, a province, or an
// enemy army.
//   move     march over our side's ground to a point and hold there; it won't start a fight
//   advance  push into enemy ground to a point: it takes the land it crosses and attacks any enemy army in its way
//   attack   go after one enemy army and fight it
//   hold     stay put, and defend if attacked
// Being at war is not enough for a battle: one side has to mean to attack (advance or attack). Two armies at war
// can face each other across a border for months.

// Where an order points: { x, y, region }, from a province, a point or an enemy army
function orderPoint(s, { target, x, y, enemy }) {
  if (enemy && s.armies[enemy]) { const e = s.armies[enemy]; return { x: e.x, y: e.y, region: e.region, enemy }; }
  if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
    const cell = nearestLand(Number(x), Number(y));
    if (cell < 0) return null;
    return { x: cellX(cell), y: cellY(cell), region: regionAt(cell) };
  }
  if (target && s.regions[target]) { const cell = provinceCell(target); return cell < 0 ? null : { x: cellX(cell), y: cellY(cell), region: target }; }
  return null;
}

// The enemy armies a march order steers clear of
const enemyZones = (s, owner) => Object.values(s.armies).filter((b) => !b.sea && b.x != null && atWar(s, owner, b.owner)).map((b) => [b.x, b.y, CONTACT]);

// Works out an order without carrying it out: { error } or the new operation. Anywhere it can't reach over land it
// goes by sea (planVoyage), unless noSea (an army that has just landed doesn't set sail again).
function planOrder(s, c, army, { kind, target, x, y, enemy, aggr = 'balanced', noSea = false }) {
  if (!army || army.owner !== c.id) return { error: 'That army is not yours.' };
  if (!AGGRESSION[aggr]) aggr = 'balanced';
  if (army.sea) return { error: `${army.name} is at sea and can't take new orders until it lands.` };
  if (army.x == null) placeArmy(army, ...cellXY(provinceCell(army.region)));
  const here = [army.x, army.y];
  if (kind === 'hold' && target == null && x == null && !enemy) return { op: { kind: 'hold', target: army.region, at: here, aggr }, path: [], status: `Holding near ${regionName(army.region)}` };
  // (An old order kind: a landing is now just an order to go somewhere across the sea)
  if (kind === 'invade') kind = 'advance';
  const p = orderPoint(s, { target, x, y, enemy });
  if (!p) return { error: 'Pick a point on land.' };
  const cell = cellAt(p.x, p.y);
  const holder = holderAt(s, cell);
  const name = regionName(p.region);
  const bySea = (then, why) => (noSea ? { error: why } : planVoyage(s, c, army, p, then, aggr));
  // An enemy army: go after it
  if (enemy) {
    const e = s.armies[enemy];
    if (!e || e.sea) return { error: 'That army is out of reach.' };
    if (!atWar(s, c.id, e.owner)) return { error: `You are not at war with ${nameOf(s, e.owner)}. Declare war first.` };
    const path = landPath(s, c.id, here, [p.x, p.y], { offensive: true });
    if (path) return { op: { kind: 'attack', enemy, target: e.region, at: [p.x, p.y], from: here, aggr }, path, status: `Going after ${nameOf(s, e.owner)}'s ${e.name}` };
    return bySea({ kind: 'attack', enemy, target: e.region, at: [p.x, p.y] }, `There is no way over land to ${nameOf(s, e.owner)}'s ${e.name}.`);
  }
  if (holder == null) return { error: 'Pick a point on land.' };
  // An attack on a country we are at peace with (an ally's ground too) needs a war first
  if ((kind === 'attack' || kind === 'advance') && holder !== c.id && !atWar(s, c.id, holder)) return { error: `You are not at war with ${nameOf(s, holder)}. Declare war first.` };
  // Our side's ground: march there and hold it (fighting through enemy ground only when there is no other way)
  if (friendlyGround(s, c.id, holder)) {
    const walk = landPath(s, c.id, here, [p.x, p.y], { avoid: enemyZones(s, c.id) });
    if (walk) return { op: { kind: kind === 'hold' ? 'hold' : 'move', target: p.region, at: [p.x, p.y], aggr }, path: walk, status: walk.length ? `Moving to ${name}` : `Holding near ${name}` };
    const fight = landPath(s, c.id, here, [p.x, p.y], { offensive: true });
    if (fight) return { op: { kind: 'advance', target: p.region, at: [p.x, p.y], aggr, through: true }, path: fight, status: `Fighting through to ${name}` };
    return bySea({ kind: 'move', target: p.region, at: [p.x, p.y] }, noRouteReason(s, c.id, army.region, p.region));
  }
  if (!atWar(s, c.id, holder)) return { error: `${name} is held by ${nameOf(s, holder)}, which we are not at war with. Declare war first.` };
  if (kind === 'hold' || kind === 'move') return { error: `${name} is enemy ground: send the army to advance or attack there.` };
  const path = landPath(s, c.id, here, [p.x, p.y], { offensive: true });
  if (path) return { op: { kind: 'advance', target: p.region, at: [p.x, p.y], aggr }, path, status: `Advancing on ${name}` };
  return bySea({ kind: 'advance', target: p.region, at: [p.x, p.y] }, noRouteReason(s, c.id, army.region, p.region));
}

// Checks an attack as if war were already declared, so a leader can declare war and attack in one step
export function checkOrder(s, c, army, order) {
  const holder = order.enemy ? s.armies[order.enemy]?.owner : s.regions[order.target]?.ctrl ?? (order.x != null ? holderAt(s, nearestLand(Number(order.x), Number(order.y))) : null);
  const peaceful = order.kind === 'hold' || order.kind === 'move' || holder === c.id || (order.kind === 'go' && holder && friendlyGround(s, c.id, holder));
  const world = holder && !peaceful ? hypotheticalWar(s, c.id, holder) : s;
  return planOrder(world, c, army, order).error ?? null;
}

// The order kinds a leader (or the computer) can give; 'go' and 'attack' on a province both mean: go there,
// advancing into enemy ground if that is what it is
export function orderArmy(s, c, army, order) {
  const plan = planOrder(s, c, army, order);
  if (plan.error) return plan.error;
  army.op = plan.op ?? { kind: 'hold', target: army.region, at: [army.x, army.y], aggr: AGGRESSION[order.aggr] ? order.aggr : 'balanced' };
  army.path = plan.path ?? [];
  army.battle = null;
  army.attacking = null;
  army.status = plan.status;
  // Already at the port: aboard at once
  if (plan.embark) embark(s, army, c, plan.embark);
  army.orderedAt = s.week;
  return null;
}

// Where an order would take an army, for drawing it before it is given: waypoints, or null
export function previewPath(s, owner, from, order) {
  const p = orderPoint(s, order);
  if (!p) return null;
  const holder = holderAt(s, cellAt(p.x, p.y));
  if (holder && friendlyGround(s, owner, holder)) return landPath(s, owner, from, [p.x, p.y], { avoid: enemyZones(s, owner) }) ?? landPath(s, owner, from, [p.x, p.y], { offensive: true });
  return landPath(s, owner, from, [p.x, p.y], { offensive: true });
}

export function disbandArmy(s, c, army) {
  if (!army || army.owner !== c.id) return 'That army is not yours.';
  if (army.sea) return 'An army at sea cannot disband.';
  if (army.pocket && !army.pocketSea) return `${army.name} is surrounded and cannot disband: break out or surrender.`;
  if (!friendlyGround(s, c.id, s.regions[army.region]?.ctrl)) return `${army.name} can only disband on friendly ground.`;
  delete s.armies[army.id];
  return null;
}

export function reinforceArmy(s, c, army, { troops = 0, tanks = 0 }) {
  if (!army || army.owner !== c.id) return 'That army is not yours.';
  if (army.sea || !friendlyGround(s, c.id, s.regions[army.region].ctrl)) return 'Reinforcements reach armies on friendly ground only.';
  const free = freeForces(s, c);
  troops = Math.max(-army.troops + 5, Math.floor(Number(troops) || 0));
  tanks = Math.max(-army.tanks, Math.floor(Number(tanks) || 0));
  if (troops > free.troops || tanks > free.tanks) return 'Not enough free forces at home.';
  // Fresh men fill the gaps in its ranks first, and only then make it bigger; men sent home make it smaller
  const full = army.full ?? army.troops;
  army.full = troops >= 0 ? Math.max(full, army.troops + troops) : Math.max(army.troops + troops, full + troops);
  army.troops += troops;
  army.tanks += tanks;
  return null;
}

export function mergeArmies(s, c, ids) {
  // Each army once: the same one twice would be merged into itself and deleted
  const list = [...new Set(ids)].map((id) => s.armies[id]).filter((a) => a && a.owner === c.id && !a.sea);
  if (list.length < 2) return 'Pick two or more of your armies.';
  if (new Set(list.map((a) => a.region)).size > 1) return 'Armies must be in the same province to merge.';
  const [keep, ...rest] = list;
  for (const a of rest) {
    if (dist(a.x, a.y, keep.x, keep.y) > CONTACT * 1.5 || (a.pocket ?? null) !== (keep.pocket ?? null)) {
      return `${a.name} is too far from ${keep.name} (or cut off in a different pocket) to merge.`;
    }
  }
  for (const a of rest) {
    keep.full = (keep.full ?? keep.troops) + (a.full ?? a.troops);
    keep.wounded = (keep.wounded ?? 0) + (a.wounded ?? 0);
    for (const k of Object.keys(KITS)) {
      const n = Math.min(keep.troops, keep.kit?.[k] ?? 0) + Math.min(a.troops, a.kit?.[k] ?? 0);
      if (n > 0) keep.kit = { ...(keep.kit ?? {}), [k]: n };
    }
    keep.troops += a.troops;
    keep.tanks += a.tanks;
    delete s.armies[a.id];
  }
  return null;
}

/* ---------- Strikes ---------- */

// What an air campaign is for
export const AIR_MISSIONS = {
  support: { name: 'Close air support', short: 'Support', note: 'Bomb the defenders of a province we are attacking: they lose men, and our attack there hits up to 25% harder.' },
  interdict: { name: 'Interdiction', short: 'Interdict', note: 'Hit roads, rail and depots in and around the province: enemy armies there run short of supply and lose men, and their trains stop.' },
  strategic: { name: 'Strategic bombing', short: 'Strategic', note: 'Wreck industry, oil fields, mines and power plants: the province produces less for the enemy\'s war.' },
};
// What a missile salvo is aimed at
export const MISSILE_AIMS = {
  army: { name: 'Troops', note: 'Strike armies and garrisons: real casualties, and more men lost to the shock of it.' },
  forts: { name: 'Fortifications', note: 'Knock out bunkers and defensive lines: the province loses fortification levels.' },
  airbase: { name: 'Airbases', note: 'Destroy enemy aircraft on the ground.' },
  industry: { name: 'Industry', note: 'Hit factories, oil fields and power plants: lasting damage to what the province produces.' },
};

export function missileStrike(s, c, target, count, aim = 'industry') {
  const reg = s.regions[target];
  if (!reg) return 'Pick a province.';
  if (!atWar(s, c.id, reg.ctrl)) return `You are not at war with ${nameOf(s, reg.ctrl)}.`;
  aim ??= 'industry';
  if (!Object.hasOwn(MISSILE_AIMS, aim)) return 'Pick what the missiles aim at.';
  const far = rangeProblem(s, c, target, 'missile');
  if (far) return far;
  count = Number(count);
  if (!Number.isInteger(count)) return 'Fire a whole number of missiles.';
  if (!(count > 0) || count > c.missiles) return `You have ${c.missiles} missiles.`;
  const def = s.countries[reg.ctrl];
  const intercept = interceptRate(s, c, reg.ctrl);
  // Satellite navigation guides the missiles in
  const hits = Math.round(count * (1 - intercept) * (0.85 + rand(s) * 0.3));
  const accuracy = (c.tech.missile / 8) * (1 + 0.3 * gpsCoverage(s, c.id));
  c.missiles -= count;
  const holder = nation(s, reg.ctrl);
  let result;
  if (aim === 'army') {
    // About 120 casualties a hit on troops in the open, and the shock of it: more men scattered, wounded and lost to
    // each army caught under it (up to about 6% of it)
    const armies = Object.values(s.armies).filter((a) => a.region === target && !a.sea && onSameSide(s, a.owner, reg.ctrl));
    let killed = Math.min(hits * 0.12 * accuracy, 0.25 * (armies.reduce((t, a) => t + a.troops, 0) + 20));
    const total = armies.reduce((t, a) => t + a.troops, 0);
    let shock = 0;
    let totalLost = 0;
    for (const a of armies) {
      const share = total ? a.troops / total : 0;
      const extra = a.troops * Math.min(25, hits * 0.4 * accuracy) / 400;
      const want = killed * 0.8 * share + extra;
      const before = a.troops;
      a.troops = Math.max(1, a.troops - want);
      const actual = before - a.troops;
      loseTroops(nation(s, a.owner), actual);
      wound(a, actual);
      shock += extra;
      totalLost += actual;
    }
    const garLost = Math.min(Math.max(0, (holder?.troops ?? 0) - Object.values(s.armies).filter((a) => a.owner === reg.ctrl).reduce((t, a) => t + a.troops, 0)), killed * 0.2);
    if (holder && garLost > 0) loseTroops(holder, garLost);
    killed = totalLost + garLost;
    bury(s, reg.ctrl, killed);
    result = `about ${troopsLabel(killed)} troops killed or wounded${armies.length ? ` in ${armies.map((a) => a.name).join(', ')}` : ' in the garrison'}`;
  } else if (aim === 'forts') {
    const before = reg.fort;
    const levels = Math.min(before, Math.floor(hits * accuracy / 40) + (hits * accuracy >= 15 ? 1 : 0));
    reg.fort = before - levels;
    reg.dmg = clamp(reg.dmg + hits * 0.0004, 0, 0.95);
    result = before ? (levels ? `fortifications down from level ${before} to ${reg.fort}` : 'the fortifications held') : 'there were no fortifications to hit';
  } else if (aim === 'airbase') {
    const destroyed = def ? Math.min(Math.round(hits * 0.35 * accuracy), Math.round(def.aircraft * 0.1)) : 0;
    if (def) { def.aircraft = Math.max(0, def.aircraft - destroyed); trimAircraft(def); }
    result = def ? `${destroyed} enemy aircraft destroyed on the ground` : 'no air force to hit';
  } else {
    const dmg = Math.min(0.35, hits * 0.0024 * accuracy);
    reg.dmg = clamp(reg.dmg + dmg, 0, 0.95);
    result = `industry and resources ${Math.round(dmg * 100)} points more damaged (now ${Math.round(reg.dmg * 100)}%)`;
  }
  // Missiles falling on a country spread fear (people flee, markets fall, the government looks weak) and, just as
  // surely, fury: the nation rallies, volunteers queue up and the war becomes everyone's
  const mood = def && hits ? terror(s, def, reg, hits) : null;
  news(s, `${c.name} fires ${count} missiles at ${MISSILE_AIMS[aim].name.toLowerCase()} in ${regionName(target)}. ${hits} get through${intercept > 0.2 ? ' its air defences' : ''}.${mood ? ` Panic in ${regionName(target)}, and fury across ${def.name}.` : ''}`, 'strike', [c.id, reg.ctrl]);
  alert(s, c.id, `Missile strike on ${regionName(target)}: ${hits} of ${count} got through (${Math.round(intercept * 100)}% intercepted). Result: ${result}.${mood ? ` Fear: their stability fell ${mood.fear} points and people are fleeing the province. But the nation is rallying: about ${mood.volunteers}K volunteers have come forward and war-weariness has dropped.` : ''}`, hits ? 'good' : 'warn', { region: target, front: true });
  alert(s, reg.ctrl, `${count} missiles from ${c.name} struck ${regionName(target)}: ${result}.${mood ? ` Fear is spreading (stability −${mood.fear}) and people are fleeing the province, but the nation rallies against ${c.name}: about ${mood.volunteers}K volunteers have enlisted.` : ''}`, 'bad', { region: target });
  return null;
}

// Fear and nationalism after a missile strike: { fear, volunteers }
function terror(s, def, reg, hits) {
  const fear = Math.round(Math.min(8, 1 + hits * 0.06));
  def.stability = Math.max(0, def.stability - fear);
  reg.unrest = Math.min(100, (reg.unrest ?? 0) + Math.min(20, 3 + hits * 0.2));
  s.modifiers.push({ id: nextId(s, 'm'), cid: def.id, kind: 'gdp', value: -Math.min(0.006, hits * 0.00005), until: s.week + 8 });
  def.rally = (def.rally ?? 0) + Math.min(12, 3 + hits * 0.15);
  def.warWeariness = Math.max(0, (def.warWeariness ?? 0) - Math.min(10, hits * 0.1));
  const volunteers = Math.round(Math.min(60, 2 + hits * 0.4));
  def.reserves = (def.reserves ?? 0) + volunteers;
  if (reg.people === def.id) reg.loyalty = Math.min(100, (reg.loyalty ?? 50) + 4);
  return { fear, volunteers };
}

// How many of our missiles the enemy shoots down
export function interceptRate(s, c, defender) {
  const def = s.countries[defender];
  return def ? clamp(0.055 * def.tech.missile - 0.02 * ((c.tech?.missile ?? 6) - 6), 0, 0.75) : 0.05;
}

export const FALLOUT_WEEKS = 260;
export const inFallout = (s, reg) => (reg?.fallout?.until ?? -1) > s.week;

export function nuclearStrike(s, c, target, retaliation = false) {
  const reg = s.regions[target];
  if (!reg) return 'Pick a province.';
  if (c.nukes < 1) return 'You have no nuclear weapons.';
  if (!atWar(s, c.id, reg.ctrl) && !retaliation) return `You are not at war with ${nameOf(s, reg.ctrl)}.`;
  const far = rangeProblem(s, c, target, 'nuke');
  if (far) return far;
  const victim = reg.ctrl;
  c.nukes -= 1;
  s.nukesUsed++;
  // The blast and firestorm kill a third of the province; most of the rest flee the fallout. For five years
  // nothing can be mined, pumped or farmed there, and nothing rebuilt.
  const deaths = reg.pop * 0.35;
  reg.pop *= 0.4;
  reg.gdp *= 0.15;
  reg.dmg = 0.95;
  reg.unrest = 90;
  reg.infra = 0;
  reg.fort = 0;
  for (const r of Object.values(reg.res)) r[0] = 0;
  reg.fallout = { until: s.week + FALLOUT_WEEKS, by: c.id, since: s.week };
  reg.battle = null;
  if (s.countries[reg.owner]) s.countries[reg.owner].refugees = (s.countries[reg.owner].refugees ?? 0) + reg.pop * 0.4;
  for (const a of Object.values(s.armies)) {
    if (a.region === target) {
      const lostM = a.troops * 0.75;
      const lostT = a.tanks * 0.75;
      a.troops -= lostM;
      a.tanks -= lostT;
      loseTroops(nation(s, a.owner), lostM);
      loseTanks(nation(s, a.owner), lostT);
    }
  }
  const n = nation(s, victim);
  if (n) {
    const inArmies = Object.values(s.armies).filter((a) => a.owner === victim).reduce((t, a) => t + a.troops, 0);
    loseTroops(n, Math.min(n.troops * 0.06, Math.max(0, n.troops - inArmies)));
  }
  c.rep = 0;
  for (const other of Object.values(s.countries)) {
    if (other.id !== c.id) addRel(s, c.id, other.id, -70);
    other.approval = Math.max(0, other.approval - 3);
  }
  s.modifiers.push({ id: nextId(s, 'm'), cid: 'all', kind: 'gdp', value: -0.015, until: s.week + 52 });
  news(s, `NUCLEAR DETONATION: ${c.name} has used a nuclear weapon on ${regionName(target)} (${nameOf(s, victim)}). An estimated ${Math.round(deaths * 10) / 10} million people are dead or missing.`, 'nuclear', [c.id, victim]);
  if (s.nukesUsed >= 10 && !s.winterUntil) {
    s.winterUntil = s.week + 156;
    news(s, 'Smoke from burning cities is cooling the planet. A nuclear winter is cutting harvests worldwide.', 'nuclear');
  }
  if (!retaliation) answerNuclearStrike(s, c.id, victim);
  return null;
}

// Second strike: the victim (if it can) or a nuclear-armed ally answers; human leaders are told and choose
function answerNuclearStrike(s, attacker, victim) {
  const candidates = [victim, ...Object.keys(s.countries).filter((id) => id !== victim && allied(s, id, victim))];
  for (const id of candidates) {
    const c = s.countries[id] ?? null;
    const minor = s.minors[id];
    if (minor && minor.nukes > 0) continue;
    if (!c || c.nukes < 1 || !alive(s, id)) continue;
    if (c.human) {
      alert(s, id, `${nameOf(s, attacker)} has launched a nuclear strike${id === victim ? ' on us' : ` on our ally ${nameOf(s, victim)}`}. You may retaliate from the Military tab.`, 'nuclear');
      continue;
    }
    if (!atWar(s, id, attacker)) s.wars.push({ id: nextId(s, 'w'), a: id, b: attacker, since: s.week, goal: 'retaliation', lossA: 0, lossB: 0 });
    const targets = Object.values(s.regions).filter((r) => r.owner === attacker && r.ctrl === attacker).sort((a, b) => b.gdp - a.gdp);
    const hit = targets.find((r) => !rangeProblem(s, c, r.id, 'nuke'));
    if (hit && !nuclearStrike(s, c, hit.id, true)) return;
  }
}

export function setAirCampaign(s, c, target, aircraft, mission = 'strategic') {
  aircraft = Math.floor(Number(aircraft) || 0);
  mission ??= 'strategic';
  if (!Object.hasOwn(AIR_MISSIONS, mission)) return 'Pick a mission for the aircraft.';
  const was = c.airOps.find((o) => o.region === target);
  c.airOps = c.airOps.filter((o) => o.region !== target);
  if (aircraft <= 0) return null;
  const reg = s.regions[target];
  if (!reg || !atWar(s, c.id, reg.ctrl)) return 'Air campaigns target provinces held by an enemy.';
  const far = rangeProblem(s, c, target, 'air');
  if (far) { if (was) c.airOps.push(was); return far; }
  const committed = c.airOps.reduce((t, o) => t + o.aircraft, 0) + (c.airlifts ?? []).reduce((t, o) => t + o.aircraft, 0);
  if (aircraft + committed > c.aircraft) { if (was) c.airOps.push(was); return `You have ${c.aircraft - committed} aircraft free.`; }
  c.airOps.push({ region: target, aircraft, mission, since: was?.since ?? s.week, last: was?.last ?? null, total: was?.total ?? { killed: 0, dmg: 0, lost: 0, weeks: 0 } });
  if (!was) alert(s, reg.ctrl, `${c.name} has begun ${mission === 'support' ? 'bombing our troops' : mission === 'interdict' ? 'bombing our supply lines' : 'bombing'} in ${regionName(target)}.`, 'bad', { region: target });
  return null;
}


// What an air campaign is worth against this defence: 0 to about 1.5
function airPower(s, c, op, reg) {
  const def = s.countries[reg.ctrl];
  const defAir = def ? def.aircraft * airQuality(def) * 0.3 / Math.max(1, enemiesOf(s, reg.ctrl).size) : 5;
  const adf = def ? def.tech.missile * 15 : 10;
  const mine = op.aircraft * airQuality(c);
  const weather = airWeather(s, c.id, reg.id);
  const eff = (mine / (mine + defAir + adf)) * (1 - 0.9 * fuelCut(c)) * (1 + 0.2 * gpsCoverage(s, c.id)) * weather;
  return { eff, power: eff * Math.min(1.5, op.aircraft / 60), defAir, weather };
}
export const airEstimate = (s, c, op, regionId) => airPower(s, c, op, s.regions[regionId]);


/* ---------- The war, in real time ---------- */
//
// Marching and fighting run in small steps many times a game week (militaryStep, with dt the fraction of a week),
// so an order is carried out within a second and fronts move smoothly. Supply, logistics, recovery, pockets and
// the air and sea campaigns are settled once a week (militaryTick).
//
// The front is not a line between provinces. Each army holds the ground around it (its zone of control, 80 to 180
// km depending on its size); an army on the attack takes every enemy cell around it that no enemy army holds.
// Where two hostile armies meet and one of them means to attack, they fight: the loser is pushed back, the winner
// follows and takes the ground in between. Land with no army on it is simply marched through, slowed only by its
// garrison and home guard.

// How far an army marches in a week over open plains, in km. It comes from land-warfare research and industry
// (trucks, rail, fuel depots), how mechanised the army is (tanks per thousand men), oil, and whether the factories
// keep up with the war. Low-tech infantry manages about 300 km; the most advanced, fully mechanised army about
// 1,100 km (some 160 km a day by road and rail). Hills, forests and mountains slow it; good roads speed it up.
export function marchSpeed(s, a) {
  const c = s.countries[a.owner];
  if (!c) return 300;
  const base = 40 + 55 * c.tech.army + 35 * c.tech.industry;
  // Trucks and armoured carriers: full benefit at ten for every thousand men
  const mech = (0.8 + 0.4 * Math.min(1, a.tanks / Math.max(1, a.troops) / 3)) * (1 + 0.15 * trucksFor(c) * edgeOf(c, 'vehicles'));
  const fuel = 1 - 0.85 * fuelCut(c);
  // More armies than our war industry, rear guards and budget can keep supplied: they all move slower (it never
  // costs them men: an army is not worn down just for being big)
  const factories = 0.7 + 0.3 * Math.min(1, c.logistics?.ratio ?? 1);
  const doctrine = Math.max(0.6, 1 + (dfx(s, a.owner).speed ?? 0));
  // Snow and heat slow an army that isn't ready for them
  const weather = a.sea ? 1 : (1 - 0.3 * climateExposure(s, a).exposure) * mudSlow(s, a);
  return base * mech * fuel * factories * (a.gen.trait === 'maneuver' ? 1.3 : 1) * doctrine * weather;
}

// The spring thaw and autumn rains: every army bogs down in the mud, a mechanised one (tanks and trucks sink to
// their axles) more than one on foot. Up to half its speed lost.
export function mudSlow(s, a, regionId = a.region) {
  const mud = mudAt(s, regionId);
  if (!mud) return 1;
  const mech = clamp(a.tanks / Math.max(1, a.troops) / 3, 0, 1);
  return 1 - mud * (0.35 + 0.2 * mech);
}

// Rain, snow, cloud and dust storms ground aircraft: winter worst, heavy heat and dust a little. Modern aircraft fly
// in most weather (up to 60% of the loss made good with the best air research).
export function airWeather(s, cid, regionId) {
  const w = weatherAt(s, regionId);
  if (!w.kind) return 1;
  const allWeather = clamp(0.05 * (s.countries[cid]?.tech?.air ?? 0), 0, 0.6);
  return 1 - (w.kind === 'winter' ? 0.5 : 0.15) * w.sev * (1 - allWeather);
}

// The cost of marching from one province into the next, in km of open road (for plans and estimates)
const moveCost = (s, from, to) => distanceKm(from, to) * terrainOf(to).move * (1 - 0.04 * (s.regions[to].infra ?? 0));

// Armies this close (map pixels; about 180 km) can fight
export const CONTACT = 9;
// Friendly armies standing this close to a defender (about 130 km, with a little to spare) fight beside it
const GAP = 5.5;
// The stretch of front an army holds or presses on, measured from where it stands: about 130 km either side for a
// small one, up to 400 km for a huge one (two million men or more)
export const zocOf = (a) => clamp(5 + Math.sqrt(Math.max(1, a.troops)) * 0.35, 6.5, 20);
// An army this close to enemy ground (about 140 km) is on the line
const ON_LINE = 7;
const MAPW = 2000;
const wrapX = (x) => ((x % MAPW) + MAPW) % MAPW;

export function placeArmy(a, x, y) {
  a.x = Math.round(wrapX(x) * 100) / 100;
  a.y = Math.round(y * 100) / 100;
  const cell = cellAt(a.x, a.y);
  const r = regionAt(cell);
  if (r) a.region = r;
}

export function placeArmyAt(a, regionId) {
  const cell = provinceCell(regionId);
  if (cell >= 0) placeArmy(a, ...cellXY(cell));
  else a.region = regionId;
}

const intends = (a) => (a.op?.kind === 'advance' || a.op?.kind === 'attack') && !a.sea;
const hostile = (s, a, b) => a.owner !== b.owner && atWar(s, a.owner, b.owner);

export function militaryStep(s, dt) {
  if (!(dt > 0)) return;
  s.stepNo = (s.stepNo ?? 0) + 1;
  s.battles ??= {};
  const gar = garrisons(s);
  const land = [];
  for (const a of Object.values(s.armies)) {
    const c = s.countries[a.owner];
    if (!c || !alive(s, a.owner)) { delete s.armies[a.id]; continue; }
    if (a.x == null) placeArmy(a, ...cellXY(provinceCell(a.region)));
    if (a.sea) { sail(s, a, c, dt); continue; }
    land.push(a);
  }
  // The front. Ground changes hands only along the line where the two sides meet: an army on the attack presses on
  // the enemy ground in front of it, and the line gives way there as the fighting goes its way.
  const targets = new Map();
  for (const a of land) {
    const t = intends(a) ? targetsOf(s, a) : null;
    a.thrust = t?.dir ? [Math.round(t.dir[0] * 100) / 100, Math.round(t.dir[1] * 100) / 100] : null;
    if (t) targets.set(a.id, t);
  }
  // Who attacks whom: an army pressing on ground an enemy army stands guard over fights it
  const engaged = engage(s, land, targets);
  for (const a of land) {
    a.battle = engaged.byArmy.get(a.id) ?? null;
    if (!a.battle) a.attacking = null;
  }
  const front = { taken: new Map(), changed: [] };
  for (const b of Object.values(s.battles)) {
    const r = fight(s, b, gar, dt);
    if (!r) continue;
    // Winning, the attackers push the line back where they press; losing, the defenders counter-push them back
    if (r.push > 0) {
      for (const a of r.attackers) {
        if (!s.armies[a.id]) continue;
        const t = targets.get(a.id) ?? targetsOf(s, a);
        if (t) pressFront(s, a, t, r.push * dt, front);
      }
    } else if (r.push < 0 && r.def && s.armies[r.def.id]) {
      const bt = targetsOf(s, r.def);
      if (bt) pressFront(s, r.def, bt, -r.push * dt, front);
    }
  }
  // An attack no enemy army stands in the way of rolls on at marching pace, slowed by the garrison and home guard
  for (const a of land) {
    if (!s.armies[a.id] || a.battle || !targets.has(a.id)) continue;
    unopposed(s, a, targets.get(a.id), dt, gar, front);
  }
  if (front.changed.length) {
    smoothFront(s, front);
    overrunGarrisons(s, front.taken, gar);
    s.frontMoved = true;
  }
  // Armies whose ground the line has passed fall back onto their own side of it
  for (const a of land) if (s.armies[a.id]) keepBehindLine(s, a);
  // Everyone marches: up to the line, along it, or forward as it moves
  for (const a of land) {
    if (!s.armies[a.id]) continue;
    if (a.battle) { followUp(s, a, dt); continue; }
    march(s, a, s.countries[a.owner], dt, gar);
  }
  syncProvinces(s);
  navyStep(s, dt);
  shippingStep(s);
  // The front has moved: who is cut off now
  if (s.frontMoved && (s.stepNo ?? 0) % 4 === 0) { s.frontMoved = false; updatePockets(s); }
}

// Once a week: supply, the cost of the war, recovery, pockets, and the air and sea campaigns
export function militaryTick(s) {
  navyTick(s);
  normaliseOcc(s);
  pruneFrontHeld(s);
  syncProvinces(s, true);
  updatePockets(s);
  supplyAll(s);
  logistics(s);
  for (const a of Object.values(s.armies)) {
    const c = s.countries[a.owner];
    if (!c || !alive(s, a.owner)) { delete s.armies[a.id]; continue; }
    if (a.sea) continue;
    trimAircraft(c);
    // The wounded come back to the ranks: faster with a logistician, a doctrine that looks after its men, radios
    // that keep units in touch, and good supply; slowly in the middle of a battle, and not at all from a pocket.
    // Some never come back.
    if (a.wounded > 0) {
      const rate = a.pocket && !a.pocketSea ? 0 : 0.2 * (a.gen.trait === 'logistician' ? 1.5 : 1) * (1 + (dfx(s, c.id).orgRecover ?? 0))
        * a.supply * (a.battle ? 0.5 : 1) * (commsReady(s, c.id) ? 1.25 : 1);
      const back = a.wounded * Math.min(0.6, rate);
      a.troops += back;
      c.troops += back;
      a.wounded = (a.wounded - back) * 0.95;
      if (a.wounded < 0.05) a.wounded = 0;
    }
    // Unpaid (neither defence funds nor reserves cover their pay), men desert: the more of the bill unpaid, the
    // more of them (up to 3% a week)
    if ((c.readiness ?? 1) < 1) {
      const lost = a.troops * 0.03 * (1 - c.readiness);
      a.troops -= lost;
      loseTroops(c, lost);
    }
    // Short of supply, it doesn't fight worse: it loses men (the sick, the hungry, the stragglers), up to about 5% a
    // week with nothing getting through; a little short (90% or more) costs nothing. An army cut off from its fuel,
    // food or munitions lives on what it carries and then starves (runningOut), and a surrounded one bleeds by the
    // pocket's clock: those losses are counted there.
    const cutOff = (a.pocket && !a.pocketSea) || Object.keys(a.out ?? {}).length > 0;
    if (a.supply < 0.9 && !cutOff) {
      const lost = a.troops * 0.05 * (0.9 - a.supply) / 0.9;
      a.troops -= lost;
      loseTroops(c, lost);
    }
    // Out of fuel, tanks are abandoned where they stand
    const fuel = fuelCut(c);
    if (fuel > 0) {
      const lostT = a.tanks * 0.12 * fuel;
      a.tanks -= lostT;
      loseTanks(c, lostT);
    }
    // Winter and heat
    weatherTick(s, a, c);
    // Radiation sickness in a contaminated province
    if (inFallout(s, s.regions[a.region])) {
      const lost = a.troops * 0.04;
      a.troops -= lost;
      loseTroops(c, lost);
      if (!a.irradiated) { a.irradiated = true; briefing(s, a.owner, `${a.name} is in a contaminated zone: radiation sickness is spreading through the ranks. Move it out.`, 'bad'); }
    } else a.irradiated = false;
  }
  // The home guard of a province not being fought over musters again
  for (const reg of Object.values(s.regions)) if (reg.militiaLost && !reg.battle?.fighting) reg.militiaLost = Math.max(0, reg.militiaLost * 0.9 - 1);
  pocketTick(s);
  airAndSea(s);
}

// Pairs off attackers with defenders. A battle is one defending army (and the friendly armies standing right
// beside it) against every army pressing on the stretch of line it holds.
function engage(s, armies, targets) {
  const byArmy = new Map();
  const battles = {};
  for (const a of armies) {
    const t = targets.get(a.id);
    if (!t?.cells.length) continue;
    let target = null;
    let best = -Infinity;
    const ra = zocOf(a);
    for (const b of armies) {
      if (b === a || b.sea || b.x == null || !hostile(s, a, b)) continue;
      const rb = zocOf(b);
      if (dist(a.x, a.y, b.x, b.y) > ra + rb + CELL_SIZE * 2) continue;
      // How much of the ground this army presses on that one stands guard over
      let cover = 0;
      for (const [i, w] of t.cells) if (dist(b.x, b.y, cellX(i), cellY(i)) <= rb) cover += w;
      if (!(cover > 0)) continue;
      // An attack order goes for its target first; everyone else in the way is fought too
      const score = cover + (a.op.enemy === b.id ? 1000 : 0) - dist(a.x, a.y, b.x, b.y) * 0.01;
      if (score > best) { best = score; target = b; }
    }
    if (!target) continue;
    // A battle that broke off moments ago (the armies lost touch for a step) carries on where it was, rather than
    // starting over and announcing itself again
    const prev = Object.values(s.battles).find((x) => x.def === target.id) ?? s.endedBattles?.[`b${target.id}`];
    const id = prev?.id ?? `b${target.id}`;
    battles[id] ??= { ...(prev ?? {}), id, def: target.id, att: [], since: prev?.since ?? s.week };
    battles[id].att.push(a.id);
  }
  for (const b of Object.values(battles)) {
    byArmy.set(b.def, b.id);
    for (const id of b.att) byArmy.set(id, b.id);
  }
  // Battles that have ended (remembered for a week, in case they flare up again)
  const now = s.week + (s.stepped ?? 0);
  s.endedBattles ??= {};
  for (const [id, b] of Object.entries(s.endedBattles)) if (battles[id] || !s.armies[b.def] || now - b.ended > 1) delete s.endedBattles[id];
  for (const b of Object.values(s.battles)) {
    if (battles[b.id]) continue;
    if (b.started) s.endedBattles[b.id] = { ...b, ended: now, swamp: 0, badSince: null };
    const d = s.armies[b.def];
    if (d && b.trend === 'advancing' && b.att.every((id) => !s.armies[id] || !intends(s.armies[id]))) d.status = `Holding near ${regionName(d.region)}`;
  }
  s.battles = battles;
  return { byArmy };
}

function sail(s, a, c, dt) {
  const sea = a.sea;
  // (A voyage begun before routes were sailed: straight for the landing)
  sea.total ??= Math.max(sea.left, 1);
  sea.route ??= PORTS[sea.to] ? [PORTS[sea.to]] : [];
  sea.left -= dt;
  const from = PORTS[sea.from] ?? [a.x, a.y];
  // Loading for the first half of the boarding time, then under way, then landing
  const under = Math.max(1e-6, sea.total - BOARDING);
  placeAtSea(a, from, sea.route, clamp((sea.total - sea.left - BOARDING / 2) / under, 0, 1));
  if (sea.left > 0) {
    // Enemy fleets in the waters it is crossing sink transports; our fleets there shield them
    const { mine, theirs } = controlAt(s, c.id, a.x, a.y, OFF_COAST + 8);
    if (theirs > 0) {
      const share = 0.06 * dt * theirs / (theirs + mine + 1);
      const men = a.troops * share;
      const lostT = a.tanks * share;
      a.troops -= men;
      a.tanks -= lostT;
      loseTroops(c, men);
      loseTanks(c, lostT);
      bury(s, a.owner, men);
      if (a.troops < 1) destroyArmy(s, a, 'was sunk at sea');
    }
    return;
  }
  const to = sea.to;
  const then = sea.then;
  const port = PORTS[to];
  const beach = port ? nearestLand(port[0], port[1], (i) => regionAt(i) === to) : provinceCell(to);
  const holder = holderAt(s, beach) ?? s.regions[to].ctrl;
  a.sea = null;
  // The coast is now a neutral's (peace was made while it sailed): back to where it set out
  if (!(beach >= 0) || (!friendlyGround(s, c.id, holder) && !atWar(s, c.id, holder))) {
    placeArmy(a, ...cellXY(portShore(sea.from) >= 0 ? portShore(sea.from) : provinceCell(sea.from)));
    a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
    a.status = 'Landing called off; back in port';
    return;
  }
  placeArmy(a, ...cellXY(beach));
  const aggr = a.op.aggr;
  if (!friendlyGround(s, c.id, holder)) {
    // Storming the beaches: for a fortnight the landing costs it more men, then the beachhead is just ground like any
    // other. The landing takes the beach and the shore beside it, unless an enemy army stands right there.
    a.landing = s.week + 2;
    const front = { taken: new Map(), changed: [] };
    const guarded = (i) => Object.values(s.armies).some((b) => !b.sea && b.x != null && hostile(s, a, b) && dist(b.x, b.y, cellX(i), cellY(i)) < CELL_SIZE * 1.5);
    for (const i of [beach, ...neighbours4(beach)]) {
      const h = holderAt(s, i);
      if (isLand(i) && h && atWar(s, c.id, h) && (i === beach || !guarded(i))) takeCell(s, a.owner, i, h, front);
    }
    if (front.changed.length) s.frontMoved = true;
    news(s, `${nameOf(s, c.id)}'s troops land in ${regionName(to)}.`, 'war', [c.id, holder]);
    alert(s, holder, `${nameOf(s, c.id)} has landed about ${troopsLabel(approx(a.troops))} troops in ${regionName(to)}.`, 'war', { region: to });
  }
  // Ashore: on to where it was sent (over land now; it doesn't take ship again)
  const order = then ? { kind: then.kind, target: then.target, x: then.at?.[0], y: then.at?.[1], enemy: then.enemy && s.armies[then.enemy] ? then.enemy : null, aggr, noSea: true } : null;
  const plan = order ? planOrder(s, c, a, order) : { error: true };
  if (!plan.error && plan.op) {
    a.op = plan.op;
    a.path = plan.path ?? [];
    a.status = friendlyGround(s, c.id, holder) ? `Landed in ${regionName(to)}; ${plan.status.charAt(0).toLowerCase()}${plan.status.slice(1)}` : `Storming the beaches of ${regionName(to)}`;
    return;
  }
  if (friendlyGround(s, c.id, holder)) {
    a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr };
    a.path = [];
    a.status = `Landed in ${regionName(to)}`;
    return;
  }
  a.op = { kind: 'advance', target: to, at: cellXY(provinceCell(to)), aggr };
  a.path = landPath(s, c.id, [a.x, a.y], a.op.at, { offensive: true }) ?? [];
  a.status = `Storming the beaches of ${regionName(to)}`;
}

// How hard the ground ahead is to cross without a fight: the garrison and home guard of an enemy province slow an
// army down (and cost it men), though they can't stop it
function resistance(s, a, cell, gar) {
  const id = regionAt(cell);
  const reg = s.regions[id];
  if (!reg) return 0;
  const g = gar.get(id);
  const defenders = (g && atWar(s, a.owner, g.holder) ? g.troops : 0) + militiaOf(s, reg);
  if (defenders <= 0) return 0;
  // Spread over the province: what stands in this army's way is a share of it
  const local = defenders * Math.min(1, 12 / Math.max(12, CELLS_OF[id].length));
  return clamp((local / Math.max(5, a.troops)) * terrainAt(cell).defend ** 0.5 * (1 + 0.1 * reg.fort), 0, 3);
}

function march(s, a, c, dt, gar) {
  autoCapture(s, a, c);
  keepToFront(s, a, c);
  // Going after an army: follow it
  if (a.op.kind === 'attack') {
    const e = s.armies[a.op.enemy];
    // A pursuit ends about 1,400 km from where the fighting began: the army doesn't chase a beaten enemy across a continent
    const far = a.op.engaged && a.op.from && dist(a.x, a.y, a.op.from[0], a.op.from[1]) > CONTACT * 8;
    if (!e || e.sea || !hostile(s, a, e) || far) {
      a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
      a.path = [];
      a.status = far ? `Holding near ${regionName(a.region)}: the pursuit has gone far enough` : e ? `Holding near ${regionName(a.region)}: its target is out of reach` : `Holding near ${regionName(a.region)}: its target is gone`;
    } else if ((s.stepNo ?? 0) % 3 === 0 || !a.path.length) {
      a.path = landPath(s, a.owner, [a.x, a.y], [e.x, e.y], { offensive: true }) ?? a.path;
      a.op.at = [e.x, e.y];
    }
  }
  // At the port it was marching to: aboard, and away (only if it actually reached the port)
  if (!a.path.length && a.op.voyage) {
    const port = PORTS[a.op.voyage.from];
    if (port && dist(a.x, a.y, port[0], port[1]) <= CONTACT * 1.5) {
      embark(s, a, c, a.op.voyage);
      return;
    }
    a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
    a.status = `Halted before reaching port near ${regionName(a.region)}`;
    return;
  }
  if (!a.path.length) {
    // At the objective with enemy armies still close: the advance goes on until they are beaten or gone
    if (a.op.kind === 'advance' && Object.values(s.armies).some((b) => !b.sea && hostile(s, a, b) && dist(a.x, a.y, b.x, b.y) <= CONTACT * 1.2)) {
      a.status = `Fighting for its objective near ${regionName(a.region)}`;
      return;
    }
    if (a.op.kind === 'advance') {
      const name = regionName(a.region);
      a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
      a.status = `Reached its objective near ${name}: digging in`;
      alert(s, a.owner, `${a.gen.name} reports: ${a.name} has reached its objective near ${name} and is digging in.`, 'good', { region: a.region });
    } else if (a.op.kind === 'move') {
      a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
      a.status = `Holding near ${regionName(a.region)}`;
    } else if (a.op.kind === 'hold' && !/^(Holding|Reached|Fell back|Forming|Landed|Supporting|Encircled|Breaking)/.test(a.status ?? '')) a.status = `Holding near ${regionName(a.region)}`;
    a.stillSince ??= s.week;
    return;
  }
  a.stillSince = null;
  moveAlong(s, a, (marchSpeed(s, a) / 20) * dt);
  if (!s.armies[a.id] || !a.path) return;
  if (a.op.kind === 'advance') a.status = a.atLine ? `Attacking toward ${regionName(a.op.target)}` : `${a.op.through ? 'Fighting through' : 'Advancing'} toward ${regionName(a.op.target)}`;
  else if (a.op.kind === 'move') a.status = `On the march to ${regionName(a.op.target)}`;
  else if (a.op.kind === 'attack') a.status = `Going after ${nameOf(s, s.armies[a.op.enemy]?.owner)}'s ${s.armies[a.op.enemy]?.name ?? 'army'}`;
}

// Walks an army along its route over ground its side holds, at most `budget` (km of open road / 20). An army on
// the attack stops where its route meets the enemy's ground: it is on the line, and the line has to give way
// before it can go further. Ground that has turned neutral, or enemy ground on a march, means finding another way.
function moveAlong(s, a, budget) {
  a.atLine = false;
  let tries = 0;
  while (budget > 1e-6 && a.path.length) {
    const [nx, ny] = a.path[0];
    // A march stops short of an enemy army; it takes an attack to go through one
    if (!intends(a)) {
      const foe = Object.values(s.armies).find((b) => !b.sea && b.x != null && hostile(s, a, b) && dist(nx, ny, b.x, b.y) < CONTACT * 0.8);
      if (foe) {
        a.path = [];
        a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
        a.status = `Halted: ${nameOf(s, foe.owner)}'s army is in the way`;
        return;
      }
    }
    const tx = unwrapNear(nx, a.x);
    const dx = tx - a.x;
    const dy = ny - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) { a.path.shift(); continue; }
    // A little at a time, so no cell of ground on the way is skipped
    const stepLen = Math.min(d, CELL_SIZE * 0.45);
    const px = a.x + dx * stepLen / d;
    const py = a.y + dy * stepLen / d;
    const cell = cellAt(px, py);
    const holder = isLand(cell) ? holderAt(s, cell) : holderAt(s, cellAt(a.x, a.y));
    if (!(holder && friendlyGround(s, a.owner, holder))) {
      if (holder && intends(a) && atWar(s, a.owner, holder)) { a.atLine = true; return; }
      const again = tries++ < 2 && a.op.at ? landPath(s, a.owner, [a.x, a.y], a.op.at, { offensive: intends(a), avoid: intends(a) ? [] : enemyZones(s, a.owner) }) : null;
      if (again?.length) { a.path = again; continue; }
      a.path = [];
      a.status = holder && !atWar(s, a.owner, holder) && !friendlyGround(s, a.owner, holder) ? `Halted: ${nameOf(s, holder)} blocks the way` : 'Halted: enemy ground ahead. Order it to advance to push on';
      a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
      return;
    }
    // Over its own side's railways it goes much faster (see railBoost)
    const cost = stepLen * (isLand(cell) ? terrainAt(cell).move / railBoost(s, a.owner, cell) : 1);
    if (cost > budget) {
      const k = budget / cost;
      placeArmy(a, a.x + dx * stepLen * k / d, a.y + dy * stepLen * k / d);
      return;
    }
    placeArmy(a, px, py);
    budget -= cost;
    if (stepLen >= d - 1e-6) a.path.shift();
  }
}

// An army in a battle follows the line up if attacking, or slowly pulls back if ordered to retreat
function followUp(s, a, dt) {
  if (!a.path?.length) return;
  if (intends(a)) moveAlong(s, a, (marchSpeed(s, a) / 20) * dt * 0.5);
  else if (a.op?.kind === 'move') moveAlong(s, a, (marchSpeed(s, a) / 20) * dt * 0.45);
}

/* ---------- The front line ---------- */
//
// The ground is cut into 50 km cells. Ground changes hands only along the front: an army on the attack presses
// on the enemy's cells in front of it that touch our side's ground, most of all those straight ahead, so the line
// bulges forward where it attacks. Each cell fills up with progress as the attack goes its way and falls when it
// is full; the next cells behind it then come under pressure. Nothing behind the line changes hands except a
// pocket, once a ring is closed round it.

const ourSide = (s, owner, h) => Boolean(h) && (h === owner || friendlyGround(s, owner, h));

// Which way an army on the attack is pushing: toward the next point of its route a little way ahead (or its
// objective), as a unit vector
function thrustOf(s, a) {
  let to = null;
  for (const [x, y] of a.path ?? []) {
    if (dist(a.x, a.y, x, y) > CELL_SIZE * 1.5) { to = [x, y]; break; }
  }
  if (!to && a.op.kind === 'attack' && s.armies[a.op.enemy]) to = [s.armies[a.op.enemy].x, s.armies[a.op.enemy].y];
  if (!to && a.op.at) to = a.op.at;
  if (!to) return null;
  const dx = unwrapNear(to[0], a.x) - a.x;
  const dy = to[1] - a.y;
  const len = Math.hypot(dx, dy);
  return len > 0.5 ? [dx / len, dy / len] : null;
}

// The enemy cells an army on the attack presses on, each with how hard: enemy ground within its stretch of the
// line that touches ground our side holds, weighted toward what lies straight ahead. null when the army isn't on
// the line (it is still marching up to it).
function targetsOf(s, a) {
  if (a.sea || a.x == null) return null;
  const r = zocOf(a);
  const dir = thrustOf(s, a);
  const cr = Math.ceil(r / CELL_SIZE);
  const gx0 = Math.floor(wrapX(a.x) / CELL_SIZE);
  const gy0 = Math.floor(a.y / CELL_SIZE);
  const cells = [];
  let nearest = Infinity;
  for (let dy = -cr; dy <= cr; dy++) {
    const gy = gy0 + dy;
    if (gy < 0 || gy >= GRID_H) continue;
    for (let dx = -cr; dx <= cr; dx++) {
      const i = gy * GRID_W + ((gx0 + dx + GRID_W) % GRID_W);
      if (!isLand(i)) continue;
      const x = cellX(i);
      const y = cellY(i);
      const d = dist(a.x, a.y, x, y);
      if (d > r) continue;
      const h = holderAt(s, i);
      if (!h || !atWar(s, a.owner, h)) continue;
      if (!neighbours4(i).some((j) => isLand(j) && ourSide(s, a.owner, holderAt(s, j)))) continue;
      let ahead = 1;
      if (dir) {
        const ux = unwrapNear(x, a.x) - a.x;
        const uy = y - a.y;
        const len = Math.hypot(ux, uy) || 1;
        ahead = 0.25 + 0.75 * Math.max(0, (ux * dir[0] + uy * dir[1]) / len);
      }
      const w = (1 - 0.55 * d / r) * ahead;
      if (w <= 0.05) continue;
      cells.push([i, w, h]);
      nearest = Math.min(nearest, d);
    }
  }
  if (!cells.length || nearest > ON_LINE) return null;
  return { cells, dir, max: Math.max(...cells.map((c) => c[1])) };
}

// The line gives way where an army presses: each cell in front of it gains progress (most straight ahead, less in
// rough ground or a big city), and falls once it is full. `by` is how far the spearhead goes, in map pixels.
// A fast advance goes a cell at a time, so the line rolls on rather than jumping.
function pressFront(s, a, t, by, front) {
  if (!(by > 0)) return;
  s.frontProg ??= {};
  const rounds = Math.min(5, Math.max(1, Math.ceil(by / (CELL_SIZE * 0.9))));
  let tg = t;
  for (let k = 0; k < rounds && tg?.cells.length; k++) {
    const share = by / rounds / CELL_SIZE;
    for (const [i, w, h] of tg.cells) {
      if (holderAt(s, i) !== h) continue;
      let gain = share * (w / tg.max) / terrainAt(i).move;
      if (bigCity(i)) gain *= 0.55;
      const was = s.frontProg[i];
      const p = (was && was[1] >= s.week - 1 ? was[0] : 0) + gain;
      // Ground that has only just changed hands holds for a moment (see frontLocked): the pressure builds up
      // against it and it falls as soon as it may
      if (p >= 1 && !frontLocked(s, i)) {
        delete s.frontProg[i];
        takeCell(s, a.owner, i, h, front);
      } else s.frontProg[i] = [Math.round(Math.min(p, 0.999) * 1000) / 1000, s.week];
    }
    if (k + 1 < rounds) tg = targetsOf(s, a);
  }
}
const bigCity = (i) => (CITIES_AT.get(i) ?? []).some((c) => c.capital || c.pop >= 1500);

// An attack nobody stands in the way of: the line rolls forward at marching pace, slowed by the garrison and home
// guard of the ground ahead (which cost the attacker men)
function unopposed(s, a, t, dt, gar, front) {
  const c = s.countries[a.owner];
  const ahead = t.cells.reduce((m, x) => (x[1] > m[1] ? x : m), t.cells[0]);
  const res = resistance(s, a, ahead[0], gar);
  if (res > 0 && c) {
    const lost = a.troops * res * 0.01 * dt;
    a.troops -= lost;
    c.troops = Math.max(0, c.troops - lost);
  }
  pressFront(s, a, t, (marchSpeed(s, a) / 20) * dt / (1 + 1.5 * res), front);
}

// Ground that has just changed hands can't change hands again for half a week, unless it is cut off in a pocket.
// Without this a contested stretch of the line flickered: the same cells were taken, retaken and taken again
// within moments as the fighting swayed. (Within the same real-time step the line may still be tidied up.)
export const FRONT_HOLD_WEEKS = 0.5;
export function frontLocked(s, i) {
  const t = s.frontHeld?.[i];
  if (t == null) return false;
  const now = s.week + (s.stepped ?? 0);
  if (t === now || now - t >= FRONT_HOLD_WEEKS) return false;
  return !pocketAt(s, i);
}

// Forget the times of ground taken long enough ago (once a week)
function pruneFrontHeld(s) {
  if (!s.frontHeld) return;
  const now = s.week + (s.stepped ?? 0);
  for (const [k, t] of Object.entries(s.frontHeld)) if (now - t >= FRONT_HOLD_WEEKS) delete s.frontHeld[k];
}

// A cell changes hands. Ground that belongs to an ally (or a co-belligerent) at war with its holder goes back to it.
// force: an army cut off holds the ground it stands on even if it has only just changed hands.
export function takeCell(s, by, i, from, front, force = false) {
  if (!force && frontLocked(s, i)) return false;
  const owner = s.regions[regionAt(i)]?.owner;
  const back = owner && owner !== by && alive(s, owner) && onSameSide(s, by, owner) && !atWar(s, by, owner) && atWar(s, owner, from);
  const to = back ? owner : by;
  if (!setHolder(s, i, to)) return false;
  (s.frontHeld ??= {})[i] = s.week + (s.stepped ?? 0);
  const id = regionAt(i);
  front.taken.set(`${id}|${from}`, (front.taken.get(`${id}|${from}`) ?? 0) + 1);
  front.changed.push(i);
  cityFalls(s, i, to, from);
  return true;
}

// The eight cells round a cell (on the grid only; the map wraps east to west)
function neighbours8(i) {
  const gx = i % GRID_W;
  const gy = Math.floor(i / GRID_W);
  const out = [];
  for (let dy = -1; dy <= 1; dy++) {
    const y = gy + dy;
    if (y < 0 || y >= GRID_H) continue;
    for (let dx = -1; dx <= 1; dx++) if (dx || dy) out.push(y * GRID_W + ((gx + dx + GRID_W) % GRID_W));
  }
  return out;
}

// The line stays a clean line, as on a history map: a cell left jutting out into the other side's ground (three of
// its four sides theirs, or five of the eight cells round it), with no army of its own side right there to hold
// it, goes to them. Only round where the line has just moved, so borders nobody is fighting over stay put.
function smoothFront(s, front) {
  const guards = Object.values(s.armies).filter((b) => !b.sea && b.x != null);
  for (let round = 0; round < 3; round++) {
    const look = new Set();
    for (const i of front.changed) for (const j of [i, ...neighbours4(i)]) for (const k of [j, ...neighbours4(j)]) if (isLand(k)) look.add(k);
    let flipped = 0;
    for (const k of look) {
      const h = holderAt(s, k);
      if (!h) continue;
      const tally = (cells) => {
        const count = new Map();
        for (const j of cells) { if (!isLand(j)) continue; const hj = holderAt(s, j); if (hj && hj !== h && atWar(s, hj, h)) count.set(hj, (count.get(hj) ?? 0) + 1); }
        return [...count.entries()].sort((x, y) => y[1] - x[1])[0];
      };
      const nb = neighbours4(k).filter(isLand);
      const four = nb.length >= 3 ? tally(nb) : null;
      const eight = tally(neighbours8(k));
      const top = four && four[1] >= 3 ? four : eight && eight[1] >= 5 ? eight : null;
      if (!top) continue;
      const x = cellX(k);
      const y = cellY(k);
      if (guards.some((b) => onSameSide(s, b.owner, h) && !atWar(s, b.owner, h) && dist(b.x, b.y, x, y) < CELL_SIZE * 1.6)) continue;
      if (takeCell(s, top[0], k, h, front)) flipped++;
    }
    if (!flipped) break;
  }
}

// The garrison of ground overrun is killed, captured or scattered
function overrunGarrisons(s, taken, gar) {
  for (const [key, n] of taken) {
    const [id, from] = key.split('|');
    const g = gar.get(id);
    if (!g || g.troops <= 0 || g.holder !== from) continue;
    const share = n / Math.max(1, CELLS_OF[id].length);
    const holder = nation(s, g.holder);
    if (holder) holder.troops = Math.max(0, holder.troops - g.troops * share * 0.6);
  }
}

// An army standing on ground the enemy now holds (the line has passed it) falls back to the nearest ground its
// side still holds, away from the attackers. With none close by it is cut off: it holds the ground it stands on,
// and is a pocket.
function keepBehindLine(s, a) {
  if (a.sea || a.x == null) return;
  const here = nearestLand(a.x, a.y);
  if (here < 0) return;
  const h = holderAt(s, here);
  if (!h || !atWar(s, a.owner, h)) return;
  const foes = Object.values(s.armies).filter((b) => !b.sea && b.x != null && hostile(s, a, b) && dist(a.x, a.y, b.x, b.y) < CONTACT * 2);
  const fx = foes.length ? foes.reduce((t, b) => t + unwrapNear(b.x, a.x), 0) / foes.length : a.x;
  const fy = foes.length ? foes.reduce((t, b) => t + b.y, 0) / foes.length : a.y;
  const seen = new Set([here]);
  let ring = [here];
  for (let r = 0; r < 5 && ring.length; r++) {
    const next = [];
    let best = null;
    for (const i of ring) for (const j of neighbours4(i)) {
      if (seen.has(j) || !isLand(j)) continue;
      seen.add(j);
      next.push(j);
      if (!ourSide(s, a.owner, holderAt(s, j))) continue;
      const x = cellX(j);
      const y = cellY(j);
      const score = dist(a.x, a.y, x, y) - 0.6 * (foes.length ? dist(fx, fy, x, y) : 0);
      if (!best || score < best[1]) best = [j, score];
    }
    if (best) {
      placeArmy(a, ...cellXY(best[0]));
      if (a.op.kind === 'hold') a.op.at = [a.x, a.y];
      if (intends(a) && a.op.at) a.path = landPath(s, a.owner, [a.x, a.y], a.op.at, { offensive: true }) ?? [];
      else if (a.path?.length) a.path = a.op.at ? landPath(s, a.owner, [a.x, a.y], a.op.at, { avoid: enemyZones(s, a.owner) }) ?? [] : [];
      if (!a.battle && !intends(a)) a.status = `Fell back near ${regionName(a.region)}`;
      return;
    }
    ring = next;
  }
  // Cut off: it holds what it stands on
  const front = { taken: new Map(), changed: [] };
  for (const i of [here, ...neighbours4(here)]) {
    const hi = holderAt(s, i);
    if (isLand(i) && hi && atWar(s, a.owner, hi) && (i === here || !Object.values(s.armies).some((b) => !b.sea && b.x != null && b.owner === hi && dist(b.x, b.y, cellX(i), cellY(i)) < CELL_SIZE * 1.2))) takeCell(s, a.owner, i, hi, front, i === here);
  }
  if (front.changed.length) s.frontMoved = true;
}

// A city falls with the cell it stands in
function cityFalls(s, cell, to, from) {
  const list = CITIES_AT.get(cell);
  if (!list) return;
  for (const city of list) {
    const reg = s.regions[city.region];
    const share = citiesIn(city.region, reg.pop).find((x) => x.name === city.name)?.share ?? 0;
    if (share < 0.04 && !city.capital) continue;
    const pct = Math.round(share * 100);
    const back = reg.owner === to;
    // Where the line wavers, a city can change hands and change back within moments: that is told once, not
    // as a string of falls and retakes
    const now = s.week + (s.stepped ?? 0);
    s.cityNews ??= {};
    const last = s.cityNews[city.name];
    if (last && now - last < 0.5) continue;
    s.cityNews[city.name] = now;
    news(s, back ? `${nameOf(s, to)} retakes ${city.name}.` : `${city.name} falls to ${nameOf(s, to)}${city.capital && reg.owner === from ? `: ${nameOf(s, from)}'s capital is lost` : ''}.`, 'war', [to, from]);
    briefing(s, from, `${city.name} has fallen to ${nameOf(s, to)}. We have lost its factories and workers (about ${pct}% of ${regionName(city.region)}'s output).`, 'bad', { region: city.region, front: true });
    briefing(s, to, `Our troops have ${back ? 'retaken' : 'taken'} ${city.name} (about ${pct}% of ${regionName(city.region)}'s output).`, 'good', { region: city.region, front: true });
  }
}

// A province changes hands as a whole once another side holds clearly more than half of it: more than 55%, so one
// that is fought over around the halfway mark doesn't change colour back and forth
export const FLIP_SHARE = 0.55;

// After ground changes hands: a province most of which has been taken changes hands as a whole (the minority still
// held by the other side stays theirs, cell by cell), and every province knows how much each side holds
export function syncProvinces(s, all = false) {
  const ids = all ? Object.keys(s.regions) : Object.keys(s.dirtyRegions ?? {});
  s.dirtyRegions = {};
  const fighting = new Set(Object.values(s.battles ?? {}).map((b) => b.region));
  for (const id of ids) {
    const reg = s.regions[id];
    if (!reg) continue;
    const { ground, output } = provinceShares(s, id, citiesIn(id, reg.pop));
    const top = Object.entries(ground).sort((a, b) => b[1] - a[1])[0];
    if (top && top[0] !== reg.ctrl && top[1] > FLIP_SHARE) capture(s, id, top[0]);
    const others = Object.entries(ground).filter(([h]) => h !== reg.ctrl);
    if (!others.length) { reg.held = null; reg.battle = null; continue; }
    reg.held = Object.fromEntries(Object.entries(output).map(([h, v]) => [h, Math.round(v * 1000) / 1000]));
    const main = others.sort((a, b) => b[1] - a[1])[0];
    reg.battle = { by: main[0], prog: Math.round(main[1] * 100), fallenShare: Math.max(0, 1 - (output[reg.ctrl] ?? 0)), fighting: fighting.has(id), from: null };
  }
}

// What one battle does in a step: the odds, the push, the ground, the losses
function fight(s, b, gar, dt) {
  const d = s.armies[b.def];
  const attackers = b.att.map((id) => s.armies[id]).filter((a) => a && d && hostile(s, a, d));
  if (!d || !attackers.length) return;
  const holder = d.owner;
  // An army on the shore can stand on a water cell: the battle is fought on the nearest land (or its home
  // province), so a province is always found and one coastal battle can't stop every army in the world
  const c0 = cellAt(d.x, d.y);
  const near = isLand(c0) ? c0 : nearestLand(d.x, d.y);
  const cell = near >= 0 ? near : provinceCell(d.region);
  const regionId = regionAt(cell);
  const reg = s.regions[regionId];
  if (!reg) return;
  const terrain = terrainAt(cell);
  const lead = attackers.reduce((m, a) => (a.troops > m.troops ? a : m)).owner;
  const fa = dfx(s, lead);
  const fh = dfx(s, holder);
  // Ground held by the defender's side keeps its forts and garrison; ground the enemy already holds doesn't
  const ownGround = onSameSide(s, holder, holderAt(s, cell)) && !atWar(s, holder, holderAt(s, cell));
  const fort = ownGround ? reg.fort : 0;

  // Air superiority over the battlefield: aircraft for both sides, plus the defender's air defences
  const airOf = (id) => {
    const c = s.countries[id];
    if (!c) return 0;
    const busy = Math.max(1, enemiesOf(s, id).size);
    return c.aircraft * airQuality(c) * 0.6 / busy * (1 + (dfx(s, id).airEdge ?? 0));
  };
  const airA = airOf(lead) * airWeather(s, lead, regionId);
  const hd = s.countries[holder];
  const airD = airOf(holder) * airWeather(s, holder, regionId) + (hd ? hd.tech.missile * 25 : 30);
  const airEdge = (airA - airD) / (airA + airD + 1);

  let attack = 0;
  let attackTroops = 0;
  for (const a of attackers) {
    let p = armyAttackEstimate(s, a, regionId) * (1 + 0.05 * gpsCoverage(s, a.owner)) * (knowsPlans(s, a.owner, holder) ? 1.08 : 1) * climateCombat(s, a, regionId);
    if (a.assault?.prepared) p *= 1 + (dfx(s, a.owner).setPiece ?? 0);
    if ((a.breakout ?? -1) > s.week) p *= 1.25;
    attack += p;
    attackTroops += a.troops;
    if (!a.assault || a.assault.target !== d.id) a.assault = { target: d.id, since: s.week, prepared: a.stillSince != null && s.week - a.stillSince >= 2 };
    a.stillSince = null;
    a.attacking = regionId;
    // A pursuit is measured from where the fighting began
    if (a.op.kind === 'attack' && a.op.enemy === d.id && !a.op.engaged) { a.op.engaged = true; a.op.from = [a.x, a.y]; }
  }
  attack *= 1 + 0.3 * airEdge;
  attack *= 1 + matchup(s, lead, holder);
  // Surprise: infiltration tactics or attacking through terrain defenders thought impassable (e.g. the Ardennes)
  if ((fa.surprise ?? 0) > 0 || surpriseFeature(regionId)) {
    const ambush = (fa.surprise ?? 0) * 0.25 + (surpriseFeature(regionId) && !b.started ? 0.15 : 0);
    if (ambush > 0) attack *= 1 + ambush;
  }
  if (reg.cas && reg.cas.until > s.week && onSameSide(s, reg.cas.side, lead)) attack *= 1 + 0.25 * Math.min(1, reg.cas.power) * (1 + (dfx(s, reg.cas.side).cas ?? 0));

  // Pincers: armies closing in from two sides at once
  const pincer = pincerOf(attackers, d);
  const bt = Math.max(0, Math.max(...attackers.map((a) => breakthroughOf(s, a))) - (fh.vsBreakthrough ?? 0) * 0.5);
  if (pincer) attack *= 1.15 + (fa.pincer ?? 0) * 0.6 + bt * 0.1;

  // The defence: the army, the friendly armies right beside it, and (on its own ground) part of the province's
  // garrison and its home guard
  const support = Object.values(s.armies).filter((x) => x !== d && !x.sea && x.x != null && !x.battle && onSameSide(s, x.owner, holder) && attackers.some((a) => hostile(s, a, x)) && dist(x.x, x.y, d.x, d.y) <= GAP * 1.2);
  const defenders = [d, ...support];
  const g = ownGround ? gar.get(regionId) : null;
  const garTroops = g && onSameSide(s, g.holder, holder) ? g.troops * 0.3 : 0;
  const militia = ownGround ? militiaOf(s, reg) * 0.5 : 0;
  let defence = power(garTroops, 0, quality(s, holder), terrain) + power(militia, 0, 0.4, terrain);
  let defendTroops = garTroops + militia;
  for (const x of defenders) {
    const hold = x.op.kind === 'hold' ? 1.1 + 0.05 * Math.min(4, s.week - (x.stillSince ?? s.week)) : 1;
    defence += power(x.troops, runningTanks(s, x) * (1 + (dfx(s, x.owner).armorDefend ?? 0)), quality(s, x.owner), terrain) * genBonus(x.gen, 'defend') * hold * climateCombat(s, x, regionId);
    defendTroops += x.troops;
  }
  defence *= defendMul(s, holder, terrain, fort) * (1 - 0.2 * airEdge) * (knowsPlans(s, holder, lead) ? 1.08 : 1);
  attack *= 1 + (massBonus(attackTroops, defendTroops) - 1) * (1 + (fa.mass ?? 0));
  defence *= 1 + (massBonus(defendTroops, attackTroops) - 1) * (1 + (fh.mass ?? 0));
  // Street fighting: a big city in the battle holds the attack up
  const street = ownGround ? streetFight(s, d, holder) : null;
  if (street) {
    defence *= 1.12 + 0.12 * (fh.urban ?? 0);
    // Generals who have fought street by street before
    const share = (list) => list.reduce((t, x) => t + (earned(x.gen, 'street') ? x.troops : 0), 0) / Math.max(1, list.reduce((t, x) => t + x.troops, 0));
    attack *= 1 + 0.2 * share(attackers);
    defence *= 1 + 0.2 * share(defenders);
  }
  defence = Math.max(defence, 0.5);

  const fresh = !b.started;
  b.started = true;
  b.region = regionId;
  b.by = lead;
  b.holder = holder;
  const sides = [...new Set(attackers.map((a) => a.owner))];
  if (fresh) {
    news(s, `${nameOf(s, lead)}'s forces attack ${nameOf(s, holder)}'s ${d.name} near ${regionName(regionId)}.`, 'war', [...sides, holder]);
    alert(s, holder, `${nameOf(s, lead)} is attacking our ${d.name} near ${regionName(regionId)} with about ${troopsLabel(approx(attackTroops))} troops.`, 'war', { region: regionId });
  }
  if (pincer && !b.pincer) {
    b.pincer = true;
    news(s, `Pincer movement: ${nameOf(s, lead)}'s armies close in on ${nameOf(s, holder)}'s ${d.name} from two sides.`, 'war', [...sides, holder]);
    for (const side of sides) briefing(s, side, `Our armies are attacking ${nameOf(s, holder)}'s ${d.name} from two sides at once: a pincer. It can't face both ways.`, 'good', { region: regionId, front: true });
    briefing(s, holder, `${nameOf(s, lead)} is closing in on our ${d.name} from two sides. If the pincers meet behind it, it will be cut off.`, 'bad', { region: regionId, front: true });
  }
  if (street && b.street !== street.name && (street.share >= 0.08 || street.capital)) news(s, `Street fighting in ${street.name}: ${nameOf(s, holder)}'s defenders fight for every block.`, 'war', [lead, holder]);
  b.street = street?.name ?? null;
  b.militia = Math.round(militia);
  b.bt = Math.round(bt * 100) / 100;

  const ratio = attack / defence;
  b.ratio = Math.round(ratio * 100) / 100;
  // The generals learn from it: most from winning, a little from any fight
  const wx = weatherAt(s, regionId);
  const lessons = { weather: wx.sev >= 0.3 ? wx.kind : null, street: Boolean(street), shock: ratio >= 1.3 && bt >= 0.4 };
  gainExperience(s, attackers, dt * (ratio >= 1 ? 1 : 0.35), { ...lessons, role: 'attack' });
  gainExperience(s, defenders, dt * (ratio < 0.8 ? 1 : 0.35), { ...lessons, role: 'defend', shock: false });
  const was = b.trend;
  b.trend = ratio >= 1 ? 'advancing' : ratio < 0.8 ? 'repulsed' : 'stalled';
  reportBattle(s, b, d, { attackers, sides, lead, holder, ratio, attackTroops, defendTroops, defenders, militia, street, pincer, was, regionId });

  // The push, in map pixels a week: an even fight gains about 120 km a week, a 3:1 attack several times that,
  // faster for mechanised armies that break through, slower in rough ground and street by street
  const main = attackers.reduce((m, a) => (a.troops > m.troops ? a : m));
  const tempo = clamp(marchSpeed(s, main) / 700, 0.5, 1.4) * (1 + (fa.tempo ?? 0)) * (ratio >= 1.3 ? 1 + 0.8 * Math.min(1, bt) : 1);
  const push = ratio >= 1 ? Math.min(32, 5 + 9 * (ratio - 1)) * tempo * (street ? 0.5 / (1 + (fh.urban ?? 0)) : 1) / terrain.move
    : ratio >= 0.8 ? 1.5 * (ratio - 0.8) / 0.2
      : -(3 + 10 * (0.8 - ratio)) * (1 + (fh.counter ?? 0));
  // The line gives way where the attackers press (militaryStep); a defender surrounded has nowhere to fall back to
  const cut = Boolean(d.pocket && !d.pocketSea);

  // Losses, by the square law (Lanchester): each side loses men in proportion to the strength of the other, so
  // the share of its men a side loses each week goes with the odds against it. At even odds both lose about 3% a
  // week; at 2:1 the defender loses 6% and the attacker 1.5%; a defence many times stronger shreds an attack in
  // days while barely losing a man, and a huge army destroys a small one for the loss of a few thousand. A big
  // army is never worn down by a small one just for being big.
  const BLOOD = 0.03;
  // Beyond 2:1 the losing side also falls apart: units cut off, routed, captured
  const collapse = (r) => 1 + 0.25 * Math.max(0, r - 2);
  const attackRate = BLOOD * dt / Math.max(ratio, 0.01) * collapse(1 / ratio);
  let attackLoss = 0;
  for (const a of attackers) {
    const style = AGGRESSION[a.op.aggr ?? 'balanced'].losses * (a.gen.trait === 'aggressive' ? 1.2 : a.gen.trait === 'cautious' ? 0.75 : 1) * Math.max(0.5, 1 + (dfx(s, a.owner).attackLoss ?? 0));
    const rate = Math.min(0.9, attackRate * style * ((a.landing ?? -1) > s.week ? 1.8 : 1));
    const lost = a.troops * rate;
    const lostT = a.tanks * Math.min(0.9, rate * 1.4);
    a.troops -= lost;
    a.tanks -= lostT;
    const an = s.countries[a.owner];
    loseTroops(an, lost);
    loseTanks(an, lostT);
    bury(s, a.owner, lost);
    wound(a, lost);
    attackLoss += lost;
  }
  // A defender with nowhere to fall back to (cut off behind) or caught from two sides loses more
  const defRate = BLOOD * dt * ratio * collapse(ratio) * Math.max(0.5, 1 + (fh.defendLoss ?? 0)) * (pincer ? 1.25 : 1) * (cut ? 1.8 : 1);
  let defendLoss = 0;
  for (const x of defenders) {
    const share = x === d ? 1 : 0.5;
    const lost = x.troops * Math.min(0.9, defRate * share * (x.gen.trait === 'defensive' ? 0.85 : 1) * Math.max(0.5, 1 + (dfx(s, x.owner).defendLoss ?? 0)));
    const lostT = x.tanks * Math.min(0.9, defRate * 1.3 * share);
    x.troops -= lost;
    x.tanks -= lostT;
    const xn = nation(s, x.owner);
    loseTroops(xn, lost);
    loseTanks(xn, lostT);
    wound(x, lost);
    defendLoss += lost;
  }
  const hn = nation(s, holder);
  if (garTroops > 0 && hn) { const gl = garTroops * Math.min(0.9, defRate); loseTroops(hn, gl); defendLoss += gl; }
  if (militia > 0) { const ml = militia * Math.min(0.9, defRate * 1.6); reg.militiaLost = (reg.militiaLost ?? 0) + ml; defendLoss += ml; }
  record(s, lead, attackLoss);
  record(s, holder, defendLoss);
  for (const side of sides) noteFighting(s.countries[side], 'attack', dt / sides.length, ratio >= 1);
  noteFighting(s.countries[holder], 'defend', dt, ratio < 1);
  if (reg.cas && reg.cas.until > s.week) noteFighting(s.countries[reg.cas.side], 'air', dt * 0.5, true);
  bury(s, holder, defendLoss);
  reg.pop *= 1 - 0.0008 * dt * Math.min(2, ratio) * (street ? 1.6 : 1);
  const war = warBetween(s, lead, holder);
  if (war) {
    if (war.a === lead) { war.lossA += attackLoss; war.lossB += defendLoss; } else { war.lossB += attackLoss; war.lossA += defendLoss; }
  }
  reg.dmg = Math.min(0.9, reg.dmg + 0.006 * dt * (street ? 1.8 : 1));
  b.x = Math.round(((d.x + attackers[0].x) / 2) * 10) / 10;
  b.y = Math.round(((d.y + attackers[0].y) / 2) * 10) / 10;
  b.att = attackers.map((a) => a.id);
  b.attackTroops = Math.round(attackTroops);
  b.defendTroops = Math.round(defendTroops);
  // Only the odds decide how a battle goes, and the odds are the numbers on each side (with ground, forts and air):
  // an army fights as hard with half its men gone as a fresh army of the same size. A swamped or cut-off defender
  // doesn't give up all at once: it loses men far faster (above) until it is destroyed or gets away.
  const now = s.week + (s.stepped ?? 0);
  // An attack that has faced hopeless odds (the enemy twice as strong) for a week is called off; against an enemy
  // five times as strong, as soon as the general sees it
  b.badSince = ratio < 0.5 ? b.badSince ?? now : null;
  if (b.badSince != null && (now - b.badSince >= 1 || (ratio < 0.2 && now - b.badSince >= 0.1))) {
    for (const a of attackers) {
      a.op = { kind: 'hold', target: a.region, at: [a.x, a.y], aggr: a.op.aggr };
      a.path = [];
      a.status = `Attack called off near ${regionName(a.region)}: the enemy is too strong here`;
      alert(s, a.owner, `${a.gen.name} has called off ${a.name}'s attack near ${regionName(a.region)}: the enemy there is more than twice as strong. It is holding where it stands.`, 'warn', { region: a.region });
    }
  }
  // Swamped: a defender facing odds of 8:1 or worse breaks within days (at once, the more hopeless the odds), and
  // its men are killed or taken prisoner. A handful of men can't hold up an army many times its size for weeks.
  b.swamp = ratio >= ROUT ? (b.swamp ?? 0) + dt * Math.min(4, ratio / ROUT) : Math.max(0, (b.swamp ?? 0) - dt);
  if (b.swamp >= 0.5 && s.armies[d.id]) overwhelmed(s, d, lead, regionId, ratio);
  for (const a of Object.values(s.armies)) if (a.troops < 1) destroyArmy(s, a, 'was destroyed in battle');
  // A victory: the enemy army is gone. Its conquerors' generals win renown.
  if (!s.armies[d.id]) {
    for (const a of attackers) if (s.armies[a.id]) { a.gen.wins = (a.gen.wins ?? 0) + 1; gainExperience(s, [a], 1, { role: 'attack' }); }
  }
  // How far the line gives way, in map pixels (the ground of each cell it crosses slows it again there)
  return { attackers: attackers.filter((a) => s.armies[a.id]), def: s.armies[d.id] ? d : null, push: push * terrain.move };
}

// The odds at which a defending army breaks (see fight)
const ROUT = 8;
function overwhelmed(s, d, by, regionId, ratio) {
  const men = d.troops;
  const c = s.countries[d.owner];
  loseTroops(c, men);
  loseTanks(c, d.tanks);
  record(s, d.owner, men);
  bury(s, d.owner, men);
  const war = warBetween(s, by, d.owner);
  if (war) { if (war.a === by) war.lossB += men; else war.lossA += men; }
  const where = regionName(regionId);
  const odds = `${Math.round(ratio)} to 1`;
  news(s, `${nameOf(s, d.owner)}'s ${d.name} is overwhelmed near ${where}: against odds of ${odds}, its last ~${troopsLabel(approx(men))} men are killed or taken prisoner by ${nameOf(s, by)}.`, 'war', [d.owner, by]);
  briefing(s, d.owner, `${d.name} (${d.gen.name}) has been overwhelmed near ${where}: the enemy was ${odds} stronger. About ${troopsLabel(approx(men))} of our soldiers are dead or prisoners.`, 'bad', { region: regionId, front: true });
  briefing(s, by, `We have overwhelmed ${nameOf(s, d.owner)}'s ${d.name} near ${where} (odds of ${odds}): about ${troopsLabel(approx(men))} of its men are dead or our prisoners.`, 'good', { region: regionId, front: true });
  delete s.armies[d.id];
  if (c?.airlifts) c.airlifts = c.airlifts.filter((x) => x.army !== d.id);
}

const unwrapNear = (x, ref) => (x - ref > MAPW / 2 ? x - MAPW : ref - x > MAPW / 2 ? x + MAPW : x);

// Do the attacks come from two sides? Two attacking armies whose lines of approach are at least 70 degrees apart
// are a pincer.
function pincerOf(attackers, d) {
  const dirs = [];
  for (const a of attackers) {
    const dx = d.x - unwrapNear(a.x, d.x);
    const dy = d.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) dirs.push([dx / len, dy / len]);
  }
  for (let i = 0; i < dirs.length; i++) for (let j = i + 1; j < dirs.length; j++) {
    if (dirs[i][0] * dirs[j][0] + dirs[i][1] * dirs[j][1] <= Math.cos((70 * Math.PI) / 180)) return true;
  }
  return false;
}

// A big city right where the defender stands, still in its side's hands: the attack has to take it street by street
function streetFight(s, d, holder) {
  let best = null;
  const gx0 = Math.floor(d.x / CELL_SIZE);
  const gy0 = Math.floor(d.y / CELL_SIZE);
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const i = (gy0 + dy) * GRID_W + ((gx0 + dx + GRID_W) % GRID_W);
    const list = CITIES_AT.get(i);
    if (!list || !onSameSide(s, holderAt(s, i), holder)) continue;
    for (const c of list) {
      const share = citiesIn(c.region, s.regions[c.region].pop).find((x) => x.name === c.name)?.share ?? 0;
      if ((share < 0.05 && !c.capital) || (best && share <= best.share)) continue;
      best = { name: c.name, share, capital: c.capital };
    }
  }
  return best;
}

// How the battle is going, on each army's card, and in the news whenever it turns
function reportBattle(s, b, d, { attackers, sides, lead, holder, ratio, attackTroops, defendTroops, defenders, militia = 0, street = null, pincer = false, was, regionId }) {
  const trend = b.trend;
  const odds = `${ratio.toFixed(2)}:1`;
  const where = regionName(regionId);
  const parts = [...defenders.map((a) => `${nameOf(s, a.owner)}'s ${a.name} (~${troopsLabel(approx(a.troops))})`), militia >= 1 ? `~${troopsLabel(approx(militia))} home guard` : null].filter(Boolean);
  const theirs = `about ${troopsLabel(approx(defendTroops))} defenders${parts.length ? `, including ${parts.join(', ')}` : ''}`;
  const how = [pincer ? 'pincer' : null, street ? `street fighting in ${street.name}` : null].filter(Boolean).join(', ');
  for (const a of attackers) {
    a.status = trend === 'advancing' ? `Attacking ${nameOf(s, holder)}'s ${d.name} near ${where}: pushing it back (${odds}${how ? `; ${how}` : ''})`
      : trend === 'stalled' ? `Attacking near ${where}: held up (${odds} against ${theirs})`
        : `Thrown back near ${where} (${odds} against ${theirs})`;
  }
  d.status = trend === 'advancing' ? `Falling back under attack near ${where} (${odds} against us)` : trend === 'stalled' ? `Holding off an attack near ${where}` : `Throwing back an attack near ${where}`;
  if (trend === 'advancing' || trend === was) return;
  if ((b.told ?? -99) > s.week - 2 && !(trend === 'repulsed' && was === 'stalled')) return;
  b.told = s.week;
  if (trend === 'stalled') {
    news(s, `${nameOf(s, lead)}'s attack near ${where} has stalled against ${nameOf(s, holder)}'s defences.`, 'war', [...sides, holder]);
    for (const side of sides) alert(s, side, `Our attack near ${where} has stalled: ${troopsLabel(approx(attackTroops))} troops against ${theirs}. The odds are ${odds}; at 1:1 or better we advance. Send more armies to attack it together, from another side if you can, or call in the air force.`, 'warn', { region: regionId });
  } else {
    news(s, `${nameOf(s, holder)} throws back ${nameOf(s, lead)}'s attack near ${where}.`, 'war', [...sides, holder]);
    for (const side of sides) alert(s, side, `Our attack near ${where} is being thrown back: ${troopsLabel(approx(attackTroops))} troops against ${theirs}. The odds are only ${odds}. Reinforce, attack together, or pull back.`, 'bad', { region: regionId });
    alert(s, holder, `Our ${d.name} is throwing back ${nameOf(s, lead)}'s attack near ${where}.`, 'good', { region: regionId });
  }
}

// Soldiers killed (in thousands) come off their home population: about a third of losses are dead, the rest
// wounded or captured
export function bury(s, id, lossK) {
  const dead = (lossK * 0.35) / 1000;
  if (!(dead > 0)) return;
  const homes = Object.values(s.regions).filter((r) => r.owner === id && r.ctrl === id);
  const total = homes.reduce((t, r) => t + r.pop, 0);
  if (!total) return;
  const f = Math.max(0.5, 1 - dead / total);
  for (const r of homes) r.pop *= f;
  const n = nation(s, id);
  if (n) n.dead = (n.dead ?? 0) + lossK * 0.35;
}

function record(s, id, lossK) {
  const c = s.countries[id];
  if (!c) return;
  c.losses += lossK;
  // People who believe in the war bear its losses longer
  c.warWeariness += (lossK / Math.sqrt(Math.max(1, c.pop))) * 3 * (warsAccepted(s, id) ? 0.6 : 1);
}

// Experience: each level a general rises (every XP_PER_LEVEL), the general either gets better at the trade (skill, up to
// five stars) or learns a trait from what he has fought through most: winter, heat, the streets, holding, attacking
// or breaking through. Each country hears of its own generals' promotions.
export function gainExperience(s, armies, amount, { role, weather = null, street = false, shock = false } = {}) {
  if (!(amount > 0)) return;
  for (const a of armies) {
    const g = a?.gen;
    if (!g || !s.countries[a.owner]) continue;
    g.xp = (g.xp ?? 0) + amount;
    g.exp ??= {};
    g.exp[role] = (g.exp[role] ?? 0) + amount;
    if (weather) g.exp[weather] = (g.exp[weather] ?? 0) + amount;
    if (street) g.exp.street = (g.exp.street ?? 0) + amount;
    if (shock) g.exp.shock = (g.exp.shock ?? 0) + amount;
    const level = Math.floor(g.xp / XP_PER_LEVEL);
    while ((g.level ?? 0) < level) {
      g.level = (g.level ?? 0) + 1;
      promote(s, a, g);
    }
  }
}
function promote(s, a, g) {
  g.earned ??= [];
  // What the general has learned most and doesn't know yet (only lessons of at least a week's fighting)
  // (the rarer lessons, of weather, streets and breakthroughs, count for more than plain attacking and holding)
  const weight = (k, v) => v * (k === 'attack' || k === 'defend' ? 1 : 1.5);
  const lesson = Object.entries(g.exp ?? {}).filter(([k, v]) => VETERAN_TRAITS[k] && !g.earned.includes(k) && v >= 1).sort((x, y) => weight(...y) - weight(...x))[0]?.[0];
  const learn = lesson && g.earned.length < MAX_EARNED && (g.skill >= 5 || g.level % 2 === 0);
  if (learn) {
    g.earned.push(lesson);
    briefing(s, a.owner, `${g.name} of ${a.name} has learned from the fighting: now a ${VETERAN_TRAITS[lesson].name} (${VETERAN_TRAITS[lesson].note.toLowerCase()}).`, 'good');
    chronicle(s, [a.owner], `${g.name} (${a.name}) became a ${VETERAN_TRAITS[lesson].name}.`, 'general');
  } else if (g.skill < 5) {
    g.skill++;
    briefing(s, a.owner, `${g.name} of ${a.name} is promoted for conduct in battle: skill ${'★'.repeat(g.skill)}.`, 'good');
    if (g.skill === 5) chronicle(s, [a.owner], `${g.name} (${a.name}) rose to five stars.`, 'general');
  }
}

function destroyArmy(s, a, how) {
  if (!s.armies[a.id]) return;
  const c = s.countries[a.owner];
  loseTroops(c, a.troops);
  loseTanks(c, a.tanks);
  delete s.armies[a.id];
  if (c?.airlifts) c.airlifts = c.airlifts.filter((x) => x.army !== a.id);
  alert(s, a.owner, `${a.name} (${a.gen.name}) ${how}.`, 'bad');
  news(s, `${nameOf(s, a.owner)}'s ${a.name} ${how}.`, 'war', [a.owner]);
}

// A province has changed hands as a whole: most of its ground taken by armies, or handed over by a peace, a
// settlement or an uprising. Ground each side held inside it stays theirs.
export function capture(s, regionId, by) {
  const reg = s.regions[regionId];
  const prev = reg.ctrl;
  if (prev === by) return;
  reg.ctrl = by;
  rebase(s, regionId, by, prev);
  s.frontMoved = true;
  reg.dmg = Math.min(0.9, reg.dmg + 0.05);
  reg.militiaLost = 0;
  if (by === reg.owner) {
    reg.unrest = 0;
  } else {
    reg.unrest = 45;
    // Retreating defenders wreck oil wells and mines (as at Maykop in 1942)
    if ((reg.res.oil || reg.res.gas) && chance(s, 0.6)) reg.dmg = Math.min(0.9, reg.dmg + 0.2);
  }
  const liberated = by === reg.owner;
  news(s, liberated
    ? `${nameOf(s, by)} liberates ${regionName(regionId)}.`
    : `${nameOf(s, by)} captures ${regionName(regionId)} from ${nameOf(s, prev)}.`, 'war', [by, prev]);
  alert(s, prev, `We have lost ${regionName(regionId)} to ${nameOf(s, by)}.`, 'bad', { region: regionId });
  alert(s, by, liberated ? `Our forces liberated ${regionName(regionId)}.` : `Our forces captured ${regionName(regionId)}.`, 'good', { region: regionId });
  if (CAPITAL_IDS.has(regionId)) chronicle(s, [by, prev], liberated ? `${nameOf(s, by)} liberated its capital, ${regionName(regionId)}.` : `${nameOf(s, by)} captured ${regionName(regionId)}, the capital of ${nameOf(s, reg.owner)}.`, 'conquest');
  collapseCheck(s, prev, by);
}

// A nation that holds none of its land has fallen
function collapseCheck(s, id, by) {
  const holds = Object.values(s.regions).some((r) => r.ctrl === id);
  if (holds) return;
  const minor = s.minors[id];
  if (minor) {
    minor.capitulated = true;
    s.wars = s.wars.filter((w) => w.a !== id && w.b !== id);
    news(s, `${minor.name} has capitulated to ${nameOf(s, by)}.`, 'war', [by, id]);
    const c = s.countries[by];
    if (c?.human) {
      minor.pendingSettle = { by, until: s.week + 8 };
      alert(s, by, `${minor.name} has surrendered. Decide its fate from the Diplomacy tab: annex it or install a friendly government.`, 'good', { settle: id });
    } else {
      settleMinor(s, by, id, 'puppet');
    }
    return;
  }
  const c = s.countries[id];
  if (!c || c.exile) return;
  c.exile = true;
  for (const reg of Object.values(s.regions)) if (reg.owner === id) reg.owner = reg.ctrl;
  for (const a of Object.values(s.armies)) if (a.owner === id) delete s.armies[a.id];
  s.wars = s.wars.filter((w) => w.a !== id && w.b !== id);
  for (const al of Object.values(s.alliances)) al.members = al.members.filter((m) => m !== id);
  news(s, `The government of ${c.name} has fallen. Its territory is divided between the occupying powers.`, 'war', [id, by]);
  chronicle(s, [id, by], `The government of ${c.name} fell to ${nameOf(s, by)}.`, 'conquest');
  alert(s, id, 'Our last province has fallen. The government is in exile: you can still talk to other leaders, but you no longer run a country.', 'bad');
}

export function settleMinor(s, by, minorId, how) {
  const minor = s.minors[minorId];
  if (!minor || !minor.capitulated) return 'That nation has not surrendered.';
  const regs = Object.values(s.regions).filter((r) => r.owner === minorId);
  minor.pendingSettle = null;
  const c = s.countries[by];
  if (how === 'annex') {
    for (const r of regs) { r.owner = r.ctrl; r.unrest = 60; }
    minor.annexed = true;
    if (c) c.rep = Math.max(0, c.rep - 12);
    news(s, `${nameOf(s, by)} annexes ${minor.name}. Much of the world refuses to recognise it.`, 'diplomacy', [by, minorId]);
    for (const other of Object.values(s.countries)) if (other.id !== by && !allied(s, other.id, by)) addRel(s, other.id, by, -10);
  } else {
    for (const r of regs) { r.ctrl = minorId; r.unrest = 20; }
    minor.puppetOf = by;
    minor.capitulated = false;
    minor.troops = Math.max(minor.troops, 2);
    if (c) c.rep = Math.max(0, c.rep - 5);
    news(s, `${nameOf(s, by)} installs a friendly government in ${minor.name}.`, 'diplomacy', [by, minorId]);
  }
  return null;
}

/* ---------- Logistics: money, factories and men to keep armies fed far from home ---------- */

// For each country: what its armies abroad cost each week, whether its factories keep up with munitions, and
// whether enough troops are free to guard the supply lines. Shortfalls cut every army's supply.
function logistics(s) {
  for (const c of Object.values(s.countries)) {
    if (!alive(s, c.id)) continue;
    const mine = Object.values(s.armies).filter((a) => a.owner === c.id);
    const cf = 0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60);
    let cost = 0;
    let demand = 0;
    let rear = 0;
    const needs = { food: 0, iron: 0 };
    for (const a of mine) {
      const reg = s.regions[a.region];
      const abroad = Boolean(a.sea) || reg.owner !== c.id;
      const fighting = Boolean(a.battle);
      const hops = abroad && !a.sea ? hopsHome(s, a) ?? 8 : 0;
      // The army itself, and (beyond our ground) its supply line, which runs itself: paid from the military
      // budget, and rebuilt by our engineers when the enemy cuts it
      a.line ??= { cut: null };
      // Old saves could switch a line off: every line is paid for now
      delete a.line.off;
      a.lineCost = supplyLineCost(s, a);
      rebuildSupplyLine(s, c, a);
      cost += a.troops * 0.0002 * cf + a.tanks * (fighting ? 0.00012 : 0.00003) * cf + (a.sea ? a.troops * 0.0007 * cf : 0);
      if (a.lineCost && !a.line.cut) cost += a.lineCost;
      const n = armyNeeds(a);
      needs.food += n.food;
      needs.iron += n.iron;
      // Fighting far from home burns munitions and fuel fastest; defending at home draws on local stocks
      demand += (a.troops * 0.001 + a.tanks * 0.00015) * (abroad ? (fighting ? 2.5 : 1.2) : (fighting ? 1 : 0.4));
      if (abroad) rear += a.troops * Math.min(0.3, 0.03 * Math.max(1, hops));
    }
    const capacity = c.gdp * (0.5 + c.tech.industry / 20) * 0.0008 * [1, 1.5, 2.2][c.mob] * (1 - 0.6 * (c.short.metal ?? 0)) * (1 - 0.5 * (c.short.iron ?? 0));
    const fromFunds = Math.min(c.milFunds, cost);
    c.milFunds -= fromFunds;
    c.treasury -= cost - fromFunds;
    const free = Math.max(0, c.troops - mine.reduce((t, a) => t + a.troops, 0));
    const factories = demand > 0 ? Math.min(1, capacity / demand) : 1;
    const guards = rear > 0 ? Math.min(1, free / rear) : 1;
    const funds = c.readiness ?? 1;
    c.logistics = { cost: cost * 52, capacity, demand, factories, rear, free, guards, ratio: (0.55 + 0.45 * factories) * (0.6 + 0.4 * guards) * funds * (1 + 0.08 * trucksFor(c) * edgeOf(c, 'vehicles')) };
    // The week's fuel bill, which the country must buy on the market if it doesn't pump enough itself; and the
    // food and munitions its armies eat through
    c.fuel = forcesFuel(s, c);
    c.armyNeeds = needs;
    runningOut(s, c, mine);
    const cut = fuelCut(c);
    if (cut >= 0.25 && !c.fuelCrisis) {
      c.fuelCrisis = true;
      briefing(s, c.id, `Fuel crisis: our forces are getting only ${Math.round((1 - cut) * 100)}% of the oil they burn. Tanks are stalling, aircraft are grounded and the advance is slowing. Buy oil (Economy, Market), seize oil fields, or halt operations.`, 'bad');
      if (mine.length) news(s, `${c.name}'s war machine is running out of fuel.`, 'war', [c.id]);
    } else if (cut < 0.1) c.fuelCrisis = false;
  }
}

// Does the country have none of a resource left for its armies? Oil goes to the forces first, so only a deep fuel
// crisis leaves them dry; food and munitions run out when the stockpile is gone and imports don't cover the need.
function outOf(c, r) {
  if (r === 'oil') return fuelCut(c) >= 0.5;
  return (c.stock?.[r] ?? 0) <= 0.001 && (c.short?.[r] ?? 0) >= 0.3;
}

// Armies with nothing coming in (their country has run out, or their supply line is cut) live off what
// they carry for two weeks, then lose men, tanks and order every week until supplies get through again
function runningOut(s, c, mine) {
  const NAMES = { oil: 'fuel', food: 'food', iron: 'munitions' };
  for (const a of mine) {
    if (a.sea) continue;
    a.out ??= {};
    const lineDown = a.lineCost > 0 && Boolean(a.line?.cut);
    const fresh = [];
    for (const r of ARMY_RES) {
      if (lineDown || outOf(c, r)) { if (a.out[r] == null) { a.out[r] = s.week; fresh.push(NAMES[r]); } } else delete a.out[r];
    }
    if (fresh.length) briefing(s, c.id, `${a.name} is getting no ${fresh.join(', ')}${lineDown ? ` (its supply line is cut)` : ''}. It can live off what it carries for ${GRACE_WEEKS} weeks; then it starts to fall apart.`, 'bad', { army: a.id });
    const starving = Object.values(a.out).filter((w) => s.week - w >= GRACE_WEEKS).length;
    if (!starving) continue;
    if (Object.values(a.out).some((w) => s.week - w === GRACE_WEEKS)) briefing(s, c.id, `${a.name} has used up what it carried: it is losing men and tanks every week until supplies get through.`, 'bad', { army: a.id });
    const beforeM = a.troops;
    a.troops = Math.max(1, a.troops * (1 - 0.075 * starving));
    const lostT = a.tanks * (0.05 * starving);
    a.tanks -= lostT;
    if (a.out.food != null && s.week - a.out.food >= GRACE_WEEKS) a.troops = Math.max(1, a.troops * 0.98);
    loseTroops(c, beforeM - a.troops);
    loseTanks(c, lostT);
  }
}

/* ---------- Supply lines ---------- */

// A line the enemy has cut is rebuilt by our engineers a week later, paid from the military budget (defence
// funds first, then the treasury). If we can't afford it, they try again every week; we are told once.
function rebuildSupplyLine(s, c, a) {
  if (!a.line?.cut) return;
  // Back on our own ground, close to its depots: there is nothing to rebuild
  if (!a.lineCost) { a.line.cut = null; delete a.line.broke; return; }
  if (s.week - a.line.cut.since < 1) return;
  const cost = lineRepairCost(s, a);
  if (cost > c.treasury + c.milFunds) {
    if (!a.line.broke) briefing(s, c.id, `We can't afford to rebuild ${a.name}'s supply line (${money(cost)}): our engineers will try again each week. Until then it lives off what it carries.`, 'bad', { army: a.id });
    a.line.broke = true;
    return;
  }
  const fromFunds = Math.min(c.milFunds, cost);
  c.milFunds -= fromFunds;
  c.treasury -= cost - fromFunds;
  a.line.cut = null;
  delete a.line.broke;
  // Keep nationwide shortages on the starvation clock; only clear cut-line entries when the country has supply
  if (a.out) for (const r of ARMY_RES) if (!outOf(c, r)) delete a.out[r];
  briefing(s, c.id, `Engineers have rebuilt ${a.name}'s supply line (${money(cost)} from the military budget).`, 'good', { army: a.id });
}

// Strike an enemy army's supply line, from the air or with missiles: depots, bridges, rail junctions and fuel
// convoys behind it. Spies inside the country know where the depots are.
export const CUT_AIRCRAFT = 20;
export const CUT_MISSILES = 20;
export function cutSupplyOdds(s, c, a, how) {
  const foe = s.countries[a.owner];
  const spies = hasNetwork(s, c.id, a.owner) ? 0.15 : 0;
  if (how === 'missile') return clamp(0.75 * (1 - interceptRate(s, c, a.owner)) + spies, 0.1, 0.95);
  const mine = CUT_AIRCRAFT * airQuality(c);
  const theirs = foe ? foe.aircraft * airQuality(foe) * 0.05 / Math.max(1, enemiesOf(s, foe.id).size) + foe.tech.missile * 2 : 2;
  return clamp(0.25 + 0.6 * mine / (mine + theirs) + spies, 0.1, 0.92);
}
export function cutSupplyLine(s, c, a, how = 'air') {
  if (!a) return 'Pick an army.';
  if (!atWar(s, c.id, a.owner)) return `We are not at war with ${nameOf(s, a.owner)}.`;
  if (!abroad(s, a)) return `${a.name} is on its own ground: it has no long supply line to cut.`;
  if (a.line?.cut) return 'Its supply line is already cut.';
  if ((c.cooldown?.[`cut:${a.id}`] ?? -1) > s.week) return 'We struck its supply line very recently.';
  const region = regionAt(cellAt(a.x, a.y)) ?? a.region;
  const far = rangeProblem(s, c, region, how === 'missile' ? 'missile' : 'air');
  if (far) return far;
  if (how === 'missile') {
    if (c.missiles < CUT_MISSILES) return `It takes ${CUT_MISSILES} missiles; we have ${c.missiles}.`;
    c.missiles -= CUT_MISSILES;
  } else {
    const busy = (c.airOps ?? []).reduce((t, o) => t + o.aircraft, 0) + (c.airlifts ?? []).reduce((t, o) => t + o.aircraft, 0);
    if (c.aircraft - busy < CUT_AIRCRAFT) return `It takes ${CUT_AIRCRAFT} free aircraft; we have ${Math.max(0, c.aircraft - busy)}.`;
  }
  const p = cutSupplyOdds(s, c, a, how);
  c.cooldown ??= {};
  c.cooldown[`cut:${a.id}`] = s.week + 2;
  const lost = how === 'air' ? Math.round(CUT_AIRCRAFT * (1 - p) * 0.15 * (0.5 + rand(s))) : 0;
  if (lost) c.aircraft = Math.max(0, c.aircraft - lost);
  const where = regionName(region);
  if (!chance(s, p)) {
    briefing(s, c.id, `Our ${how === 'missile' ? 'missiles' : 'aircraft'} failed to cut ${a.name}'s supply line near ${where}${lost ? ` (${lost} aircraft lost)` : ''}.`, 'bad', { army: a.id });
    briefing(s, a.owner, `${nameOf(s, c.id)} tried to cut ${a.name}'s supply line near ${where}; our air defences beat them off.`, 'good', { army: a.id });
    return null;
  }
  a.line = { cut: { by: c.id, since: s.week } };
  news(s, `${nameOf(s, c.id)} ${how === 'missile' ? 'missiles destroy' : 'bombers wreck'} depots and bridges behind ${nameOf(s, a.owner)}'s ${a.name}.`, 'war', [c.id, a.owner]);
  briefing(s, c.id, `Supply line cut: ${a.name} near ${where} is short of everything until ${nameOf(s, a.owner)}'s engineers rebuild it${lost ? ` (${lost} aircraft lost)` : ''}.`, 'good', { army: a.id });
  briefing(s, a.owner, `${nameOf(s, c.id)} has cut ${a.name}'s supply line near ${where}. Engineers are rebuilding it (about ${money(lineRepairCost(s, a))} from the military budget); until then it lives off what it carries.`, 'bad', { army: a.id });
  return null;
}

// The computer cuts its enemies' supply lines where it has the air power (its own cut lines are rebuilt each
// week like everyone's, in logistics)
export function aiSupplyLines(s, c) {
  if (!chance(s, 0.12) || c.aircraft < CUT_AIRCRAFT * 3) return;
  const foes = enemiesOf(s, c.id);
  const target = Object.values(s.armies).filter((a) => foes.has(a.owner) && !a.line?.cut && abroad(s, a)).sort((a, b) => b.troops - a.troops)[0];
  if (target) cutSupplyLine(s, c, target, 'air');
}

/* ---------- Supply ---------- */

// Every country's supply map for the week: how far each cell its side holds is from home over its side's ground
// (land.js), worked out once per week and once after the front moves
const supplyCache = new WeakMap();
function supplyOf(s, owner) {
  let cache = supplyCache.get(s);
  // Provinces can change hands without a battle (a peace, an uprising): who controls each is part of the key
  const sig = `${s.occRev ?? 0}|${s.week}|${Object.values(s.regions).map((r) => r.ctrl).join(',')}`;
  if (!cache || cache.sig !== sig) { cache = { sig, maps: new Map() }; supplyCache.set(s, cache); }
  if (!cache.maps.has(owner)) cache.maps.set(owner, supplyMap(s, owner));
  return cache.maps.get(owner);
}
// How far an army is from home over friendly ground, in old-style province hops (about 400 km each), or null if
// it is cut off
export function hopsHome(s, a) {
  const map = supplyOf(s, a.owner);
  const cell = cellAt(a.x, a.y);
  if (!map.has(cell)) return null;
  // Measured from the nearest home soil our side holds (see land.js), so the first province over the border
  // is a short haul whichever end of the country the capital is at
  return (map.depth?.get(cell) ?? map.get(cell)) / 8;
}

function supplyAll(s) {
  for (const a of Object.values(s.armies)) {
    if (a.sea) { a.supply = 0.8; continue; }
    const c = s.countries[a.owner];
    if (a.x == null) placeArmy(a, ...cellXY(provinceCell(a.region)));
    const reg = s.regions[a.region];
    const d = dfx(s, a.owner);
    const cell = cellAt(a.x, a.y);
    const holder = holderAt(s, cell);
    const home = reg.owner === a.owner && holder === a.owner;
    let supply;
    const hops = hopsHome(s, a);
    if (home) supply = 1;
    // Off the land connection home but not surrounded (an island, an exclave): supplied by sea and air
    else if (hops == null) supply = 0.6;
    else {
      supply = clamp(1.05 - 0.1 * hops * Math.max(0.3, 1 - (d.reach ?? 0)), 0.35, 1);
      // Living off the land: never as short in enemy country
      if (d.forage && reg.owner !== a.owner) supply = Math.max(supply, 0.45 + d.forage);
    }
    // Cut off: whatever the army carried, and whatever is flown in
    const pocket = pocketAt(s, cell);
    a.pocket = pocket && onSameSide(s, a.owner, pocket.holder) ? pocket.id : null;
    a.pocketSea = Boolean(a.pocket && pocket.sea);
    if (a.pocket) supply = pocket.sea ? Math.max(Math.min(supply, 0.8), 0.65) : Math.min(supply, POCKET_SUPPLY + 0.55 * airliftCover(s, a));
    // Partisans: a hostile people ambushes convoys and blows up rail lines, all the more under a people's war
    if (reg.people !== a.owner && holder === a.owner && (reg.loyalty ?? 50) < 30) supply *= Math.max(0.4, 0.75 - 0.15 * (dfx(s, reg.people).partisans ?? 0) + 0.25 * (reg.loyalty / 30));
    // Bombed roads and depots
    if (reg.interdict && reg.interdict.until > s.week && atWar(s, reg.interdict.by, a.owner)) supply *= 1 - 0.4 * Math.min(1, reg.interdict.power);
    if (a.gen.trait === 'logistician') supply = Math.min(1, supply + 0.15);
    // A supply line cut by the enemy (until our engineers rebuild it)
    if (a.line?.cut && reg.owner !== a.owner) supply *= 0.5;
    a.supply = supply * (1 - 0.6 * fuelCut(c));
  }
}

/* ---------- Air campaigns and blockades ---------- */

function airAndSea(s) {
  for (const c of Object.values(s.countries)) {
    if (!alive(s, c.id)) continue;
    c.airOps = c.airOps.filter((op) => {
      const reg = s.regions[op.region];
      if (!reg || !atWar(s, c.id, reg.ctrl) || op.aircraft <= 0) return false;
      op.mission ??= 'strategic';
      op.total ??= { killed: 0, dmg: 0, lost: 0, weeks: 0 };
      const def = s.countries[reg.ctrl];
      const { eff, power, defAir, weather } = airPower(s, c, op, reg);
      const week = { killed: 0, dmg: 0, lost: 0 };
      if (op.mission === 'support') {
        // The defenders take it, and our attack there goes in easier this coming week
        const armies = Object.values(s.armies).filter((a) => a.region === op.region && !a.sea && onSameSide(s, a.owner, reg.ctrl));
        // Men killed, wounded and scattered under the bombs
        for (const a of armies) {
          const before = a.troops;
          const killed = a.troops * 0.0235 * power;
          a.troops = Math.max(1, a.troops - killed);
          const actual = before - a.troops;
          loseTroops(nation(s, a.owner), actual);
          wound(a, actual);
          week.killed += actual;
        }
        const g = garrisons(s).get(op.region);
        if (g && def) {
          const inArmies = Object.values(s.armies).filter((a) => a.owner === reg.ctrl).reduce((t, a) => t + a.troops, 0);
          const killed = Math.min(g.troops * 0.004 * power, Math.max(0, def.troops - inArmies));
          loseTroops(def, killed);
          week.killed += killed;
        }
        bury(s, reg.ctrl, week.killed);
        reg.cas = { side: c.id, power, until: s.week + 2 };
      } else if (op.mission === 'interdict') {
        reg.interdict = { by: c.id, power, until: s.week + 2 };
        for (const id of GEO[op.region].adj) {
          const n = s.regions[id];
          if (n && atWar(s, c.id, n.ctrl) && !(n.interdict?.until > s.week && n.interdict.power > power / 2)) n.interdict = { by: c.id, power: power / 2, until: s.week + 2 };
        }
        week.dmg = 0.004 * power;
        reg.dmg = Math.min(0.9, reg.dmg + week.dmg);
      } else {
        week.dmg = 0.02 * power * (1 + (dfx(s, c.id).strategic ?? 0));
        reg.dmg = Math.min(0.9, reg.dmg + week.dmg);
      }
      // Fighters and air defences shoot some of ours down; theirs suffer too
      const lost = Math.max(0, Math.round(op.aircraft * 0.006 * (1.2 - eff)));
      week.lost = lost;
      op.aircraft -= lost;
      c.aircraft = Math.max(0, c.aircraft - lost);
      if (def && defAir > 0) { def.aircraft = Math.max(0, def.aircraft - Math.round(def.aircraft * 0.002 * eff)); trimAircraft(def); }
      op.last = { ...week, eff: Math.round(eff * 100) / 100, week: s.week, weather: Math.round(weather * 100) / 100 };
      for (const k of ['killed', 'dmg', 'lost']) op.total[k] = (op.total[k] ?? 0) + week[k];
      op.total.weeks++;
      // A report from the air staff: after the first week, then once a month
      if (op.total.weeks === 1 || op.total.weeks % 4 === 0) alert(s, c.id, airReport(op), 'info', { region: op.region, front: true });
      return op.aircraft > 0;
    });
  }
}

function airReport(op) {
  const where = regionName(op.region);
  const t = op.total;
  const lost = t.lost ? ` We have lost ${Math.round(t.lost)} aircraft.` : '';
  if (op.mission === 'support') return `Close air support over ${where}, ${t.weeks} week${t.weeks > 1 ? 's' : ''}: ${troopsLabel(t.killed)} defenders killed or wounded (${troopsLabel(op.last?.killed ?? 0)} this week); our attacks there hit harder.${lost}`;
  if (op.mission === 'interdict') return `Interdiction around ${where}, ${t.weeks} week${t.weeks > 1 ? 's' : ''}: enemy armies there are short of supply.${lost}`;
  return `Strategic bombing of ${where}, ${t.weeks} week${t.weeks > 1 ? 's' : ''}: output ${Math.round(t.dmg * 100)} points lower.${lost}`;
}

/* ---------- Encirclement: supply lines, pockets, airlifts and breakouts ---------- */
//
// Every cell a country holds draws its supply over its own (or friendly) ground from the capital and the
// heartland. When spearheads close a ring around a stretch of ground, everything inside is a pocket: the armies
// there keep fighting on what they carry, losing men (about 8% a week) and tanks (12%), until they break out, are
// relieved, are kept alive by an airlift (as at Stalingrad, for a while), are destroyed, or are ordered to surrender. Ground inside
// a ring with no army to hold it falls: its garrisons give up within a week. A pocket on the coast that the enemy
// doesn't hold the sea around is supplied by ship instead, as Odessa and Sevastopol were.

// The pocket a cell is in, if any
const pocketIndex = new WeakMap();
export function pocketAt(s, cell) {
  let idx = pocketIndex.get(s);
  if (!idx || idx.list !== s.pocketList) {
    idx = { list: s.pocketList, map: new Map() };
    for (const p of Object.values(s.pocketList ?? {})) for (const i of pocketCells(p)) idx.map.set(i, p);
    pocketIndex.set(s, idx);
  }
  return idx.map.get(cell) ?? null;
}
// A pocket's cells, from the runs it is kept as
export function pocketCells(p) {
  const out = [];
  for (const [i, n] of p.runs ?? []) for (let k = 0; k < n; k++) out.push(i + k);
  return out;
}

// Recomputes every pocket in the world (s.pocketList: { id, holder, sea, since, name, main, cells })
export function updatePockets(s) {
  const before = s.pocketList ?? {};
  const was = new Map();
  for (const p of Object.values(before)) for (const i of pocketCells(p)) was.set(i, p);
  const list = {};
  const holders = new Set();
  for (const c of [...Object.values(s.countries), ...Object.values(s.minors)]) if (alive(s, c.id) && enemiesOf(s, c.id).size) holders.add(c.id);
  for (const h of holders) {
    const supply = supplyOf(s, h);
    for (const cells of cutOff(s, h, supply)) {
      // Too small to matter: a cell or two left behind by the front
      if (cells.length < 3) continue;
      const enemyNear = cells.some((i) => neighbours4(i).some((j) => isLand(j) && atWar(s, h, holderAt(s, j))));
      if (!enemyNear) continue;
      // Supplied by sea: a port inside it whose waters the enemy doesn't hold, and ships to run supplies in
      const ships = (s.countries[h]?.ships ?? 0) + Object.values(s.countries).filter((o) => o.id !== h && allied(s, o.id, h)).reduce((t, o) => t + o.ships, 0);
      const regions = [...new Set(cells.map(regionAt))];
      const sea = ships >= 3 && regions.some((id) => {
        const port = PORTS[id];
        if (!port || !cells.some((i) => dist(cellX(i), cellY(i), port[0], port[1]) < 20)) return false;
        const { mine, theirs } = controlAt(s, h, port[0], port[1], OFF_COAST * 1.5);
        return theirs === 0 || mine >= theirs;
      });
      const old = cells.map((i) => was.get(i)).find((p) => p && p.holder === h);
      const id = old?.id ?? nextId(s, 'pk');
      // Named after the biggest city inside, as the Kiev or Demyansk pocket was
      let city = null;
      for (const i of cells) for (const c of CITIES_AT.get(i) ?? []) if (!city || c.pop > city.pop) city = c;
      const main = regions.reduce((m, r) => (s.regions[r].gdp > s.regions[m].gdp ? r : m), regions[0]);
      list[id] = { id, holder: h, sea, since: old?.since ?? s.week, name: city?.name ?? regionName(main).replace(/\s*\(.*\)$/, ''), main, runs: cellRuns(cells) };
      if (!old) {
        const enemies = [...new Set(cells.flatMap((i) => neighbours4(i).filter(isLand).map((j) => holderAt(s, j)).filter((x) => x && atWar(s, h, x))))];
        const inside = new Set(cells);
        const troops = Object.values(s.armies).filter((a) => !a.sea && onSameSide(s, a.owner, h) && inside.has(cellAt(a.x, a.y))).reduce((t, a) => t + a.troops, 0);
        news(s, `${sea ? 'Cut off by land' : 'Encircled'}: ${nameOf(s, h)}'s forces around ${list[id].name} are surrounded${troops >= 1 ? ` (about ${troopsLabel(approx(troops))} troops in armies)` : ''}${sea ? ', though still supplied by sea' : ''}.`, 'war', [h, ...enemies]);
        briefing(s, h, sea
          ? `Our forces around ${list[id].name} are cut off by land. Ships are still getting supplies in, but if the enemy wins the sea there they will be truly surrounded.`
          : troops >= 1
            ? `ENCIRCLED: our forces around ${list[id].name} are cut off from home. Every week they lose about 8% of their men and 12% of their tanks. Break out toward our lines, fly in supplies (an airlift, from the army's card), open a corridor from outside, or surrender.`
            : `Our ground around ${list[id].name} has been cut off. With no army there to hold it, its garrisons will not last a week.`, 'bad', { region: main, front: true });
        for (const e of enemies) briefing(s, e, `Our armies have encircled ${nameOf(s, h)}'s ground around ${list[id].name}${troops >= 1 ? `, with about ${troopsLabel(approx(troops))} of its troops inside` : ''}. Cut off from supply, it weakens every week.`, 'good', { region: main, front: true });
      }
    }
  }
  // Pockets gone: relieved, or overrun
  for (const p of Object.values(before)) {
    if (list[p.id] || p.sea) continue;
    const relieved = pocketCells(p).some((i) => holderAt(s, i) === p.holder);
    if (relieved) {
      news(s, `The pocket around ${p.name} is relieved: ${nameOf(s, p.holder)} has opened a corridor to its trapped forces.`, 'war', [p.holder]);
      briefing(s, p.holder, `Our forces around ${p.name} are no longer surrounded: supplies are getting through again.`, 'good', { region: p.main, front: true });
    }
  }
  s.pocketList = list;
}

// Ground inside a ring that no army holds falls to the encircler: the garrisons give up after a week
function mopUp(s) {
  for (const p of Object.values(s.pocketList ?? {})) {
    if (p.sea || s.week - p.since < 1) continue;
    const cells = pocketCells(p);
    const inside = new Set(cells);
    const held = Object.values(s.armies).some((a) => !a.sea && onSameSide(s, a.owner, p.holder) && inside.has(cellAt(a.x, a.y)));
    if (held) continue;
    // To whoever holds most of the ground around it
    const count = new Map();
    for (const i of cells) for (const j of neighbours4(i)) {
      if (!isLand(j)) continue;
      const h = holderAt(s, j);
      if (h && atWar(s, p.holder, h)) count.set(h, (count.get(h) ?? 0) + 1);
    }
    const to = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!to) continue;
    const gar = garrisons(s);
    const lost = new Map();
    for (const i of cells) {
      if (holderAt(s, i) !== p.holder) continue;
      const owner = s.regions[regionAt(i)].owner;
      const back = owner !== to && alive(s, owner) && onSameSide(s, to, owner) && !atWar(s, to, owner) && atWar(s, owner, p.holder);
      setHolder(s, i, back ? owner : to);
      cityFalls(s, i, back ? owner : to, p.holder);
      lost.set(regionAt(i), (lost.get(regionAt(i)) ?? 0) + 1);
    }
    const n = nation(s, p.holder);
    for (const [id, k] of lost) { const g = gar.get(id); if (n && g) n.troops = Math.max(0, n.troops - g.troops * k / Math.max(1, CELLS_OF[id].length)); }
    news(s, `${nameOf(s, p.holder)}'s garrisons around ${p.name}, cut off with no army to relieve them, surrender to ${nameOf(s, to)}.`, 'war', [p.holder, to]);
    s.frontMoved = true;
    delete s.pocketList[p.id];
    s.pocketList = { ...s.pocketList };
  }
  syncProvinces(s);
}

// How much of a surrounded army's needs an airlift covers, 0 to 1
export function airliftCover(s, a) {
  const c = s.countries[a.owner];
  const lift = (c?.airlifts ?? []).find((x) => x.army === a.id);
  if (!lift) return 0;
  return clamp((lift.aircraft * 0.8 * (1 + (dfx(s, a.owner).airlift ?? 0))) / Math.max(20, a.troops), 0, 1);
}

// The pocket's clock, once a week: men (about 8% a week) and tanks (12%) are lost for want of food, fuel and
// ammunition, less with an airlift; an army fights on with what it has left until it breaks out, is relieved or is
// destroyed (it never just gives up); airlifts fly in and lose aircraft; undefended ground inside a ring falls
function pocketTick(s) {
  for (const a of Object.values(s.armies)) {
    if (a.sea) continue;
    const c = s.countries[a.owner];
    if (!a.pocket || a.pocketSea) { a.pocketWeeks = 0; a.pocketFrom = null; continue; }
    const d = dfx(s, a.owner);
    const lift = airliftCover(s, a);
    const bite = (1 - 0.75 * lift) * (1 - clamp(d.pocket ?? 0, 0, 0.8));
    a.pocketWeeks = (a.pocketWeeks ?? 0) + 1;
    // The men it had when the ring closed
    a.pocketFrom ??= a.troops;
    const lost = a.troops * 0.08 * bite;
    const lostT = a.tanks * 0.12 * bite;
    a.troops -= lost;
    a.tanks -= lostT;
    loseTroops(c, lost);
    loseTanks(c, lostT);
    bury(s, a.owner, lost * 0.5);
    const left = a.troops / Math.max(1, a.pocketFrom);
    if (a.pocketWeeks === 1 || a.pocketWeeks % 3 === 0) {
      briefing(s, a.owner, `${a.name} has been surrounded for ${a.pocketWeeks} week${a.pocketWeeks > 1 ? 's' : ''} near ${regionName(a.region)}: ${troopsLabel(a.troops)} men left (${Math.round(left * 100)}% of those cut off), supply ${Math.round(a.supply * 100)}%${lift ? `, the airlift covering ${Math.round(lift * 100)}% of its needs` : ''}. ${left < 0.75 ? 'It is bleeding away: break out, fly in supplies or relieve it.' : 'Break out, fly in supplies or relieve it.'}`, left < 0.75 ? 'bad' : 'warn', { region: a.region, front: true });
    }
  }
  mopUp(s);
  // Airlifts: transports and fighters lost to the enemy's air force and flak; a lift to an army no longer
  // surrounded (or gone) stands down
  for (const c of Object.values(s.countries)) {
    if (!c.airlifts?.length) continue;
    c.airlifts = c.airlifts.filter((x) => {
      const a = s.armies[x.army];
      if (!a || !a.pocket || a.pocketSea) {
        if (a) briefing(s, c.id, `The airlift to ${a.name} has stood down: it is no longer surrounded.`, 'info');
        return false;
      }
      const foes = [...enemiesOf(s, c.id)].reduce((t, e) => t + (s.countries[e]?.aircraft ?? 0) * airQuality(s.countries[e] ?? { tech: { air: 4 } }), 0);
      const share = foes / (foes + c.aircraft * airQuality(c) + 1);
      const lost = Math.max(0, Math.round(x.aircraft * 0.02 * (0.3 + share * 1.5)));
      x.aircraft -= lost;
      c.aircraft = Math.max(0, c.aircraft - lost);
      x.lost = (x.lost ?? 0) + lost;
      x.weeks = (x.weeks ?? 0) + 1;
      if (x.weeks === 1 || x.weeks % 4 === 0) briefing(s, c.id, `Airlift to ${a.name}: ${Math.round(airliftCover(s, a) * 100)}% of its needs flown in; ${x.lost} aircraft lost so far.`, 'info', { region: a.region, front: true });
      return x.aircraft > 0;
    });
  }
}

// The army lays down its arms
function surrender(s, a, forced = false) {
  const c = s.countries[a.owner];
  const near = Object.values(s.armies).filter((b) => !b.sea && hostile(s, a, b)).sort((x, y) => dist(x.x, x.y, a.x, a.y) - dist(y.x, y.y, a.x, a.y))[0];
  const taker = near?.owner ?? [...enemiesOf(s, a.owner)][0];
  if (c) { loseTroops(c, a.troops); loseTanks(c, a.tanks); }
  news(s, `${nameOf(s, a.owner)}'s ${a.name} surrenders ${forced ? 'in the pocket ' : ''}near ${regionName(a.region)}: about ${troopsLabel(approx(a.troops))} troops go into captivity${taker ? ` with ${nameOf(s, taker)}` : ''}.`, 'war', [a.owner, ...(taker ? [taker] : [])]);
  briefing(s, a.owner, `${a.name} (${a.gen.name}) has surrendered near ${regionName(a.region)}. About ${troopsLabel(approx(a.troops))} of our soldiers are prisoners.`, 'bad', { region: a.region, front: true });
  if (taker) briefing(s, taker, `${nameOf(s, a.owner)}'s ${a.name} has surrendered to us near ${regionName(a.region)}: about ${troopsLabel(approx(a.troops))} prisoners.`, 'good', { region: a.region, front: true });
  record(s, a.owner, a.troops);
  delete s.armies[a.id];
  if (c?.airlifts) c.airlifts = c.airlifts.filter((x) => x.army !== a.id);
}

export function surrenderArmy(s, c, a) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  if (!a.pocket || a.pocketSea) return `${a.name} isn't surrounded. Disband it instead, if you must.`;
  surrender(s, a);
  return null;
}

// Fly supplies in to a surrounded army: aircraft taken from the air force, within range of our bases
export function setAirlift(s, c, a, aircraft) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  aircraft = Math.floor(Number(aircraft) || 0);
  c.airlifts ??= [];
  const was = c.airlifts.find((x) => x.army === a.id);
  c.airlifts = c.airlifts.filter((x) => x.army !== a.id);
  if (aircraft <= 0) return null;
  if (!a.pocket || a.pocketSea) { if (was) c.airlifts.push(was); return `${a.name} isn't surrounded: it doesn't need an airlift.`; }
  const far = rangeProblem(s, c, a.region, 'air');
  if (far) { if (was) c.airlifts.push(was); return far.replace(/bomb|strike/gi, 'reach'); }
  const committed = c.airOps.reduce((t, o) => t + o.aircraft, 0) + c.airlifts.reduce((t, o) => t + o.aircraft, 0);
  if (aircraft + committed > c.aircraft) { if (was) c.airlifts.push(was); return `We have ${Math.max(0, c.aircraft - committed)} aircraft free.`; }
  c.airlifts.push({ army: a.id, aircraft, since: was?.since ?? s.week, lost: was?.lost ?? 0, weeks: was?.weeks ?? 0 });
  a.supply = Math.max(a.supply, POCKET_SUPPLY + 0.55 * airliftCover(s, a));
  if (!was) news(s, `${c.name} begins an airlift to its forces surrounded near ${regionName(a.region)}.`, 'war', [c.id]);
  return null;
}

// The nearest cell our side holds that isn't cut off: where a breakout aims
export function breakoutPlan(s, a) {
  const supply = supplyOf(s, a.owner);
  const start = cellAt(a.x, a.y);
  const seen = new Set([start]);
  const queue = [start];
  for (let qi = 0; qi < queue.length && qi < 40000; qi++) {
    const i = queue[qi];
    for (const j of neighbours4(i)) {
      if (seen.has(j) || !isLand(j)) continue;
      seen.add(j);
      const h = holderAt(s, j);
      if (!h || (!friendlyGround(s, a.owner, h) && !atWar(s, a.owner, h))) continue;
      if (supply.has(j)) return [cellX(j), cellY(j)];
      queue.push(j);
    }
  }
  return null;
}

// Break out of the ring toward our lines: a desperate attack, a quarter harder for three weeks
export function breakOut(s, c, a) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  if (!a.pocket || a.pocketSea) return `${a.name} isn't surrounded.`;
  const goal = breakoutPlan(s, a);
  if (!goal) return 'There is no way back to our lines from here: every road runs through neutral ground.';
  const err = orderArmy(s, c, a, { kind: 'go', x: goal[0], y: goal[1], aggr: 'allout' });
  if (err) return err;
  if (a.op.kind === 'move') a.op = { ...a.op, kind: 'advance', through: true };
  a.breakout = s.week + 3;
  a.status = `Breaking out toward our lines near ${regionName(regionAt(cellAt(goal[0], goal[1])))}`;
  news(s, `${nameOf(s, c.id)}'s surrounded ${a.name} tries to break out near ${regionName(a.region)}.`, 'war', [c.id]);
  return null;
}

/* ---------- Armies that keep to the front ---------- */

export function setAssist(s, c, a, on) {
  if (!a || a.owner !== c.id) return 'That army is not yours.';
  a.assist = Boolean(on);
  a.assistAt = 0;
  if (a.assist) briefing(s, c.id, `${a.name} will support the front: it moves up to the line wherever the front has gone, stands beside any of our (or our allies') armies under attack nearby, and joins our allies' attacks next to it.`, 'info');
  return null;
}

// The nearest stretch of the front: a cell our side holds next to ground held by an enemy, within reach
export function nearestFront(s, owner, x, y, max = 70) {
  const c0 = nearestLand(x, y);
  if (c0 < 0) return null;
  const seen = new Set([c0]);
  const queue = [c0];
  for (let qi = 0; qi < queue.length; qi++) {
    const i = queue[qi];
    const h = holderAt(s, i);
    if (neighbours4(i).some((j) => isLand(j) && atWar(s, owner, holderAt(s, j)))) return [cellX(i), cellY(i)];
    if (qi > max * max * 3) break;
    for (const j of neighbours4(i)) {
      if (seen.has(j) || !isLand(j)) continue;
      const hj = holderAt(s, j);
      if (!hj || !(hj === h || friendlyGround(s, owner, hj))) continue;
      seen.add(j);
      queue.push(j);
    }
  }
  return null;
}

// A leader's army told to support the front (and an expeditionary force sent to an ally): where one of our
// side's armies close by is being attacked it goes to stand beside it; where an ally attacks close by it joins in;
// and if the front has moved away from it, it moves up to the line
function keepToFront(s, a, c) {
  // Computer-run countries at war place their armies themselves (ai.js); this is for a leader's army told to help
  if (!a.assist || a.sea || a.auto || a.path.length || a.battle || a.op.kind !== 'hold') return;
  if (a.pocket && !a.pocketSea) return;
  if (!c.human && (s.week - (a.orderedAt ?? -99)) < 2) return;
  if ((a.assistAt ?? 0) > (s.stepNo ?? 0)) return;
  a.assistAt = (s.stepNo ?? 0) + 4;
  if (!enemiesOf(s, a.owner).size) return;
  let best = null;
  for (const b of Object.values(s.battles ?? {})) {
    const d = s.armies[b.def];
    if (!d || d.id === a.id || b.att.includes(a.id)) continue;
    const far = dist(a.x, a.y, d.x, d.y);
    if (far > CONTACT * 3) continue;
    // One of our side's armies under attack: go and stand beside it
    if (onSameSide(s, a.owner, d.owner) && b.att.some((id) => s.armies[id] && hostile(s, a, s.armies[id]))) {
      if (!best || far < best.far) best = { kind: 'hold', x: d.x, y: d.y, far, why: `reinforcing ${d.owner === a.owner ? 'our' : `${nameOf(s, d.owner)}'s`} ${d.name}` };
    } else if (a.assist && hostile(s, a, d) && b.att.some((id) => s.armies[id] && onSameSide(s, a.owner, s.armies[id].owner))) {
      // An ally's attack on an enemy army: join it
      if (!best || far < best.far) best = { kind: 'attack', enemy: d.id, far, why: `joining the attack on ${nameOf(s, d.owner)}'s ${d.name}` };
    }
  }
  if (!best) {
    // Behind the line: forward to it
    const front = nearestFront(s, a.owner, a.x, a.y);
    if (front && dist(front[0], front[1], a.x, a.y) > CONTACT * 1.5) best = { kind: 'hold', x: front[0], y: front[1], why: 'moving up to the line' };
  }
  if (!best) return;
  const err = best.enemy ? orderArmy(s, c, a, { kind: 'attack', enemy: best.enemy, aggr: a.op.aggr ?? 'balanced' }) : orderArmy(s, c, a, { kind: 'hold', x: best.x, y: best.y, aggr: a.op.aggr ?? 'balanced' });
  if (err) return;
  a.status = `${a.assist || c.human ? 'Supporting the front' : 'Holding the line'}: ${best.why}`;
}

// What each leader sees of the pockets: where they are, who is in them, and their ground as runs of cells
export function pocketsView(s) {
  return Object.values(s.pocketList ?? {}).map((p) => ({ id: p.id, holder: p.holder, sea: p.sea, since: p.since, name: p.name, main: p.main, runs: p.runs }));
}

function ordinal(n) {
  const sfx = n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th';
  return `${n}${sfx}`;
}

export { isMinor };
