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

import { GOODS, RESOURCE_INFO, isArms } from './data/regions.js';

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
// An amount of goods: weapons only in whole units
const lot = (r, v) => (isArms(r) && v > 0 && Number.isFinite(v) ? Math.max(1, Math.round(v)) : round(v));
// What a stock quantity is in barrels, tonnes or the like
export const toVolume = (r, qty) => (r === 'oil' ? qty * 7 : isArms(r) ? qty : qty / 52);
export const fromVolume = (r, v) => (r === 'oil' ? v / 7 : isArms(r) ? v : v * 52);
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
  if (isArms(r)) return `${Math.round(qty).toLocaleString('en')} ${Math.round(qty) === 1 ? RESOURCE_INFO[r].one : RESOURCE_INFO[r].unit}`;
  const n = volumeNumber(toVolume(r, qty));
  return r === 'chip' ? `${n}% of the world's yearly chips` : `${n} ${volumeUnit(r)}`;
}
const resName = (r) => RESOURCE_INFO[r]?.name.toLowerCase() ?? r;
// "7 million barrels of oil"; chips and weapons are already named
export const goodsText = (r, qty) => (r === 'chip' || isArms(r) ? volumeText(r, qty) : `${volumeText(r, qty)} of ${resName(r)}`);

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
  const out = { seller: t.seller, res: t.res, qty: lot(t.res, Number(t.qty)), every, times, price: pay === 'goods' ? 0 : asking(t.price) ? null : round(Number(t.price)), pay, secret: Boolean(t.secret), exclusive: Boolean(t.exclusive) };
  if (pay === 'goods') { out.payRes = t.payRes; out.payQty = lot(t.payRes, Number(t.payQty)); }
  return out;
}

// Why these terms can't be offered, or null. (Who is at war, and exclusive promises, are checked by the engine.)
export function termsProblem(t) {
  if (!GOODS.includes(t.res)) return 'Pick a resource.';
  if (!FREQUENCIES[t.every]) return 'Pick how often it is delivered: once, every week, every two weeks, month, quarter or year.';
  if (!(t.qty > 0) || !Number.isFinite(t.qty)) return 'Set how much is delivered each time.';
  if (t.times != null && (!(t.times >= 1) || t.times * Math.max(1, periodOf(t.every)) > MAX_DEAL_WEEKS)) return `A fixed agreement runs at most ${MAX_DEAL_WEEKS / 52} years: fewer deliveries, or "until cancelled".`;
  if (t.pay === 'goods') {
    if (!GOODS.includes(t.payRes)) return 'Pick what is given in return.';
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

/* ---------- Packages ---------- */

// A package bundles several parts into one agreement, all signed at once: goods either way (each on its own
// schedule, with money or goods paid for each delivery), money up front, a loan, a handover of weapons, and
// treaties (free trade, a non-aggression pact, military access). Each part names the side that gives it; treaties
// bind both. The package as a whole is public or private.
export const PART_KINDS = ['goods', 'money', 'loan', 'arms', 'fta', 'nap', 'access'];
export const TREATY_PARTS = { fta: 'a free trade agreement', nap: 'a non-aggression pact', access: 'military access' };
export const MAX_PARTS = 8;
// What weapons are worth, in $ billions each (what the factories charge for them)
export const WEAPON_VALUE = { tanks: 0.008, aircraft: 0.1, missiles: 0.004 };
export const WEAPON_NAMES = { tanks: ['tank', 'tanks'], aircraft: ['combat aircraft', 'combat aircraft'], missiles: ['missile', 'missiles'] };
// The interest rate a loan is weighed against: lent for less, it is partly a gift
export const REF_RATE = 5;
// Counter-offers either side can make before one of them has to accept or decline
export const MAX_ROUNDS = 4;
// Proposals that can be answered with a counter-offer, and what a counter-offer can be
export const COUNTERABLE = ['deal', 'loan', 'package', 'fta', 'nap', 'access'];
export const COUNTER_KINDS = ['deal', 'loan', 'package'];

const int = (v) => Math.max(0, Math.round(Number(v) || 0));

// A clean copy of one part
export function partTerms(x) {
  if (!x || typeof x !== 'object') return null;
  switch (x.kind) {
    case 'goods': {
      const d = dealTerms(x);
      delete d.secret;
      return { kind: 'goods', ...d, price: d.price ?? 0 };
    }
    case 'money': return { kind: 'money', from: x.from, amount: round(Number(x.amount)) };
    case 'loan': return { kind: 'loan', from: x.from, amount: round(Number(x.amount)), years: Math.round(Number(x.years)), rate: Math.round(Number(x.rate) * 100) / 100 };
    case 'arms': return { kind: 'arms', from: x.from, tanks: int(x.tanks), aircraft: int(x.aircraft), missiles: int(x.missiles) };
    case 'fta': case 'nap': case 'access': return { kind: x.kind };
    default: return null;
  }
}

// A clean copy of a package's terms
export function packageTerms(t) {
  const parts = (Array.isArray(t?.parts) ? t.parts : []).slice(0, MAX_PARTS).map(partTerms).filter(Boolean);
  return { parts, secret: Boolean(t?.secret) };
}

// Any proposal that can be negotiated, as a package: a resource agreement is one part, a loan another, a treaty a
// third. from is the side proposing it (a loan's lender, unless it names another).
export function asPackage(kind, terms, from) {
  if (kind === 'package') return packageTerms(terms);
  if (kind === 'deal') {
    const d = dealTerms(terms);
    return { parts: [partTerms({ ...d, kind: 'goods' })], secret: d.secret };
  }
  if (kind === 'loan') return { parts: [partTerms({ kind: 'loan', from: terms?.lender ?? from, amount: terms?.amount, years: terms?.years, rate: terms?.rate })], secret: Boolean(terms?.secret) };
  if (TREATY_PARTS[kind]) return { parts: [{ kind }], secret: Boolean(terms?.secret) };
  return { parts: [], secret: false };
}

// The simplest proposal that says the same as a package: one lot of goods is a resource agreement, one loan a
// loan; anything else stays a package
export function fromPackage(pkg) {
  const t = packageTerms(pkg);
  if (t.parts.length === 1 && t.parts[0].kind === 'goods') {
    const { kind, ...d } = t.parts[0];
    void kind;
    return { kind: 'deal', terms: dealTerms({ ...d, secret: t.secret }) };
  }
  if (t.parts.length === 1 && t.parts[0].kind === 'loan') {
    const l = t.parts[0];
    return { kind: 'loan', terms: { lender: l.from, amount: l.amount, years: l.years, rate: l.rate, secret: t.secret } };
  }
  return { kind: 'package', terms: t };
}

const partKey = (p) => (p.kind === 'goods' ? `goods:${p.seller}:${p.res}` : TREATY_PARTS[p.kind] ? p.kind : `${p.kind}:${p.from}`);

// Why a package can't be offered between a and b, or null. (What each side can afford, and who is at war, are
// checked by the engine.)
export function packageProblem(t, a, b) {
  if (!t.parts.length) return 'Add at least one part to the package.';
  const seen = new Set();
  for (const p of t.parts) {
    const key = partKey(p);
    if (seen.has(key)) return p.kind === 'goods' ? 'Put each resource one side sends in one part.' : TREATY_PARTS[p.kind] ? `${TREATY_PARTS[p.kind][0].toUpperCase()}${TREATY_PARTS[p.kind].slice(1)} is in the package twice.` : `Put each side's ${p.kind === 'arms' ? 'weapons' : p.kind} in one part.`;
    seen.add(key);
    const by = p.kind === 'goods' ? p.seller : p.from;
    if (!TREATY_PARTS[p.kind] && by !== a && by !== b) return 'Choose which side gives each part.';
    if (p.kind === 'goods') {
      const bad = termsProblem(p);
      if (bad) return bad;
    } else if (p.kind === 'money') {
      if (!(p.amount > 0) || !Number.isFinite(p.amount)) return 'Set how much money is paid up front.';
    } else if (p.kind === 'loan') {
      if (!(p.amount > 0) || !Number.isFinite(p.amount)) return 'Set how much is lent.';
      if (!(p.years >= 1 && p.years <= 30) || !(p.rate >= 0 && p.rate <= 25)) return 'Loans run 1 to 30 years at 0–25% interest.';
    } else if (p.kind === 'arms') {
      if (!(p.tanks + p.aircraft + p.missiles > 0)) return 'Set how many tanks, aircraft or missiles are handed over.';
    }
  }
  return null;
}

/* ---------- Packages in plain English ---------- */

const listText = (xs) => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
export const weaponsText = (p) => listText(['tanks', 'aircraft', 'missiles'].filter((k) => p[k] > 0).map((k) => `${p[k].toLocaleString('en')} ${WEAPON_NAMES[k][p[k] === 1 ? 0 : 1]}`)) || 'no weapons yet';

// One part, in a clause: "Saudi Arabia sends Japan 14 million barrels of oil every month, 12 deliveries, for $1.0
// billion a delivery". a and b are the two sides.
export function partText(p, { a, b, name, money }) {
  const other = (id) => (id === a ? b : a);
  switch (p.kind) {
    case 'goods': {
      const pay = p.pay === 'goods' ? `, for ${goodsText(p.payRes, p.payQty)} in return` : p.price > 0 ? `, for ${money(Number(p.price))}${p.every === 'once' ? '' : ' a delivery'}` : '';
      return `${name(p.seller)} sends ${name(other(p.seller))} ${goodsText(p.res, p.qty)} ${scheduleText(p)}${pay}${p.exclusive ? ' (and sells it to no one else)' : ''}`;
    }
    case 'money': return `${name(p.from)} pays ${name(other(p.from))} ${money(p.amount)} up front`;
    case 'loan': return `${name(p.from)} lends ${name(other(p.from))} ${money(p.amount)} over ${p.years} year${p.years === 1 ? '' : 's'} at ${p.rate}%`;
    case 'arms': return `${name(p.from)} hands ${name(other(p.from))} ${weaponsText(p)}`;
    default: return TREATY_PARTS[p.kind] ?? p.kind;
  }
}

// The whole package in one sentence: what each side gives, then the treaties the two sign
export function packageSentence(t, { a, b, name, money }) {
  const clauses = t.parts.filter((p) => !TREATY_PARTS[p.kind]).map((p) => partText(p, { a, b, name, money }));
  const treaties = t.parts.filter((p) => TREATY_PARTS[p.kind]).map((p) => (p.kind === 'access' ? 'grant each other military access' : `sign ${TREATY_PARTS[p.kind]}`));
  if (treaties.length) clauses.push(`${clauses.length ? 'and ' : ''}the two ${listText(treaties)}`);
  const text = clauses.length > 2 ? clauses.join('; ') : clauses.join(clauses[1]?.startsWith('and ') ? ', ' : '; ');
  return t.secret ? `${text} (in private)` : text;
}

/* ---------- What a package is worth to each side ---------- */

// Deliveries a part is weighed over: all of them, or a year's worth if it runs until cancelled
export const deliveriesCounted = (p) => (p.every === 'once' ? 1 : p.times ?? deliveriesAYear(p.every));
export const weaponsValue = (p) => p.tanks * WEAPON_VALUE.tanks + p.aircraft * WEAPON_VALUE.aircraft + p.missiles * WEAPON_VALUE.missiles;
// The interest a loan saves the borrower against the going rate (a loan at more than the going rate costs it)
export const loanGift = (p) => p.amount * ((REF_RATE - p.rate) / 100) * p.years * 0.5;

// What one side gives and gets under a package, at world prices, in $ billions. Treaties have no price.
export function packageBalance(s, t, side) {
  let give = 0;
  let get = 0;
  for (const p of t.parts) {
    if (p.kind === 'goods') {
      const n = deliveriesCounted(p);
      const goods = marketValue(s, p.res, p.qty) * n;
      const pay = (p.pay === 'goods' ? marketValue(s, p.payRes, p.payQty) : Number(p.price) || 0) * n;
      if (p.seller === side) { give += goods; get += pay; } else { get += goods; give += pay; }
    } else if (p.kind === 'money') {
      if (p.from === side) give += p.amount; else get += p.amount;
    } else if (p.kind === 'loan') {
      const gift = loanGift(p);
      const lender = p.from === side;
      if (gift >= 0) { if (lender) give += gift; else get += gift; } else if (lender) get -= gift; else give -= gift;
    } else if (p.kind === 'arms') {
      if (p.from === side) give += weaponsValue(p); else get += weaponsValue(p);
    }
  }
  return { give, get };
}

// Whether a package is fair to one side: 'fair', 'give' (it gives more) or 'get' (it gets more), within a tenth
export function balanceOf({ give, get }) {
  const big = Math.max(give, get);
  if (big < 1e-6 || Math.abs(get - give) <= big * 0.1) return 'fair';
  return give > get ? 'give' : 'get';
}

/* ---------- Counter-offers ---------- */

// What changed between two versions of a package, in short phrases ("price $1.0 billion → $1.1 billion a delivery")
export function packageChanges(before, after, { a, b, name, money }) {
  const old = new Map(before.parts.map((p) => [partKey(p), p]));
  const now = new Map(after.parts.map((p) => [partKey(p), p]));
  const out = [];
  const what = (p) => (p.kind === 'goods' ? resName(p.res) : p.kind === 'money' ? 'money up front' : p.kind === 'arms' ? 'weapons' : p.kind);
  for (const [key, p] of now) {
    const q = old.get(key);
    if (!q) { out.push(`adds: ${partText(p, { a, b, name, money })}`); continue; }
    if (p.kind === 'goods') {
      if (p.qty !== q.qty) out.push(`${what(p)} ${volumeText(p.res, q.qty)} → ${volumeText(p.res, p.qty)} a delivery`);
      if (p.every !== q.every || p.times !== q.times) out.push(`${what(p)} ${scheduleText(q)} → ${scheduleText(p)}`);
      if (p.pay !== q.pay || p.price !== q.price || p.payQty !== q.payQty || p.payRes !== q.payRes) {
        const pay = (x) => (x.pay === 'goods' ? goodsText(x.payRes, x.payQty) : money(Number(x.price) || 0));
        out.push(`price ${pay(q)} → ${pay(p)}${p.every === 'once' ? '' : ' a delivery'}`);
      }
      if (p.exclusive !== q.exclusive) out.push(p.exclusive ? 'made exclusive' : 'no longer exclusive');
    } else if (p.kind === 'money' && p.amount !== q.amount) out.push(`money up front ${money(q.amount)} → ${money(p.amount)}`);
    else if (p.kind === 'loan') {
      if (p.amount !== q.amount) out.push(`loan ${money(q.amount)} → ${money(p.amount)}`);
      if (p.rate !== q.rate) out.push(`interest ${q.rate}% → ${p.rate}%`);
      if (p.years !== q.years) out.push(`repaid over ${q.years} → ${p.years} years`);
    } else if (p.kind === 'arms' && weaponsText(p) !== weaponsText(q)) out.push(`weapons: ${weaponsText(q)} → ${weaponsText(p)}`);
  }
  for (const [key, q] of old) if (!now.has(key)) out.push(`drops: ${partText(q, { a, b, name, money })}`);
  if (before.secret !== after.secret) out.push(after.secret ? 'made private' : 'made public');
  return out;
}
