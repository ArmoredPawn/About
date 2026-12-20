// Resource agreements: the terms, in plain numbers and plain English. Pure helpers, shared by the engine and the
// browser (nothing here changes the game).
//
// One country (the seller) sends another (the buyer) so much of a resource, once or on a schedule: every week, two
// weeks, month, quarter or year. The buyer pays for each delivery as it arrives, in money or in goods of its own
// (shipped back the other way). A recurring agreement runs for a set number of deliveries or until either side
// cancels it. Any agreement can be public or private, and the seller can promise the resource to no one else.
//
// Quantities are kept the way stockpiles are: in weeks of a yearly rate (oil in weeks of a million barrels a day).
// People think in barrels and tonnes, so the dialogs show volumes instead (toVolume / fromVolume).

import { RESOURCES, RESOURCE_INFO } from './data/regions.js';

export const FREQUENCIES = {
  once: { name: 'Once', short: 'once', weeks: 0, each: 'once' },
  week: { name: 'Every week', short: 'weekly', weeks: 1, each: 'every week' },
  fortnight: { name: 'Every 2 weeks', short: 'fortnightly', weeks: 2, each: 'every two weeks' },
  month: { name: 'Every month', short: 'monthly', weeks: 4, each: 'every month' },
  quarter: { name: 'Every quarter', short: 'quarterly', weeks: 13, each: 'every quarter' },
  year: { name: 'Every year', short: 'yearly', weeks: 52, each: 'every year' },
};
export const FREQUENCY_KEYS = Object.keys(FREQUENCIES);
// A fixed-length agreement runs at most ten years
export const MAX_DEAL_WEEKS = 520;
// A one-off that can't sail (no stock, no open route) is tried again every week for this long, then given up
export const ONCE_TRIES = 4;

// Weeks between deliveries (0 for a one-off)
export const periodOf = (every) => FREQUENCIES[every]?.weeks ?? 0;
// Deliveries a year
export const deliveriesAYear = (every) => (periodOf(every) ? 52 / periodOf(every) : 1);

/* ---------- Volumes ---------- */

const round = (v) => Math.round(v * 1e4) / 1e4;
// What a stock quantity is in barrels, tonnes or the like
export const toVolume = (r, qty) => (r === 'oil' ? qty * 7 : qty / 52);
export const fromVolume = (r, v) => (r === 'oil' ? v / 7 : v * 52);
export function volumeUnit(r) {
  if (r === 'oil') return 'million barrels';
  if (r === 'chip') return '% of the world\'s yearly chips';
  return RESOURCE_INFO[r]?.unit ?? '';
}
export function volumeNumber(v) {
  const a = Math.abs(v);
  if (a >= 100) return Math.round(v).toLocaleString('en');
  if (a >= 10) return v.toFixed(0);
  if (a >= 1) return v.toFixed(1).replace(/\.0$/, '');
  if (a >= 0.01) return v.toFixed(2).replace(/0$/, '');
  if (a === 0) return '0';
  return v.toPrecision(1);
}
export function volumeText(r, qty) {
  const n = volumeNumber(toVolume(r, qty));
  return r === 'chip' ? `${n}% of the world's yearly chips` : `${n} ${volumeUnit(r)}`;
}
const resName = (r) => RESOURCE_INFO[r]?.name.toLowerCase() ?? r;
// "7 million barrels of oil"; chips are already named
export const goodsText = (r, qty) => (r === 'chip' ? volumeText(r, qty) : `${volumeText(r, qty)} of ${resName(r)}`);

/* ---------- Value ---------- */

// The world price of one unit of stock, in $ billions (works on the game or on a leader's view of it)
export const unitValue = (s, r) => ((RESOURCE_INFO[r]?.value ?? 0) / 52) * (s?.market?.price?.[r] ?? 1);
export const marketValue = (s, r, qty) => Number(qty) * unitValue(s, r);

/* ---------- Terms ---------- */

const asking = (price) => price == null || price === '';

// A clean copy of an agreement's terms: known keys only, numbers as numbers. Terms in the old shape (a yearly
// amount and price, for so many weeks, with a convoy every two weeks) become the same thing every two weeks.
export function dealTerms(t) {
  if (!t || typeof t !== 'object') return {};
  if (t.every == null && t.weeks != null) {
    const out = { seller: t.seller, res: t.res, qty: round(Number(t.qty) * 2), every: 'fortnight', times: Math.max(1, Math.ceil(Number(t.weeks) / 2)), price: asking(t.price) ? null : round(Number(t.price) / 26), pay: 'money', secret: Boolean(t.secret), exclusive: Boolean(t.exclusive) };
    return out;
  }
  const every = String(t.every ?? '');
  const pay = t.pay === 'goods' ? 'goods' : 'money';
  const times = every === 'once' ? 1 : t.times == null || t.times === '' || Number(t.times) <= 0 ? null : Math.round(Number(t.times));
  const out = { seller: t.seller, res: t.res, qty: round(Number(t.qty)), every, times, price: pay === 'goods' ? 0 : asking(t.price) ? null : round(Number(t.price)), pay, secret: Boolean(t.secret), exclusive: Boolean(t.exclusive) };
  if (pay === 'goods') { out.payRes = t.payRes; out.payQty = round(Number(t.payQty)); }
  return out;
}

// Why these terms can't be offered, or null. (Who is at war, and exclusive promises, are checked by the engine.)
export function termsProblem(t) {
  if (!RESOURCES.includes(t.res)) return 'Pick a resource.';
  if (!FREQUENCIES[t.every]) return 'Pick how often it is delivered: once, every week, every two weeks, month, quarter or year.';
  if (!(t.qty > 0) || !Number.isFinite(t.qty)) return 'Set how much is delivered each time.';
  if (t.times != null && (!(t.times >= 1) || t.times * Math.max(1, periodOf(t.every)) > MAX_DEAL_WEEKS)) return `A fixed agreement runs at most ${MAX_DEAL_WEEKS / 52} years: fewer deliveries, or "until cancelled".`;
  if (t.pay === 'goods') {
    if (!RESOURCES.includes(t.payRes)) return 'Pick what is given in return.';
    if (t.payRes === t.res) return 'Goods in return must be a different resource.';
    if (!(t.payQty > 0) || !Number.isFinite(t.payQty)) return 'Set how much is given in return each time.';
  } else if (!asking(t.price) && !(t.price >= 0 && Number.isFinite(t.price))) return 'Set a price for each delivery.';
  return null;
}

/* ---------- In plain English ---------- */

// How often and how long: "every month, 12 deliveries" / "every month until cancelled" / "once"
export function scheduleText(t) {
  if (t.every === 'once') return 'once';
  const f = FREQUENCIES[t.every]?.each ?? t.every;
  return t.times == null ? `${f} until cancelled` : `${f}, ${t.times} deliver${t.times === 1 ? 'y' : 'ies'}`;
}
// What is paid for each delivery
export function paymentText(t, money, priceBy) {
  if (t.pay === 'goods') return `for ${goodsText(t.payRes, t.payQty)} in return`;
  if (asking(t.price)) return `at a price ${priceBy} names`;
  return `for ${money(Number(t.price))}${t.every === 'once' ? '' : ' a delivery'}`;
}
// The whole agreement in one sentence. name(id) and money(b) come from whoever is writing it.
export function dealSentence(t, { seller, buyer, name, money }) {
  const parts = `${name(seller)} sends ${name(buyer)} ${goodsText(t.res, t.qty)} ${scheduleText(t)}, ${paymentText(t, money, name(seller))}`;
  const extra = [t.exclusive ? `${name(seller)} sells it to no one else` : null, t.secret ? 'in private' : null].filter(Boolean);
  return extra.length ? `${parts} (${extra.join(', ')})` : parts;
}
// A year's worth, in money (goods in return valued at world prices)
export function yearlyPrice(s, t) {
  if (t.every == null) return Number(t.price) || 0; // the old shape: a yearly price
  const each = t.pay === 'goods' ? marketValue(s, t.payRes, t.payQty) : Number(t.price) || 0;
  return each * deliveriesAYear(t.every);
}

/* ---------- Letting each other down ---------- */

// How long a failure by one side (nothing or too little sent, no payment) lets the other walk away without paying
// for it
export const graceWeeks = (t) => Math.max(8, 2 * periodOf(t.every));
// Whether this side can cancel without penalty: the other side let the agreement down lately
export function freeToCancel(s, t, cid) {
  const other = cid === t.a ? t.b : t.a;
  const at = t.faults?.[other];
  return at != null && s.week - at <= graceWeeks(t);
}

/* ---------- Old saves ---------- */

// An agreement signed before deliveries had a schedule (a yearly amount and price, a convoy every two weeks, for so
// many weeks): the same thing, every two weeks, for the deliveries it had left
export function upgradeDeal(t, week) {
  if (t.kind !== 'deal' || t.every != null) return t;
  const lastConvoy = t.lastConvoy ?? t.since - 2;
  const left = Math.max(1, Math.ceil(((t.until ?? week + 2) - Math.max(week, lastConvoy + 2)) / 2));
  Object.assign(t, {
    qty: round(Number(t.qty) * 2), price: round((Number(t.price) || 0) / 26), every: 'fortnight', times: left, left, pay: 'money',
    next: Math.max(week, lastConvoy + 2), until: week + 99999, sailing: [], log: newLog(), history: [], faults: {},
  });
  if (t.route) t.route.auto ??= false;
  delete t.lastConvoy;
  return t;
}

export const newLog = () => ({ sent: 0, delivered: 0, lost: 0, qty: 0, paid: 0, got: 0, short: 0, last: null });
