// Resource agreements at work: signing one, its deliveries, and cancelling it.
//
// Each delivery sails as a convoy (by sea, or overland to a neighbour) when it falls due: a one-off as soon as it is
// signed, a recurring one every week, two weeks, month, quarter or year. Convoys are cargoes like any other: they
// can be escorted, seized or sunk, and a private agreement's convoys stay hidden. The computer finds the shortest
// way for every seller; a leader who sells can plan a different one (Economy, Trade). The seller pays for shipping,
// the buyer pays for each delivery as it arrives, in money or in goods shipped back the other way. A seller short of
// stock sends what it has; a buyer in default gets nothing until it can pay. Either side can cancel a recurring
// agreement: it costs goodwill, and standing if it was public, unless the other side had let it down.

import { routeFor, cargoRoute, lngOk, ship } from './trade.js';
import { dealEnds, planDealRoute, routeBlocked, shippingCost, secretTradeFound } from './cargo.js';
import { RESOURCE_INFO, isArms } from './data/regions.js';
import { held, takeGoods } from './arms.js';
import { news, alert, nameOf, nation, alive, addRel, nextId, money } from './core.js';
import { dealTerms, periodOf, goodsText, volumeText, newLog, upgradeDeal, ONCE_TRIES, dealSentence, freeToCancel } from './deals.js';

const resName = (r) => RESOURCE_INFO[r]?.name.toLowerCase() ?? r;
const both = (s, t, text, kind = 'info', extra = {}) => { alert(s, t.a, text, kind, extra); alert(s, t.b, text, kind, extra); };
const HISTORY = 12;

export const dealText = (s, t) => dealSentence(t, { seller: t.a, buyer: t.b, name: (id) => nameOf(s, id), money });

/* ---------- Signing ---------- */

// An agreed proposal becomes a standing agreement. Its first delivery is due at once. pkg: the package deal it is
// part of (quiet: the package makes the headline).
export function startDeal(s, p, { pkg = null, quiet = false } = {}) {
  const t = dealTerms(p.terms);
  const buyer = t.seller === p.from ? p.to : p.from;
  const deal = {
    id: nextId(s, 't'), kind: 'deal', a: t.seller, b: buyer, res: t.res, qty: t.qty, every: t.every, times: t.times, left: t.times,
    price: Number(t.price) || 0, pay: t.pay, ...(t.pay === 'goods' ? { payRes: t.payRes, payQty: t.payQty } : {}),
    since: s.week, until: s.week + 99999, next: s.week, secret: Boolean(t.secret), exclusive: Boolean(t.exclusive), proposer: p.from,
    route: null, mode: null, ends: null, sailing: [], log: newLog(), history: [], faults: {}, ...(pkg ? { pkg } : {}),
  };
  s.treaties.push(deal);
  // The way its convoys go, found now so it is on the map at once (a leader who sells can change it)
  ensureRoute(s, deal);
  if (deal.pay === 'goods') ensureRoute(s, backOf(deal));
  if (deal.secret) secretTradeFound(s, { seller: deal.a, buyer: deal.b, res: deal.res, deal: deal.id });
  addRel(s, p.from, p.to, 6);
  // A private agreement makes no headlines: only spies deep inside either government find out
  if (!deal.secret && !quiet) news(s, `${nameOf(s, deal.a)} agrees to ${deal.every === 'once' ? 'send' : 'supply'} ${nameOf(s, deal.b)} ${deal.every === 'once' ? `a shipment of ${resName(deal.res)}` : `with ${resName(deal.res)}`}${deal.pay === 'goods' ? ` in exchange for ${resName(deal.payRes)}` : ''}${deal.exclusive ? ', and no one else' : ''}.`, 'trade', [deal.a, deal.b]);
  if (!deal.route && deal.res === 'gas' && !cargoRoute(s, deal.a, deal.b, 'gas') && routeFor(s, deal.a, deal.b)?.mode === 'sea') {
    // Gas by sea needs LNG terminals at both ends: the convoys wait until there are
    const why = `Our gas can only reach ${nameOf(s, deal.b)} by sea as LNG: ${nameOf(s, deal.a)} needs an export terminal and ${nameOf(s, deal.b)} an import terminal (Market → Oil & pipelines). The deliveries wait until both exist.`;
    for (const x of [deal.a, deal.b]) if (s.countries[x]?.human) alert(s, x, why, 'warn');
  } else if (s.countries[deal.a]?.human && !deal.route) alert(s, deal.a, `No way is open yet for our ${resName(deal.res)} convoys to ${nameOf(s, deal.b)}. They will sail as soon as one is, or plan one yourself (Economy, Trade).`, 'warn', { plan: deal.id });
  return deal;
}

/* ---------- Routes ---------- */

// The goods paid in return travel the other way: the buyer's convoys, along their own route
function backOf(t) {
  t.back ??= { route: null, mode: null, ends: null };
  return Object.assign(t.back, { a: t.b, b: t.a, res: t.payRes, qty: t.payQty });
}

// The route a convoy sails, or null if no way is open. A planned route that has been closed (a strait shut, a war
// along it, a port lost) is planned afresh by the computer.
function ensureRoute(s, t, onReplan) {
  if (t.route) {
    const blocked = routeBlocked(s, t.route, t.a, t.b)
      ?? (t.res === 'gas' && t.route.mode === 'sea' && !lngOk(s, t.a, t.b) ? 'gas crosses the sea only as LNG, and an LNG terminal at one end is gone' : null);
    if (!blocked) return t.route;
    const manual = !t.route.auto;
    t.route = null;
    onReplan?.(blocked, manual);
  }
  const way = cargoRoute(s, t.a, t.b, t.res);
  if (!way) return null;
  t.mode = way.mode;
  t.ends = dealEnds(s, t.a, t.b, way.mode);
  if (!t.ends) return null;
  const plan = planDealRoute(s, t, { auto: true, ends: t.ends });
  if (plan.error) return null;
  t.route = plan;
  return plan;
}

/* ---------- Deliveries ---------- */

// Every week: convoys that have arrived (or been lost), deliveries that fall due, agreements that are complete
export function dealsTick(s) {
  for (const t of s.treaties) {
    if (t.kind !== 'deal') continue;
    if (t.every == null) upgradeDeal(t, s.week);
    t.sailing ??= []; t.log ??= newLog(); t.history ??= []; t.faults ??= {};
    track(s, t);
    if (t.done) {
      if (!t.sailing.length) finish(s, t);
      continue;
    }
    if (!alive(s, t.a) || !alive(s, t.b)) { t.done = true; continue; }
    if (!nation(s, t.a) || !nation(s, t.b) || s.week < (t.next ?? s.week)) continue;
    dispatch(s, t);
  }
}

// What became of the convoys at sea: arrived (paid for on arrival), or stopped on the way
function track(s, t) {
  const list = s.shipments ?? [];
  const keep = [];
  for (const x of t.sailing) {
    const sh = list.find((y) => y.id === x.sh);
    if (sh && !sh.done) { x.left = sh.left; keep.push(x); continue; }
    // Gone from the sea: it docked if the market saw it arrive (a game saved before that was recorded falls back
    // on the news: it docked in its last week, unless someone stopped it)
    const what = ` a cargo of ${resName(x.res ?? t.res)} from ${nameOf(s, x.back ? t.b : t.a)} to ${nameOf(s, x.back ? t.a : t.b)}`;
    const stopped = s.dealArrivals ? !s.dealArrivals.includes(x.sh)
      : Boolean(sh) || x.left > 1 || (s.news ?? []).some((n) => n.w >= s.week - 1 && n.text.includes(what));
    if (x.back) {
      if (!stopped) t.log.got = (t.log.got ?? 0) + x.qty;
      else note(t, s.week, 'lost', x.qty, true);
      continue;
    }
    if (stopped) {
      t.log.lost += 1;
      note(t, s.week, 'lost', x.qty);
    } else {
      t.log.delivered += 1;
      t.log.qty += x.qty;
      t.log.paid += x.pay ?? 0;
      t.log.last = s.week;
      note(t, s.week, 'delivered', x.qty);
    }
  }
  t.sailing = keep;
}

function note(t, w, what, qty, back = false) {
  t.history.push({ w, what, qty: Math.round(qty * 1e4) / 1e4, ...(back ? { back: true } : {}) });
  if (t.history.length > HISTORY) t.history.splice(0, t.history.length - HISTORY);
}

// One side let the agreement down: the other may walk away from it without penalty for a while
function fault(s, t, by, why) {
  t.faults[by] = s.week;
  (t.faultWhy ??= {})[by] = why;
  t.lastFault = { by, week: s.week, why };
}

// One delivery falls due: the seller's convoy sets off with what it has (and the buyer's goods, if it pays in goods)
function dispatch(s, t) {
  const what = resName(t.res);
  const once = t.every === 'once';
  const retry = () => {
    // A one-off waits a little for stock or a route, then is given up
    t.tries = (t.tries ?? 0) + 1;
    if (once && t.tries < ONCE_TRIES) { t.next = s.week + 1; return true; }
    return false;
  };
  const slotDone = () => {
    t.next = s.week + (periodOf(t.every) || 1);
    if (t.left != null) { t.left -= 1; if (t.left <= 0) t.done = true; }
    if (once) t.done = true;
  };
  // A buyer in default, with no money to hand, can't pay: the seller holds the goods back
  const payer = s.countries[t.b];
  if (t.pay === 'money' && t.price > 0 && payer?.defaulted && payer.treasury < t.price) {
    fault(s, t, t.b, 'unpaid');
    note(t, s.week, 'unpaid', 0);
    both(s, t, `No ${what} went from ${nameOf(s, t.a)} to ${nameOf(s, t.b)} this time: ${nameOf(s, t.b)} is in default and can't pay. ${nameOf(s, t.a)} may cancel the agreement without penalty.`, 'warn');
    if (!retry()) slotDone();
    return;
  }
  const route = ensureRoute(s, t, (blocked, manual) => {
    if (manual && s.countries[t.a]?.human) alert(s, t.a, `Our ${what} convoys to ${nameOf(s, t.b)} can't sail the route we planned: ${blocked}. They take the shortest open way instead (change it in Economy, Trade).`, 'warn', { plan: t.id });
  });
  if (!route) {
    if (retry()) return;
    note(t, s.week, 'blocked', 0);
    both(s, t, `No ${what} could leave ${nameOf(s, t.a)} for ${nameOf(s, t.b)} under our agreement: there is no open route.`, 'warn');
    slotDone();
    return;
  }
  const due = t.qty;
  const give = Math.max(0, Math.min(due, held(s, t.a, t.res)));
  if (give <= due * 0.001) {
    if (retry()) return;
    fault(s, t, t.a, 'short');
    t.log.short += due;
    note(t, s.week, 'missed', 0);
    both(s, t, `${nameOf(s, t.a)} had no ${what} to send ${nameOf(s, t.b)} this time (${goodsText(t.res, due)} were due).${once ? ' The one-off agreement lapses.' : ` ${nameOf(s, t.b)} may cancel the agreement without penalty.`}`, 'warn');
    slotDone();
    return;
  }
  // The seller pays to ship it
  const freight = shippingCost(s, t.res, give, route.km, route.mode);
  if (s.countries[t.a]) { s.countries[t.a].treasury -= freight; t.freight = (t.freight ?? 0) + freight; }
  const share = give / due;
  const pay = t.pay === 'money' ? t.price * share : 0;
  const sh = sail(s, t, { from: t.a, to: t.b, res: t.res, qty: give, payment: pay, route });
  takeGoods(s, t.a, t.res, give);
  t.sailing.push({ sh: sh.id, qty: give, pay, left: sh.left });
  t.log.sent += 1;
  t.log.lastSent = s.week;
  if (give < due * 0.999) {
    t.log.short += due - give;
    fault(s, t, t.a, 'short');
    note(t, s.week, 'short', give);
    both(s, t, `${nameOf(s, t.a)} could only send ${goodsText(t.res, give)} of the ${volumeText(t.res, due)} due to ${nameOf(s, t.b)}: it ran short.${once ? '' : ` ${nameOf(s, t.b)} may cancel the agreement without penalty.`}${pay ? ` It pays ${money(pay)} for what arrives.` : ''}`, 'warn');
  }
  if (t.pay === 'goods') payInGoods(s, t, share);
  t.tries = 0;
  slotDone();
}

function sail(s, t, { from, to, res, qty, payment, route }) {
  return ship(s, {
    seller: from, buyer: to, res, qty, cost: 0, deal: t.id, secret: t.secret && !t.exposed, exposed: Boolean(t.exposed), payment,
    route: { mode: route.mode, weeks: route.weeks, straits: route.straits, transit: route.transit }, path: route.pts,
  });
}

// The buyer's side of a barter: its goods sail the other way, as much as it has, and it pays their shipping
function payInGoods(s, t, share) {
  const back = backOf(t);
  const due = isArms(t.payRes) ? Math.max(1, Math.round(t.payQty * share)) : t.payQty * share;
  const give = Math.max(0, Math.min(due, held(s, t.b, t.payRes)));
  const what = resName(t.payRes);
  const route = ensureRoute(s, back);
  if (!route || give <= due * 0.001) {
    fault(s, t, t.b, 'unpaid');
    t.log.owed = (t.log.owed ?? 0) + due;
    both(s, t, `${nameOf(s, t.b)} sent no ${what} in return for its ${resName(t.res)} from ${nameOf(s, t.a)}${route ? ': it has none to send' : ': no way is open'}. ${nameOf(s, t.a)} may cancel the agreement without penalty.`, 'warn');
    return;
  }
  const freight = shippingCost(s, t.payRes, give, route.km, route.mode);
  if (s.countries[t.b]) { s.countries[t.b].treasury -= freight; t.backFreight = (t.backFreight ?? 0) + freight; }
  const sh = sail(s, t, { from: t.b, to: t.a, res: t.payRes, qty: give, payment: 0, route });
  takeGoods(s, t.b, t.payRes, give);
  sh.back = true;
  t.sailing.push({ sh: sh.id, qty: give, left: sh.left, back: true, res: t.payRes });
  if (give < due * 0.999) {
    fault(s, t, t.b, 'unpaid');
    t.log.owed = (t.log.owed ?? 0) + (due - give);
    both(s, t, `${nameOf(s, t.b)} could only send ${goodsText(t.payRes, give)} of the ${volumeText(t.payRes, due)} it owes ${nameOf(s, t.a)} in return. ${nameOf(s, t.a)} may cancel the agreement without penalty.`, 'warn');
  }
}

// Every delivery made and arrived: the agreement is complete
function finish(s, t) {
  t.until = s.week;
  const l = t.log;
  const what = resName(t.res);
  for (const [me, other] of [[t.a, t.b], [t.b, t.a]]) {
    const text = t.every === 'once'
      ? (l.delivered ? `Our one-off ${what} agreement with ${nameOf(s, other)} is complete: ${goodsText(t.res, l.qty)} delivered${l.paid ? ` for ${money(l.paid)}` : ''}.` : `Our one-off ${what} agreement with ${nameOf(s, other)} has lapsed: nothing arrived.`)
      : `Our ${what} agreement with ${nameOf(s, other)} has run its course: ${l.delivered} deliver${l.delivered === 1 ? 'y' : 'ies'}, ${goodsText(t.res, l.qty)}${l.paid ? `, ${money(l.paid)} paid` : ''}${l.lost ? `, ${l.lost} lost on the way` : ''}.`;
    alert(s, me, text, 'info');
  }
}

/* ---------- Cancelling ---------- */

// Cancelling one delivery of a package deal cancels all its deliveries still running, both ways: one side can't keep
// what it gets and stop what it gives. It is free if the other side let any of them down lately. Money, weapons,
// loans and treaties signed with the package stand.
export function cancelDeal(s, c, id) {
  const t = s.treaties.find((x) => x.id === id && x.kind === 'deal');
  if (!t || (t.a !== c.id && t.b !== c.id)) return 'That agreement has ended.';
  if (t.done) return 'Its last delivery is already on its way: the agreement ends when it arrives.';
  const parts = t.pkg ? s.treaties.filter((x) => x.kind === 'deal' && x.pkg === t.pkg && !x.done) : [t];
  const other = t.a === c.id ? t.b : t.a;
  const free = parts.some((x) => freeToCancel(s, x, c.id));
  const open = !t.secret || t.exposed;
  if (!free) {
    addRel(s, c.id, other, -12);
    // Breaking a public agreement costs standing; a private one only the partner's goodwill
    if (open) c.rep = Math.max(0, c.rep - 3);
  }
  s.treaties = s.treaties.filter((x) => !parts.includes(x));
  const faulty = parts.find((x) => freeToCancel(s, x, c.id)) ?? t;
  const what = t.pkg ? `package of ${[...new Set(parts.map((x) => resName(x.res)))].join(' and ')} deliveries` : `${resName(t.res)} agreement`;
  const why = free ? ` after ${nameOf(s, other)} ${faulty.faultWhy?.[other] === 'unpaid' ? 'failed to pay' : 'failed to deliver'}` : '';
  const sailing = parts.some((x) => x.sailing?.length);
  if (open) news(s, `${c.name} cancels its ${what} with ${nameOf(s, other)}${why}.`, 'trade', [c.id, other]);
  alert(s, other, `${c.name} has cancelled our ${what}${why}.${sailing ? ' Convoys already on their way still arrive.' : ''}`, free ? 'warn' : 'bad');
  alert(s, c.id, `We cancelled our ${what} with ${nameOf(s, other)}${free ? ', without penalty: they had let it down' : `. ${nameOf(s, other)} resents it${open ? ', and our standing suffers' : ''}`}.`, free ? 'info' : 'warn');
  return null;
}
