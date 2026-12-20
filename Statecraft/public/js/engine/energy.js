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

import { CUTS, PIPELINES, PIPELINE_PROJECTS, PIPE_SIZES, PIPE_COST, MAX_SEA_KM, ASK_WEEKS, MAX_FEE } from './data/energy.js';
import { GEO, ORDER, MAP_SIZE } from './data/geo.js';
import { PROVINCES } from './data/regions.js';
import { PORTS, seaRoute, mapDistance } from './navy.js';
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
}

const DEFS = Object.fromEntries([...PIPELINES, ...PIPELINE_PROJECTS].map((p) => [p.id, p]));
// A pipeline's route and buyers: one agreed during the game carries its own, the real ones come from the data.
// Pass the state to find the ones agreed during the game too.
export const pipelineDef = (id, s) => (s ? (s.pipelines ?? []).find((p) => p.id === id)?.def : null) ?? DEFS[id];
const defOf = (p) => p.def ?? DEFS[p.id];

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
  if (!def || p.status !== 'open' || !alive(s, def.seller)) return false;
  // A country it crosses has closed the flow through its land
  if (p.closed?.length) return false;
  // The seller must still hold the start, and no one at war with either end can sit on the route
  if (s.regions[def.from]?.ctrl !== def.seller && !(isMinor(def.seller) && s.regions[def.from]?.ctrl === def.from)) return false;
  const ends = [def.seller, buyer].filter(Boolean);
  for (const r of [...(def.via ?? []), def.to]) {
    const ctrl = s.regions[r]?.ctrl;
    if (ctrl && ends.some((e) => atWar(s, ctrl, e))) return false;
  }
  if (buyer) {
    if (atWar(s, def.seller, buyer)) return false;
    // A cartel member keeps the embargo even on its pipelines
    if (isMember(s, def.seller) && s.cartel.embargo.includes(buyer)) return false;
  }
  return true;
}

// Share of a buyer's need for a fuel that arrives by pipeline, whatever happens at sea
export function pipelineShare(s, buyer, res) {
  let share = 0;
  for (const p of s.pipelines ?? []) {
    const def = defOf(p);
    if (!def || def.res !== res || !def.buyers?.includes(buyer)) continue;
    if (pipelineFlows(s, p, buyer)) share += def.share;
  }
  return Math.min(0.8, share);
}

// Share of an exporter's oil that can get round a closed strait through a bypass pipeline
export function bypassShare(s, seller, strait) {
  let share = 0;
  for (const p of s.pipelines ?? []) {
    const def = defOf(p);
    if (!def || def.bypass !== strait || def.seller !== seller) continue;
    if (pipelineFlows(s, p, null)) share += def.share;
  }
  return Math.min(0.9, share);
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
export function findPipelineRoute(world, { seller, buyer, res, avoid = [], sea = true }) {
  if (!seller || !buyer || seller === buyer) return null;
  const ctrl = new Map(ORDER.map((id) => [id, world.ctrl(id)]));
  const skip = new Set(avoid.filter((x) => x !== seller && x !== buyer));
  const ok = (id) => {
    const c = ctrl.get(id);
    if (!c) return false;
    if (c === seller || c === buyer) return true;
    return !skip.has(c) && !world.war(c, seller) && !world.war(c, buyer);
  };
  const own = ORDER.filter((id) => ctrl.get(id) === seller);
  if (!own.length || !ORDER.some((id) => ctrl.get(id) === buyer)) return null;
  // It starts at the seller's fields, if it has any
  const fields = res ? own.filter((id) => world.has(id, res)) : [];
  const starts = fields.length ? fields : own;
  const banned = new Set();
  for (let tries = 0; tries < 12; tries++) {
    const path = search(ctrl, ok, starts, buyer, seller, sea, banned);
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
function search(ctrl, ok, starts, buyer, seller, sea, banned) {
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
    if (ctrl.get(at) === buyer) {
      const cost = best + (home ? km(at, home) * 0.5 : 0);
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
  p.status = shut ? 'shut' : 'open';
  news(s, shut ? `${c.name} shuts the ${def.name} pipeline.` : `${c.name} reopens the ${def.name} pipeline.`, 'economy', [c.id, ...(def.buyers ?? []).filter((b) => s.countries[b])]);
  if (shut) for (const b of def.buyers ?? []) { if (s.countries[b]) { addRel(s, c.id, b, -12); alert(s, b, `${c.name} has cut off the ${def.name} pipeline. We will have to buy that ${def.res} elsewhere.`, 'bad'); } }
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
    const what = req.roles[cid] === 'transit'
      ? `to let the ${d.name} pipeline (${d.res}) cross our land${req.fee ? ` for ${money(req.fee)} a year` : ', with no transit fee'}`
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
  if (!req.failed) for (const cid of Object.keys(req.answers)) if (s.countries[cid]?.human) alert(s, cid, `${c.name} has withdrawn its request to build the ${req.def.name} pipeline.`, 'info');
  return null;
}

const waitingOn = (s, req) => Object.keys(req.answers).filter((x) => req.answers[x] === null).map((x) => nameOf(s, x)).join(', ');

function failRequest(s, req, why, refused = []) {
  req.failed = { week: s.week, why, refused };
  const tip = refused.length ? ' We can propose it again on a route that goes round them (Market → Oil & pipelines).' : '';
  alert(s, req.by, `The ${req.def.name} pipeline won't be built: ${why}.${tip}`, 'bad', { pipeline: req.id });
  for (const cid of Object.keys(req.answers)) if (cid !== refused[0] && s.countries[cid]?.human) alert(s, cid, `The ${req.def.name} pipeline plan has fallen through: ${why}.`, 'info');
}

// Everyone has said yes: the payers are charged and work begins
function startPipeline(s, req) {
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
      p.status = 'open';
      p.until = null;
      news(s, `The ${def.name} pipeline is repaired and flowing again.`, 'economy', [def.seller]);
    }
    if (p.status === 'building' && --p.left <= 0) {
      p.status = 'open';
      news(s, `The ${def.name} pipeline opens.`, 'economy', [def.seller, ...(def.buyers ?? [])]);
    }
    // A closure lapses once the country that closed it no longer holds any of the route
    if (p.closed?.length) {
      const holders = transitHolders(s, def);
      p.closed = p.closed.filter((x) => alive(s, x) && holders.includes(x));
    }
    payFees(s, p, def);
  }
  pipeRequestsTick(s);
}

// While fuel flows, the payers hand each country it crosses (that agreed and still holds part of the route) its
// transit fee, a fifty-second of the yearly sum each week
function payFees(s, p, def) {
  if (!p.fee || !p.transit?.length || !pipelineFlows(s, p, null)) return;
  const holders = transitHolders(s, def);
  const payers = Object.entries(p.payers ?? { [p.by]: 1 }).filter(([cid]) => s.countries[cid] && alive(s, cid));
  for (const t of p.transit) {
    const host = s.countries[t];
    if (!host || !alive(s, t) || !holders.includes(t)) continue;
    for (const [cid, share] of payers) {
      if (cid === t) continue;
      const due = (p.fee / 52) * share;
      s.countries[cid].treasury -= due;
      host.treasury += due;
      p.paid = (p.paid ?? 0) + due;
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

/* ---------- What each leader sees ---------- */

export function energyView(s, cid) {
  const ct = s.cartel;
  const mine = (r) => r.by === cid || Object.hasOwn(r.answers, cid);
  return {
    cartel: ct ? { name: ct.name, members: ct.members, chair: ct.chair, cut: ct.cut, embargo: ct.embargo, share: Math.round((ct.share ?? 0) * 1000) / 10, expelledUntil: ct.expelled?.[cid] ?? null } : null,
    pipelines: (s.pipelines ?? []).map((p) => ({
      id: p.id, status: p.status, until: p.until, left: p.left, by: p.by ?? null, flowing: p.status === 'open' && pipelineFlows(s, p, null),
      closed: p.closed ?? [], fee: p.fee ?? 0, transit: p.transit ?? null, payers: p.payers ?? null, def: p.def ?? null,
    })),
    // Requests to build a pipeline are seen only by the countries involved
    pipeRequests: (s.pipeRequests ?? []).filter(mine).map((r) => ({
      id: r.id, by: r.by, partner: r.partner, made: r.made, until: r.until, project: r.project, cost: r.cost, weeks: r.weeks, pay: r.pay,
      fee: r.fee, transit: r.transit, avoid: r.avoid ?? [], def: r.def, answers: r.answers, roles: r.roles, failed: r.failed,
    })),
  };
}
