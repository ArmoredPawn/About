// The market and the shipping lanes. Countries buy and sell resources from each other on an exchange, an order book
// per resource, openly or anonymously; every trade is a cargo that travels by sea (through the world's straits) or
// overland, and can be stopped on the way: by a blockade, a hostile navy patrolling a strait, the country holding a
// strait's shores, a closed border, or a leader who orders it seized. Sanctions close the front door, but
// intermediaries will still sell, at a price and a risk.

import { GEO } from './data/geo.js';
import { RESOURCES, RESOURCE_INFO, GOODS, NAVAL, isArms, cargoOf } from './data/regions.js';
import { CHOKEPOINTS } from './data/world.js';

// Who hears of a secret trade or a sinking (cargo.js fills these in: importing it here would load the navy before
// this module, which the navy needs)
export const cargoHooks = { secretTradeFound: null, sinkWitnesses: null, gasBySea: null, canSeeCargo: null };
// Can gas go by sea between these two (LNG terminals at both ends)? energy.js answers; without it, yes
export const lngOk = (s, from, to) => cargoHooks.gasBySea?.(s, from, to) ?? true;
import { STOCK_WEEKS } from './setup.js';
import { periodOf, volumeText } from './deals.js';
import { held, takeGoods, putGoods, exportRoom, armsRefusal } from './arms.js';
import { edgeOf } from './designs.js';
import {
  clamp, chance, rand, news, alert, nameOf, nation, alive, atWar, allied, rel, addRel, nextId, money, sanctioning, pick, enemiesOf, warCaseOf,
} from './core.js';

/* ---------- Seas ---------- */

// Which seas each country ships from. Minor nations are placed by where they lie on the map.
const BASINS = {
  usa: ['atl', 'pac'], can: ['atl', 'pac'], mex: ['atl', 'pac'], bra: ['atl'], arg: ['atl'], col: ['atl', 'pac'], chl: ['pac'], per: ['pac'],
  gbr: ['atl'], irl: ['atl'], fra: ['atl', 'med'], esp: ['atl', 'med'], prt: ['atl'], nld: ['atl'], bel: ['atl'], deu: ['atl'],
  dnk: ['atl'], nor: ['atl'], swe: ['atl'], fin: ['atl'], pol: ['atl'], ita: ['med'], tur: ['med', 'black'], rou: ['black'],
  rus: ['atl', 'black', 'pac'], isr: ['med', 'red'], egy: ['med', 'red'], sau: ['gulf', 'red'], are: ['gulf', 'ind'], irq: ['gulf'],
  irn: ['gulf', 'ind'], pak: ['ind'], ind: ['ind'], bgd: ['ind'], tha: ['eas', 'ind'], mys: ['ind', 'eas'], sgp: ['ind', 'eas'],
  idn: ['ind', 'eas'], vnm: ['eas'], phl: ['eas'], chn: ['eas'], twn: ['eas'], kor: ['eas'], jpn: ['eas'], aus: ['ind', 'pac'],
  zaf: ['atl', 'ind'], che: [], aut: [], cze: [], kaz: [],
};
// Sea lanes between them: [from, to, length, strait on the way]
export const LANES = [
  ['gulf', 'ind', 1, 'hormuz'],
  ['ind', 'eas', 2.5, 'malacca'],
  ['ind', 'eas', 4, null], // the long way, through the Lombok Strait
  ['ind', 'red', 1, 'bab'],
  ['red', 'med', 1, 'suez'],
  ['med', 'atl', 1.5, 'gibraltar'],
  ['black', 'med', 0.7, 'bosporus'],
  ['atl', 'pac', 3.5, 'panama'],
  ['atl', 'pac', 7, null], // round Cape Horn
  ['atl', 'ind', 6, null], // round the Cape of Good Hope
  ['eas', 'pac', 3, null],
  ['ind', 'pac', 4, null],
];
export const SEA_NAMES = { atl: 'Atlantic', pac: 'Pacific', med: 'Mediterranean', black: 'Black Sea', red: 'Red Sea', gulf: 'Persian Gulf', ind: 'Indian Ocean', eas: 'East Asian seas' };

const basinCache = new Map();
export function basinsOf(s, id) {
  if (BASINS[id]) return BASINS[id];
  // A nation born of a breakaway province trades from that province's coast
  const home = s?.minors?.[id]?.home;
  if (home) return basinsOf(s, home);
  if (basinCache.has(id)) return basinCache.get(id);
  const g = GEO[id];
  let out = [];
  if (g?.coast) {
    const { lat, lon } = g;
    if (lat > 36 && lat < 48 && lon > 46 && lon < 62) out = []; // the Caspian goes nowhere
    else if (lon > 46 && lon < 57 && lat > 23 && lat < 31) out = ['gulf'];
    else if (lon > 32 && lon < 45 && lat > 11 && lat < 30) out = ['red'];
    else if (lat > 40 && lat < 48 && lon > 27 && lon < 42) out = ['black'];
    else if (lat > 30 && lat < 46 && lon > -6 && lon < 37) out = ['med'];
    else if (lon < -30) out = americasCoast(lat, lon);
    else if (lon < 20) out = ['atl'];
    else if (lat >= 46 && lon < 70) out = ['atl']; // the Baltic, the White Sea and the Barents Sea
    else if (lon < 100 && lat < 30) out = ['ind'];
    else if (lon >= 100 && lon < 130 && lat < -8) out = ['ind']; // Western Australia
    else if (lon >= 100 && lon < 150 && lat > -8) out = ['eas'];
    else out = ['pac'];
  }
  if (id === 'm-panama') out = ['atl', 'pac'];
  if (id === 'm-oman' || id === 'm-yemen') out = ['ind', id === 'm-oman' ? 'gulf' : 'red'];
  if (id === 'm-ukraine' || id === 'm-georgia') out = ['black'];
  basinCache.set(id, out);
  return out;
}

// Which ocean an American coast faces: the Pacific along the west coast (Alaska to Chile), the Atlantic along
// the east coast, the Gulf of Mexico and the Caribbean
function americasCoast(lat, lon) {
  if (lat >= 32) return lon < -114 ? ['pac'] : ['atl'];
  if (lat >= 14) return lon < -100 ? ['pac'] : ['atl'];
  if (lat >= 0) return lon < -79 || (lon < -77 && lat < 9) ? ['pac'] : ['atl'];
  return lon < -70 ? ['pac'] : ['atl'];
}

// Can a ship pass this strait? Not if it is closed to the cargo's owners, or a hostile navy blocks it.
function straitOpen(s, key, a, b) {
  const st = s.chokepoints[key];
  if (st.closedBy && ![a, b].includes(st.closedBy) && !allied(s, st.closedBy, a) && !allied(s, st.closedBy, b)) return false;
  return true;
}

// The cheapest sea route between two countries: { length, straits } or null
export function seaRoute(s, a, b) {
  const from = basinsOf(s, a);
  const to = new Set(basinsOf(s, b));
  if (!from.length || !to.size) return null;
  const dist = new Map(from.map((x) => [x, { length: 0, straits: [] }]));
  const open = [...from];
  while (open.length) {
    open.sort((x, y) => dist.get(x).length - dist.get(y).length);
    const cur = open.shift();
    const d = dist.get(cur);
    for (const [p, q, len, cp] of LANES) {
      const next = p === cur ? q : q === cur ? p : null;
      if (!next) continue;
      if (cp && !straitOpen(s, cp, a, b)) continue;
      const nd = d.length + len;
      if (nd < (dist.get(next)?.length ?? Infinity)) {
        dist.set(next, { length: nd, straits: cp ? [...d.straits, cp] : d.straits });
        open.push(next);
      }
    }
  }
  let best = null;
  for (const x of to) if (dist.has(x) && (!best || dist.get(x).length < best.length)) best = dist.get(x);
  return best;
}

// An overland route through countries not at war with either side: { hops, transit } or null
export function landRoute(s, a, b, maxHops = 10) {
  const start = Object.values(s.regions).filter((r) => r.ctrl === a).map((r) => r.id);
  const goal = (id) => s.regions[id]?.ctrl === b;
  const prev = new Map(start.map((id) => [id, null]));
  let frontier = start;
  for (let hop = 0; hop <= maxHops && frontier.length; hop++) {
    const next = [];
    for (const id of frontier) {
      for (const n of GEO[id].adj) {
        if (prev.has(n)) continue;
        const holder = s.regions[n]?.ctrl;
        if (!holder) continue;
        prev.set(n, id);
        if (goal(n)) {
          const transit = new Set();
          for (let x = prev.get(n); x && s.regions[x].ctrl !== a; x = prev.get(x)) transit.add(s.regions[x].ctrl);
          return { hops: hop + 1, transit: [...transit] };
        }
        if (atWar(s, holder, a) || atWar(s, holder, b)) continue;
        next.push(n);
      }
    }
    frontier = next;
  }
  return null;
}

/* ---------- Buying and selling ---------- */

// What minor nations pump or mine (computed once a week)
const prodCache = { week: -1, seed: null, map: new Map() };
function minorProd(s, id, r) {
  if (prodCache.week !== s.week || prodCache.seed !== s) {
    prodCache.week = s.week; prodCache.seed = s; prodCache.map = new Map();
    for (const reg of Object.values(s.regions)) {
      if (!s.minors[reg.ctrl]) continue;
      for (const [k, [cur]] of Object.entries(reg.res)) prodCache.map.set(`${reg.ctrl}|${k}`, (prodCache.map.get(`${reg.ctrl}|${k}`) ?? 0) + cur * (1 - reg.dmg));
    }
  }
  return prodCache.map.get(`${id}|${r}`) ?? 0;
}

const unitValue = (s, r) => (RESOURCE_INFO[r].value / 52) * (s.market.price[r] ?? 1); // weapons have a fixed list price
// Computer-run countries' relations with a trading partner: below SHUN_BELOW they deal only through middlemen
// (MIDDLEMEN dearer, and private), below SHUN_BELOW_REFUSE not at all
export const SHUN_BELOW = -45;
export const SHUN_BELOW_REFUSE = -80;
export const MIDDLEMEN = 0.2;
// Around sanctions, through shell companies and front firms: this much dearer, and the cargo can be exposed
export const INTERMEDIARIES = 0.35;
const EPS = 1e-6;
const human = (s, id) => Boolean(s.countries[id]?.human);

// What a computer-run nation can spare: exporters sell what they produce beyond their needs (four weeks of it at a
// time); others only let go of unusually large stockpiles. What it has promised under its agreements is kept back
// for the convoys, and a resource promised to one buyer alone isn't offered at all.
export function spareOf(s, id, r) {
  const c = s.countries[id];
  const n = nation(s, id);
  const owed = promisedBy(s, id, r);
  if (owed.exclusive) return 0;
  // Weapons: a small part of its forces a year, and none while it needs them itself
  if (isArms(r)) return c && !readying(s, c) ? Math.max(0, exportRoom(s, c, r) - owed.room) : 0;
  const prod = c ? (c.prod[r] ?? 0) : minorProd(s, id, r);
  const dem = (c ? (c.demand[r] ?? 0) : prod * 0.25) + owed.rate;
  return Math.max(0, prod - dem) * 4 + Math.max(0, (n.stock[r] ?? 0) - owed.room - Math.max(dem, 0.001) * 14);
}

// A seller's standing agreements for a resource: { rate (a week), room (one delivery each), exclusive }
const promisedCache = { week: -1, seed: null, map: new Map() };
function promisedBy(s, id, r) {
  if (promisedCache.week !== s.week || promisedCache.seed !== s) {
    promisedCache.week = s.week; promisedCache.seed = s; promisedCache.map = new Map();
    for (const t of s.treaties ?? []) {
      if (t.kind !== 'deal' || t.done) continue;
      const k = `${t.a}>${t.res}`;
      const p = promisedCache.map.get(k) ?? { rate: 0, room: 0, exclusive: false, exclusiveTo: null };
      const weeks = periodOf(t.every);
      if (weeks) p.rate += t.qty / weeks;
      p.room += t.qty ?? 0;
      if (t.exclusive) { p.exclusive = true; p.exclusiveTo = t.b; }
      promisedCache.map.set(k, p);
    }
  }
  return promisedCache.map.get(`${id}>${r}`) ?? { rate: 0, room: 0, exclusive: false, exclusiveTo: null };
}

// Whether a seller and a buyer can trade, and on what terms. If not: { ok: false, why }. If so: { ok, markup (what
// a computer-run seller adds for a buyer it dislikes), sur (what middlemen or intermediaries add on top), covert
// (around sanctions), shunned (through middlemen: a computer-run government won't be seen dealing with the other) }
export function pairTerms(s, sellerId, buyerId, r) {
  if (sellerId === buyerId) return { ok: false, why: 'Your own order.' };
  for (const id of [sellerId, buyerId]) {
    if (!alive(s, id)) return { ok: false, why: 'No longer trading.' };
    if (nation(s, id).capitulated) return { ok: false, why: 'Under occupation.' };
  }
  if (atWar(s, sellerId, buyerId)) return { ok: false, why: 'At war with you.' };
  if (r === 'oil' && !human(s, sellerId) && s.cartel?.members?.includes(sellerId) && s.cartel.embargo?.includes(buyerId)) return { ok: false, why: 'Keeps the cartel\'s oil embargo.' };
  const unarmed = armsRefusal(s, sellerId, buyerId, r);
  if (unarmed) return { ok: false, why: unarmed };
  let markup = 0;
  let shunned = false;
  for (const [id, other] of [[sellerId, buyerId], [buyerId, sellerId]]) {
    if (!s.countries[id] || human(s, id)) continue;
    const r0 = rel(s, id, other);
    if (r0 < SHUN_BELOW_REFUSE) return { ok: false, why: 'Refuses to trade with you.' };
    if (r0 < SHUN_BELOW) shunned = true;
    if (id === sellerId) markup = Math.max(0, -r0) / 120;
  }
  const covert = sanctioning(s, sellerId, buyerId) || sanctioning(s, buyerId, sellerId);
  return { ok: true, markup, covert, shunned: shunned && !covert, sur: covert ? 1 + INTERMEDIARIES : shunned ? 1 + MIDDLEMEN : 1 };
}
// What an ask costs a buyer per unit, on these terms
const askPrice = (a, t) => a.price * (1 + t.markup) * t.sur;

// What a seller will let a buyer have from its public asks on the exchange, and on what terms: { qty, price (per
// unit, to this buyer), covert, shunned, why }. `asks`: the seller's public asks of it, if already known.
export function sellerTerms(s, buyerId, sellerId, r, asks = null) {
  if (!nation(s, sellerId) || sellerId === buyerId || !alive(s, sellerId)) return { qty: 0, why: 'Not a seller.' };
  const t = pairTerms(s, sellerId, buyerId, r);
  if (!t.ok) return { qty: 0, why: t.why };
  asks = (asks ?? (s.exchange?.orders ?? []).filter((o) => o.side === 'ask' && o.res === r && o.by === sellerId && !o.private && o.qty > EPS)).sort((a, b) => a.price - b.price);
  if (!asks.length) return { qty: 0, why: human(s, sellerId) ? 'Its leader has nothing on offer.' : 'Nothing to spare.' };
  let qty = asks.reduce((n, o) => n + o.qty, 0);
  if (human(s, sellerId)) qty = Math.min(qty, held(s, sellerId, r));
  if (qty <= 0.0001) return { qty: 0, why: 'Nothing to spare.' };
  return {
    qty, price: askPrice(asks[0], t), covert: t.covert, shunned: t.shunned,
    why: t.covert ? 'Under sanctions: only through intermediaries, at a premium and a risk.' : t.shunned ? 'Will not deal with you openly: only through middlemen, quietly and dearer.' : null,
  };
}

// Weeks at sea between two countries, before the cargo's real lane is known: their biggest coasts, as the crow
// flies and a third again for the way round the land, at a freighter's 2,200 km a week
function seaWeeks(s, a, b) {
  const main = (id) => {
    let best = null;
    for (const reg of Object.values(s.regions)) if (reg.ctrl === id && GEO[reg.id]?.coast && (!best || reg.gdp > best.gdp)) best = reg;
    return best ? GEO[best.id] : null;
  };
  const pa = main(a);
  const pb = main(b);
  if (!pa || !pb) return 2;
  const km = Math.hypot((pa.lon - pb.lon) * Math.cos(((pa.lat + pb.lat) / 2) * Math.PI / 180), pa.lat - pb.lat) * 111 * 1.35;
  return Math.max(1, Math.round(km / 2200));
}

// How a cargo would travel: prefer a short land route, else the sea. Cached for the week.
const routeCache = { week: -1, seed: null, map: new Map() };
// The way a cargo of this resource can go: as routeFor, but gas crosses the sea only as LNG, from a seller with an
// export terminal to a buyer with an import terminal (by land or pipeline it needs neither)
export function cargoRoute(s, from, to, res) {
  const route = NAVAL.includes(res) ? navalRoute(s, from, to) : routeFor(s, from, to);
  if (route && res === 'gas' && route.mode === 'sea' && !lngOk(s, from, to)) return null;
  return route;
}
const NO_LNG = 'Gas crosses the sea only as LNG: the seller needs an export terminal and the buyer an import terminal (Market → Oil & pipelines).';

const BY_SEA = 'Warships can only be delivered by sea: there is no open sea lane between the two of you.';
const noWay = (r) => (NAVAL.includes(r) ? BY_SEA : NO_LNG);

function freshRoutes(s) {
  if (routeCache.week !== s.week || routeCache.seed !== s) { routeCache.week = s.week; routeCache.seed = s; routeCache.map = new Map(); }
}
// Warships sail to their buyer, even a neighbour
function navalRoute(s, from, to) {
  freshRoutes(s);
  const key = `sea:${from}>${to}`;
  if (!routeCache.map.has(key)) {
    const sea = seaRoute(s, from, to);
    routeCache.map.set(key, sea ? { mode: 'sea', weeks: seaWeeks(s, from, to), transit: [], straits: sea.straits } : null);
  }
  return routeCache.map.get(key);
}

export function routeFor(s, from, to) {
  freshRoutes(s);
  const key = `${from}>${to}`;
  if (routeCache.map.has(key)) return routeCache.map.get(key);
  const land = landRoute(s, from, to, 8);
  const sea = seaRoute(s, from, to);
  let out = null;
  if (land && (!sea || land.hops <= 6)) out = { mode: 'land', weeks: 1 + Math.ceil(land.hops / 4), transit: land.transit, straits: [] };
  else if (sea) out = { mode: 'sea', weeks: seaWeeks(s, from, to), transit: [], straits: sea.straits };
  routeCache.map.set(key, out);
  return out;
}

// For one leader's Market tab: the best few named sellers of each resource, with their terms and route
export function marketView(s, cid) {
  const asks = byResource(s, 'ask');
  const out = {};
  for (const r of GOODS) out[r] = topSellers(s, cid, r, asks[r]);
  return out;
}

// The orders on one side of the book, by resource
function byResource(s, side) {
  const out = Object.fromEntries(GOODS.map((r) => [r, []]));
  for (const o of s.exchange?.orders ?? []) if (o.side === side && o.qty > EPS) out[o.res]?.push(o);
  return out;
}

// The cheapest open sellers of a resource to this buyer, plus a few who would only sell around sanctions
export function topSellers(s, cid, r, asks = byResource(s, 'ask')[r]) {
  const bySeller = new Map();
  for (const o of asks) {
    if (o.private || o.by === cid) continue;
    if (!bySeller.has(o.by)) bySeller.set(o.by, []);
    bySeller.get(o.by).push(o);
  }
  const list = [];
  for (const [id, mine] of bySeller) {
    const t = sellerTerms(s, cid, id, r, mine);
    if (t.qty > 0) list.push({ id, qty: Math.round(t.qty * 100) / 100, price: t.price, covert: Boolean(t.covert), shunned: Boolean(t.shunned) });
  }
  list.sort((a, b) => a.price - b.price);
  const open = list.filter((x) => !x.covert).slice(0, 6);
  // With no one selling openly, more of those who would go around sanctions
  const shady = list.filter((x) => x.covert).slice(0, open.length ? 3 : 6);
  return [...open, ...shady].map((x) => {
    const route = cargoRoute(s, x.id, cid, r);
    return { ...x, price: Number(x.price.toPrecision(6)), route: route ? { mode: route.mode, weeks: route.weeks, straits: route.straits, transit: route.transit } : null };
  });
}

// A purchase or a sale made privately (anonymous, off the books, on unflagged ships): this much dearer for the buyer,
// or this much less for the seller
export const PRIVATE_PREMIUM = 0.08;

/* ---------- The exchange ---------- */

// Every resource has an order book of asks (offers to sell) and bids (offers to buy). An order is
// { id, side: 'ask' or 'bid', res, by, qty, price, private, covert, week, seq, expires, escrow, ai }:
//   price    per stock unit, before any middlemen (a unit at the world price is worth unitValue)
//   private  anonymous in the book, and its cargoes sail unflagged and secret, for PRIVATE_PREMIUM
//   covert   will deal around sanctions, through intermediaries (dearer, and the cargo can be exposed and seized)
//   expires  the week it lapses, or null: good till cancelled
//   escrow   a bid's money, held from when it is placed until it fills, lapses or is cancelled
// Orders that cross trade at the older one's price, between countries not at war and with a way to ship it. Each
// trade is a cargo from seller to buyer, its price held until delivery and refunded if it is stopped on the way.
// Computer-run nations ask for what they can spare (renewed every week) and bid for what they run short of.
export const ORDER_LIMIT = 24;
// The world market buys anything at once, at this share of the price: the buyer of last resort
export const WORLD_BID = 0.92;
const MIN_FILL = 0.01; // $10M: a computer-run buyer doesn't send a ship for less, unless it finishes the order
const MIN_ASK = 0.05; // $50M: smaller spares aren't worth putting on the exchange

// The exchange, for a new game or an older save: the estimated world trade lanes go, and listings for other
// leaders become asks
export function ensureExchange(s) {
  delete s.tradeFlows;
  s.exchange ??= { orders: [], tape: [], seq: 0, week: -1 };
  for (const c of Object.values(s.countries)) {
    if (!c.offers) continue;
    for (const [r, o] of Object.entries(c.offers)) {
      if (c.human && RESOURCES.includes(r) && o?.qty > 0) s.exchange.orders.push(newOrder(s, { side: 'ask', res: r, by: c.id, qty: o.qty, price: unitValue(s, r) * (1 + (o.markup ?? 0) / 100) }));
    }
    delete c.offers;
  }
  return s.exchange;
}

// As above, with this week's asks from the computer-run nations in the book
export function initExchange(s) {
  ensureExchange(s);
  if (s.exchange.week !== s.week) aiAsks(s);
}

function newOrder(s, o) {
  return {
    id: o.id ?? nextId(s, 'o'), side: o.side, res: o.res, by: o.by, qty: o.qty, price: o.price, private: Boolean(o.private), covert: Boolean(o.covert),
    week: s.week, seq: ++s.exchange.seq, expires: o.expires ?? null, escrow: o.escrow ?? null, ai: Boolean(o.ai),
    ...(o.motive ? { motive: o.motive } : {}),
  };
}

// Each computer-run seller's own small margin over the world price, from 2% to 6%
function aiMarkup(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return 0.02 + (hash % 5) / 100;
}

// Computer-run nations put what they can spare on the exchange, afresh every week
function aiAsks(s) {
  const ex = s.exchange;
  ex.orders = ex.orders.filter((o) => !(o.ai && o.side === 'ask' && !o.motive));
  for (const id of [...Object.keys(s.countries), ...Object.keys(s.minors)]) {
    if (human(s, id) || !alive(s, id) || nation(s, id).capitulated) continue;
    for (const r of s.countries[id] ? GOODS : RESOURCES) {
      const qty = spareOf(s, id, r);
      const price = unitValue(s, r) * (1 + aiMarkup(id));
      if (!(qty * price >= MIN_ASK)) continue;
      ex.orders.push(newOrder(s, { id: `ai-${id}-${r}`, side: 'ask', res: r, by: id, qty, price, covert: !isArms(r) || s.countries[id].gov !== 'democracy', ai: true }));
    }
  }
  ex.week = s.week;
}

// Computer-run countries running short bid for what they need: the shorter they are, the more they offer, with at
// most a fifth of their treasury, for two weeks. Democracies won't buy around sanctions.
function aiBids(s) {
  const ex = s.exchange;
  const buyers = Object.values(s.countries).filter((c) => !c.human && alive(s, c.id));
  for (let i = 0; i < 8; i++) {
    const c = pick(s, buyers);
    if (!c) return;
    const want = (r) => (c.demand[r] ?? 0) * STOCK_WEEKS * (enemiesOf(s, c.id).size ? 1.6 : 1.05);
    const needs = RESOURCES.filter((r) => (c.demand[r] ?? 0) > (c.prod[r] ?? 0) && (c.stock[r] ?? 0) < want(r));
    if (!needs.length) continue;
    const r = pick(s, needs);
    if (ex.orders.some((o) => o.side === 'bid' && o.by === c.id && o.res === r)) continue;
    const urgency = clamp(Math.max(c.short[r] ?? 0, 1 - (c.stock[r] ?? 0) / Math.max(want(r), EPS)), 0, 1);
    const price = unitValue(s, r) * (1.08 + 0.42 * urgency);
    const qty = Math.min((c.demand[r] ?? 0) * 2, (c.treasury * 0.2) / price);
    if (!(qty * price >= MIN_FILL)) continue;
    const bid = newOrder(s, { side: 'bid', res: r, by: c.id, qty, price, covert: c.gov !== 'democracy', ai: true, expires: s.week + 2, escrow: qty * price });
    c.treasury -= bid.escrow;
    ex.orders.push(bid);
    execute(s, planBuy(s, bid, { cap: 3 }));
  }
}

// What taking an ask costs this buyer per unit, and on what terms; null if they can't trade (or one side won't go
// around sanctions)
function askQuote(s, a, buyerId, buyerCovert) {
  const promise = promisedBy(s, a.by, a.res);
  if (promise.exclusive && promise.exclusiveTo !== buyerId) return null;
  const t = pairTerms(s, a.by, buyerId, a.res);
  if (!t.ok || (t.covert && !(a.covert && buyerCovert))) return null;
  return { t, to: askPrice(a, t) };
}

// How much an ask can deliver now: a leader's only what is in reserve, and so is a computer-run trader's sale with a
// purpose (its routine asks are what it can spare, worked out each week)
function available(s, a) {
  // Standing computer asks can outlive the stock snapshot they were based on. Never promise goods that have
  // since been consumed, regardless of who placed the ask.
  return Math.min(a.qty, held(s, a.by, a.res));
}

// The trades that would fill a bid, the cheapest to its buyer first. `only`: one country's public asks, or one
// order. `cap`: at most this many cargoes.
function planBuy(s, bid, { only = null, cap = Infinity } = {}) {
  const quotes = [];
  for (const a of s.exchange.orders) {
    if (a.side !== 'ask' || a.res !== bid.res || a.qty <= EPS || a.by === bid.by) continue;
    if (only && a.id !== only && !(a.by === only && !a.private)) continue;
    const q = askQuote(s, a, bid.by, bid.covert);
    if (q && q.to <= bid.price * (1 + 1e-9)) quotes.push({ a, ...q });
  }
  quotes.sort((x, y) => x.to - y.to || x.a.seq - y.a.seq);
  const plan = [];
  let left = bid.qty;
  for (const { a, t, to } of quotes) {
    if (left <= EPS || plan.length >= cap) break;
    const qty = Math.min(left, available(s, a));
    if (qty <= EPS) continue;
    const unit = a.seq < bid.seq ? to : bid.price;
    if (bid.ai && qty * unit < MIN_FILL && qty < left - EPS) continue;
    const route = cargoRoute(s, a.by, bid.by, bid.res);
    if (!route) continue;
    plan.push({ ask: a, bid, qty, unit, t, route });
    left -= qty;
  }
  return plan;
}

// The trades that would fill an ask, the best for its seller first
function planSell(s, ask, { only = null, cap = Infinity } = {}) {
  const quotes = [];
  for (const b of s.exchange.orders) {
    if (b.side !== 'bid' || b.res !== ask.res || b.qty <= EPS || b.by === ask.by) continue;
    if (only && b.id !== only && !(b.by === only && !b.private)) continue;
    const q = askQuote(s, ask, b.by, b.covert);
    if (!q || q.to > b.price * (1 + 1e-9)) continue;
    const unit = b.seq < ask.seq ? b.price : q.to;
    quotes.push({ b, t: q.t, unit, gets: unit / q.t.sur });
  }
  quotes.sort((x, y) => y.gets - x.gets || x.b.seq - y.b.seq);
  const plan = [];
  let left = available(s, ask);
  for (const { b, t, unit } of quotes) {
    if (left <= EPS || plan.length >= cap) break;
    const route = cargoRoute(s, ask.by, b.by, ask.res);
    if (!route) continue;
    const qty = Math.min(left, b.qty);
    plan.push({ ask, bid: b, qty, unit, t, route });
    left -= qty;
  }
  return plan;
}

// Through middlemen or around sanctions a trade is private anyway, and their premium is in the price
const forced = (t) => t.covert || t.shunned;
const buyerFee = (p) => (p.bid.private && !forced(p.t) ? PRIVATE_PREMIUM : 0);
const sellerFee = (p) => (p.ask.private && !forced(p.t) ? PRIVATE_PREMIUM : 0);

// Carries out a plan, checking each trade again (an earlier one may have used up a stockpile or a treasury)
function execute(s, plan) {
  let done = 0;
  for (const p of plan) {
    let qty = Math.min(p.qty, available(s, p.ask), p.bid.qty);
    if (p.bid.escrow == null) qty = Math.min(qty, Math.max(0, s.countries[p.bid.by]?.treasury ?? 0) / (p.unit * (1 + buyerFee(p))));
    if (isArms(p.ask.res)) qty = Math.floor(qty + EPS);
    if (!(qty > EPS)) continue;
    trade(s, p, qty);
    done++;
  }
  return done;
}

// One trade: the buyer pays (from its bid's escrow, or its treasury), the seller's stock goes, and a cargo sails.
// `unit` is what the buyer pays a unit before its own price of anonymity.
function trade(s, p, qty) {
  const { ask, bid, unit, t, route } = p;
  const r = ask.res;
  const cost = qty * unit * (1 + buyerFee(p));
  const buyer = s.countries[bid.by];
  if (bid.escrow != null) {
    const held = Math.min(bid.escrow, qty * bid.price * (1 + (bid.private ? PRIVATE_PREMIUM : 0)));
    bid.escrow -= held;
    if (buyer) buyer.treasury += held - cost; // what was held beyond the price comes back
  } else if (buyer) buyer.treasury -= cost;
  ask.qty -= qty;
  bid.qty -= qty;
  // The seller is paid on delivery, less the middlemen's cut and its own price of anonymity
  const gets = (qty * unit / t.sur) * (1 - sellerFee(p));
  const secret = !t.covert && (t.shunned || ask.private || bid.private);
  const sh = ship(s, { seller: ask.by, buyer: bid.by, res: r, qty, cost, covert: t.covert, secret, route });
  takeGoods(s, ask.by, r, qty);
  sh.fee = cost - gets;
  // Buying or selling with a purpose moves the world price (routine restocking is already in the world market)
  if (purposeful(bid)) marketFlow(s, 'buy', r, bid.by, qty, bid.private || t.shunned || t.covert);
  if (purposeful(ask)) marketFlow(s, 'sell', r, ask.by, qty, ask.private || t.shunned || t.covert);
  book(s, bid.by, 'exBuy', cost, r, qty);
  // The public record: a private side is anonymous, and trade around sanctions isn't on it at all
  const ex = s.exchange;
  if (!t.covert) {
    ex.tape.push({ w: s.week, r, q: qty, p: unit, seller: ask.private || t.shunned ? null : ask.by, buyer: bid.private || t.shunned ? null : bid.by });
    if (ex.tape.length > 120) ex.tape.splice(0, ex.tape.length - 120);
  }
  const how = t.covert ? ' through intermediaries' : t.shunned ? ' through middlemen' : '';
  if (human(s, bid.by)) alert(s, bid.by, `Bought ${lotText(r, qty)} from ${ask.private ? 'an anonymous seller' : nameOf(s, ask.by)}${how} for ${money(cost)}. It arrives in about ${route.weeks} week${route.weeks === 1 ? '' : 's'}; the money is held until then.`, 'good');
  if (human(s, ask.by)) alert(s, ask.by, `Sold ${lotText(r, qty)} to ${bid.private ? 'an anonymous buyer' : nameOf(s, bid.by)}${how} for ${money(gets)}, paid on delivery.`, 'good');
}

// Hands back what is left of a bid's money
function refund(s, o) {
  if (o.escrow > 0 && s.countries[o.by]) s.countries[o.by].treasury += o.escrow;
  o.escrow = o.side === 'bid' ? 0 : null;
}

// Clears filled orders out of the book
function sweep(s) {
  s.exchange.orders = s.exchange.orders.filter((o) => {
    if (o.qty > EPS) return true;
    refund(s, o);
    return false;
  });
}

// Every bid against every ask it crosses, the highest bids first
function matchAll(s) {
  for (const r of GOODS) {
    const bids = s.exchange.orders.filter((o) => o.side === 'bid' && o.res === r && o.qty > EPS).sort((a, b) => b.price - a.price || a.seq - b.seq);
    for (const b of bids) execute(s, planBuy(s, b, { cap: b.ai ? 3 : Infinity }));
  }
  sweep(s);
}

// Orders that run out, and those of nations that are gone
function expire(s) {
  s.exchange.orders = s.exchange.orders.filter((o) => {
    const gone = !alive(s, o.by);
    if (!gone && (o.expires == null || o.expires > s.week)) return true;
    const back = o.escrow ?? 0;
    refund(s, o);
    if (!o.ai && !gone && human(s, o.by)) {
      alert(s, o.by, `Your ${o.side === 'bid' ? 'bid for' : 'offer of'} ${lotText(o.res, o.qty)} lapsed unfilled${back > 0 ? `: ${money(back)} held for it is back in the treasury` : ''}.`, 'info');
    }
    return false;
  });
}

function exchangeTick(s) {
  ensureExchange(s);
  expire(s);
  aiAsks(s);
  aiBids(s);
  aiTraders(s);
  matchAll(s);
}

/* ---------- A leader's orders ---------- */

// Weapons change hands in whole units
const whole = (r, qty) => (isArms(r) ? Math.floor(Number(qty) + EPS) : Number(qty));
// What keeps a leader's weapons from being sold
const IN_USE = {
  tanks: ' (tanks with an army stay with it)', aircraft: ' (those on campaigns are busy)',
  ...Object.fromEntries(NAVAL.map((k) => [k, ' (ships in a fleet stay with it: send some back to port first)'])),
};

// An order on the exchange: it trades at once with whatever it crosses, and the rest stays in the book. A bid's
// money is held until it fills; an ask is limited to what is in reserve when it fills.
export function placeOrder(s, c, { side, res, qty, price, private: quiet = false, covert = false, weeks = 0 }) {
  const ex = ensureExchange(s);
  if (!GOODS.includes(res)) return 'Pick a resource.';
  if (side !== 'ask' && side !== 'bid') return 'Buy or sell?';
  qty = whole(res, qty);
  price = Number(price);
  if (!(qty > 0) || !Number.isFinite(qty)) return 'Pick an amount.';
  const world = unitValue(s, res);
  if (!(price >= world * 0.1 && price <= world * 5)) return 'Pick a price between a tenth of the world price and five times it.';
  const mine = ex.orders.filter((o) => o.by === c.id);
  if (mine.length >= ORDER_LIMIT) return `You already have ${ORDER_LIMIT} orders open. Cancel one first.`;
  weeks = clamp(Math.round(Number(weeks) || 0), 0, 52);
  let escrow = null;
  if (side === 'ask') {
    const listed = mine.filter((o) => o.side === 'ask' && o.res === res).reduce((n, o) => n + o.qty, 0);
    const free = Math.max(0, held(s, c.id, res) - listed);
    if (qty > free + EPS) return isArms(res) ? `You have ${free > EPS ? `only ${fmtQty(res, free)}` : `no ${RESOURCE_INFO[res].unit}`} free to sell${IN_USE[res] ?? ''}.` : free > EPS ? `You have only ${fmtQty(res, free)} in reserve that is not already on offer.` : 'You have none of that in reserve to offer.';
  } else {
    escrow = qty * price * (1 + (quiet ? PRIVATE_PREMIUM : 0));
    if (escrow > c.treasury) return `Holding that bid takes ${money(escrow)} until it fills; the treasury has ${money(c.treasury)}.`;
    c.treasury -= escrow;
  }
  const o = newOrder(s, { side, res, by: c.id, qty, price, private: quiet, covert, expires: weeks ? s.week + weeks : null, escrow });
  ex.orders.push(o);
  execute(s, side === 'bid' ? planBuy(s, o) : planSell(s, o));
  sweep(s);
  return null;
}

export function cancelOrder(s, c, { id }) {
  const ex = ensureExchange(s);
  const o = ex.orders.find((x) => x.id === id && x.by === c.id);
  if (!o) return 'That order has already been filled, has lapsed or was cancelled.';
  refund(s, o);
  ex.orders.splice(ex.orders.indexOf(o), 1);
  return null;
}

// Buys at once from the best asks: from anyone, from one country's public asks (`from`), or from one order
// (`order`), at no more than `limit` a unit. A buy around sanctions needs `covert`; a private one costs more.
export function buy(s, c, { res, qty, from, order, covert = false, private: quiet = false, limit }) {
  ensureExchange(s);
  if (!GOODS.includes(res)) return 'Pick a resource.';
  qty = whole(res, qty);
  if (!(qty > 0) || !Number.isFinite(qty)) return 'Pick an amount.';
  const seller = from && from !== 'world' ? from : null;
  if (seller && !order) {
    const t = sellerTerms(s, c.id, seller, res);
    if (!t.qty) return `${nameOf(s, seller)}: ${t.why}`;
    if (t.covert && !covert) return `${nameOf(s, seller)} is under sanctions with you. Tick "through intermediaries" to buy around them.`;
    if (!routeFor(s, seller, c.id)) return `There is no way to ship it: no open sea lane or land route from ${nameOf(s, seller)}.`;
    if (!cargoRoute(s, seller, c.id, res)) return noWay(res);
  }
  const bid = { id: 'now', side: 'bid', res, by: c.id, qty, price: Number(limit) > 0 ? Number(limit) : Infinity, private: Boolean(quiet), covert: Boolean(covert), seq: Infinity, escrow: null };
  const plan = planBuy(s, bid, { only: order ?? seller });
  if (!plan.length) {
    if (order) return 'That offer has been taken, or it can\'t be shipped to you.';
    return Number(limit) > 0 ? 'Nobody will sell at that price right now. Pay more, or place a bid and wait.' : 'Nobody will sell that to you openly right now.';
  }
  const cost = plan.reduce((n, p) => n + p.qty * p.unit * (1 + buyerFee(p)), 0);
  if (cost > c.treasury) return `That costs ${money(cost)}; the treasury has ${money(c.treasury)}.`;
  execute(s, plan);
  sweep(s);
  return null;
}

// Buy now or sell now. Selling, the best bids take it first (only those paying more than the world market), and
// whatever they don't take goes to the world market, unless `world` is false. `order`: into that one bid only.
export function tradeNow(s, c, { side, res, qty, order, private: quiet = false, covert = false, limit, world = true }) {
  if (side === 'buy') return buy(s, c, { res, qty, order, covert, private: quiet, limit });
  ensureExchange(s);
  // The world market takes resources, not weapons: those need a country that wants them
  if (order || isArms(res)) world = false;
  if (!GOODS.includes(res)) return 'Pick a resource.';
  qty = Math.min(whole(res, qty), held(s, c.id, res));
  if (!(qty > 0)) return isArms(res) ? `You have no ${RESOURCE_INFO[res].unit} free to sell${IN_USE[res] ?? ''}.` : 'You have none of that in reserve.';
  const floor = Math.max(Number(limit) || 0, world ? unitValue(s, res) * WORLD_BID : 0);
  const ask = { id: 'now', side: 'ask', res, by: c.id, qty, price: floor, private: Boolean(quiet), covert: Boolean(covert), seq: Infinity, escrow: null };
  const done = execute(s, planSell(s, ask, { only: order ?? null }));
  sweep(s);
  if (ask.qty > EPS && world) return sellToWorld(s, c, { res, qty: ask.qty });
  if (!done) return order ? 'That bid has been filled, or you can\'t ship to its buyer.' : 'Nobody is bidding that much right now.';
  return null;
}

export function sellToWorld(s, c, { res, qty }) {
  if (isArms(res)) return 'The world market doesn\'t buy weapons: sell them to a country that bids for them.';
  if (!RESOURCES.includes(res)) return 'Pick a resource.';
  const promise = promisedBy(s, c.id, res);
  if (promise.exclusive) return `We promised ${RESOURCE_INFO[res].name.toLowerCase()} exclusively to ${nameOf(s, promise.exclusiveTo)}.`;
  qty = Math.min(Number(qty), c.stock[res] ?? 0);
  if (!(qty > 0)) return 'You have none of that in reserve.';
  const value = qty * unitValue(s, res) * WORLD_BID;
  c.stock[res] -= qty;
  c.treasury += value;
  marketFlow(s, 'sell', res, c.id, qty, false);
  book(s, c.id, 'world', value, res, -qty);
  return null;
}

// Reserves bought straight from the world market (commands.js): they push the price up like any other purchase
export function worldPurchase(s, c, res, qty, cost) {
  marketFlow(s, 'buy', res, c.id, qty, false);
  book(s, c.id, 'worldBuy', cost, res, qty);
}

// One leader's view of the exchange: for each resource the best asks and bids as they stand for us (what we would
// pay or get, named or anonymous, and whether we can trade with them at all), the depth of the book and the latest
// public trades; and our own open orders
export function exchangeView(s, cid) {
  const ex = s.exchange;
  if (!ex) return null;
  const r4 = (v) => Number(v.toPrecision(6)); // a unit of some resources is worth well under $10M
  const me = s.countries[cid];
  const books = {};
  const sides = { ask: byResource(s, 'ask'), bid: byResource(s, 'bid') };
  for (const r of GOODS) {
    const rows = { ask: [], bid: [] };
    const depth = { ask: 0, bid: 0 };
    for (const o of [...sides.ask[r], ...sides.bid[r]]) {
      const qty = o.side === 'ask' ? available(s, o) : o.qty;
      if (qty <= EPS) continue;
      depth[o.side] += qty;
      const mine = o.by === cid;
      const row = { id: o.id, by: o.private && !mine ? null : o.by, qty: r4(qty), price: r4(o.price), private: o.private, mine };
      if (mine || !me) { rows[o.side].push(row); continue; }
      const t = o.side === 'ask' ? pairTerms(s, o.by, cid, r) : pairTerms(s, cid, o.by, r);
      if (!t.ok) { row.why = t.why; rows[o.side].push(row); continue; }
      // To us: what an ask costs us, or what a bid pays us
      row.to = r4(o.side === 'ask' ? askPrice(o, t) : o.price / t.sur);
      row.covert = t.covert;
      row.shunned = t.shunned;
      if (t.covert && !o.covert) row.why = o.side === 'ask' ? 'Won\'t sell around sanctions.' : 'Won\'t buy around sanctions.';
      rows[o.side].push(row);
    }
    // The best for us first, with our own orders among them (by their own price), then the best few of those we
    // can't trade with. Routes for those shown only.
    const out = {};
    for (const side of ['ask', 'bid']) {
      const sign = side === 'ask' ? 1 : -1;
      const val = (x) => x.to ?? x.price;
      const sorted = rows[side].sort((a, b) => sign * (val(a) - val(b)));
      const open = [];
      const shut = [];
      for (const x of sorted) {
        if (x.mine) { open.push(x); continue; }
        if (!x.why && open.filter((y) => !y.mine).length < 12) {
          const o = sides[side][r].find((y) => y.id === x.id);
          const [from, to] = side === 'ask' ? [o.by, cid] : [cid, o.by];
          const route = cargoRoute(s, from, to, r);
          if (route) { x.route = { mode: route.mode, weeks: route.weeks }; open.push(x); continue; }
          x.why = routeFor(s, from, to) ? noWay(r) : 'No open sea lane or land route.';
        }
        if (x.why && shut.length < 4) shut.push(x);
      }
      out[side] = [...open, ...shut];
    }
    const tape = ex.tape.filter((x) => x.r === r).slice(-8).reverse().map((x) => ({ w: x.w, q: r4(x.q), p: r4(x.p), seller: x.seller, buyer: x.buyer }));
    books[r] = { asks: out.ask, bids: out.bid, depth: [r4(depth.ask), r4(depth.bid)], tape, move: s.market.move?.[r] ?? null, exHist: s.market.exHist?.[r] ?? [], drive: driveView(s, r, cid) };
  }
  const orders = ex.orders.filter((o) => o.by === cid && o.qty > EPS).map((o) => ({
    id: o.id, side: o.side, res: o.res, qty: r4(o.qty), price: r4(o.price), private: o.private, covert: o.covert, week: o.week, expires: o.expires, escrow: o.escrow == null ? null : r4(o.escrow),
  }));
  return { books, orders, limit: ORDER_LIMIT, fee: PRIVATE_PREMIUM, worldBid: WORLD_BID };
}

// A campaign pushing a price one way, as one leader may see it: how far, since when, and who is behind it if that
// is public (or it is us)
function driveView(s, r, cid) {
  const d = s.market.drive?.[r];
  if (!d) return null;
  const top = driver(d);
  const pct = Math.round((s.market.price[r] / d.from - 1) * 1000) / 10;
  return { dir: d.dir, pct, since: d.w, by: top && (top.named || top.id === cid) ? top.id : null, mine: (d.who[cid]?.[0] ?? 0) + (d.who[cid]?.[1] ?? 0) > 0 };
}

export function fmtQty(r, qty) {
  // Stock is counted in weeks of a yearly rate: show it as the actual volume
  const info = RESOURCE_INFO[r];
  if (isArms(r)) return volumeText(r, qty);
  const total = qty / 52;
  if (r === 'oil') return `${Math.round(qty * 7)} million barrels`;
  if (r === 'chip') return `${(total).toFixed(2)}% of a year's world chips`;
  return `${total >= 10 ? Math.round(total) : total.toFixed(total >= 1 ? 1 : 2)} ${info.unit}`;
}

// "12 tanks", "7 million barrels of oil"
export const lotText = (r, qty) => (isArms(r) ? fmtQty(r, qty) : `${fmtQty(r, qty)} of ${RESOURCE_INFO[r].name.toLowerCase()}`);

/* ---------- A living market: what the exchange does to world prices ---------- */

// World prices are set each week by the world market (economy.js), an abstract pool of what every nation offers and
// bids. Routine restocking is already in that pool. Buying and selling with a purpose is not: a leader's orders and
// sales to the world market, and computer-run traders stockpiling for a war, dumping on a rival or playing the
// market. Each week's purposeful volume is added to the side of the pool it falls on, a share of it (PUSH), and is
// remembered for a few weeks (PUSH_KEEP of it carries over each week), so a sustained campaign moves the price a long
// way and a one-off barely at all. The bigger the world market for a resource, the more it takes to move it.
export const PUSH = 0.6;
export const PUSH_KEEP = 0.5;
export const PUSH_MAX = 0.25;
// News when someone has driven a price this far (and each further step as far again)
export const DRIVE_NEWS = 0.2;
// A ledger of each leader's trade, a week at a time, and the cargoes it lost
export const LEDGER_WEEKS = 26;
const LOST_KEEP = 12;

const purposeful = (o) => !o.ai || Boolean(o.motive);

// Purposeful buying or selling since the last market week: { buy, sell, who: { id: [public, private] } }, buying
// counted up and selling down
export function marketFlow(s, side, r, id, qty, hidden = false) {
  if (!(qty > 0) || !RESOURCES.includes(r)) return;
  s.market.flow ??= {};
  const f = (s.market.flow[r] ??= { buy: 0, sell: 0, who: {} });
  f[side] += qty;
  const w = (f.who[id] ??= [0, 0]);
  w[hidden ? 1 : 0] += side === 'buy' ? qty : -qty;
}

// The world market's offers and bids with the exchange's push added: called by marketTick for each resource
export function exchangePush(s, r, offers, bids) {
  const m = s.market;
  m.push ??= {};
  const f = m.flow?.[r];
  const p = (m.push[r] ??= { buy: 0, sell: 0 });
  p.buy = p.buy * PUSH_KEEP + (f?.buy ?? 0) * PUSH;
  p.sell = p.sell * PUSH_KEEP + (f?.sell ?? 0) * PUSH;
  const pool = Math.max(offers, bids, EPS);
  if (p.buy < pool * 1e-4) p.buy = 0;
  if (p.sell < pool * 1e-4) p.sell = 0;
  // However hard it is pushed, the exchange adds at most a quarter to either side in a week
  const net = p.buy - p.sell;
  return { offers: offers + clamp(-net, 0, offers * PUSH_MAX), bids: bids + clamp(net, 0, bids * PUSH_MAX) };
}

// After marketTick has moved a price: why it moved (for the Exchange tab), the exchange's part of it, and news when
// someone has driven it hard. `base` is where the world market alone was taking it, `target` where it went with the
// exchange's push.
export function priceMoved(s, r, { was, base, target, shock = 0, offers = 0, bids = 0 }) {
  const m = s.market;
  const now = m.price[r];
  const pct = was > 0 ? now / was - 1 : 0;
  const byExchange = was > 0 ? ((target - base) * 0.2) / was : 0;
  const byWorld = was > 0 ? ((base - was) * 0.2) / was : 0;
  let why = 'steady';
  if (Math.abs(pct) >= 0.004) {
    if (Math.sign(byExchange) === Math.sign(pct) && Math.abs(byExchange) >= Math.abs(byWorld) * 0.8 && Math.abs(byExchange) >= 0.003) why = byExchange > 0 ? 'buying' : 'dumping';
    else if (pct > 0) why = shock > 0.02 ? 'straits' : now < 0.98 ? 'recovering' : 'short';
    else why = now > 1.02 ? 'easing' : 'glut';
  }
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  (m.move ??= {})[r] = { w: s.week, pct: r4(pct), ex: r4(byExchange), why };
  const hist = ((m.exHist ??= {})[r] ??= []);
  hist.push(r4(byExchange));
  if (hist.length > 104) hist.shift();
  drive(s, r, { was, now, pool: Math.max(offers, bids) });
  if (m.flow) delete m.flow[r];
}

// A campaign of buying (or selling) that keeps pushing one way: who is behind it, and how far it has moved the price
function drive(s, r, { was, now, pool }) {
  const m = s.market;
  m.drive ??= {};
  const p = m.push?.[r] ?? { buy: 0, sell: 0 };
  const net = p.buy - p.sell;
  const dir = Math.abs(net) >= pool * 0.01 && pool > 0 ? Math.sign(net) : 0;
  if (!dir) { delete m.drive[r]; return; }
  let d = m.drive[r];
  if (!d || d.dir !== dir) d = m.drive[r] = { dir, from: was, w: s.week, who: {}, told: 0 };
  for (const [id, [pub, priv]] of Object.entries(m.flow?.[r]?.who ?? {})) {
    const add = [Math.sign(pub) === dir ? Math.abs(pub) : 0, Math.sign(priv) === dir ? Math.abs(priv) : 0];
    if (!(add[0] + add[1] > 0)) continue;
    const w = (d.who[id] ??= [0, 0]);
    w[0] += add[0];
    w[1] += add[1];
  }
  const move = dir * (now / d.from - 1);
  if (move >= Math.max(DRIVE_NEWS, d.told + DRIVE_NEWS)) {
    d.told = move;
    driveNews(s, r, d, move, pool);
  }
}

// Who drove a market: the biggest trader behind the campaign, if it did at least two fifths of it (else many did),
// named if most of what it did was in the open
export function driver(d) {
  let top = null;
  let all = 0;
  for (const [id, [pub, priv]] of Object.entries(d?.who ?? {})) {
    all += pub + priv;
    if (!top || pub + priv > top.q) top = { id, q: pub + priv, named: pub >= priv && pub > 0 };
  }
  return top && top.q >= all * 0.4 ? top : null;
}

function driveNews(s, r, d, move, pool) {
  const what = RESOURCE_INFO[r].name.toLowerCase();
  const pct = Math.round(move * 100);
  const top = driver(d);
  const named = top?.named ? top.id : null;
  // Many traders at once, or one keeping out of sight
  const crowd = !top;
  if (d.dir > 0) news(s, named ? `${nameOf(s, named)}'s buying sends ${what} up ${pct}% on the exchange.` : crowd ? `A rush of buying on the exchange sends ${what} up ${pct}%.` : `An unknown buyer on the exchange sends ${what} up ${pct}%.`, 'trade', named ? [named] : []);
  else news(s, named ? `${nameOf(s, named)} dumps ${what} on the exchange: the price falls ${pct}%.` : crowd ? `A wave of selling on the exchange sends ${what} down ${pct}%.` : `An unknown seller dumps ${what} on the exchange: the price falls ${pct}%.`, 'trade', named ? [named] : []);
  if (top && human(s, top.id)) alert(s, top.id, `Our ${d.dir > 0 ? 'buying' : 'selling'} has moved ${what} ${d.dir > 0 ? 'up' : 'down'} ${pct}%.${named ? ` ${d.dir > 0 ? 'Importers' : 'Exporters'} hit by it blame us.` : ' Our orders were private: nobody knows it was us.'}`, 'info');
  if (!named) return;
  // A squeeze hurts the countries that import it, a crash those that export it; the big ones resent whoever did it
  const hurt = Math.min(8, Math.round(move * 12));
  for (const c of Object.values(s.countries)) {
    if (c.id === named || !alive(s, c.id) || allied(s, c.id, named)) continue;
    const net = c.net?.[r] ?? 0;
    if (d.dir * -net < pool * 0.02) continue;
    addRel(s, c.id, named, -hurt);
  }
}

/* ---------- The trade ledger ---------- */

// Money a leader's country made or spent on trade this week, under `key`, and the goods that came or went (`qty`,
// coming in counted up)
// exBuy, exSell: the exchange (bought when the trade is made, sold when the cargo is delivered)
// world, worldBuy: sold to or bought from the world market at once
// dealIn, dealOut: agreements, paid on delivery
// tollIn, tollOut, pipeIn, pipeOut: strait tolls and pipeline transit fees
// refund: payments that came back when a cargo was stopped
export function book(s, id, key, v, r = null, qty = 0) {
  const c = s.countries[id];
  if (!c?.human || !(Math.abs(v) > 0 || Math.abs(qty) > 0)) return;
  const L = (c.ledger ??= { weeks: [], lost: [] });
  let e = L.weeks.at(-1);
  if (!e || e.w !== s.week) {
    e = { w: s.week };
    L.weeks.push(e);
    if (L.weeks.length > LEDGER_WEEKS) L.weeks.splice(0, L.weeks.length - LEDGER_WEEKS);
  }
  if (v) e[key] = (e[key] ?? 0) + v;
  if (r && qty) (e.q ??= {})[r] = (e.q[r] ?? 0) + qty;
}

// A cargo of ours stopped on the way
function logCargo(s, id, x) {
  const c = s.countries[id];
  if (!c?.human) return;
  const L = (c.ledger ??= { weeks: [], lost: [] });
  L.lost.push({ w: s.week, ...x, qty: Math.round(x.qty * 1e4) / 1e4 });
  if (L.lost.length > LOST_KEEP) L.lost.splice(0, L.lost.length - LOST_KEEP);
}

function logTrade(s, sh, status, by = null, where = null) {
  for (const [id, c] of Object.entries(s.countries)) {
    if (!c.human) continue;
    const known = id === by
      || Boolean(sh.discovered?.[id])
      || (cargoHooks.canSeeCargo
        ? cargoHooks.canSeeCargo(s, id, sh)
        : (id === sh.seller || id === sh.buyer || sh.exposed || !(sh.covert || sh.secret)));
    if (!known) continue;
    const L = (c.ledger ??= { weeks: [], lost: [] });
    L.tradeLog ??= [];
    L.tradeLog.push({ w: s.week, from: sh.seller, to: sh.buyer, res: sh.res, qty: sh.qty, private: Boolean(sh.covert || sh.secret), status, by, where });
    if (L.tradeLog.length > 100) L.tradeLog.splice(0, L.tradeLog.length - 100);
  }
}


/* ---------- Computer-run traders with a purpose ---------- */

// A number from 0 to n-1 that changes with the week, the country and what it is about: a fixed dice, so these
// choices don't draw on the game's random numbers
function roll(s, id, salt, n) {
  const key = `${s.week}|${id}|${salt}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  return hash % n;
}

// What a war runs on: fuel, food, and the iron and metal that become shells and spare parts
export const WAR_GOODS = ['oil', 'food', 'iron', 'metal'];
// A country readying for war (or fighting one) wants this many times its usual reserve of them
export const WAR_STOCK = 1.8;
// Below these relations (or at war) a computer-run country may dump a resource to hurt a rival that lives off it
export const DUMP_HOSTILE = -50;
// A rival is worth hurting this way if its exports of the resource earn it this share of its economy
const DUMP_RELIANCE = 0.015;
// Dumped below the world price by this much
export const DUMP_PRICE = 0.8;

// Is a computer-run country readying a war (its case being made, or made and not yet used) or fighting one?
export function readying(s, c) {
  if (enemiesOf(s, c.id).size) return true;
  for (const t of Object.keys(c.warCases ?? {})) {
    const w = warCaseOf(c, t);
    if (w && w.until >= s.week) return true;
  }
  return false;
}

// What is already on its way to a country
function inbound(s, id, r) {
  let n = 0;
  for (const sh of s.shipments ?? []) if (!sh.done && sh.buyer === id && sh.res === r) n += sh.qty;
  return n;
}
const ordersOf = (s, id, r, side) => s.exchange.orders.filter((o) => o.by === id && o.res === r && o.side === side && o.qty > EPS);
const listedBy = (s, id, r) => ordersOf(s, id, r, 'ask').filter((o) => o.motive).reduce((n, o) => n + o.qty, 0);

function aiTraders(s) {
  for (const c of Object.values(s.countries)) {
    if (c.human || !alive(s, c.id) || c.capitulated) continue;
    const war = readying(s, c);
    if (war) stockpile(s, c);
    if (roll(s, c.id, 'market', 4) === 0) speculate(s, c, war);
    if (roll(s, c.id, 'dump', 13) === 0) dumpOnRival(s, c);
    if (roll(s, c.id, 'arms', war ? 3 : 26) === 0) buyArms(s, c, war);
  }
}

// A bid with a purpose: its money is held, and it takes what it crosses at once
function motiveBid(s, c, r, qty, price, motive, quiet, weeks = 2) {
  const escrow = qty * price * (1 + (quiet ? PRIVATE_PREMIUM : 0));
  if (escrow > c.treasury) return null;
  const bid = newOrder(s, { side: 'bid', res: r, by: c.id, qty, price, private: quiet, covert: c.gov !== 'democracy', ai: true, motive, expires: s.week + weeks, escrow });
  c.treasury -= escrow;
  s.exchange.orders.push(bid);
  execute(s, planBuy(s, bid, { cap: 4 }));
  return bid;
}

function motiveAsk(s, c, r, qty, price, motive, { quiet = false, weeks = 2 } = {}) {
  const ask = newOrder(s, { side: 'ask', res: r, by: c.id, qty, price, private: quiet, covert: true, ai: true, motive, expires: s.week + weeks });
  s.exchange.orders.push(ask);
  execute(s, planSell(s, ask, { cap: 4 }));
  return ask;
}

// Readying for war: the fuel, food and munitions it imports are bought up to well above the usual reserve, paying
// more the further short it is, and quietly until the war begins. (What it makes itself it keeps at home instead.)
function stockpile(s, c) {
  const quiet = !enemiesOf(s, c.id).size;
  for (const r of WAR_GOODS) {
    const dem = c.demand[r] ?? 0;
    if (!(dem > 0) || (c.prod[r] ?? 0) >= dem) continue;
    const want = dem * STOCK_WEEKS * WAR_STOCK;
    const have = (c.stock[r] ?? 0) + inbound(s, c.id, r);
    if (have >= want || ordersOf(s, c.id, r, 'bid').some((o) => o.motive)) continue;
    const urgency = clamp(1 - have / want, 0, 1);
    const price = unitValue(s, r) * (1.1 + 0.4 * urgency);
    const qty = Math.min(want - have, dem * 4, (Math.max(0, c.treasury) * 0.1) / price);
    if (!(qty * price >= MIN_FILL)) continue;
    motiveBid(s, c, r, qty, price, 'stockpile', quiet);
  }
}

// Weapons from abroad: now and then a computer-run country at peace looks for a bargain (a bid at the list price,
// under what other computer-run countries ask, so it waits for a leader who sells), and one at war or readying for
// it pays over the odds for whatever it can get
function buyArms(s, c, war) {
  if (c.defaulted || s.exchange.orders.some((o) => o.by === c.id && o.side === 'bid' && isArms(o.res))) return;
  const navy = (c.ships ?? 0) >= 3 && basinsOf(s, c.id).length > 0;
  const kinds = ['tanks', 'aircraft', 'missiles', ...(navy ? ['ships', 'destroyers'] : [])];
  const r = kinds[roll(s, c.id, 'arms kind', kinds.length)];
  const price = unitValue(s, r) * (war ? 1.2 : 1);
  const budget = Math.min(Math.max(0, c.treasury) * (war ? 0.08 : 0.04), c.gdp * (war ? 0.004 : 0.0015));
  const most = Math.max(RESOURCE_INFO[r].lot, (c[r] ?? 0) * (war ? 0.15 : 0.05));
  const qty = Math.floor(Math.min(budget / price, most));
  if (qty >= 1 && qty * price >= MIN_FILL) motiveBid(s, c, r, qty, price, 'rearm', war && !enemiesOf(s, c.id).size, war ? 2 : 6);
}

// Playing the market: sell what is held beyond a comfortable reserve while prices are high; an importer tops up
// while they are low. Each a small part of the world market (SPECULATE of it) at a time.
const SPECULATE = 0.03;
function speculate(s, c, war) {
  for (const r of RESOURCES) {
    const p = s.market.price[r];
    const recent = (s.market.history[r] ?? []).slice(-26);
    const avg = recent.length ? recent.reduce((n, x) => n + x, 0) / recent.length : p;
    const dem = c.demand[r] ?? 0;
    const stock = c.stock[r] ?? 0;
    const unit = unitValue(s, r);
    const most = (s.market.offer[r] ?? 0) * SPECULATE;
    if (p > Math.max(1.25, avg * 1.12)) {
      const keep = Math.max(dem, 0.001) * STOCK_WEEKS * (war && WAR_GOODS.includes(r) ? WAR_STOCK : 1.2);
      const qty = Math.min((stock - keep - listedBy(s, c.id, r)) * 0.15, most);
      if (qty * unit >= MIN_ASK) motiveAsk(s, c, r, qty, unit, 'profit');
    } else if (p < Math.min(0.85, avg * 0.92) && dem > (c.prod[r] ?? 0)) {
      if (ordersOf(s, c.id, r, 'bid').some((o) => o.motive)) continue;
      const have = stock + inbound(s, c.id, r);
      const want = dem * STOCK_WEEKS * 1.5;
      if (have >= want) continue;
      const price = unit * 1.03;
      const qty = Math.min(want - have, dem * 0.75, most, (Math.max(0, c.treasury) * 0.05) / price);
      if (qty * price >= MIN_FILL) motiveBid(s, c, r, qty, price, 'dip', false);
    }
  }
}

// Dumping to hurt a rival: a computer-run country hostile to (or at war with) a country that lives off exporting a
// resource sells its own spare stock of it well under the world price, to push the price down, if it can afford the
// loss. What the exchange doesn't take at once goes to the world market at the same cut price.
export function dumpOnRival(s, c) {
  let best = null;
  const keepWar = readying(s, c);
  for (const x of Object.values(s.countries)) {
    if (x.id === c.id || !alive(s, x.id)) continue;
    const war = atWar(s, c.id, x.id);
    if (!war && rel(s, c.id, x.id) >= DUMP_HOSTILE) continue;
    for (const r of RESOURCES) {
      const exports = x.net?.[r] ?? 0;
      if (!(exports > 0)) continue;
      const reliance = (exports * unitValue(s, r) * 52) / Math.max(1, x.gdp);
      if (reliance < DUMP_RELIANCE) continue;
      const spare = (c.stock[r] ?? 0) - Math.max(c.demand[r] ?? 0, 0.001) * STOCK_WEEKS * (keepWar && WAR_GOODS.includes(r) ? WAR_STOCK : 1) - listedBy(s, c.id, r);
      if (!(spare > 0)) continue;
      const score = reliance * spare * unitValue(s, r);
      if (!best || score > best.score) best = { x, r, spare, war, score };
    }
  }
  if (!best) return null;
  const { x, r, spare, war } = best;
  const unit = unitValue(s, r);
  const qty = Math.min(spare * 0.5, (s.market.offer[r] ?? 0) * 0.12);
  // It can afford to lose a twentieth of its treasury on it, no more
  if (!(qty * unit >= MIN_ASK) || qty * unit * (1 - DUMP_PRICE) > Math.max(0, c.treasury) * 0.05) return null;
  const ask = motiveAsk(s, c, r, qty, unit * DUMP_PRICE, 'dump', { quiet: !war, weeks: 1 });
  ask.against = x.id;
  // The rest is sold to the world market at the same cut price, at once
  const rest = Math.min(ask.qty, Math.max(0, c.stock[r] ?? 0));
  if (rest > EPS) {
    c.stock[r] -= rest;
    c.treasury += rest * unit * DUMP_PRICE;
    marketFlow(s, 'sell', r, c.id, rest, !war);
    ask.qty = 0;
  }
  sweep(s);
  return { against: x.id, res: r, qty };
}

/* ---------- Shipments ---------- */

export function ship(s, { seller, buyer, res, qty, cost, covert = false, secret = false, exposed = false, deal = null, payment = 0, route, path = null }) {
  s.shipments ??= [];
  const sh = {
    id: nextId(s, 'sh'), seller, buyer, res, qty, cost, covert, secret, exposed, deal, payment, mode: route.mode, straits: route.straits, transit: route.transit,
    left: route.weeks, total: route.weeks, since: s.week, path, quoted: route.weeks,
  };
  if (isArms(res)) sh.edge = edgeOf(s.countries[seller], res); // how good they are comes with them
  sh.discovered = {};
  s.shipments.push(sh);
  // A private purchase (or one around sanctions) is a secret: neutral spies inside either country may give it away
  if ((covert || secret) && !deal) cargoHooks.secretTradeFound?.(s, { seller, buyer, res, sh: sh.id });
  return sh;
}

// The navy a country can put on the water near a strait, if it can reach it
export const seaReach = (c) => (c.carriers > 0 ? 20000 : 1500 + (c.ships + (c.destroyers ?? 0)) * 25);
function nearestCoastKm(s, cid, targetId) {
  const t = GEO[targetId];
  let best = Infinity;
  for (const reg of Object.values(s.regions)) {
    if (!GEO[reg.id].coast) continue;
    if (reg.ctrl !== cid && !allied(s, reg.ctrl, cid)) continue;
    const g = GEO[reg.id];
    const d = Math.hypot((g.lon - t.lon) * Math.cos(((g.lat + t.lat) / 2) * Math.PI / 180), g.lat - t.lat) * 111;
    if (d < best) best = d;
  }
  return best;
}
function shipmentReach(s, c, sh) {
  if (sh.mode === 'land') return sh.transit.some((t) => t === c.id || allied(s, t, c.id));
  if (c.ships < 3) return false;
  const points = [sh.seller, sh.buyer].flatMap((n) => Object.values(s.regions).filter((r) => r.ctrl === n && GEO[r.id].coast).slice(0, 4).map((r) => r.id));
  for (const cp of sh.straits) points.push(CHOKEPOINTS[cp].regions[0]);
  return points.some((p) => nearestCoastKm(s, c.id, p) <= seaReach(c));
}

// Why this leader can't stop a cargo, or null if they can try. At sea it takes a fleet sent to meet it.
export function interceptProblem(s, c, sh) {
  if (!sh || sh.done) return 'That shipment has arrived or been stopped.';
  if ((sh.covert || sh.secret) && !sh.exposed && !cargoHooks.canSeeCargo?.(s, c.id, sh)) return 'We have no report of that cargo.';
  if (sh.seller === c.id || sh.buyer === c.id) return 'That is your own trade.';
  if (allied(s, c.id, sh.buyer) || allied(s, c.id, sh.seller)) return 'You can\'t seize an ally\'s cargo.';
  if (sh.mode === 'sea' && !Object.values(s.fleets ?? {}).some((f) => f.owner === c.id) && !(c.ships + (c.destroyers ?? 0) + c.carriers >= 1)) return 'You need warships to go after it.';
  if (sh.mode === 'land' && !shipmentReach(s, c, sh)) return 'It doesn\'t cross your territory.';
  return null;
}

export function orderIntercept(s, c, { id, how, fleet }) {
  const sh = (s.shipments ?? []).find((x) => x.id === id);
  const why = interceptProblem(s, c, sh);
  if (why) return why;
  if (!['seize', 'sink'].includes(how)) how = 'seize';
  if (sh.mode === 'sea') return 'At sea, send a fleet after it.';
  sh.hunted ??= [];
  if (sh.hunted.some((x) => x.by === c.id)) return 'Your navy is already hunting it.';
  sh.hunted.push({ by: c.id, how });
  return null;
}

function navalStrength(c) {
  return (((c?.ships ?? 0) + (c?.destroyers ?? 0)) * (0.6 + 0.08 * (c?.tech?.naval ?? 4)) + (c?.carriers ?? 0) * 6) * (c?.edge?.ships ?? 1);
}

// Escorts: the buyer's and seller's patrols at the straits on the route, plus a share of their navies
export function escortPower(s, sh) {
  let p = 0;
  for (const id of [sh.buyer, sh.seller]) {
    const c = s.countries[id];
    if (c) p += navalStrength(c) * 0.08;
  }
  for (const cp of sh.straits) {
    for (const [owner, pt] of Object.entries(s.chokepoints[cp].patrols ?? {})) {
      if (pt.mode !== 'escort') continue;
      if ([sh.buyer, sh.seller].some((x) => x === owner || allied(s, x, owner))) p += navalStrength({ ...s.countries[owner], ships: pt.ships, destroyers: 0, carriers: pt.carriers ?? 0 });
    }
  }
  return p;
}

export function stopShipment(s, sh, by, how, where, at) { return stop(s, sh, by, how, where, at); }

function stop(s, sh, by, how, where, at = null) {
  const sea = at ? { sea: at } : {};
  const what = RESOURCE_INFO[sh.res].name.toLowerCase();
  const buyer = s.countries[sh.buyer];
  if (buyer && !sh.deal) { buyer.treasury += sh.cost; book(s, sh.buyer, 'refund', sh.cost); } // the escrow comes back
  const seized = how === 'seize';
  if (seized) putGoods(s, by, sh.res, sh.qty, sh.edge);
  const verb = seized ? 'seized' : 'sank';
  logTrade(s, sh, seized ? 'seized' : 'sunk', by, where);
  if (!(sh.secret || sh.covert) || sh.exposed) news(s, `${nameOf(s, by)} ${verb} a cargo of ${what} from ${nameOf(s, sh.seller)} to ${nameOf(s, sh.buyer)}${where ? ` ${where}` : ''}.`, 'trade', [by, sh.seller, sh.buyer]);
  alert(s, sh.seller, `${nameOf(s, by)} ${verb} your shipment of ${what} to ${nameOf(s, sh.buyer)}${where ? ` ${where}` : ''}. The cargo is lost.`, 'bad', sea);
  alert(s, sh.buyer, `${nameOf(s, by)} ${verb} the shipment of ${what} from ${nameOf(s, sh.seller)} to us${where ? ` ${where}` : ''}.${sh.deal ? '' : ' Our payment was refunded.'}`, 'bad', sea);
  alert(s, by, seized
    ? `Seized: ${lotText(sh.res, sh.qty)} bound for ${nameOf(s, sh.buyer)} from ${nameOf(s, sh.seller)}${where ? ` ${where}` : ''}. ${isArms(sh.res) ? 'They join our forces.' : 'It is in our stockpile.'}`
    : `Sunk: ${/^[aeiou]/.test(cargoOf(sh.res)) ? 'an' : 'a'} ${cargoOf(sh.res)} cargo bound for ${nameOf(s, sh.buyer)} from ${nameOf(s, sh.seller)}${where ? ` ${where}` : ''}.`, 'good', sea);
  // Piracy in peacetime is an outrage
  for (const victim of [sh.buyer, sh.seller]) {
    if (!atWar(s, by, victim)) {
      addRel(s, by, victim, seized ? -18 : -25);
      const t = s.countries[by];
      if (t) t.rep = Math.max(0, t.rep - 3);
    }
  }
  if (!seized && (sh.res === 'oil' || sh.res === 'gas')) news(s, `An oil slick spreads${where ? ` ${where}` : ''} after the attack.`, 'disaster', [by]);
  if (!seized) cargoHooks.sinkWitnesses?.(s, sh, by, where, at);
  for (const id of [sh.buyer, sh.seller]) logCargo(s, id, { res: sh.res, qty: sh.qty, by, how: seized ? 'seized' : 'sunk', from: sh.seller, to: sh.buyer, deal: Boolean(sh.deal), value: sh.cost || sh.payment || 0, where: where ?? null });
  sh.done = true;
}

/* ---------- Straits: closing, tolls, policies and patrols ---------- */

export const TOLLS = [0, 5, 10, 25, 50];

function straitHolders(s, key) {
  return [...new Set(CHOKEPOINTS[key].regions.map((r) => s.regions[r]?.ctrl).filter(Boolean))];
}

export function setToll(s, c, key, rate) {
  const cp = CHOKEPOINTS[key];
  if (!cp) return 'Unknown strait.';
  if (!straitHolders(s, key).includes(c.id)) return `You don't hold the shores of the ${cp.name}.`;
  rate = Number(rate);
  if (!TOLLS.includes(rate)) return 'Pick a toll.';
  const st = s.chokepoints[key];
  if (st.toll && st.toll.by !== c.id) return `Only ${nameOf(s, st.toll.by)} can change or remove its toll.`;
  const before = st.toll?.rate ?? 0;
  st.toll = rate ? { by: c.id, rate, since: st.toll?.by === c.id ? st.toll.since ?? s.week : s.week } : null;
  if (rate > before) {
    news(s, `${c.name} demands a ${rate}% toll from every ship passing through the ${cp.name}.`, 'trade', [c.id]);
    c.rep = Math.max(0, c.rep - rate / 5);
    for (const o of Object.values(s.countries)) if (o.id !== c.id && !allied(s, o.id, c.id)) addRel(s, o.id, c.id, -rate / 4);
  } else if (!rate && before) news(s, `${c.name} drops its toll on the ${cp.name}.`, 'trade', [c.id]);
  return null;
}

export const STRAIT_POLICIES = { pass: 'Let all ships pass', seize: 'Seize enemy cargoes', sink: 'Attack enemy tankers and freighters' };
export function setStraitPolicy(s, c, key, policy) {
  const cp = CHOKEPOINTS[key];
  if (!cp) return 'Unknown strait.';
  if (!straitHolders(s, key).includes(c.id)) return `You don't hold the shores of the ${cp.name}.`;
  if (!STRAIT_POLICIES[policy]) return 'Pick a policy.';
  const st = s.chokepoints[key];
  if (st.policy && st.policy.by !== c.id) return `Only ${nameOf(s, st.policy.by)} can change or remove its policy.`;
  st.policy = policy === 'pass' ? null : { by: c.id, kind: policy };
  if (policy !== 'pass') news(s, `${c.name} threatens ships of its enemies in the ${cp.name}.`, 'war', [c.id]);
  return null;
}

// What a patrol in a strait does. Patrols are fleets sent there (navy.js).
export const PATROL_MODES = { escort: 'Escort our and allied ships', enemies: "Stop our enemies' cargoes", all: 'Stop all traffic (except allies)' };

// Is a nation's trade through this strait blocked by someone's patrol?
export function patrolBlocks(s, key, nationId) {
  for (const [owner, pt] of Object.entries(s.chokepoints[key]?.patrols ?? {})) {
    if (owner === nationId || allied(s, owner, nationId)) continue;
    if (pt.mode === 'all') return owner;
    if (pt.mode === 'enemies' && (atWar(s, owner, nationId) || sanctioning(s, owner, nationId))) return owner;
  }
  return null;
}

/* ---------- The weekly tick ---------- */

export function tradeTick(s) {
  s.shipments ??= [];
  const alreadySailing = new Set(s.shipments);
  // The deal convoys that dock this week (agreements.js reads them to tell a delivery from a loss)
  s.dealArrivals = [];
  for (const st of Object.values(s.chokepoints)) st.patrols ??= {};
  exchangeTick(s);
  for (const sh of s.shipments) {
    if (sh.done) continue;
    if (!alive(s, sh.seller) || !alive(s, sh.buyer)) {
      if (!sh.deal && s.countries[sh.buyer]) {
        s.countries[sh.buyer].treasury += sh.cost;
        book(s, sh.buyer, 'refund', sh.cost);
      }
      sh.done = true;
      logTrade(s, sh, 'cancelled');
      continue;
    }
    // An exchange fill made during this phase has not spent any time in transit yet.
    if (!alreadySailing.has(sh)) continue;
    sh.left -= 1;
    const where = (cp) => `in the ${CHOKEPOINTS[cp].name}`;
    // Orders to hunt it
    for (const h of sh.hunted ?? []) {
      const c = s.countries[h.by];
      if (!c || sh.done || sh.mode !== 'land') continue;
      if (interceptProblem(s, c, sh)) continue;
      const mine = sh.mode === 'land' ? 10 : navalStrength(c) * 0.3;
      const p = sh.mode === 'land' ? 0.95 : clamp(mine / (mine + escortPower(s, sh) + 0.5), 0.15, 0.95);
      if (sh.mode === 'land' || chance(s, p)) stop(s, sh, h.by, h.how, sh.mode === 'land' ? 'at the border' : sh.straits[0] ? where(sh.straits[0]) : 'at sea');
      else {
        alert(s, h.by, `Failed to ${h.how} a ${RESOURCE_INFO[sh.res].name.toLowerCase()} cargo bound for ${nameOf(s, sh.buyer)}: its escorts drove us off.`, 'bad');
      }
    }
    sh.hunted = [];
    if (sh.done) continue;
    if (sh.mode === 'land') {
      for (const t of sh.transit) {
        if (atWar(s, t, sh.buyer) || atWar(s, t, sh.seller)) { stop(s, sh, t, 'seize', 'at the border'); break; }
        if ((sanctioning(s, t, sh.buyer) || sanctioning(s, t, sh.seller)) && chance(s, sh.covert ? 0.08 : 0.4)) { stop(s, sh, t, 'seize', 'at customs'); break; }
      }
    } else {
      // A strait closed after this cargo set out still blocks it when it reaches the route.
      for (const cp of sh.straits) {
        const st = s.chokepoints[cp];
        const by = st?.closedBy;
        if (by && ![sh.buyer, sh.seller].includes(by) && !allied(s, by, sh.buyer) && !allied(s, by, sh.seller)) {
          stop(s, sh, by, 'seize', where(cp));
          break;
        }
      }
      if (sh.done) continue;
      // Blockading fleets and patrols meet the cargo where it actually is (shipping.js); the guns on a strait's
      // shores are another matter
      for (const cp of sh.straits) {
        if (sh.done) break;
        const st = s.chokepoints[cp];
        // The shore's holder
        if (st.policy) {
          const by = st.policy.by;
          if ((atWar(s, by, sh.buyer) || atWar(s, by, sh.seller)) && chance(s, 0.55 / sh.total)) { stop(s, sh, by, st.policy.kind, where(cp)); break; }
        }
      }
      // Sanctions-busting cargoes can be exposed
      if (!sh.done && sh.covert && chance(s, 0.05)) {
        const sanctioner = Object.keys(s.sanctions).filter((k) => s.sanctions[k] && (k.endsWith(`>${sh.buyer}`) || k.endsWith(`>${sh.seller}`))).map((k) => k.split('>')[0]).find((x) => s.countries[x] && navalStrength(s.countries[x]) > 5);
        if (sanctioner) {
          news(s, `Investigators expose a sanctions-busting ${RESOURCE_INFO[sh.res].name.toLowerCase()} trade between ${nameOf(s, sh.seller)} and ${nameOf(s, sh.buyer)} through shell companies.`, 'trade', [sh.seller, sh.buyer]);
          stop(s, sh, sanctioner, 'seize', 'on the high seas');
        }
      }
    }
    if (sh.done || sh.left > 0) continue;
    // An active fleet intercept order stops the cargo before it can be delivered
    if (sh.mode === 'sea') {
      const hunter = Object.values(s.fleets ?? {}).find((f) => f.mission === 'intercept' && f.target === sh.id);
      if (hunter) {
        stop(s, sh, hunter.owner, hunter.how ?? 'seize', 'at sea', sh.x != null && sh.y != null ? [sh.x, sh.y] : null);
        for (const f of Object.values(s.fleets ?? {})) {
          if (f.mission !== 'intercept' || f.target !== sh.id) continue;
          f.mission = 'hold';
          f.target = null;
          f.route = [];
          f.huntLabel = null;
          f.status = 'Holding position after the interception';
        }
        continue;
      }
    }
    deliver(s, sh);
  }
  s.shipments = s.shipments.filter((x) => !x.done);
  straitsTick(s);
}

function deliver(s, sh) {
  putGoods(s, sh.buyer, sh.res, sh.qty, sh.edge);
  // Less the middlemen's cut and the seller's price of anonymity on an exchange trade (a deal's is set below)
  let paid = sh.cost - (sh.fee ?? 0);
  // Tolls along the way
  for (const cp of sh.straits) {
    const toll = s.chokepoints[cp].toll;
    if (!toll || [sh.buyer, sh.seller].includes(toll.by) || allied(s, toll.by, sh.buyer)) continue;
    const fee = sh.cost * toll.rate / 100;
    const b = s.countries[sh.buyer];
    if (b) { b.treasury -= fee; b.tollsPaid = (b.tollsPaid ?? 0) + fee; book(s, sh.buyer, 'tollOut', fee); }
    const t = s.countries[toll.by];
    if (t) { t.treasury += fee; t.tollIncome = (t.tollIncome ?? 0) + fee; book(s, toll.by, 'tollIn', fee); }
  }
  const seller = s.countries[sh.seller];
  if (sh.deal) {
    s.dealArrivals = [...(s.dealArrivals ?? []), sh.id];
    // Paid for on arrival, under the deal's terms
    paid = sh.payment ?? 0;
    const b = s.countries[sh.buyer];
    if (b) b.treasury -= paid;
    book(s, sh.buyer, 'dealOut', paid, sh.res, sh.qty);
    book(s, sh.seller, 'dealIn', paid, sh.res, -sh.qty);
  } else book(s, sh.seller, 'exSell', paid, sh.res, -sh.qty);
  // A computer-run country puts what it earns from weapons into replacing them
  if (seller) seller[isArms(sh.res) && !seller.human ? 'milFunds' : 'treasury'] += paid;
  sh.done = true;
  logTrade(s, sh, 'delivered');
  if (s.countries[sh.buyer]?.human) {
    const sellerName = (sh.secret || sh.covert) && !sh.exposed ? 'an anonymous seller' : nameOf(s, sh.seller);
    alert(s, sh.buyer, `Delivered: ${lotText(sh.res, sh.qty)} from ${sellerName}.${NAVAL.includes(sh.res) ? ' They are in port, ready to join a fleet.' : ''}`, 'good');
  }
}

function straitsTick(s) {
  for (const [key, st] of Object.entries(s.chokepoints)) {
    // A canal earns its holder dues in normal times; closing it forgoes them
    const dues = CHOKEPOINTS[key].transit;
    if (dues) {
      const holder = s.countries[CHOKEPOINTS[key].regions.map((r) => s.regions[r]?.ctrl).find(Boolean)];
      if (holder && !st.closedBy) holder.treasury += dues / 52;
    }
    const holders = straitHolders(s, key);
    if (st.toll && !holders.includes(st.toll.by)) { news(s, `The toll on the ${CHOKEPOINTS[key].name} ends: ${nameOf(s, st.toll.by)} no longer holds its shores.`, 'trade'); st.toll = null; }
    if (st.policy && !holders.includes(st.policy.by)) st.policy = null;
    // Tolls on the general flow of trade through the strait
    if (st.toll) {
      const t = s.countries[st.toll.by];
      const cp = CHOKEPOINTS[key];
      const users = cp.exportCut?.nations ?? cp.importCut?.nations ?? null;
      let flow = 0;
      for (const c of Object.values(s.countries)) {
        if (!alive(s, c.id) || c.id === st.toll.by || allied(s, c.id, st.toll.by)) continue;
        const share = users ? (users.includes(c.id) ? 1 : 0) : 0.12;
        if (!share) continue;
        let traded = 0;
        for (const r of RESOURCES) traded += Math.abs(c.net?.[r] ?? 0) * unitValue(s, r);
        const fee = traded * share * st.toll.rate / 100 * 0.5;
        c.treasury -= fee;
        c.tollsPaid = (c.tollsPaid ?? 0) + fee;
        book(s, c.id, 'tollOut', fee);
        flow += fee;
      }
      if (t) { t.treasury += flow; t.tollIncome = (t.tollIncome ?? 0) + flow; book(s, t.id, 'tollIn', flow); }
    }
  }
}

export { CHOKEPOINTS };

/* ---------- The world's main trade flows (what spies trace) ---------- */

// The world market is one pool, so who ships to whom is estimated (they are not drawn on the map: only real cargoes are): each exporter's sales go to the importers in
// proportion to what they buy, more to nearer ones, never to an enemy, a country it sanctions or one under an oil
// embargo, and not by sea to a neighbour (that trade goes overland). Returns the biggest flows by value:
// [from, to, resource, $ billions a year]. With `into`, every flow into that one country instead (what a spy
// network that traces a country's supplies works out).
export function worldFlows(s, limit = 48, into = null) {
  const live = Object.values(s.countries).filter((c) => !c.exile && c.net);
  // Where each country is: its richest province
  const where = new Map();
  for (const reg of Object.values(s.regions)) {
    const w = where.get(reg.ctrl);
    if (!w || reg.gdp > w.gdp) where.set(reg.ctrl, { gdp: reg.gdp, g: GEO[reg.id] });
  }
  const neighbours = new Map();
  for (const reg of Object.values(s.regions)) {
    for (const id of GEO[reg.id].adj) {
      const b = s.regions[id]?.ctrl;
      if (b && b !== reg.ctrl) (neighbours.get(reg.ctrl) ?? neighbours.set(reg.ctrl, new Set()).get(reg.ctrl)).add(b);
    }
  }
  const blocked = (a, b, r) => atWar(s, a, b) || s.sanctions[`${a}>${b}`] || s.sanctions[`${b}>${a}`] || neighbours.get(a)?.has(b)
    || (r === 'oil' && s.cartel?.embargo?.includes(b) && s.cartel.members?.includes(a));
  const out = [];
  for (const r of RESOURCES) {
    const value = RESOURCE_INFO[r].value * (s.market.price[r] ?? 1); // $B a year per unit of weekly volume
    const sellers = live.filter((c) => (c.net[r] ?? 0) > 0);
    const buyers = live.filter((c) => (c.net[r] ?? 0) < 0);
    const flows = [];
    for (const e of sellers) {
      const pe = where.get(e.id)?.g;
      if (!pe) continue;
      const weights = [];
      let total = 0;
      for (const i of buyers) {
        const pi = where.get(i.id)?.g;
        if (!pi || blocked(e.id, i.id, r)) continue;
        const km = Math.max(800, Math.hypot((pe.lon - pi.lon) * Math.cos(((pe.lat + pi.lat) / 2) * Math.PI / 180), pe.lat - pi.lat) * 111);
        const w = -i.net[r] / Math.sqrt(km);
        weights.push([i.id, w]);
        total += w;
      }
      for (const [to, w] of weights) if (!into || to === into) flows.push([e.id, to, r, e.net[r] * (w / total) * value]);
    }
    flows.sort((a, b) => b[3] - a[3]);
    out.push(...(into ? flows : flows.slice(0, 10)));
  }
  return out.sort((a, b) => b[3] - a[3]).slice(0, limit).map(([a, b, r, v]) => [a, b, r, Math.round(v * 10) / 10]);
}
