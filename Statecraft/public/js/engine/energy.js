// Oil and gas politics: the producers' cartel, embargoes, strategic reserves and pipelines.
//
// There is no cartel at the start. A major producer can found one; its members agree a production cut that its
// leader sets: fewer barrels, higher prices.
// Each member decides whether to keep to it or quietly pump more and pocket the difference, and cheats get
// caught. The chair can also embargo a country, as in 1973, cutting it off from the cartel's oil.
// Pipelines carry oil and gas past blockades, closed straits and embargoes: a buyer gets that share of its
// fuel whatever happens at sea, unless the seller shuts the pipe, a country it crosses closes it, a war cuts it,
// or someone blows it up.
// Bypass pipelines let an exporter reach the open sea without passing a strait (Saudi Arabia's Petroline).
//
// Any two countries can agree a new pipeline. The computer finds the route (overland, or partly under the sea
// like Nord Stream), and the other end and every country on the way must say yes before work starts. The
// proposer can offer the countries it crosses a yearly transit fee, paid while the fuel flows.
//
// Pipelines are political. A country one crosses can demand a higher fee halfway through, or quietly siphon off
// some of the fuel (as in the Russia–Ukraine gas disputes of 2006 and 2009) until the meters give it away. The
// payer pays up, refuses (and risks the stretch being closed), builds round it, or retaliates. A pipeline can be
// enlarged, with the consent of the countries it crosses. Gas crosses the sea only as LNG, from an export
// terminal to an import terminal, and countries can build more of them.

import {
  CUTS, PIPELINES, PIPELINE_PROJECTS, PIPE_SIZES, PIPE_COST, MAX_SEA_KM, ASK_WEEKS, MAX_FEE,
  FEE_DEMAND_WEEKS, SIPHON, SIPHON_FOUND, ENLARGE, BYPASS_OUTLETS, LNG_EXPORT, LNG_IMPORT, GAS_OVERLAND, LNG_BUILD,
} from './data/energy.js';
import { GEO, ORDER, MAP_SIZE } from './data/geo.js';
import { PROVINCES } from './data/regions.js';
import { CHOKEPOINTS } from './data/world.js';
import { PORTS, seaRoute, mapDistance } from './navy.js';
import { patrolBlocks, basinsOf, cargoHooks, book } from './trade.js';
import { setSanctions } from './diplomacy.js';
import { register, ask as askLeader } from './decisions.js';
import { REGION_NAMES } from './names.js';
import { clamp, chance, rand, news, alert, nation, nameOf, alive, atWar, addRel, rel, allied, sanctioning, money, isMinor, nextId } from './core.js';

const regionName = (id) => REGION_NAMES[id] ?? id;
export { CUTS };

/* ---------- Setting up ---------- */

export function initEnergy(s) {
  // The world starts with no cartel, as with alliances: producers found one if they choose
  if (!('cartel' in s)) s.cartel = null;
  if (!s.pipelines) {
    s.pipelines = PIPELINES.map((p) => ({ id: p.id, status: p.shut ? 'shut' : 'open', until: null, left: 0 }));
  }
  // Requests to build a new pipeline, waiting on the countries asked
  s.pipeRequests ??= [];
  // Transit-fee demands waiting on the payer's answer
  s.pipeDisputes ??= [];
  // LNG terminals, by country: [{ kind: 'import' | 'export', at (province), cap, left (weeks of work left) }]
  if (!s.lng) {
    s.lng = {};
    for (const [cid, at] of Object.entries(LNG_EXPORT)) if (s.countries?.[cid]) (s.lng[cid] ??= []).push({ kind: 'export', at, cap: 1, left: 0 });
    for (const [cid, [at, cap]] of Object.entries(LNG_IMPORT)) if (s.countries?.[cid]) (s.lng[cid] ??= []).push({ kind: 'import', at, cap, left: 0 });
  }
}

const DEFS = Object.fromEntries([...PIPELINES, ...PIPELINE_PROJECTS].map((p) => [p.id, p]));
// A pipeline's route and buyers: one agreed during the game carries its own, the real ones come from the data.
// Pass the state to find the ones agreed during the game too.
export const pipelineDef = (id, s) => (s ? (s.pipelines ?? []).find((p) => p.id === id)?.def : null) ?? DEFS[id];
const defOf = (p) => p.def ?? DEFS[p.id];
// How much a pipeline carries now: its size, and any enlargement of a real one
export const pipeShareOf = (p, def = defOf(p)) => (def?.share ?? 0) + (p.extra ?? 0);
// Share of the fuel that reaches the buyers when countries on the way are siphoning some off
const siphoned = (p) => Math.min(0.6, SIPHON * Object.keys(p.siphon ?? {}).length);
// A number from a string that is always the same for the same string: used for the computer's rare choices, so they
// don't draw on the random numbers the rest of the week depends on
function roll(...parts) {
  let x = 2166136261;
  for (const ch of parts.join('|')) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619); }
  return x >>> 0;
}

const isMember = (s, id) => Boolean(s.cartel?.members.includes(id));
const costFactor = (c) => 0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60);

// Oil a nation pumps from the fields it holds, before any cut
function oilOutput(s, id) {
  let total = 0;
  for (const reg of Object.values(s.regions)) if (reg.ctrl === id && reg.res.oil) total += reg.res.oil[0] * (1 - reg.dmg);
  return total;
}

// The world's oil output, and each producer's share (the threshold to join is 1.5%)
function oilShares(s) {
  const out = new Map();
  let total = 0;
  for (const id of [...Object.keys(s.countries), ...Object.keys(s.minors)]) {
    if (!alive(s, id)) continue;
    const p = oilOutput(s, id);
    if (p > 0) { out.set(id, p); total += p; }
  }
  for (const [k, v] of out) out.set(k, v / (total || 1));
  return out;
}

/* ---------- What the cartel does to the market ---------- */

// Multiplier on a producer's oil output: members keeping to the cut pump less, cheats pump a little more
export function cartelOutput(s, id) {
  const ct = s.cartel;
  if (!ct || !ct.members.includes(id)) return 1;
  if (s.countries[id]?.cartelCheat) return 1.03;
  return 1 - ct.cut / 100;
}

// How much of a country's oil imports are cut by a cartel embargo
export function embargoCut(s, id) {
  const ct = s.cartel;
  if (!ct?.embargo.includes(id)) return 0;
  return 0.7 * clamp(ct.share ?? 0.5, 0, 1);
}

/* ---------- Pipelines in the market ---------- */

// Countries other than the seller and buyers holding ground the pipeline crosses
export function transitHolders(s, def) {
  const ends = new Set([def.seller, ...(def.buyers ?? [])]);
  const out = [];
  for (const r of [...(def.via ?? []), def.to]) {
    const ctrl = s.regions[r]?.ctrl;
    if (ctrl && !ends.has(ctrl) && !out.includes(ctrl)) out.push(ctrl);
  }
  return out;
}

// Is this pipeline carrying fuel to this buyer right now?
export function pipelineFlows(s, p, buyer) {
  const def = defOf(p);
  if (!def || p.status !== 'open') return false;
  // A country it crosses has closed the flow through its land
  if (p.closed?.length) return false;
  // If the original seller was conquered, whoever holds the start operates the pipeline
  const holder = s.regions[def.from]?.ctrl;
  const seller = alive(s, def.seller) ? def.seller : (holder && alive(s, holder) ? holder : null);
  if (!seller) return false;
  // The seller must still hold the start, and no one at war with either end can sit on the route
  if (holder !== seller && !(isMinor(seller) && holder === def.from)) return false;
  // The seller must actually produce or hold the fuel
  const sellerN = nation(s, seller);
  const produces = Object.values(s.regions).some((r) => r.ctrl === seller && (r.res?.[def.res]?.[0] ?? 0) > 0);
  if (!produces && (sellerN?.stock?.[def.res] ?? 0) <= 0.001) return false;
  const ends = [seller, buyer].filter(Boolean);
  for (const r of [...(def.via ?? []), def.to]) {
    const ctrl = s.regions[r]?.ctrl;
    if (ctrl && ends.some((e) => atWar(s, ctrl, e))) return false;
  }
  if (buyer) {
    if (atWar(s, seller, buyer)) return false;
    // A cartel member keeps the embargo even on its pipelines
    if (isMember(s, seller) && s.cartel.embargo.includes(buyer)) return false;
    // The seller has cut this buyer off, in a transit dispute
    if ((p.denied?.[buyer] ?? -1) > s.week) return false;
  }
  return true;
}

// Share of a buyer's need for a fuel that arrives by pipeline, whatever happens at sea
export function pipelineShare(s, buyer, res) {
  let share = 0;
  for (const p of s.pipelines ?? []) {
    const def = defOf(p);
    if (!def || def.res !== res || !def.buyers?.includes(buyer)) continue;
    // Whatever a country on the way siphons off never arrives
    if (pipelineFlows(s, p, buyer)) share += pipeShareOf(p, def) * (1 - siphoned(p));
  }
  return Math.min(0.8, share);
}

// Share of an exporter's oil that can get round a closed strait through a bypass pipeline
export function bypassShare(s, seller, strait) {
  let share = 0;
  for (const p of s.pipelines ?? []) {
    const def = defOf(p);
    if (!def || def.bypass !== strait || def.seller !== seller) continue;
    if (pipelineFlows(s, p, null)) share += pipeShareOf(p, def) * (1 - siphoned(p));
  }
  return Math.min(0.9, share);
}

/* ---------- LNG: gas by sea ---------- */

const termsOf = (s, id) => s.lng?.[id] ?? [];
// A terminal works for the country that built it, once finished, while it still holds the province it stands in
const working = (s, id, t) => !(t.left > 0) && s.regions[t.at]?.ctrl === id;

// Share of a country's gas need its import terminals can land (above 1 is room to spare)
export function lngImportCap(s, id) {
  let cap = 0;
  for (const t of termsOf(s, id)) if (t.kind === 'import' && working(s, id, t)) cap += t.cap;
  return Math.min(LNG_BUILD.import.max, cap);
}
// Can this country ship gas abroad as LNG?
export const lngExports = (s, id) => termsOf(s, id).some((t) => t.kind === 'export' && working(s, id, t));
// Can gas go by sea from this seller to this buyer? Only from an export terminal to an import terminal.
export const gasBySea = (s, seller, buyer) => seller !== buyer && lngExports(s, seller) && lngImportCap(s, buyer) > 0;
// Share of a country's gas need that can reach it over land through the regional grids (1: it is not held back)
export const gasOverland = (id) => GAS_OVERLAND[id] ?? 1;

// How much of a country's gas shortfall can actually reach it, 0..1: what comes over land and by pipeline, and by
// sea as much as its import terminals can land. prod and dem are this week's output and need.
export function gasImportReach(s, id, prod, dem) {
  const gap = dem - prod;
  const over = gasOverland(id);
  if (!(gap > 1e-6) || over >= 1) return 1;
  const reach = over + lngImportCap(s, id) + pipelineShare(s, id, 'gas');
  return clamp((reach * dem) / gap, 0, 1);
}

// Where a new terminal goes: an import terminal at the busiest port, an export terminal near the gas fields
function terminalSite(s, id, kind) {
  const coast = ORDER.filter((r) => s.regions[r]?.ctrl === id && GEO[r].coast && PORTS[r]);
  if (!coast.length) return null;
  const score = (r) => (kind === 'export' ? (s.regions[r].res?.gas?.[0] ?? 0) * 100 : 0) + (s.regions[r].gdp ?? 0);
  return coast.sort((a, b) => score(b) - score(a))[0];
}

export function lngBuildCost(c, kind) {
  return (LNG_BUILD[kind]?.cost ?? 0) * costFactor(c);
}

// Build an LNG terminal: an import terminal lets more gas in by sea, an export terminal lets the country sell gas
// across the sea
export function buildLng(s, c, { kind } = {}) {
  initEnergy(s);
  const spec = LNG_BUILD[kind];
  if (!spec) return 'Pick an import or an export terminal.';
  const mine = (s.lng[c.id] ??= []);
  // Only an active build blocks starting another: a site lost to occupation can't lock the player out forever
  if (mine.some((t) => t.kind === kind && t.left > 0 && s.regions[t.at]?.ctrl === c.id)) return `An ${kind} terminal is already being built.`;
  const have = mine.filter((t) => t.kind === kind && working(s, c.id, t)).reduce((a, t) => a + t.cap, 0);
  if (have + spec.cap > spec.max + 1e-9) return kind === 'import' ? 'Our import terminals can already land more gas than we need.' : 'We have all the export terminals we can use.';
  if (kind === 'export') {
    const gas = ORDER.reduce((a, r) => a + (s.regions[r]?.ctrl === c.id ? s.regions[r].res?.gas?.[0] ?? 0 : 0), 0);
    if (!(gas > 0)) return 'We produce no gas to export.';
  }
  const at = terminalSite(s, c.id, kind);
  if (!at) return 'We have no coast to build it on.';
  const cost = lngBuildCost(c, kind);
  if (c.treasury < cost) return `It costs ${money(cost)}, more than we have.`;
  c.treasury -= cost;
  mine.push({ kind, at, cap: spec.cap, left: spec.weeks });
  news(s, `${c.name} begins building an LNG ${kind} terminal at ${regionName(at)}.`, 'economy', [c.id]);
  return null;
}

function lngTick(s) {
  for (const [cid, list] of Object.entries(s.lng ?? {})) {
    for (const t of list) {
      if (!(t.left > 0)) continue;
      // Work stops while someone else holds the site
      if (s.regions[t.at]?.ctrl !== cid) continue;
      if (--t.left <= 0) {
        t.left = 0;
        news(s, `${nameOf(s, cid)}'s new LNG ${t.kind} terminal at ${regionName(t.at)} opens.`, 'economy', [cid]);
        alert(s, cid, t.kind === 'import' ? `Our LNG import terminal at ${regionName(t.at)} is open: more of our gas can now come by sea.` : `Our LNG export terminal at ${regionName(t.at)} is open: we can sell gas across the sea.`, 'good');
      }
    }
  }
}

/* ---------- Finding a route for a new pipeline ---------- */

const W = MAP_SIZE.w;
const CAPITALS = Object.fromEntries(PROVINCES.filter((p) => p.capital).map((p) => [p.country, p.id]));
const COAST = ORDER.filter((id) => GEO[id].coast && PORTS[id]);
// Each new country a route enters counts as this much extra length: fewer borders, fewer people to ask
const BORDER_KM = 400;
// Under the sea a pipeline costs more to lay, so the route only goes that way when it saves real distance or a
// difficult neighbour
const SEA_WEIGHT = 1.8;
const SEA_EXTRA = 300;
// An undersea stretch may wind round the coast this much longer than the straight line, at most
const MAX_DETOUR = 1.7;

// Great-circle distance between two provinces' centres, in km
function km(a, b) {
  const A = GEO[a];
  const B = GEO[b];
  const r = Math.PI / 180;
  const x = Math.sin(((B.lat - A.lat) * r) / 2) ** 2 + Math.cos(A.lat * r) * Math.cos(B.lat * r) * Math.sin(((B.lon - A.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, x)));
}

// What the route finder needs to know of the world, from the full state (the interface builds the same from
// what each leader sees): who holds each province, whether it yields a fuel, and who is at war
export const worldOf = (s) => ({
  ctrl: (id) => s.regions[id]?.ctrl,
  has: (id, res) => (s.regions[id]?.res?.[res]?.[0] ?? 0) > 0,
  war: (a, b) => atWar(s, a, b),
});

// The shortest sensible route for a pipeline from the seller's fields to the buyer, over the provinces' borders,
// never through a country at war with either end or one in avoid. With sea allowed it may also cross the water
// between two coasts (up to MAX_SEA_KM). Returns null, or { from, to, via (provinces in between), pts (points on
// the map, each [x, y, 1 if the stretch leading to it is under the sea]), km, landKm, seaKm, undersea, transit
// (the countries in between, in order) }.
// With to (a province) it runs to that province instead, whoever holds it: a bypass to a coast beyond a strait.
export function findPipelineRoute(world, { seller, buyer, res, avoid = [], sea = true, to = null }) {
  if (to) buyer = world.ctrl(to);
  if (!seller || !buyer || (seller === buyer && !to)) return null;
  const ctrl = new Map(ORDER.map((id) => [id, world.ctrl(id)]));
  const skip = new Set(avoid.filter((x) => x !== seller && x !== buyer));
  const ok = (id) => {
    const c = ctrl.get(id);
    if (!c) return false;
    if (c === seller || c === buyer) return true;
    return !skip.has(c) && !world.war(c, seller) && !world.war(c, buyer);
  };
  const own = ORDER.filter((id) => ctrl.get(id) === seller && id !== to);
  if (!own.length || !ORDER.some((id) => ctrl.get(id) === buyer)) return null;
  // It starts at the seller's fields, if it has any
  const fields = res ? own.filter((id) => world.has(id, res)) : [];
  const starts = fields.length ? fields : own;
  const banned = new Set();
  for (let tries = 0; tries < 12; tries++) {
    const path = search(ctrl, ok, starts, buyer, seller, sea, banned, to);
    if (!path) return null;
    const out = trace(path);
    if (out.bad) { banned.add(out.bad); continue; }
    const ends = new Set([seller, buyer]);
    const transit = [];
    for (const [id] of path.slice(1, -1)) {
      const c = ctrl.get(id);
      if (!ends.has(c) && !transit.includes(c)) transit.push(c);
    }
    return {
      from: path[0][0], to: path[path.length - 1][0], via: path.slice(1, -1).map(([id]) => id),
      pts: out.pts, km: Math.round(out.landKm + out.seaKm), landKm: Math.round(out.landKm), seaKm: Math.round(out.seaKm),
      undersea: out.seaKm > 0, transit,
    };
  }
  return null;
}

// Dijkstra over the provinces (a few hundred, so a plain scan for the nearest is quick enough). Returns
// [[province, by sea?], ...] from a start to the buyer's nearest province, or null.
function search(ctrl, ok, starts, buyer, seller, sea, banned, to = null) {
  const dist = new Map();
  const prev = new Map();
  const done = new Set();
  for (const id of starts) { dist.set(id, 0); prev.set(id, null); }
  const entry = (a, b) => {
    const cb = ctrl.get(b);
    return cb !== seller && cb !== buyer && cb !== ctrl.get(a) ? BORDER_KM : 0;
  };
  const home = CAPITALS[buyer] && GEO[CAPITALS[buyer]] ? CAPITALS[buyer] : GEO[buyer] ? buyer : null;
  let goal = { id: null, cost: Infinity };
  for (;;) {
    let at = null;
    let best = Infinity;
    for (const [id, d] of dist) if (d < best && !done.has(id)) { at = id; best = d; }
    // Done once nothing left could beat the best way found into the buyer's land
    if (at == null || best >= goal.cost) break;
    done.add(at);
    // It should end near the heart of the buyer's country, not at the first island it reaches: the way on to the
    // capital counts at half its length
    if (to ? at === to : ctrl.get(at) === buyer) {
      const cost = best + (home && !to ? km(at, home) * 0.5 : 0);
      if (cost < goal.cost) goal = { id: at, cost };
    }
    const relax = (n, cost, bySea) => {
      if (done.has(n) || !ok(n)) return;
      const d = best + cost + entry(at, n);
      if (d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, [at, bySea]); }
    };
    for (const n of GEO[at].adj) relax(n, km(at, n), false);
    if (sea && GEO[at].coast && PORTS[at]) {
      for (const n of COAST) {
        if (n === at || banned.has(`${at}>${n}`)) continue;
        const d = km(at, n);
        if (d <= MAX_SEA_KM) relax(n, d * SEA_WEIGHT + SEA_EXTRA, true);
      }
    }
  }
  if (goal.id == null) return null;
  // Each step: [province, reached across the sea?]
  const path = [];
  for (let id = goal.id; id != null;) {
    const p = prev.get(id);
    path.push([id, Boolean(p?.[1])]);
    id = p ? p[0] : null;
  }
  return path.reverse();
}

// The points of a route on the map, and its length over land and under the sea. An undersea stretch follows
// the water from one coast to the other; one that can't (it would have to cross land, or wind too far round)
// comes back as bad, so the search can try again without it.
function trace(path) {
  const pts = [];
  let landKm = 0;
  let seaKm = 0;
  const add = (x, y, wet) => {
    const last = pts[pts.length - 1];
    // Keep the line continuous where it crosses the Pacific edge of the map
    if (last) { while (x - last[0] > W / 2) x -= W; while (last[0] - x > W / 2) x += W; }
    pts.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, wet ? 1 : 0]);
  };
  add(GEO[path[0][0]].x, GEO[path[0][0]].y, false);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1][0];
    const [b, bySea] = path[i];
    if (!bySea) {
      landKm += km(a, b) * 1.1; // pipelines wind round hills and towns
      add(GEO[b].x, GEO[b].y, false);
      continue;
    }
    const way = seaRoute(PORTS[a], PORTS[b]);
    if (!way) return { bad: `${a}>${b}` };
    const line = [[GEO[a].x, GEO[a].y], PORTS[a], ...way, [GEO[b].x, GEO[b].y]];
    let px = 0;
    for (let k = 1; k < line.length; k++) px += mapDistance(line[k - 1][0], line[k - 1][1], line[k][0], line[k][1]);
    const straight = Math.max(1, mapDistance(GEO[a].x, GEO[a].y, GEO[b].x, GEO[b].y));
    const detour = Math.max(1, px / straight);
    const legKm = km(a, b) * detour;
    if (detour > MAX_DETOUR || legKm > MAX_SEA_KM * 1.2) return { bad: `${a}>${b}` };
    seaKm += legKm;
    for (const q of line.slice(1)) add(q[0], q[1], true);
  }
  return { pts, landKm, seaKm };
}

// What a route would cost to build (in $ billions, before the payer's own costs), how long it takes, how much of
// the buyer's need it carries and the transit fee to suggest
export function pipelineQuote(route, size = 'medium') {
  const z = PIPE_SIZES[size] ?? PIPE_SIZES.medium;
  const cost = (PIPE_COST.base + route.landKm * PIPE_COST.land + route.seaKm * PIPE_COST.sea) * z.cost;
  const weeks = clamp(Math.round(40 + route.landKm / 25 + route.seaKm / 15), 52, 208);
  return { cost: Math.round(cost * 100) / 100, weeks, share: z.share, fee: z.fee };
}

/* ---------- Orders: the cartel ---------- */

export function cartelJoin(s, c) {
  const ct = s.cartel;
  if (!ct) return 'There is no cartel. Found one.';
  if (ct.members.includes(c.id)) return `You are already in ${ct.name}.`;
  if ((ct.expelled[c.id] ?? -1) > s.week) return `${ct.name} expelled you. It won't take you back until ${Math.floor(ct.expelled[c.id] / 52) + 2027}.`;
  const share = oilShares(s).get(c.id) ?? 0;
  if (share < 0.015) return `Only countries producing at least 1.5% of the world's oil can join (you produce ${(share * 100).toFixed(1)}%).`;
  ct.members.push(c.id);
  c.cartelCheat = false;
  news(s, `${c.name} joins ${ct.name}.`, 'economy', [c.id]);
  return null;
}

export function cartelLeave(s, c) {
  const ct = s.cartel;
  if (!ct?.members.includes(c.id)) return 'You are not a member.';
  ct.members = ct.members.filter((m) => m !== c.id);
  c.cartelCheat = false;
  news(s, `${c.name} leaves ${ct.name} to pump as much oil as it likes.`, 'economy', [c.id]);
  if (!ct.members.some((m) => s.countries[m])) dissolve(s);
  else pickChair(s);
  return null;
}

export function cartelFound(s, c, { name }) {
  if (s.cartel) return `${s.cartel.name} already exists. Join it instead.`;
  const share = oilShares(s).get(c.id) ?? 0;
  if (share < 0.03) return 'Only a major producer (3% of the world\'s oil) can found a cartel.';
  const clean = String(name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 24) || 'The Producers\' Cartel';
  s.cartel = { name: clean, members: [c.id], chair: c.id, cut: 0, embargo: [], founded: s.week, expelled: {}, share };
  news(s, `${c.name} founds a new oil cartel: ${clean}. Producers are invited to join.`, 'economy', [c.id]);
  return null;
}

function dissolve(s) {
  news(s, `${s.cartel.name} has collapsed: no major producer is left in it.`, 'economy');
  s.cartel = null;
}

// The founder leads; if the leader leaves or falls, the biggest producer still in takes over
function pickChair(s) {
  const ct = s.cartel;
  if (!ct || (ct.members.includes(ct.chair) && alive(s, ct.chair))) return;
  const shares = oilShares(s);
  const best = ct.members.filter((m) => s.countries[m] && alive(s, m)).sort((a, b) => (shares.get(b) ?? 0) - (shares.get(a) ?? 0))[0];
  if (best && best !== ct.chair) {
    const was = ct.chair;
    ct.chair = best;
    if (s.countries[best]) s.countries[best].cartelCheat = false;
    if (was) news(s, `${nameOf(s, best)} now leads ${ct.name}.`, 'economy', [best]);
  }
}

const chairOnly = (s, c) => (!s.cartel ? 'There is no cartel.' : s.cartel.chair !== c.id ? `Only ${nameOf(s, s.cartel.chair)}, which leads ${s.cartel.name}, sets that.` : null);

export function setCut(s, c, { cut }) {
  const err = chairOnly(s, c);
  if (err) return err;
  cut = Number(cut);
  if (!CUTS.includes(cut)) return 'Pick a cut.';
  const was = s.cartel.cut;
  s.cartel.cut = cut;
  if (cut !== was) news(s, cut > was ? `${s.cartel.name} cuts oil output by ${cut}%. Prices jump.` : cut ? `${s.cartel.name} eases its cut to ${cut}%.` : `${s.cartel.name} ends its production cut.`, 'economy', [c.id]);
  return null;
}

export function setEmbargo(s, c, { target, on }) {
  const err = chairOnly(s, c);
  if (err) return err;
  const t = s.countries[target];
  if (!t || target === c.id || isMember(s, target)) return 'Pick a country outside the cartel.';
  const ct = s.cartel;
  if (on && !ct.embargo.includes(target)) {
    ct.embargo.push(target);
    news(s, `${ct.name} imposes an oil embargo on ${t.name}.`, 'economy', [c.id, target]);
    alert(s, target, `${ct.name} has embargoed our oil supply. Imports will fall sharply: release reserves, ration fuel, or find other sellers.`, 'bad');
    for (const m of ct.members) if (s.countries[m]) addRel(s, m, target, -10);
  } else if (!on && ct.embargo.includes(target)) {
    ct.embargo = ct.embargo.filter((x) => x !== target);
    news(s, `${ct.name} lifts its oil embargo on ${t.name}.`, 'economy', [c.id, target]);
  }
  return null;
}

export function setCheat(s, c, { on }) {
  if (!isMember(s, c.id)) return 'You are not in the cartel.';
  if (s.cartel.chair === c.id && on) return 'The chair can\'t cheat on its own cut: change the cut instead.';
  c.cartelCheat = Boolean(on);
  return null;
}

export function expel(s, c, { target }) {
  const err = chairOnly(s, c);
  if (err) return err;
  if (!isMember(s, target) || target === c.id) return 'Pick a member to expel.';
  s.cartel.members = s.cartel.members.filter((m) => m !== target);
  s.cartel.expelled[target] = s.week + 104;
  if (s.countries[target]) s.countries[target].cartelCheat = false;
  addRel(s, c.id, target, -20);
  news(s, `${s.cartel.name} expels ${nameOf(s, target)} for breaking its quota.`, 'economy', [c.id, target]);
  return null;
}

/* ---------- Orders: reserves and pipelines ---------- */

// Selling off part of the strategic reserve over eight weeks: more supply on the market, lower prices
export function releaseReserve(s, c, { res = 'oil', share = 0.25 }) {
  if (!['oil', 'gas'].includes(res)) return 'Only oil and gas reserves can be released.';
  share = clamp(Number(share) || 0, 0.05, 0.75);
  if ((c.cooldown.release ?? -1) > s.week) return `The last release is still under way for ${c.cooldown.release - s.week} more weeks.`;
  const qty = (c.stock[res] ?? 0) * share;
  if (qty <= 0.01) return 'There is almost nothing in the reserve.';
  c.releasing ??= {};
  c.releasing[res] = (c.releasing[res] ?? 0) + qty;
  c.cooldown.release = s.week + 8;
  news(s, `${c.name} releases ${Math.round(share * 100)}% of its strategic ${res} reserve onto the market.`, 'economy', [c.id]);
  return null;
}

// The seller holding the start can shut its pipeline or open it again. A country the pipeline crosses can close
// the flow through its land (as Ukraine and Belarus have), and only it can let it through again.
export function setPipeline(s, c, { id, shut }) {
  const p = (s.pipelines ?? []).find((x) => x.id === id);
  const def = p && defOf(p);
  if (!p || !def) return 'No such pipeline.';
  if (s.regions[def.from]?.ctrl !== c.id) {
    if (!transitHolders(s, def).includes(c.id)) return `Only whoever holds ${regionName(def.from)}, or a country it crosses, can open or close it.`;
    return closeTransit(s, c, p, def, Boolean(shut));
  }
  if (p.status === 'sabotaged' || p.status === 'building') return `The pipeline is ${p.status === 'building' ? 'still being built' : 'wrecked and under repair'}.`;
  const was = p.status;
  p.status = shut ? 'shut' : 'open';
  if (shut && was !== 'shut') {
    p.shutBy = c.id;
    news(s, `${c.name} shuts the ${def.name} pipeline.`, 'economy', [c.id, ...(def.buyers ?? []).filter((b) => s.countries[b])]);
    for (const b of def.buyers ?? []) { if (s.countries[b]) { addRel(s, c.id, b, -12); alert(s, b, `${c.name} has cut off the ${def.name} pipeline. We will have to buy that ${def.res} elsewhere.`, 'bad'); } }
  } else if (!shut && was === 'shut') {
    delete p.shutBy;
    news(s, `${c.name} reopens the ${def.name} pipeline.`, 'economy', [c.id, ...(def.buyers ?? []).filter((b) => s.countries[b])]);
  }
  return null;
}

function closeTransit(s, c, p, def, shut) {
  if (p.status === 'building') return 'The pipeline is still being built.';
  p.closed ??= [];
  const ends = [def.seller, ...(def.buyers ?? [])].filter((x) => s.countries[x]);
  if (shut) {
    if (p.closed.includes(c.id)) return 'We have already closed it.';
    p.closed.push(c.id);
    news(s, `${c.name} closes the ${def.name} pipeline where it crosses its land.`, 'economy', [c.id, ...ends]);
    for (const x of ends) {
      addRel(s, c.id, x, -10);
      alert(s, x, `${c.name} has closed the ${def.name} pipeline where it crosses its land. No ${def.res} gets through until it opens it again.`, 'bad');
    }
  } else {
    if (!p.closed.includes(c.id)) return 'It is not closed on our side.';
    p.closed = p.closed.filter((x) => x !== c.id);
    news(s, `${c.name} lets ${def.res} through the ${def.name} pipeline again.`, 'economy', [c.id, ...ends]);
    for (const x of ends) addRel(s, c.id, x, 4);
  }
  return null;
}

export const SABOTAGE_COST = 3;
export function sabotagePipeline(s, c, { id }) {
  const p = (s.pipelines ?? []).find((x) => x.id === id);
  const def = p && defOf(p);
  if (!p || !def || p.status === 'building') return 'No such pipeline.';
  if (p.status === 'sabotaged') return 'It is already out of action.';
  if (def.seller === c.id || def.buyers?.includes(c.id)) return 'That is our own supply.';
  const cost = SABOTAGE_COST * costFactor(c);
  if (c.treasury < cost) return `The operation costs ${money(cost)}.`;
  c.treasury -= cost;
  const seller = s.countries[def.seller];
  const ci = seller?.counterIntel ?? 1;
  const works = chance(s, clamp(0.75 + 0.03 * ((c.tech.cyber ?? 5) - (seller?.tech.cyber ?? 5)) - 0.05 * ci, 0.3, 0.9));
  const caught = chance(s, clamp(0.25 + 0.06 * ci - (works ? 0 : -0.15), 0.1, 0.7));
  if (works) {
    p.wasShut = p.status === 'shut';
    p.status = 'sabotaged';
    p.until = s.week + 30;
    news(s, `Explosions rip through the ${def.name} pipeline. It will be out of action for months.`, 'incident', [def.seller, ...(def.buyers ?? [])]);
  } else alert(s, c.id, `The operation against the ${def.name} pipeline failed.`, 'warn');
  if (caught) {
    news(s, `Investigators blame ${c.name} for the ${works ? 'attack on' : 'plot against'} the ${def.name} pipeline.`, 'incident', [c.id, def.seller]);
    for (const x of [def.seller, ...(def.buyers ?? [])]) if (s.countries[x]) addRel(s, c.id, x, x === def.seller ? -35 : -15);
    c.rep = Math.max(0, c.rep - 6);
  } else if (works) alert(s, c.id, `The ${def.name} pipeline is wrecked, and no one can prove it was us.`, 'good');
  return null;
}

/* ---------- Orders: new pipelines, agreed by everyone on the route ---------- */

const MAX_ASKING = 3;
const cleanName = (v) => String(v ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 32);
const openRequests = (s) => (s.pipeRequests ?? []).filter((r) => !r.failed);

// Who pays for building it and for the transit fees, as shares: the proposer alone, or half each with the other end
function payShares(req) {
  if (req.pay === 'split' && req.partner) return { [req.by]: 0.5, [req.partner]: 0.5 };
  return { [req.by]: 1 };
}
// What a country would pay towards building it, in $ billions
export function pipelineBill(s, req, cid) {
  const share = payShares(req)[cid] ?? 0;
  const c = s.countries[cid];
  return share && c ? req.cost * share * costFactor(c) : 0;
}

// Ask the other end and every country on the way to agree a new pipeline. role: 'sell' (we sell to the partner)
// or 'buy' (we buy from it). size: small, medium or large. pay: 'us' or 'split'. fee: the yearly transit fee
// offered to each country it crosses. avoid: countries the route must go round. sea: may it run under the sea?
export function proposePipeline(s, c, { res, partner, role = 'buy', size = 'medium', pay = 'us', fee, avoid = [], sea = true, name } = {}) {
  initEnergy(s);
  if (!['oil', 'gas'].includes(res)) return 'Pick oil or gas.';
  if (!PIPE_SIZES[size]) return 'Pick a size.';
  const other = nation(s, partner);
  if (!other || partner === c.id || !alive(s, partner)) return 'Pick a country to build it with.';
  if (atWar(s, c.id, partner)) return `We are at war with ${other.name}.`;
  if (openRequests(s).filter((r) => r.by === c.id).length >= MAX_ASKING) return `We already have ${MAX_ASKING} pipeline requests waiting for answers.`;
  const seller = role === 'sell' ? c.id : partner;
  const buyer = role === 'sell' ? partner : c.id;
  if (openRequests(s).some((r) => r.by === c.id && r.def.seller === seller && r.def.buyers?.includes(buyer) && r.def.res === res)) return `We are already waiting on a ${res} pipeline with ${other.name}.`;
  const skip = Array.isArray(avoid) ? [...new Set(avoid.map(String))].slice(0, 40) : [];
  const route = findPipelineRoute(worldOf(s), { seller, buyer, res, avoid: skip, sea: sea !== false });
  if (!route) return `There is no way to ${other.name}: every route crosses a country at war with one of us${skip.length ? ' or one we chose to avoid' : ''}${sea === false ? '. Allowing undersea sections may help' : ''}.`;
  const quote = pipelineQuote(route, size);
  const req = {
    id: nextId(s, 'pr'), by: c.id, partner, made: s.week, until: s.week + ASK_WEEKS, project: null,
    cost: quote.cost, weeks: quote.weeks, pay: pay === 'split' && s.countries[partner] ? 'split' : 'us',
    fee: route.transit.length ? clamp(Number(fee ?? quote.fee) || 0, 0, MAX_FEE) : 0,
    transit: route.transit, avoid: skip,
    def: {
      name: cleanName(name) || `${nameOf(s, seller)}–${nameOf(s, buyer)}`, res, seller, buyers: [buyer], from: route.from, to: route.to, via: route.via,
      share: quote.share, size, km: route.km, landKm: route.landKm, seaKm: route.seaKm, undersea: route.undersea, pts: route.pts,
    },
    answers: {}, roles: {}, failed: null,
  };
  const bill = pipelineBill(s, req, c.id);
  if (c.treasury < bill) return `Our share of the cost is ${money(bill)}, more than we have.`;
  return ask(s, req, [[partner, 'partner'], ...route.transit.map((t) => [t, 'transit'])]);
}

// Propose one of the long-planned pipelines: its seller or one of its buyers asks the others, and every country
// holding ground it crosses
export function buildPipeline(s, c, { id, pay = 'us', fee } = {}) {
  initEnergy(s);
  const def = PIPELINE_PROJECTS.find((x) => x.id === id);
  if (!def) return 'No such project.';
  if ((s.pipelines ?? []).some((p) => p.id === id)) return 'It is already built or being built.';
  if (openRequests(s).some((r) => r.project === id)) return 'It has already been proposed: the answers are awaited.';
  const parties = [def.seller, ...(def.buyers ?? [])];
  if (!parties.includes(c.id)) return `Only ${parties.map((x) => nameOf(s, x)).join(', ')} can propose it.`;
  if (s.regions[def.from]?.ctrl !== def.seller) return `${nameOf(s, def.seller)} no longer holds ${regionName(def.from)}.`;
  for (const r of [...(def.via ?? []), def.to]) {
    const ctrl = s.regions[r]?.ctrl;
    const foe = ctrl && parties.find((x) => atWar(s, ctrl, x));
    if (foe) return `${nameOf(s, ctrl)}, at war with ${nameOf(s, foe)}, holds ${regionName(r)} on the route.`;
  }
  const others = parties.filter((x) => x !== c.id && alive(s, x));
  const foe = others.find((x) => atWar(s, c.id, x));
  if (foe) return `We are at war with ${nameOf(s, foe)}.`;
  const transit = transitHolders(s, def).filter((x) => x !== c.id && alive(s, x));
  const partner = c.id === def.seller ? others.find((x) => s.countries[x]) : def.seller;
  const pts = [def.from, ...(def.via ?? []), def.to].map((r) => GEO[r]).filter(Boolean).map((g) => [g.x, g.y, 0]);
  const req = {
    id: nextId(s, 'pr'), by: c.id, partner: partner ?? null, made: s.week, until: s.week + ASK_WEEKS, project: id,
    cost: def.cost, weeks: def.weeks, pay: pay === 'split' && partner && s.countries[partner] ? 'split' : 'us',
    fee: transit.length ? clamp(Number(fee ?? PIPE_SIZES.medium.fee) || 0, 0, MAX_FEE) : 0,
    transit,
    def: { ...def, pts },
    answers: {}, roles: {}, failed: null,
  };
  const bill = pipelineBill(s, req, c.id);
  if (c.treasury < bill) return `Our share of the cost is ${money(bill)}, more than we have.`;
  return ask(s, req, [...others.map((x) => [x, 'partner']), ...transit.map((t) => [t, 'transit'])]);
}

// Send the request to everyone who must agree; with no one to ask, work starts at once
function ask(s, req, asked) {
  for (const [cid, role] of asked) {
    if (cid === req.by || req.answers[cid] !== undefined) continue;
    req.answers[cid] = null;
    req.roles[cid] = role;
  }
  s.pipeRequests.push(req);
  const d = req.def;
  for (const cid of Object.keys(req.answers)) {
    if (!s.countries[cid]?.human) continue;
    const what = req.kind === 'enlarge'
      ? `to let the ${d.name} pipeline, which crosses our land, be enlarged to carry more ${d.res}`
      : req.roles[cid] === 'transit'
      ? `to let the ${d.name} pipeline (${d.res}) cross our land${d.bypass ? ' to the sea' : ''}${req.fee ? ` for ${money(req.fee)} a year` : ', with no transit fee'}`
      : d.seller === cid ? `to sell it ${d.res} through a new pipeline, the ${d.name}` : `to build the ${d.name} pipeline bringing us ${d.res}`;
    alert(s, cid, `${nameOf(s, req.by)} asks us ${what}. Answer in Market → Oil & pipelines within ${ASK_WEEKS} weeks.`, 'proposal', { pipeline: req.id });
  }
  if (!Object.keys(req.answers).length) startPipeline(s, req);
  return null;
}

// A country asked says yes or no. One no is enough to sink it.
export function answerPipeline(s, c, { id, yes }) {
  const req = openRequests(s).find((r) => r.id === id);
  if (!req || !Object.hasOwn(req.answers, c.id)) return 'No such request.';
  if (req.answers[c.id] !== null) return 'We have already answered.';
  req.answers[c.id] = yes ? 'yes' : 'no';
  const name = req.def.name;
  if (!yes) {
    if (req.roles[c.id] === 'transit') addRel(s, c.id, req.by, -2);
    failRequest(s, req, `${nameOf(s, c.id)} refused`, [c.id]);
    return null;
  }
  if (Object.values(req.answers).every((a) => a === 'yes')) startPipeline(s, req);
  else alert(s, req.by, `${nameOf(s, c.id)} agrees to the ${name} pipeline. Still waiting on ${waitingOn(s, req)}.`, 'good', { pipeline: req.id });
  return null;
}

// The proposer withdraws its request, or clears away one that failed
export function cancelPipelineRequest(s, c, { id }) {
  const req = (s.pipeRequests ?? []).find((r) => r.id === id);
  if (!req || req.by !== c.id) return 'No such request.';
  s.pipeRequests = s.pipeRequests.filter((r) => r !== req);
  if (!req.failed) for (const cid of Object.keys(req.answers)) if (s.countries[cid]?.human) alert(s, cid, `${c.name} has withdrawn its request to ${req.kind === 'enlarge' ? 'enlarge' : 'build'} the ${req.def.name} pipeline.`, 'info');
  return null;
}

const waitingOn = (s, req) => Object.keys(req.answers).filter((x) => req.answers[x] === null).map((x) => nameOf(s, x)).join(', ');

function failRequest(s, req, why, refused = []) {
  req.failed = { week: s.week, why, refused };
  const enlarge = req.kind === 'enlarge';
  const tip = refused.length && !enlarge ? ' We can propose it again on a route that goes round them (Market → Oil & pipelines).' : '';
  alert(s, req.by, `The ${req.def.name} pipeline won't be ${enlarge ? 'enlarged' : 'built'}: ${why}.${tip}`, 'bad', { pipeline: req.id });
  for (const cid of Object.keys(req.answers)) if (cid !== refused[0] && s.countries[cid]?.human) alert(s, cid, `The ${req.def.name} pipeline ${enlarge ? 'enlargement' : 'plan'} has fallen through: ${why}.`, 'info');
}

// Everyone has said yes: the payers are charged and work begins
function startPipeline(s, req) {
  if (req.kind === 'enlarge') return startEnlarge(s, req);
  const d = req.def;
  const parties = [req.by, ...Object.keys(req.answers)];
  const gone = parties.find((x) => !alive(s, x));
  if (gone) return failRequest(s, req, `${nameOf(s, gone)} no longer exists`);
  if (s.regions[d.from]?.ctrl !== d.seller) return failRequest(s, req, `${nameOf(s, d.seller)} no longer holds ${regionName(d.from)}`);
  const shares = payShares(req);
  for (const cid of Object.keys(shares)) {
    const bill = pipelineBill(s, req, cid);
    if ((s.countries[cid]?.treasury ?? 0) < bill) return failRequest(s, req, `${nameOf(s, cid)} can't pay its ${money(bill)} share`);
  }
  let total = 0;
  for (const cid of Object.keys(shares)) { const bill = pipelineBill(s, req, cid); s.countries[cid].treasury -= bill; total += bill; }
  s.pipeRequests = s.pipeRequests.filter((r) => r !== req);
  const p = { id: req.project ?? nextId(s, 'pipe'), status: 'building', until: null, left: req.weeks, by: req.by, payers: shares, fee: req.fee, transit: req.transit };
  if (!req.project) p.def = { ...d, note: `Agreed in ${2027 + Math.floor(s.week / 52)}${req.transit.length ? `, crossing ${req.transit.map((x) => nameOf(s, x)).join(', ')}` : ''}.` };
  s.pipelines.push(p);
  const ends = [...new Set([d.seller, ...(d.buyers ?? []), req.by])];
  const years = Math.round((req.weeks / 52) * 10) / 10;
  news(s, `${ends.map((x) => nameOf(s, x)).join(', ')} begin building the ${d.name} pipeline: ${d.km ? `${d.km.toLocaleString('en')} km${d.seaKm ? `, ${d.seaKm.toLocaleString('en')} of them under the sea` : ''}, ` : ''}${years} years, ${money(total)}.`, 'economy', [...ends, ...req.transit].filter((x) => s.countries[x]));
  for (const a of ends) for (const b of ends) if (a < b) addRel(s, a, b, 8);
  for (const t of req.transit) for (const e of ends) addRel(s, t, e, 3);
}

// How a computer-run country answers: relations, war and sanctions, the money in it for it, and the cartel
function aiWants(s, cid, req) {
  const d = req.def;
  const c = s.countries[cid];
  const others = [...new Set([req.by, d.seller, ...(d.buyers ?? [])])].filter((x) => x !== cid);
  if (others.some((x) => atWar(s, cid, x) || sanctioning(s, cid, x))) return false;
  // A cartel member won't pipe oil to a country its cartel embargoes
  if (cid === d.seller && isMember(s, cid) && d.buyers?.some((b) => s.cartel.embargo.includes(b))) return false;
  let score = rel(s, cid, req.by) + (allied(s, cid, req.by) ? 20 : 0);
  if (req.roles[cid] === 'transit') {
    // Fees matter more to a small economy than a large one; and it cares how it gets on with both ends
    const gdp = c?.gdp ?? nation(s, cid)?.gdp ?? 50;
    score += -5 + Math.min(35, (2000 * (req.fee ?? 0)) / Math.max(5, gdp));
    score += 0.3 * others.reduce((t, x) => t + rel(s, cid, x), 0) / Math.max(1, others.length);
    // A cartel rival: oil from outside the cartel across a member's land, or the other way round
    if (d.res === 'oil' && s.cartel && isMember(s, cid) !== isMember(s, d.seller)) score -= 15;
  } else if (cid === d.seller) {
    // A seller wants the sales, if it has the fuel to spare
    score += (c?.net?.[d.res] ?? 0) > 0 ? 25 : -15;
  } else {
    // A buyer wants a supply that no blockade can cut, all the more if it imports the fuel
    score += 20 + ((c?.net?.[d.res] ?? 0) < 0 ? 10 : 0);
  }
  const bill = pipelineBill(s, req, cid);
  if (bill) score += !c || c.treasury < bill * 1.5 ? -40 : -5;
  else if (req.roles[cid] === 'partner') score += 5;
  score += (rand(s) - 0.5) * 20;
  return score > 0;
}

/* ---------- Transit politics: fee demands and siphoning ---------- */

// The seller and buyers that are still countries
const endsOf = (s, def) => [...new Set([def.seller, ...(def.buyers ?? [])])].filter((x) => s.countries[x] && alive(s, x));
// Who answers a demand for a higher fee: whoever pays the most of the fees (the proposer, or the seller of a real
// pipeline)
function payerOf(s, p, def) {
  const shares = payersOf(p, def);
  return Object.keys(shares).filter((x) => s.countries[x] && alive(s, x)).sort((a, b) => shares[b] - shares[a])[0] ?? null;
}
const pipeById = (s, id) => (s.pipelines ?? []).find((x) => x.id === id);

// A country the pipeline crosses demands a higher yearly fee. The payer pays up, refuses (and the country may close
// its stretch), builds round it or retaliates.
export function demandFee(s, c, { id, fee } = {}) {
  initEnergy(s);
  const p = pipeById(s, id);
  const def = p && defOf(p);
  if (!p || !def) return 'No such pipeline.';
  if (!transitHolders(s, def).includes(c.id)) return 'Only a country the pipeline crosses can demand a transit fee.';
  if (p.status === 'building') return 'It is still being built.';
  const was = transitFee(p, c.id);
  fee = Math.round((Number(fee) || 0) * 100) / 100;
  if (!(fee > was)) return `Ask for more than the ${money(was)} a year we get now.`;
  if (fee > MAX_FEE) return `The most we can ask is ${money(MAX_FEE)} a year.`;
  if (s.pipeDisputes.some((d) => d.pipe === id && d.by === c.id)) return 'Our last demand is still waiting for an answer.';
  const last = p.asked?.[c.id];
  if (last != null && s.week - last < FEE_DEMAND_WEEKS) return `We demanded more only recently: wait until week ${last + FEE_DEMAND_WEEKS}.`;
  const payer = payerOf(s, p, def);
  if (!payer || payer === c.id) return 'There is no one to pay it.';
  (p.asked ??= {})[c.id] = s.week;
  const d = { id: nextId(s, 'pd'), pipe: id, by: c.id, payer, fee, was, made: s.week };
  s.pipeDisputes.push(d);
  news(s, `${c.name} demands ${money(fee)} a year to let the ${def.name} pipeline cross its land, up from ${money(was)}.`, 'economy', [c.id, ...endsOf(s, def)]);
  for (const x of endsOf(s, def)) {
    if (x !== payer && x !== c.id) alert(s, x, `${c.name} demands a higher fee for the ${def.name} pipeline. ${nameOf(s, payer)} must answer; if it refuses, ${c.name} may close it.`, 'warn', { pipeline: id });
  }
  const route = rerouteRoute(s, payer, p, def, c.id);
  askLeader(s, s.countries[payer], 'pipeFee', {
    title: `${c.name} demands a higher pipeline fee`,
    text: `${c.name} wants ${money(fee)} a year, up from ${money(was)}, to keep the ${def.name} pipeline (${def.res}) flowing across its land. Refuse, and it may close its stretch.`,
    weeks: ASK_WEEKS,
    data: { dispute: d.id },
    options: [
      { id: 'pay', label: 'Pay the new fee', note: `${money(fee - was)} a year more, while the ${def.res} flows.` },
      { id: 'refuse', label: 'Refuse', note: `Keep paying ${money(was)}. ${c.name} may close the pipeline where it crosses its land.`, tone: 'warn' },
      { id: 'reroute', label: `Build round ${c.name}`, note: route ? `Refuse, and propose a new pipeline that avoids its land (${route.km.toLocaleString('en')} km). The countries on the new route must agree.` : `Refuse, and look for a route round it (none can be found now).` },
      { id: 'retaliate', label: 'Retaliate', note: `Refuse, cut off ${c.name}'s own supply from our pipelines for a year and impose sanctions.`, tone: 'danger' },
    ],
  });
  return null;
}

// The route a new pipeline would take round a transit country (for the payer's choice), or null
function rerouteRoute(s, cid, p, def, avoid) {
  if (def.bypass) return null;
  const sells = def.seller === cid;
  const partner = sells ? (def.buyers ?? []).find((b) => alive(s, b) && b !== avoid) : def.seller;
  if (!partner || partner === cid) return null;
  return findPipelineRoute(worldOf(s), { seller: sells ? cid : partner, buyer: sells ? partner : cid, res: def.res, avoid: [avoid] });
}

// Propose a new pipeline (or a new bypass) that goes round a transit country
export function rerouteAround(s, c, p, def, avoid) {
  if (def.bypass) return proposeBypass(s, c, { strait: def.bypass, res: def.res, avoid: [avoid], size: def.size ?? 'medium' });
  const sells = def.seller === c.id;
  if (!sells && !def.buyers?.includes(c.id)) return 'only the seller or a buyer can build round it';
  const partner = sells ? (def.buyers ?? []).find((b) => alive(s, b) && b !== avoid) : def.seller;
  if (!partner) return 'there is no one at the other end';
  return proposePipeline(s, c, { res: def.res, partner, role: sells ? 'sell' : 'buy', size: def.size ?? 'medium', pay: 'us', avoid: [avoid] });
}

// Hitting back at a transit country: our pipelines stop serving it for a year, sanctions, and bad blood
function retaliate(s, c, def, target) {
  addRel(s, c.id, target, -15);
  let cut = 0;
  for (const q of s.pipelines ?? []) {
    const qd = defOf(q);
    if (qd?.seller !== c.id || !qd.buyers?.includes(target)) continue;
    (q.denied ??= {})[target] = s.week + 52;
    cut++;
  }
  news(s, `${c.name} hits back at ${nameOf(s, target)} over the ${def.name} pipeline${cut ? `, cutting off its own ${def.res} for a year` : ''}.`, 'economy', [c.id, target]);
  if (!sanctioning(s, c.id, target)) setSanctions(s, c, target, true);
  alert(s, target, `${c.name} has retaliated over the ${def.name} pipeline${cut ? ': our own supply from its pipelines is cut off for a year' : ''}.`, 'bad', { pipeline: defOfId(s, def) });
  // A computer-run country that was siphoning gives up once it is hit back
  for (const q of s.pipelines ?? []) if (q.siphon?.[target] && s.countries[target] && !s.countries[target].human && defOf(q)?.seller === c.id) setSiphon(s, s.countries[target], { id: q.id, on: false });
}
const defOfId = (s, def) => (s.pipelines ?? []).find((q) => defOf(q) === def)?.id ?? null;

function settleFee(s, c, did, pick) {
  const d = (s.pipeDisputes ?? []).find((x) => x.id === did);
  if (!d) return 'That dispute is over.';
  s.pipeDisputes = s.pipeDisputes.filter((x) => x !== d);
  const p = pipeById(s, d.pipe);
  const def = p && defOf(p);
  const t = d.by;
  // The claim lapses if the country no longer holds any of the route
  if (!p || !def || !alive(s, t) || !transitHolders(s, def).includes(t)) return null;
  if (pick === 'pay') {
    (p.feeOf ??= {})[t] = d.fee;
    news(s, `${c.name} agrees to pay ${nameOf(s, t)} ${money(d.fee)} a year for the ${def.name} pipeline.`, 'economy', [c.id, t]);
    alert(s, t, `${c.name} has agreed to our new fee for the ${def.name} pipeline: ${money(d.fee)} a year.`, 'good', { pipeline: p.id });
    addRel(s, c.id, t, -2);
    return null;
  }
  addRel(s, c.id, t, -8);
  news(s, `${c.name} refuses ${nameOf(s, t)}'s demand for a higher fee on the ${def.name} pipeline.`, 'economy', [c.id, t]);
  if (pick === 'reroute') {
    const err = rerouteAround(s, c, p, def, t);
    if (err) alert(s, c.id, `We could not propose a way round ${nameOf(s, t)}: ${err.replace(/\.$/, '')}.`, 'warn', { pipeline: p.id });
  }
  if (pick === 'retaliate') retaliate(s, c, def, t);
  // The transit country decides whether to close its stretch
  const host = s.countries[t];
  if (host && !p.closed?.includes(t)) {
    askLeader(s, host, 'pipeRefused', {
      title: `${c.name} refuses our pipeline fee`,
      text: `${c.name} will not pay ${money(d.fee)} a year for the ${def.name} pipeline${pick === 'retaliate' ? ', and has hit back at us' : ''}. We can close it where it crosses our land until it pays, or back down.`,
      weeks: ASK_WEEKS,
      data: { pipe: p.id, payer: c.id, fee: d.fee },
      options: [
        { id: 'back', label: 'Back down', note: `Keep it open at ${money(d.was)} a year.` },
        { id: 'close', label: 'Close it on our land', note: `No ${def.res} gets through until we open it again. ${nameOf(s, def.seller)} and its buyers will be angry.`, tone: 'warn' },
      ],
    });
  }
  return null;
}

// Siphoning: a transit country quietly keeps some of the fuel for itself. The buyers get less; the meters give it
// away after some weeks.
export function setSiphon(s, c, { id, on } = {}) {
  initEnergy(s);
  if (!c) return 'No such country.';
  const p = pipeById(s, id);
  const def = p && defOf(p);
  if (!p || !def) return 'No such pipeline.';
  if (on) {
    if (!transitHolders(s, def).includes(c.id)) return 'Only a country the pipeline crosses can siphon from it.';
    if (!def.buyers?.length) return 'It carries the fuel to the sea, not to buyers: there is nothing to take unseen.';
    if (p.status !== 'open') return 'Nothing is flowing through it.';
    if (p.siphon?.[c.id]) return 'We are already taking our cut.';
    // Remember recent siphoning so turning it off and back on doesn't reset detection
    const past = p.siphonHist?.[c.id];
    const prior = past && s.week - past.last <= 26 ? past.weeks : 0;
    (p.siphon ??= {})[c.id] = { since: s.week, weeks: prior, found: null, taken: 0 };
    return null;
  }
  const was = p.siphon?.[c.id];
  if (!was) return 'We are not siphoning from it.';
  if ((was.weeks ?? 0) > 0) (p.siphonHist ??= {})[c.id] = { weeks: was.weeks, last: s.week };
  delete p.siphon[c.id];
  if (!Object.keys(p.siphon).length) delete p.siphon;
  if (was.found != null) {
    news(s, `${c.name} stops siphoning ${def.res} from the ${def.name} pipeline.`, 'economy', [c.id, ...endsOf(s, def)]);
    for (const x of endsOf(s, def)) addRel(s, c.id, x, 4);
  }
  return null;
}

// How many weeks the meters take to give a siphon away: always the same for the same pipeline, country and start
const siphonDelay = (p, t, since) => SIPHON_FOUND[0] + (roll(p.id, t, since) % (SIPHON_FOUND[1] - SIPHON_FOUND[0] + 1));

function siphonTick(s, p, def) {
  if (!p.siphon) return;
  const holders = transitHolders(s, def);
  for (const [t, sp] of Object.entries(p.siphon)) {
    if (!p.siphon?.[t]) continue;
    if (!alive(s, t) || !holders.includes(t)) { delete p.siphon[t]; continue; }
    const host = s.countries[t];
    if (pipelineFlows(s, p, null) && host) {
      // Take from the buyers that are receiving fuel, rather than creating fuel from thin air
      let taken = 0;
      for (const b of def.buyers ?? []) {
        if (!pipelineFlows(s, p, b)) continue;
        const buyer = nation(s, b);
        if (!buyer) continue;
        const want = SIPHON * pipeShareOf(p, def) * (buyer.demand?.[def.res] ?? 0);
        const actual = Math.min(want, Math.max(0, buyer.stock?.[def.res] ?? 0));
        if (actual > 0) {
          buyer.stock[def.res] -= actual;
          taken += actual;
        }
      }
      host.stock[def.res] = (host.stock[def.res] ?? 0) + taken;
      sp.taken += taken;
    }
    sp.weeks = Math.max(sp.weeks ?? 0, s.week - sp.since) + 1;
    if (sp.found != null) continue;
    const weeks = sp.weeks;
    const ends = endsOf(s, def).filter((x) => x !== t);
    // First the buyers notice that less arrives than was sent
    if (weeks === 3) for (const x of ends) alert(s, x, `Less ${def.res} is arriving through the ${def.name} pipeline than is being sent. Someone on the route may be taking it.`, 'warn', { pipeline: p.id });
    if (weeks >= siphonDelay(p, t, sp.since)) siphonFound(s, p, def, t, sp);
  }
  if (p.siphon && !Object.keys(p.siphon).length) delete p.siphon;
}

function siphonFound(s, p, def, t, sp) {
  sp.found = s.week;
  const weeks = sp.weeks ?? (s.week - sp.since);
  news(s, `Meters show ${nameOf(s, t)} has been siphoning ${def.res} from the ${def.name} pipeline for ${weeks} weeks.`, 'incident', [t, ...endsOf(s, def)]);
  alert(s, t, `We have been caught siphoning ${def.res} from the ${def.name} pipeline. Stop it (Market → Oil & pipelines), or face the seller and its buyers.`, 'bad', { pipeline: p.id });
  for (const x of endsOf(s, def)) {
    if (x === t) continue;
    addRel(s, x, t, -15);
    askLeader(s, s.countries[x], 'pipeSiphon', {
      title: `${nameOf(s, t)} is siphoning our ${def.res}`,
      text: `For ${weeks} weeks ${nameOf(s, t)} has been taking ${Math.round(SIPHON * 100)}% of the ${def.res} in the ${def.name} pipeline as it crosses its land.`,
      weeks: ASK_WEEKS,
      data: { pipe: p.id, by: t },
      options: [
        { id: 'protest', label: 'Protest', note: `Demand that ${nameOf(s, t)} stops. It may, or it may not.` },
        { id: 'reroute', label: `Build round ${nameOf(s, t)}`, note: 'Propose a new pipeline that avoids its land. The countries on the new route must agree.' },
        { id: 'retaliate', label: 'Retaliate', note: `Cut off its own supply from our pipelines for a year and impose sanctions.`, tone: 'danger' },
        { id: 'ignore', label: 'Let it go', note: 'Keep the peace and lose the fuel.' },
      ],
    });
  }
}

// Would a computer-run country caught siphoning give it up? Yes if it faces someone much bigger, or still wants
// to keep on reasonable terms with them.
function aiStopsSiphon(s, c, def) {
  return endsOf(s, def).some((x) => x !== c.id && ((nation(s, x)?.gdp ?? 0) > 2 * (c.gdp ?? 0) || rel(s, c.id, x) > -40));
}

/* ---------- Enlarging a pipeline ---------- */

// What enlarging a pipeline gives: a new one steps up a size; beyond large, or for the real ones, it adds a tenth
// of the buyers' need (of the exports, for a bypass) up to a cap. Null when it is as large as it can be.
export function enlargeQuote(p, def = defOf(p)) {
  const cap = def.bypass ? ENLARGE.bypassCap : ENLARGE.cap;
  const now = pipeShareOf(p, def);
  const sizes = Object.keys(PIPE_SIZES);
  const i = sizes.indexOf(def.size);
  const base = def.km != null ? PIPE_COST.base + (def.landKm ?? def.km) * PIPE_COST.land + (def.seaKm ?? 0) * PIPE_COST.sea : null;
  if (p.def && !p.extra && i >= 0 && i < sizes.length - 1 && base != null) {
    const [z0, z1] = [PIPE_SIZES[sizes[i]], PIPE_SIZES[sizes[i + 1]]];
    const share = Math.min(cap, Math.round((now * z1.share) / z0.share * 100) / 100);
    return { size: sizes[i + 1], share, cost: Math.round(base * (z1.cost - z0.cost) * 100) / 100, weeks: clamp(Math.round(pipelineQuote(def, sizes[i + 1]).weeks * 0.4), 26, 104) };
  }
  if (now + ENLARGE.step > cap + 1e-9) return null;
  return { size: def.size ?? null, share: Math.round((now + ENLARGE.step) * 100) / 100, cost: base != null ? Math.round(base * 0.4 * 100) / 100 : ENLARGE.cost, weeks: ENLARGE.weeks };
}

// The seller or a buyer asks the countries the pipeline crosses to let it be enlarged; it pays, and the fuel keeps
// flowing while the work goes on
export function enlargePipeline(s, c, { id } = {}) {
  initEnergy(s);
  const p = pipeById(s, id);
  const def = p && defOf(p);
  if (!p || !def) return 'No such pipeline.';
  if (def.seller !== c.id && !def.buyers?.includes(c.id)) return 'Only the seller or a buyer can enlarge it.';
  if (p.status === 'building') return 'It is still being built.';
  if (p.status === 'sabotaged') return 'It is wrecked and under repair.';
  if (p.enlarging) return `It is already being enlarged (${p.enlarging.left} weeks left).`;
  if (openRequests(s).some((r) => r.kind === 'enlarge' && r.pipe === id)) return 'An enlargement has already been proposed: the answers are awaited.';
  if (s.regions[def.from]?.ctrl !== def.seller && !(isMinor(def.seller) && s.regions[def.from]?.ctrl === def.from)) return `${nameOf(s, def.seller)} no longer holds ${regionName(def.from)}.`;
  const q = enlargeQuote(p, def);
  if (!q) return 'It is as large as it can be.';
  const bill = q.cost * costFactor(c);
  if (c.treasury < bill) return `Enlarging it costs ${money(bill)}, more than we have.`;
  const transit = transitHolders(s, def).filter((x) => x !== c.id && alive(s, x));
  const req = {
    id: nextId(s, 'pr'), kind: 'enlarge', pipe: id, by: c.id, partner: null, made: s.week, until: s.week + ASK_WEEKS, project: null,
    cost: q.cost, weeks: q.weeks, pay: 'us', fee: Math.max(0, ...transit.map((t) => transitFee(p, t))), transit, to: q,
    def: { ...def, share: q.share, size: q.size },
    answers: {}, roles: {}, failed: null,
  };
  return ask(s, req, transit.map((t) => [t, 'transit']));
}

function startEnlarge(s, req) {
  const p = pipeById(s, req.pipe);
  const c = s.countries[req.by];
  if (!p || !c || !alive(s, req.by)) return failRequest(s, req, 'the pipeline or its owner is gone');
  const bill = req.cost * costFactor(c);
  if (c.treasury < bill) return failRequest(s, req, `${c.name} can't pay the ${money(bill)}`);
  c.treasury -= bill;
  s.pipeRequests = s.pipeRequests.filter((r) => r !== req);
  p.enlarging = { left: req.weeks, share: req.to.share, size: req.to.size, by: req.by };
  const def = defOf(p);
  news(s, `${c.name} begins enlarging the ${def.name} pipeline: ${Math.round(req.to.share * 100)}% of ${def.bypass ? 'exports' : 'the buyers\' need'} in ${Math.round((req.weeks / 52) * 10) / 10} years, ${money(bill)}.`, 'economy', [req.by, ...endsOf(s, def)]);
}

function enlargeTick(s, p, def) {
  const e = p.enlarging;
  if (!e || p.status === 'sabotaged' || --e.left > 0) return;
  delete p.enlarging;
  if (p.def && e.size && e.size !== p.def.size) { p.def.size = e.size; p.def.share = e.share - (p.extra ?? 0); }
  else p.extra = Math.round((e.share - def.share) * 100) / 100;
  news(s, `The enlarged ${def.name} pipeline is finished: it now carries ${Math.round(pipeShareOf(p) * 100)}% of ${def.bypass ? 'exports' : 'the buyers\' need'}.`, 'economy', endsOf(s, def));
}

/* ---------- Bypassing a strait ---------- */

// Is a strait our exports pass through in hostile hands? Returns who threatens it, or null: it is closed to us,
// patrolled against us, policed by an enemy, or its shores are held by a bitter rival.
export function straitThreat(s, key, id) {
  const st = s.chokepoints?.[key];
  if (!st) return null;
  if (st.closedBy && st.closedBy !== id && !allied(s, st.closedBy, id)) return st.closedBy;
  const patrol = patrolBlocks(s, key, id);
  if (patrol) return patrol;
  if (st.policy && st.policy.by !== id && (atWar(s, st.policy.by, id) || rel(s, st.policy.by, id) < -40)) return st.policy.by;
  for (const r of CHOKEPOINTS[key].regions) {
    const h = s.regions[r]?.ctrl;
    if (h && h !== id && !allied(s, h, id) && (atWar(s, h, id) || rel(s, h, id) < -50)) return h;
  }
  return null;
}

// Propose a bypass pipeline from our fields to a coast beyond a strait (Saudi Arabia's Petroline to the Red Sea,
// Iraq's Basra–Aqaba plan): every country on the way, and the one holding that coast, must agree
export function proposeBypass(s, c, { strait, res = 'oil', size = 'medium', avoid = [], fee } = {}) {
  initEnergy(s);
  const cp = CHOKEPOINTS[strait];
  if (!cp || !BYPASS_OUTLETS[strait]) return 'Pick a strait to go round.';
  if (!['oil', 'gas'].includes(res)) return 'Pick oil or gas.';
  if (!PIPE_SIZES[size]) return 'Pick a size.';
  if (openRequests(s).filter((r) => r.by === c.id).length >= MAX_ASKING) return `We already have ${MAX_ASKING} pipeline requests waiting for answers.`;
  if (openRequests(s).some((r) => r.by === c.id && r.def.bypass === strait)) return `We are already waiting on answers for a way round the ${cp.name}.`;
  const skip = Array.isArray(avoid) ? [...new Set(avoid.map(String))].filter((x) => x !== c.id).slice(0, 40) : [];
  // Never through the country holding the strait against us
  const threat = straitThreat(s, strait, c.id);
  if (threat && threat !== c.id && !skip.includes(threat)) skip.push(threat);
  const world = worldOf(s);
  let best = null;
  for (const to of BYPASS_OUTLETS[strait]) {
    const holder = s.regions[to]?.ctrl;
    if (!holder || skip.includes(holder)) continue;
    if (holder !== c.id && (atWar(s, holder, c.id) || sanctioning(s, holder, c.id) || sanctioning(s, c.id, holder))) continue;
    const route = findPipelineRoute(world, { seller: c.id, res, avoid: skip, sea: true, to });
    if (route && route.km <= 4000 && (!best || route.km < best.route.km)) best = { holder, route };
  }
  if (!best) return `There is no way round the ${cp.name} from our fields${skip.length ? ' that avoids the countries we chose to go round' : ''}.`;
  const { route, holder } = best;
  const quote = pipelineQuote(route, size);
  const transit = [...route.transit, ...(holder !== c.id && !route.transit.includes(holder) ? [holder] : [])];
  const req = {
    id: nextId(s, 'pr'), by: c.id, partner: null, made: s.week, until: s.week + ASK_WEEKS, project: null,
    cost: quote.cost, weeks: quote.weeks, pay: 'us',
    fee: transit.length ? clamp(Number(fee ?? quote.fee) || 0, 0, MAX_FEE) : 0,
    transit, avoid: skip,
    def: {
      name: cleanName(`${cp.name.replace(/^(Strait of|The) /, '')} bypass`), res, seller: c.id, buyers: [], bypass: strait, from: route.from, to: route.to, via: route.via,
      share: Math.min(ENLARGE.bypassCap, Math.round(quote.share * 1.5 * 100) / 100), size, km: route.km, landKm: route.landKm, seaKm: route.seaKm, undersea: route.undersea, pts: route.pts,
    },
    answers: {}, roles: {}, failed: null,
  };
  const bill = pipelineBill(s, req, c.id);
  if (c.treasury < bill) return `The bypass costs ${money(bill)}, more than we have.`;
  return ask(s, req, transit.map((t) => [t, 'transit']));
}

/* ---------- The decisions these put to leaders ---------- */

register('pipeFee', {
  apply: (s, c, d, pick) => settleFee(s, c, d.data.dispute, pick),
  ai: (s, c, d) => {
    const x = (s.pipeDisputes ?? []).find((y) => y.id === d.data.dispute);
    const p = x && pipeById(s, x.pipe);
    if (!p) return 'pay';
    const def = defOf(p);
    const t = nation(s, x.by);
    const extra = x.fee - x.was;
    const r = rel(s, c.id, x.by);
    // A small rise from a country we get on with is not worth a fight
    if (r > -30 && extra <= Math.max(0.5, (c.gdp ?? 0) * 0.0004) && c.treasury > extra) return 'pay';
    // A much bigger power we have fallen out with hits back
    if (r < -20 && (c.gdp ?? 0) > 4 * (t?.gdp ?? 0)) return 'retaliate';
    if (r < -20 && c.treasury > 20 && rerouteRoute(s, c.id, p, def, x.by)) return 'reroute';
    return extra <= Math.max(1, (c.gdp ?? 0) * 0.001) && c.treasury > extra ? 'pay' : 'refuse';
  },
});

register('pipeRefused', {
  apply: (s, c, d, pick) => {
    const p = pipeById(s, d.data.pipe);
    const def = p && defOf(p);
    if (!p || !def || !transitHolders(s, def).includes(c.id)) return null;
    if (pick === 'close') return p.closed?.includes(c.id) ? null : closeTransit(s, c, p, def, true);
    news(s, `${c.name} backs down in its fee dispute over the ${def.name} pipeline.`, 'economy', [c.id, d.data.payer]);
    return null;
  },
  // A computer-run country closes it if it has fallen out with the payer, is broke, or its allies are at odds with
  // the seller
  ai: (s, c, d) => {
    const p = pipeById(s, d.data.pipe);
    const def = p && defOf(p);
    if (!def) return 'back';
    return rel(s, c.id, d.data.payer) < -15 || c.treasury < 0 || alliesAtOdds(s, c.id, def.seller) ? 'close' : 'back';
  },
});

register('pipeSiphon', {
  apply: (s, c, d, pick) => {
    const p = pipeById(s, d.data.pipe);
    const def = p && defOf(p);
    const t = d.data.by;
    if (!p || !def || !alive(s, t)) return null;
    if (pick === 'protest') {
      addRel(s, c.id, t, -5);
      news(s, `${c.name} protests to ${nameOf(s, t)} over the ${def.res} missing from the ${def.name} pipeline.`, 'diplomacy', [c.id, t]);
      const host = s.countries[t];
      if (host?.human) alert(s, t, `${c.name} demands that we stop siphoning from the ${def.name} pipeline.`, 'warn', { pipeline: p.id });
      else if (host && p.siphon?.[t] && aiStopsSiphon(s, host, def)) setSiphon(s, host, { id: p.id, on: false });
    } else if (pick === 'reroute') {
      const err = rerouteAround(s, c, p, def, t);
      if (err) alert(s, c.id, `We could not propose a way round ${nameOf(s, t)}: ${err.replace(/\.$/, '')}.`, 'warn', { pipeline: p.id });
    } else if (pick === 'retaliate') retaliate(s, c, def, t);
    return null;
  },
  ai: (s, c, d) => {
    const t = nation(s, d.data.by);
    return (c.gdp ?? 0) > 3 * (t?.gdp ?? 0) && rel(s, c.id, d.data.by) < -20 ? 'retaliate' : 'protest';
  },
});

// Are any of our allies at war, or at daggers drawn, with this country?
function alliesAtOdds(s, id, other) {
  return Object.keys(s.countries).some((x) => x !== id && x !== other && allied(s, id, x) && (atWar(s, x, other) || rel(s, x, other) < -50));
}

/* ---------- Once a week ---------- */

export function energyTick(s) {
  initEnergy(s);
  const ct = s.cartel;
  if (ct) {
    ct.members = ct.members.filter((m) => alive(s, m));
    ct.embargo = ct.embargo.filter((t) => alive(s, t) && !isMember(s, t));
    if (!ct.members.some((m) => s.countries[m])) dissolve(s);
    else {
      if (!ct.members.includes(ct.chair) || !alive(s, ct.chair)) pickChair(s);
      const shares = oilShares(s);
      ct.share = ct.members.reduce((t, m) => t + (shares.get(m) ?? 0), 0);
      // Cheats get found out
      for (const m of ct.members) {
        const c = s.countries[m];
        if (!c?.cartelCheat || !chance(s, 0.03)) continue;
        c.cartelCaught = (c.cartelCaught ?? 0) + 1;
        news(s, `Tanker data shows ${c.name} pumping far above its ${ct.name} quota.`, 'economy', [m, ct.chair]);
        addRel(s, ct.chair, m, -15);
        alert(s, ct.chair, `${c.name} has been caught breaking ${ct.name}'s quota. As leader you can expel it (Market → Oil & pipelines).`, 'warn');
        alert(s, m, `We have been caught pumping above our ${ct.name} quota. ${nameOf(s, ct.chair)} is angry.`, 'warn');
      }
    }
  }
  for (const p of s.pipelines) {
    const def = defOf(p);
    if (!def) continue;
    if (p.status === 'sabotaged' && p.until <= s.week) {
      p.status = p.wasShut ? 'shut' : 'open';
      delete p.wasShut;
      p.until = null;
      news(s, p.status === 'open' ? `The ${def.name} pipeline is repaired and flowing again.` : `The ${def.name} pipeline is repaired, though it remains shut.`, 'economy', [def.seller]);
    }
    if (p.status === 'building' && --p.left <= 0) {
      p.status = 'open';
      news(s, `The ${def.name} pipeline opens.`, 'economy', [def.seller, ...(def.buyers ?? [])]);
    }
    // A closure by an occupier or a transit country lapses once it no longer holds the start/route
    if (p.status === 'shut' && p.shutBy && s.regions[def.from]?.ctrl !== p.shutBy) {
      delete p.shutBy;
      p.status = 'open';
    }
    if (p.closed?.length) {
      const holders = transitHolders(s, def);
      p.closed = p.closed.filter((x) => alive(s, x) && holders.includes(x));
    }
    if (p.denied) for (const [b, until] of Object.entries(p.denied)) if (until <= s.week) delete p.denied[b];
    payFees(s, p, def);
    siphonTick(s, p, def);
    enlargeTick(s, p, def);
  }
  // A fee demand whose maker no longer holds any of the route lapses
  s.pipeDisputes = s.pipeDisputes.filter((d) => {
    const p = pipeById(s, d.pipe);
    const def = p && defOf(p);
    return def && alive(s, d.by) && alive(s, d.payer) && transitHolders(s, def).includes(d.by);
  });
  lngTick(s);
  pipeRequestsTick(s);
}

// The yearly fee a country on the route is paid: what it agreed when the pipeline was built, or what it has since
// won by demanding more
export const transitFee = (p, cid) => p.feeOf?.[cid] ?? (p.transit?.includes(cid) ? p.fee ?? 0 : 0);
// Who pays the transit fees, as shares: those who paid to build it, or the seller of a real one
const payersOf = (p, def = defOf(p)) => p.payers ?? { [p.by ?? def.seller]: 1 };

// While fuel flows, the payers hand each country it crosses (that agreed and still holds part of the route) its
// transit fee, a fifty-second of the yearly sum each week
function payFees(s, p, def) {
  if ((!p.fee && !p.feeOf) || !pipelineFlows(s, p, null)) return;
  const holders = transitHolders(s, def);
  const payers = Object.entries(payersOf(p, def)).filter(([cid]) => s.countries[cid] && alive(s, cid));
  for (const t of holders) {
    const host = s.countries[t];
    const fee = transitFee(p, t);
    if (!host || !alive(s, t) || !(fee > 0)) continue;
    for (const [cid, share] of payers) {
      if (cid === t) continue;
      const due = (fee / 52) * share;
      s.countries[cid].treasury -= due;
      host.treasury += due;
      p.paid = (p.paid ?? 0) + due;
      // In both leaders' trade summaries
      book(s, cid, 'pipeOut', due);
      book(s, t, 'pipeIn', due);
    }
  }
}

// Requests waiting on answers: computer-run countries answer after a week's thought; the rest have until the
// deadline. A war between those involved, or one of them falling, ends it. Failed ones are kept for a couple
// of months so the proposer can see who refused.
function pipeRequestsTick(s) {
  for (const req of [...s.pipeRequests]) {
    if (req.failed) {
      if (s.week - req.failed.week > 8) s.pipeRequests = s.pipeRequests.filter((r) => r !== req);
      continue;
    }
    const parties = [req.by, ...Object.keys(req.answers)];
    const gone = parties.find((x) => !alive(s, x));
    if (gone) { failRequest(s, req, `${nameOf(s, gone)} no longer exists`); continue; }
    const ends = [...new Set([req.by, req.def.seller, ...(req.def.buyers ?? [])])];
    const foes = parties.flatMap((a) => ends.filter((b) => atWar(s, a, b)).map((b) => [a, b]))[0];
    if (foes) { failRequest(s, req, `${nameOf(s, foes[0])} and ${nameOf(s, foes[1])} are at war`); continue; }
    if (s.week > req.made) {
      for (const cid of Object.keys(req.answers)) {
        if (req.answers[cid] !== null || s.countries[cid]?.human) continue;
        answerPipeline(s, nation(s, cid), { id: req.id, yes: aiWants(s, cid, req) });
        if (req.failed || !s.pipeRequests.includes(req)) break;
      }
    }
    if (!req.failed && s.pipeRequests.includes(req) && s.week >= req.until) failRequest(s, req, `no answer in time from ${waitingOn(s, req)}`);
  }
}

/* ---------- Computer-run countries ---------- */

export function aiEnergy(s, c) {
  const ct = s.cartel;
  const price = s.market.price.oil;
  if (ct?.chair === c.id) {
    // Defend a price band
    const i = CUTS.indexOf(ct.cut);
    if (price < 0.9 && i < CUTS.length - 1) setCut(s, c, { cut: CUTS[i + 1] });
    else if (price > 1.35 && i > 0) setCut(s, c, { cut: CUTS[i - 1] });
    // Embargo anyone waging war on a member, as in 1973; lift it when the war ends
    const hostile = new Set(s.wars.filter((w) => ct.members.includes(w.b) && s.countries[w.a]).map((w) => w.a));
    for (const t of hostile) if (!ct.embargo.includes(t) && !isMember(s, t)) setEmbargo(s, c, { target: t, on: true });
    for (const t of [...ct.embargo]) if (!hostile.has(t)) setEmbargo(s, c, { target: t, on: false });
    // Repeat cheats are thrown out
    for (const m of [...ct.members]) if ((s.countries[m]?.cartelCaught ?? 0) >= 2 && s.countries[m]?.cartelCheat) expel(s, c, { target: m });
  } else if (ct && isMember(s, c.id)) {
    const broke = c.treasury < 0 || c.debt / Math.max(1, c.gdp) > 1;
    const sour = (s.rel[c.id < ct.chair ? `${c.id}|${ct.chair}` : `${ct.chair}|${c.id}`] ?? 0) < -20;
    if (!c.cartelCheat && (broke || sour) && ct.cut >= 10 && chance(s, 0.25) && !c.cartelCaught) setCheat(s, c, { on: true });
    else if (c.cartelCheat && (c.cartelCaught ?? 0) >= 1) setCheat(s, c, { on: false });
  } else if (ct && price < 0.85 && chance(s, 0.03)) cartelJoin(s, c);
  // No cartel and prices sagging: a big producer calls the others together
  else if (!ct && price < 0.85 && (oilShares(s).get(c.id) ?? 0) >= 0.05 && chance(s, 0.05)) cartelFound(s, c, { name: "The Oil Producers' Cartel" });
  // In a world price shock, importers with full tanks put some of their reserve on the market to bring prices
  // down (as the IEA does). An embargoed country keeps its reserve: it is already drawn on to cover the gap.
  const weeksLeft = (c.stock.oil ?? 0) / Math.max(0.001, c.demand?.oil ?? 0);
  const embargoed = Boolean(ct?.embargo.includes(c.id));
  if (price > 1.8 && !embargoed && (c.net?.oil ?? 0) < 0 && !(c.cooldown.release > s.week) && weeksLeft > 6) releaseReserve(s, c, { res: 'oil', share: 0.25 });
  // Ration fuel when it runs short or an embargo is draining the reserve (unpopular, so only while it lasts)
  const short = Math.max(c.short?.oil ?? 0, c.short?.gas ?? 0);
  if (!c.ration && (short > 0.12 || (embargoed && weeksLeft < 5))) c.ration = true;
  else if (c.ration && short < 0.02 && weeksLeft > 4) c.ration = false;
  aiTransit(s, c);
  aiPipelines(s, c);
  aiStrategy(s, c);
}

// A country a pipeline crosses may close it to punish a seller it has fallen out with badly, and opens it again
// once tempers cool
function aiTransit(s, c) {
  for (const p of s.pipelines ?? []) {
    const def = defOf(p);
    if (!def || p.status === 'building' || !transitHolders(s, def).includes(c.id)) continue;
    const r = rel(s, c.id, def.seller);
    const closed = p.closed?.includes(c.id);
    if (!closed && r < -50 && chance(s, 0.15)) setPipeline(s, c, { id: p.id, shut: true });
    else if (closed && r > -30) setPipeline(s, c, { id: p.id, shut: false });
    if (p.status !== 'open' || p.closed?.includes(c.id)) continue;
    // Squeezing the pipeline: when relations with the seller have soured, the treasury is empty, or the seller is at
    // odds with our allies, a higher fee is demanded now and then; in real trouble, some fuel quietly goes missing
    const quarter = Math.floor(s.week / 4);
    const broke = c.treasury < 0;
    if ((r < -40 || broke || alliesAtOdds(s, c.id, def.seller)) && roll(quarter, c.id, p.id, 'fee') % 5 === 0) {
      const was = transitFee(p, c.id);
      demandFee(s, c, { id: p.id, fee: Math.min(MAX_FEE, Math.round(Math.max(was * 1.6, was + 0.3) * 10) / 10) });
    }
    const sp = p.siphon?.[c.id];
    if (!sp && def.buyers?.length && ((broke && (c.short?.[def.res] ?? 0) > 0.05) || r < -60) && roll(quarter, c.id, p.id, 'siphon') % 7 === 0) setSiphon(s, c, { id: p.id, on: true });
    else if (sp?.found != null && aiStopsSiphon(s, c, def)) setSiphon(s, c, { id: p.id, on: false });
  }
}

// Now and then a big importer on good terms with an exporter proposes a pipeline from it
// (the dice are only rolled once there is a friend to ask, so a world without one plays out exactly as before)
function aiPipelines(s, c) {
  if (c.minor || openRequests(s).some((r) => r.by === c.id)) return;
  const res = ['gas', 'oil'].find((r) => (c.net?.[r] ?? 0) < 0 && pipelineShare(s, c.id, r) < 0.4);
  if (!res) return;
  const sellers = Object.values(s.countries)
    .filter((x) => x.id !== c.id && alive(s, x.id) && (x.net?.[res] ?? 0) > 0 && rel(s, c.id, x.id) >= 15 && !atWar(s, c.id, x.id) && !sanctioning(s, c.id, x.id) && !sanctioning(s, x.id, c.id))
    .sort((a, b) => rel(s, c.id, b.id) - rel(s, c.id, a.id))
    .slice(0, 3);
  if (!sellers.length || !chance(s, 0.012)) return;
  for (const x of sellers) {
    if ((s.pipelines ?? []).some((p) => { const d = defOf(p); return d?.seller === x.id && d.res === res && d.buyers?.includes(c.id); })) continue;
    const route = findPipelineRoute(worldOf(s), { seller: x.id, buyer: c.id, res });
    if (!route || route.km > 5000) continue;
    const quote = pipelineQuote(route, 'medium');
    if (c.treasury < quote.cost * costFactor(c) * 2) continue;
    if (!proposePipeline(s, c, { res, partner: x.id, role: 'buy', size: 'medium', pay: 'us' })) return;
  }
}

// Ask the friendliest exporter of a fuel (other than those to avoid) for a pipeline; true if a request went out
function proposeFromFriend(s, c, res, avoid = []) {
  const sellers = Object.values(s.countries)
    .filter((x) => x.id !== c.id && !avoid.includes(x.id) && alive(s, x.id) && (x.net?.[res] ?? 0) > 0 && rel(s, c.id, x.id) >= 0 && !atWar(s, c.id, x.id) && !sanctioning(s, c.id, x.id) && !sanctioning(s, x.id, c.id))
    .sort((a, b) => rel(s, c.id, b.id) - rel(s, c.id, a.id) || (b.net?.[res] ?? 0) - (a.net?.[res] ?? 0))
    .slice(0, 3);
  for (const x of sellers) {
    if ((s.pipelines ?? []).some((p) => { const d = defOf(p); return d?.seller === x.id && d.res === res && d.buyers?.includes(c.id); })) continue;
    const route = findPipelineRoute(worldOf(s), { seller: x.id, buyer: c.id, res, avoid });
    if (!route || route.km > 5000) continue;
    if (c.treasury < pipelineQuote(route, 'medium').cost * costFactor(c) * 2) continue;
    if (!proposePipeline(s, c, { res, partner: x.id, role: 'buy', size: 'medium', pay: 'us', avoid })) return true;
  }
  return false;
}

// Does this province's coast reach the open sea (not the Caspian)?
const oceanCoast = (s, id) => GEO[id]?.coast && PORTS[id] && basinsOf(s, id).length > 0;

// The computer's pipeline strategy, rare and sensible, decided without dice (so a quiet world plays out the same):
// an exporter whose oil or gas must pass a strait in hostile hands builds round it; gas exporters build LNG export
// terminals, and importers whose gas can't all reach them build import terminals; an importer leaning on one
// supplier it has fallen out with, or on one strait a rival holds, finds another way in.
function aiStrategy(s, c) {
  const quarter = Math.floor(s.week / 4);
  const asking = () => openRequests(s).some((r) => r.by === c.id);
  // Round a strait
  for (const [key, cp] of Object.entries(CHOKEPOINTS)) {
    const cut = cp.exportCut;
    if (!cut?.nations.includes(c.id) || !BYPASS_OUTLETS[key] || asking()) continue;
    const res = cut.res.find((r) => (r === 'oil' || r === 'gas') && (c.net?.[r] ?? 0) > 0);
    if (!res || bypassShare(s, c.id, key) >= 0.3 || !straitThreat(s, key, c.id)) continue;
    if (roll(quarter, c.id, key, 'bypass') % 2) continue;
    // A long-planned bypass first (Basra–Aqaba), then the shortest new one
    const plan = PIPELINE_PROJECTS.find((d) => d.bypass === key && d.seller === c.id && !(s.pipelines ?? []).some((p) => p.id === d.id));
    if (plan && c.treasury > plan.cost * costFactor(c) * 1.5 && !buildPipeline(s, c, { id: plan.id })) return;
    if (!proposeBypass(s, c, { strait: key, res, size: 'medium' })) return;
  }
  const prod = c.prod?.gas ?? 0;
  const need = c.demand?.gas ?? 0;
  // LNG export: a big gas exporter with an ocean coast and no terminal
  if ((c.net?.gas ?? 0) > Math.max(20, prod * 0.2) && roll(quarter, c.id, 'lngx') % 13 === 0 && !lngExports(s, c.id) && !(s.lng?.[c.id] ?? []).some((t) => t.kind === 'export')
    && c.treasury > lngBuildCost(c, 'export') * 3 && ORDER.some((r) => s.regions[r]?.ctrl === c.id && oceanCoast(s, r))) {
    if (!buildLng(s, c, { kind: 'export' })) return;
  }
  // LNG import: gas that can't all reach us
  const building = (s.lng?.[c.id] ?? []).some((t) => t.kind === 'import' && t.left > 0);
  if (need > prod && !building && gasImportReach(s, c.id, prod, need) < 0.98 && c.treasury > lngBuildCost(c, 'import') * 2 && roll(quarter, c.id, 'lngm') % 3 === 0 && !buildLng(s, c, { kind: 'import' })) return;
  if (asking()) return;
  // Leaning on one supplier we have fallen out with
  for (const res of ['gas', 'oil']) {
    if ((c.net?.[res] ?? 0) >= 0) continue;
    const by = new Map();
    for (const p of s.pipelines ?? []) {
      const d = defOf(p);
      if (d?.res === res && d.buyers?.includes(c.id) && p.status !== 'building') by.set(d.seller, (by.get(d.seller) ?? 0) + pipeShareOf(p, d));
    }
    const [main, share] = [...by].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!main || share < 0.25 || rel(s, c.id, main) > -20 || roll(quarter, c.id, res, 'diversify') % 4) continue;
    if (res === 'gas' && gasOverland(c.id) < 1 && lngImportCap(s, c.id) < 1 && !building && c.treasury > lngBuildCost(c, 'import') * 2 && !buildLng(s, c, { kind: 'import' })) return;
    if (proposeFromFriend(s, c, res, [main])) return;
  }
  // Leaning on one strait a rival holds: a pipeline from a supplier that doesn't need it
  for (const [key, cp] of Object.entries(CHOKEPOINTS)) {
    if (!cp.importCut?.nations.includes(c.id) || !straitThreat(s, key, c.id) || roll(quarter, c.id, key, 'around') % 3) continue;
    const res = ['oil', 'gas'].find((r) => (c.net?.[r] ?? 0) < 0 && pipelineShare(s, c.id, r) < 0.4);
    if (res && proposeFromFriend(s, c, res)) return;
  }
}

/* ---------- What each leader sees ---------- */

export function energyView(s, cid) {
  const ct = s.cartel;
  const mine = (r) => r.by === cid || Object.hasOwn(r.answers, cid);
  const me = s.countries[cid];
  // A siphon is seen by the country doing it; the seller and buyers only suspect one until the meters find it
  const siphonView = (p, def) => {
    const out = [];
    for (const [t, sp] of Object.entries(p.siphon ?? {})) {
      const end = def.seller === cid || def.buyers?.includes(cid);
      if (t === cid) out.push({ by: t, since: sp.since, found: sp.found, taken: Math.round(sp.taken * 100) / 100 });
      else if (end && sp.found != null) out.push({ by: t, since: sp.since, found: sp.found });
      else if (end && s.week - sp.since >= 3) out.push({ by: null, suspected: true });
    }
    return out;
  };
  return {
    cartel: ct ? { name: ct.name, members: ct.members, chair: ct.chair, cut: ct.cut, embargo: ct.embargo, share: Math.round((ct.share ?? 0) * 1000) / 10, expelledUntil: ct.expelled?.[cid] ?? null } : null,
    pipelines: (s.pipelines ?? []).map((p) => {
      const def = defOf(p);
      return {
        id: p.id, status: p.status, until: p.until, left: p.left, by: p.by ?? null, flowing: p.status === 'open' && pipelineFlows(s, p, null),
        closed: p.closed ?? [], fee: p.fee ?? 0, transit: p.transit ?? null, payers: p.payers ?? null, def: p.def ?? null,
        share: def ? Math.round(pipeShareOf(p, def) * 100) / 100 : 0, extra: p.extra ?? 0, enlarging: p.enlarging ?? null,
        feeOf: p.feeOf ?? null, myFee: transitFee(p, cid), asked: p.asked?.[cid] ?? null, denied: p.denied ?? null,
        siphon: def ? siphonView(p, def) : [], enlarge: def ? enlargeQuote(p, def) : null,
      };
    }),
    // Requests to build a pipeline are seen only by the countries involved
    pipeRequests: (s.pipeRequests ?? []).filter(mine).map((r) => ({
      id: r.id, kind: r.kind ?? 'build', pipe: r.pipe ?? null, to: r.to ?? null, by: r.by, partner: r.partner, made: r.made, until: r.until, project: r.project, cost: r.cost, weeks: r.weeks, pay: r.pay,
      fee: r.fee, transit: r.transit, avoid: r.avoid ?? [], def: r.def, answers: r.answers, roles: r.roles, failed: r.failed,
    })),
    // Fee demands, seen by the country making one and by the pipeline's seller and buyers
    pipeDisputes: (s.pipeDisputes ?? []).filter((d) => {
      const def = pipelineDef(d.pipe, s);
      return d.by === cid || d.payer === cid || def?.seller === cid || def?.buyers?.includes(cid);
    }).map((d) => ({ ...d })),
    // Everyone's LNG terminals are public
    lng: Object.fromEntries(Object.entries(s.lng ?? {}).map(([k, list]) => [k, list.map((t) => ({ kind: t.kind, at: t.at, cap: t.cap, left: t.left ?? 0, works: working(s, k, t) }))])),
    // How our gas can reach us: overland, by pipeline and by sea
    gasReach: me ? {
      overland: gasOverland(cid), sea: Math.round(lngImportCap(s, cid) * 100) / 100, pipe: Math.round(pipelineShare(s, cid, 'gas') * 100) / 100,
      exports: lngExports(s, cid), costs: { import: lngBuildCost(me, 'import'), export: lngBuildCost(me, 'export') },
    } : null,
  };
}

// The exchange and deal convoys ask through trade.js (importing this module there would load it too early)
cargoHooks.gasBySea = (...a) => gasBySea(...a);
