// Countries no player leads. They run sensible budgets, trade, build alliances, spy on their rivals, judge
// proposals on their merits and honour their alliances. Invaded, they fight with everything they have:
// mobilising, conscripting, drafting reserves and calling on friends. Strong, ambitious and unhappy with a
// weak neighbour, some (autocracies above all) plan wars of their own. Facing revolution at home, they make a
// separate peace, as Russia did at Brest-Litovsk.

import { GEO } from './data/geo.js';
import { RESOURCES, RESOURCE_INFO } from './data/regions.js';
import {
  clamp, rand, chance, pick, alive, atWar, allied, enemiesOf, rel, nameOf, nation, alliancesOf, treaty, addRel, news,
  sanctioning, warBetween, friendlyGround, onSameSide, alert,
} from './core.js';
import { PROVINCES } from './data/regions.js';
import { aiDoctrine } from './doctrine.js';
import { BUILD, PROJECT_WEEKS, maxOrders, maxProjects, costFactor, debtRatio, debtLimit, navalPower, upkeep, lineProblem, hasLine, LINE_SETUP } from './economy.js';
import { aiSupplyLines } from './military.js';
import { createArmy, orderArmy, freeForces, garrisons, defenceEstimate, armyAttackEstimate, route, setAirCampaign, missileStrike, settleMinor, breakOut, setAirlift, regionName, MAX_ARMIES, CONTACT, holdFactor, terrainOf, zocOf } from './military.js';
import { CELLS_OF, holderAt, neighbours4, isLand, cellX, cellY, cellAt, regionAt, provinceCell, dist } from './land.js';
import { aiNavy, PORTS, controlAt, mapDistance, KM_PER_PX, OFF_COAST } from './navy.js';
import { aiPeoples } from './peoples.js';
import { aiAid } from './proxy.js';
import { aiEnergy } from './energy.js';
import { aiClimate } from './climate.js';
import { aiSpace } from './space.js';
import { respond, counter, propose, makePeace, setTariff, setChokepoint, declareWar, createAlliance } from './diplomacy.js';
import { CONSCRIPTION, setConscription, handleProtest, handleUprising, neighbours, makeWarCase } from './government.js';
import { plant, initSpies } from './spies.js';
import { startResearch, projectCost, maxResearch } from './science.js';
import { setStraitPolicy, spareOf, cargoRoute, readying } from './trade.js';
import { isArms, armsRefusal } from './arms.js';
import {
  dealTerms, marketValue, unitValue, periodOf, deliveriesAYear, packageTerms, asPackage, fromPackage, deliveriesCounted, weaponsValue,
  MAX_ROUNDS, MAX_DEAL_WEEKS, TREATY_PARTS,
} from './deals.js';
import { CHOKEPOINTS } from './data/world.js';
import { aiFinance } from './finance.js';
import { aiCoups } from './coups.js';
import { railPlan, startRail } from './rail.js';

export function militaryPower(s, id) {
  const c = s.countries[id];
  if (!c) {
    const m = s.minors[id];
    return m ? m.troops * 0.55 : 0;
  }
  return (c.troops + c.tanks * 0.05) * (0.6 + 0.08 * c.tech.army) + c.aircraft * 0.6 * (0.6 + 0.08 * c.tech.air) + navalPower(c) * 2;
}

// Share of a nation's people living under enemy occupation
export function lostShare(s, id) {
  let lost = 0;
  let total = 0;
  for (const reg of Object.values(s.regions)) {
    if (reg.owner !== id) continue;
    total += reg.pop + 0.1;
    if (reg.ctrl !== id) lost += reg.pop + 0.1;
  }
  return total ? lost / total : 0;
}

export function aiTick(s) {
  const gar = garrisons(s);
  for (const c of Object.values(s.countries)) {
    if (c.human || !alive(s, c.id)) continue;
    answerProposals(s, c);
    if ((s.week + c.ai.next) % 4 === 0) { economy(s, c); homeFront(s, c); aiPeoples(s, c); offerDeals(s, c); }
    if ((s.week + c.ai.next) % 4 === 1) aiEnergy(s, c);
    if ((s.week + c.ai.next) % 4 === 3) { aiFinance(s, c); aiCoups(s, c); }
    if ((s.week + c.ai.next) % 26 === 7) aiClimate(s, c);
    if ((s.week + c.ai.next) % 8 === 6) aiSpace(s, c);
    if (enemiesOf(s, c.id).size) { war(s, c, gar); aiSupplyLines(s, c); }
    if ((s.week + c.ai.next) % 8 === 2) aiDoctrine(s, c);
    else {
      if (c.mob > 0 && (s.week + c.ai.next) % 8 === 0) c.mob -= 1;
      if ((s.week + c.ai.next) % 8 === 0 && c.conscription && CONSCRIPTION[c.conscription].level > CONSCRIPTION[c.base.conscription].level && (c.threat?.value ?? 0) < 0.4) setConscription(s, c, c.base.conscription);
      if ((s.week + c.ai.next) % 4 === 2) ambition(s, c, gar);
    }
    if ((s.week + c.ai.next) % 8 === 5) standing(s, c);
    if ((s.week + c.ai.next) % 8 === 3) aiAid(s, c);
    aiNavy(s, c);
  }
  for (const m of Object.values(s.minors)) {
    if (m.pendingSettle && m.pendingSettle.until <= s.week) settleMinor(s, m.pendingSettle.by, m.id, 'puppet');
  }
}

/* ---------- Budgets ---------- */

function economy(s, c) {
  const b = c.base;
  // Keep the deficit near where it started, and tighter as debt nears what the markets will bear: raise taxes a
  // little and trim civil spending. In good times, give some back.
  const ratio = debtRatio(c) / debtLimit(c);
  const target = Math.min(Math.max(1.5, b.deficit ?? 3), ratio > 0.8 ? 1.5 : ratio > 0.6 ? 3 : 4);
  const over = (c.deficit ?? 0) - target;
  const atWarNow = enemiesOf(s, c.id).size > 0;
  if (over > 0.5 && !(atWarNow && ratio < 0.9)) {
    if (c.tax < b.tax + 6) c.tax = Math.round((c.tax + Math.min(0.6, over * 0.15)) * 10) / 10;
    if (over > 1.5) for (const k of ['infra', 'edu', 'health', 'research', 'welfare']) c.spend[k] = Math.round(c.spend[k] * 0.985 * 100) / 100;
  } else if (over < -1.5 && ratio < 0.5) {
    if (c.tax > b.tax - 3) c.tax = Math.round((c.tax - 0.3) * 10) / 10;
    for (const k of ['infra', 'edu', 'health', 'research', 'welfare']) if (c.spend[k] < b.spend[k]) c.spend[k] = Math.round(Math.min(b.spend[k], c.spend[k] * 1.01) * 100) / 100;
  }
  if (c.infl > b.infl + 3) c.rate = Math.round((c.rate + 0.5) * 100) / 100;
  else if (c.infl < b.infl + 0.5 && c.growth < c.trend - 1 && c.rate > 0.25) c.rate = Math.round((c.rate - 0.25) * 100) / 100;
  const atWar_ = enemiesOf(s, c.id).size > 0;
  // Pay for the forces we have; in peacetime, send home what the economy can't carry
  const upkeepShare = upkeep(s, c) * 52 / Math.max(0.1, c.gdp) * 100;
  const wantDefence = atWar_ ? Math.min(Math.max(b.spend.defence * 2 + 2, upkeepShare * 1.05), 12) : Math.max(b.spend.defence, Math.min(upkeepShare * 1.05, b.spend.defence + 2));
  c.spend.defence = Math.round((c.spend.defence + clamp(wantDefence - c.spend.defence, -0.3, 0.6)) * 10) / 10;
  if (!atWar_ && upkeepShare > c.spend.defence * 1.1 && c.mob === 0) {
    // After a war, a country that can't pay for its army ends the draft and sends the conscripts home
    if (CONSCRIPTION[c.conscription]?.level > CONSCRIPTION[b.conscription]?.level) setConscription(s, c, b.conscription);
    const cut = Math.min(upkeepShare > c.spend.defence * 2 ? 0.08 : 0.03, 1 - c.spend.defence * 1.05 / upkeepShare);
    const free = freeForces(s, c);
    let go = c.troops * cut;
    const fromFree = Math.min(free.troops, go);
    go -= fromFree;
    // Army groups at home in peacetime are thinned out too
    let fromArmies = 0;
    if (go > 0) {
      const mine = Object.values(s.armies).filter((a) => a.owner === c.id && !a.sea);
      const inArmies = mine.reduce((t, a) => t + a.troops, 0);
      for (const a of mine) {
        const before = a.troops;
        a.troops = Math.max(1, a.troops * (1 - Math.min(0.5, go / Math.max(1, inArmies))));
        fromArmies += before - a.troops;
      }
    }
    const sent = fromFree + fromArmies;
    if (sent > 0) { c.troops -= sent; c.reserves += sent * 0.5; }
  }

  // Buy equipment with spare defence money
  // Only what the defence budget can also keep up afterwards (a microstate doesn't buy a 10,000-man brigade)
  const roomToGrow = upkeepShare < c.spend.defence * 0.8;
  if (c.milFunds > c.gdp * 0.004 && c.queue.length < maxOrders(c) && (roomToGrow || atWar_)) {
    // At war with a navy: destroyers to fight its fleets
    const navalWar = atWar_ && [...enemiesOf(s, c.id)].some((e) => (s.countries[e]?.ships ?? 0) + (s.countries[e]?.destroyers ?? 0) >= 5);
    const options = (atWar_ ? ['tanks', 'tanks', 'troops', 'aircraft', 'missiles', ...(navalWar ? ['destroyers', 'destroyers'] : [])] : ['tanks', 'aircraft', 'missiles', 'ships', 'destroyers', 'troops'])
      .filter((k) => k !== 'troops' || BUILD.troops.batch <= Math.max(5, c.troops * 0.2))
      // Only what its factories can make (or can be tooled up to make)
      .filter((k) => !lineProblem(c, k, Object.values(s.regions).some((r) => r.ctrl === c.id && GEO[r.id]?.coast)));
    const kind = pick(s, options);
    const cost = kind ? BUILD[kind].cost * costFactor(c) * (hasLine(c, kind) ? 1 : LINE_SETUP) : Infinity;
    if (c.milFunds >= cost) {
      c.milFunds -= cost;
      if (!hasLine(c, kind)) c.lines = { ...(c.lines ?? {}), [kind]: true };
      c.queue.push({ id: `q${s.nextId++}`, kind, qty: BUILD[kind].batch, left: BUILD[kind].weeks, total: BUILD[kind].weeks });
    }
  }
  // Develop untapped resources now and then
  if (!atWar_ && c.treasury > c.gdp * 0.03 && c.projects.length < maxProjects(c) && chance(s, 0.25)) {
    const sites = [];
    for (const reg of Object.values(s.regions)) {
      if (reg.owner !== c.id || reg.ctrl !== c.id) continue;
      for (const [r, [cur, pot]] of Object.entries(reg.res)) if (pot > cur && !c.projects.some((p) => p.region === reg.id && p.res === r)) sites.push([reg, r, pot - cur]);
    }
    if (sites.length) {
      const [reg, r, delta] = pick(s, sites);
      const cost = delta * RESOURCE_INFO[r].value * 0.8 * costFactor(c);
      if (c.treasury > cost * 2) {
        c.treasury -= cost;
        c.projects.push({ id: `pj${s.nextId++}`, kind: 'develop', region: reg.id, res: r, left: PROJECT_WEEKS[r], total: PROJECT_WEEKS[r] });
      }
    }
  }
  // Railways now and then, sooner with a war on (troops to move): a railway network first, then high-speed rail
  // for the rich and advanced
  // (checked every four weeks: about once a year and a quarter in peace, every half year at war)
  if (!c.railway && chance(s, atWar_ ? 0.15 : 0.06)) {
    const level = railPlan(s, c, 1).provinces ? 1 : c.tech.industry >= 6 && !atWar_ ? 2 : 0;
    const plan = level ? railPlan(s, c, level) : null;
    if (plan?.provinces && c.treasury > plan.cost * 0.5 && debtRatio(c) < debtLimit(c) * 0.8) startRail(s, c, level);
  }
  // Tit-for-tat on tariffs
  for (const [key, level] of Object.entries(s.tariffs)) {
    const [a, b2] = key.split('>');
    if (b2 === c.id && (s.tariffs[`${c.id}>${a}`] ?? 0) < level && chance(s, 0.6)) setTariff(s, c, a, level);
  }
}

/* ---------- Proposals ---------- */

// Each proposal waiting for us: accepted, declined, or (a resource agreement, a loan or a package that is close
// but not good enough) answered with terms we would accept
function answerProposals(s, c) {
  for (const p of Object.values(s.proposals)) {
    if (p.to !== c.id) continue;
    if (s.week - p.week < 1 && p.kind !== 'callToArms') continue; // a week to think it over
    const answer = NEGOTIATE[p.kind]?.(s, c, p) ?? { yes: judge(s, c, p) };
    if (answer.counter && (p.round ?? 0) < MAX_ROUNDS && !counter(s, c.id, p.id, answer.counter)) continue;
    respond(s, c.id, p.id, Boolean(answer.yes));
  }
}

function judge(s, c, p) {
  const r = rel(s, c.id, p.from);
  const t = p.terms;
  switch (p.kind) {
    // A new alliance of the two of us: as for joining one, among friends
    case 'pact': {
      if (t.kind === 'military' && alliancesOf(s, c.id, 'military').length >= 2) return false;
      return r >= (t.kind === 'military' ? 45 : 20) && !atWar(s, c.id, p.from);
    }
    case 'alliance': {
      const al = s.alliances[t.alliance];
      if (!al) return false;
      const dislike = al.members.some((m) => rel(s, c.id, m) < -20 || atWar(s, c.id, m));
      // Countries don't sign up to every pact going
      if (al.kind === 'military' && alliancesOf(s, c.id, 'military').length >= 2) return false;
      // Neighbours band together in their own region's trade bloc from neutral terms; anything else needs friendship
      return !dislike && r >= (al.kind === 'military' ? 45 : al.name === c.bloc ? 0 : 20);
    }
    case 'fta': return r >= 5 && !sanctioning(s, c.id, p.from) && !sanctioning(s, p.from, c.id) && !(c.minor && s.treaties.filter((t) => t.kind === 'fta' && (t.a === c.id || t.b === c.id)).length >= 4);
    case 'nap': return r >= -30;
    case 'access': return r >= 40;
    case 'loan': return r >= -10 && (c.treasury < c.gdp * 0.02 || (c.deficit ?? 0) > 5) && t.rate <= c.bond + 1.5;
    case 'peace': return judgePeace(s, c, p);
    case 'joinWar': {
      const enemy = t.enemy;
      return r >= 60 && rel(s, c.id, enemy) <= -40 && militaryPower(s, c.id) > militaryPower(s, enemy) * 0.4;
    }
    default: return false;
  }
}

/* ---------- Bargaining ---------- */

const YES = { yes: true };
const NO = { yes: false };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// How a computer-run country bargains with another: kinder to friends and harder on rivals, autocracies haggle
// hardest, and a country short of money settles for less
function temper(s, c, other) {
  const r = rel(s, c.id, other);
  return {
    r,
    warm: r >= 50 ? 0.05 : r >= 25 ? 0.02 : 0,
    cold: r < 0 ? Math.min(0.15, -r / 200) : 0,
    haggle: { autocracy: 0.08, hybrid: 0.05, democracy: 0.03 }[c.gov] ?? 0.05,
    broke: c.treasury < c.gdp * 0.02 || (c.deficit ?? 0) > 5,
  };
}

// Our own last offer in these talks, if we made one
const lastOffer = (p, cid) => [...(p.talks ?? [])].reverse().find((x) => x.by === cid) ?? null;

// What a country can spare of a resource, keeps in reserve, and whether it is running short
function stocks(c) {
  const spare = (res) => (c.prod[res] ?? 0) - (c.demand[res] ?? 0);
  const reserve = (res) => (c.demand[res] ?? 0) * 4;
  const short = (res) => (c.short[res] ?? 0) > 0 || (c.stock[res] ?? 0) < (c.demand[res] ?? 0) * 4;
  return { spare, reserve, short };
}

// How much of a delivery a seller can send, and for how many deliveries: from output it can spare, or from stock
// above its reserve (a recurring agreement from stock alone runs only as long as the stock does)
function supply(s, c, d) {
  // Weapons: what it would sell off anyway, and over a year no more than about that again
  if (isArms(d.res)) {
    const room = spareOf(s, c.id, d.res);
    return { qty: Math.min(d.qty, Math.floor(d.every === 'once' ? room : room * 1.5 / deliveriesAYear(d.every))), times: d.times };
  }
  const { spare, reserve } = stocks(c);
  const stock = (c.stock[d.res] ?? 0) - reserve(d.res);
  if (d.every === 'once') return { qty: stock >= d.qty * 0.8 ? d.qty : Math.max(0, stock), times: 1 };
  const weeks = periodOf(d.every);
  const rate = d.qty / weeks;
  if (spare(d.res) >= rate * 0.8) return { qty: d.qty, times: d.times };
  const cover = Math.floor(stock / d.qty);
  if (stock > rate * 26 && d.times != null && d.times <= cover) return { qty: d.qty, times: d.times };
  if (cover >= 2) return { qty: d.qty, times: Math.min(cover, Math.floor(MAX_DEAL_WEEKS / weeks)) };
  return { qty: Math.max(0, spare(d.res) * weeks / 0.8), times: d.times };
}

// What a computer-run country makes of a resource agreement: accept, decline, or counter with a price near what it
// wants, a smaller amount or fewer deliveries. A first offer far from the mark is turned down; a close one gets a
// counter-offer. When the other side answers our counter, we accept it if it is good enough, split the difference if
// it is near, or walk away.
function negotiateDeal(s, c, p) {
  const d = dealTerms(p.terms);
  const m = temper(s, c, p.from);
  if (m.r < -20 || atWar(s, c.id, p.from)) return NO;
  const value = marketValue(s, d.res, d.qty);
  if (!(value > 0)) return NO;
  const { spare, reserve, short } = stocks(c);
  const ours = lastOffer(p, c.id);
  const ourTerms = ours?.kind === 'deal' ? dealTerms(ours.terms) : null;
  // Goods in return are worth less to us than money, unless we are short of them
  const goodsWorth = (res) => (spare(res) < 0 || short(res) ? 1.05 : 0.85);
  // What is paid for each delivery, in money (null: they asked us to name it)
  const paidOf = (t) => (t.pay === 'goods' ? marketValue(s, t.payRes, t.payQty) * goodsWorth(t.payRes) : t.price);
  const ratioOf = (t) => paidOf(t) / Math.max(1e-9, marketValue(s, t.res, t.qty));
  const terms = (qty, times, ratio) => {
    const v = marketValue(s, d.res, qty);
    const out = { ...d, qty: r4(qty), times: d.every === 'once' ? 1 : times };
    if (d.pay === 'goods') out.payQty = r4((v * ratio) / Math.max(1e-9, marketValue(s, d.payRes, 1) * goodsWorth(d.payRes)));
    else out.price = r4(v * ratio);
    return { counter: { kind: 'deal', terms: out } };
  };
  const arms = isArms(d.res);
  if (arms && !cargoRoute(s, d.seller, d.seller === c.id ? p.from : c.id, d.res)) return NO;
  if (d.seller === c.id) {
    if (armsRefusal(s, c.id, p.from, d.res)) return NO;
    const can = supply(s, c, d);
    if (!(can.qty >= d.qty * 0.25) || !(can.qty > 0)) return NO;
    const cut = can.qty < d.qty * 0.999 || can.times !== d.times;
    const floor = 0.95 - m.warm - (m.broke ? 0.07 : 0) + m.cold;
    const ask = Math.max(floor, 1.08 + m.haggle - m.warm + m.cold);
    // Asked to name our price: the world price and then some, more the less we like them
    if (d.pay === 'money' && d.price == null) return terms(can.qty, can.times, Math.max(ask, 1.15 + m.cold - m.warm));
    const theirs = ratioOf(d);
    if (!cut && theirs >= floor) return YES;
    if (theirs < floor * (ourTerms ? 0.85 : 0.6)) return NO;
    // Near enough: our price, or half way between our last and theirs
    const ratio = theirs >= floor ? theirs : ourTerms ? Math.max(floor, (ratioOf(ourTerms) + theirs) / 2) : ask;
    return terms(can.qty, can.times, ratio);
  }
  // Buying: only what we need, not far more than we use, at a price we can afford
  const war = arms && readying(s, c);
  const need = Math.max(0, -spare(d.res));
  if (!arms && !(need > 0 || short(d.res))) return NO;
  const weeks = periodOf(d.every) || 4;
  // Weapons: what a small slice of its economy buys in a year, a bigger one in wartime
  const most = arms ? Math.floor(Math.min(Math.max(0, c.treasury) * 0.15, c.gdp * (war ? 0.01 : 0.003)) / marketValue(s, d.res, 1) / deliveriesAYear(d.every)) : d.every === 'once' ? Math.max((c.demand[d.res] ?? 0) * 12, need * 26) : Math.max(need, (c.demand[d.res] ?? 0) * 0.3) * 1.5 * weeks;
  const qty = Math.min(d.qty, most);
  if (!(qty >= d.qty * 0.25) || !(qty > 0)) return NO;
  const cut = qty < d.qty * 0.999;
  // Desperate buyers pay over the odds; no more than 4% of GDP a year on it
  let ceiling = (arms ? (war ? 1.25 : 1) + m.warm : (c.short[d.res] ?? 0) > 0 ? 1.3 : 1.1 + m.warm) - m.cold;
  const yearly = marketValue(s, d.res, qty) * deliveriesAYear(d.every);
  if (yearly > 0) ceiling = Math.min(ceiling, (c.gdp * 0.04) / yearly);
  const bid = Math.min(ceiling, 0.95 - m.haggle + m.warm);
  if (d.pay === 'goods') {
    const each = d.payQty * (qty / d.qty);
    const stock = (c.stock[d.payRes] ?? 0) - reserve(d.payRes);
    const canPay = d.every === 'once' ? stock >= each : spare(d.payRes) >= (each / weeks) * 0.8 || stock > (each / weeks) * 26;
    // Goods we can't spare: we offer money instead
    if (!canPay) return ceiling > 0.5 ? { counter: { kind: 'deal', terms: { ...d, qty: r4(qty), pay: 'money', payRes: undefined, payQty: undefined, price: r4(marketValue(s, d.res, qty) * bid) } } } : NO;
  }
  if (!(ceiling > 0.5)) return NO;
  const theirs = ratioOf(d);
  if (!cut && theirs <= ceiling) return YES;
  if (theirs > ceiling * (ourTerms ? 1.15 : 1.6)) return NO;
  const ratio = theirs <= ceiling ? theirs : ourTerms ? Math.min(ceiling, (ratioOf(ourTerms) + theirs) / 2) : bid;
  return terms(qty, d.times, ratio);
}

// A loan: borrowing when short of money at a rate near our own bond rate; lending, to friends, at one at least as
// good as our own and no more than a third of our reserves
function negotiateLoan(s, c, p) {
  const t = p.terms;
  const m = temper(s, c, p.from);
  const lender = t.lender ?? p.from;
  const rate = Number(t.rate);
  const amount = Number(t.amount);
  const ours = lastOffer(p, c.id)?.terms;
  const bond = c.bond ?? 4;
  const offer = (changes) => ({ counter: { kind: 'loan', terms: { lender, amount, years: t.years, rate, secret: Boolean(t.secret), ...changes } } });
  if (lender === c.id) {
    if (m.r < 30 || atWar(s, c.id, p.from)) return NO;
    const most = Math.floor(Math.max(0, c.treasury) * 0.33 * 100) / 100;
    const want = Math.round((bond + (m.haggle - m.warm) * 10) * 10) / 10;
    if (amount <= most && rate >= bond - m.warm * 20) return YES;
    if (!(most > 0.1) || rate < bond * (ours ? 0.6 : 0.4)) return NO;
    return offer({ amount: Math.min(amount, most), rate: Math.max(rate, ours ? Math.round(((Number(ours.rate) + rate) / 2) * 10) / 10 : want) });
  }
  if (m.r < -10 || !m.broke) return NO;
  if (rate <= bond + 1.5) return YES;
  if (rate > bond + (ours ? 3 : 5)) return NO;
  return offer({ rate: ours ? Math.round(((Number(ours.rate) + rate) / 2) * 10) / 10 : Math.round((bond + 0.5) * 10) / 10 });
}

// A package, part by part, at world prices: what we give against what we get, with goods we need worth more to us
// and goods we don't need worth less. Parts we won't have at any price (a treaty we would refuse on its own, goods
// we can't spare, weapons or loans for a country we don't trust) are taken out of our counter-offer, and if the
// rest gives more than it gets we ask for money up front to even it out.
function weighPackage(s, c, other, t) {
  const m = temper(s, c, other);
  const { spare, reserve, short } = stocks(c);
  const drop = [];
  let give = 0;
  let get = 0;
  for (const x of t.parts) {
    const n = deliveriesCounted(x);
    if (x.kind === 'goods') {
      const val = marketValue(s, x.res, x.qty) * n;
      const pay = (x.pay === 'goods' ? marketValue(s, x.payRes, x.payQty) : Number(x.price) || 0) * n;
      if (x.seller === c.id) {
        if (armsRefusal(s, c.id, other, x.res)) { drop.push(x); continue; }
        const can = supply(s, c, x);
        if (can.qty < x.qty * 0.999 || can.times !== x.times) { drop.push(x); continue; }
        give += val;
        get += x.pay === 'goods' ? pay * (spare(x.payRes) < 0 || short(x.payRes) ? 1.05 : 0.85) : pay;
      } else {
        const needed = isArms(x.res) ? enemiesOf(s, c.id).size > 0 : spare(x.res) < 0 || short(x.res);
        if (x.pay === 'goods') {
          const weeks = periodOf(x.every) || 4;
          const stock = (c.stock[x.payRes] ?? 0) - reserve(x.payRes);
          if (!(x.every === 'once' ? stock >= x.payQty : spare(x.payRes) >= (x.payQty / weeks) * 0.8 || stock > (x.payQty / weeks) * 26)) { drop.push(x); continue; }
        }
        get += val * (needed ? 1.1 : 0.6);
        give += pay;
      }
    } else if (x.kind === 'money') {
      if (x.from === c.id) { if (x.amount > c.treasury * 0.5) { drop.push(x); continue; } give += x.amount; } else get += x.amount * (m.broke ? 1.1 : 1);
    } else if (x.kind === 'loan') {
      const gift = x.amount * (((c.bond ?? 4) - x.rate) / 100) * x.years * 0.5;
      if (x.from === c.id) {
        if (m.r < 30 || x.amount > c.treasury * 0.33) { drop.push(x); continue; }
        if (gift > 0) give += gift; else get -= gift;
      } else {
        if (gift > 0) get += gift; else give -= gift;
        if (m.broke) get += x.amount * 0.05;
      }
    } else if (x.kind === 'arms') {
      if (x.from === c.id) { if (m.r < 30 || enemiesOf(s, c.id).size) { drop.push(x); continue; } give += weaponsValue(x) * 1.2; } else get += weaponsValue(x) * (enemiesOf(s, c.id).size ? 1.2 : 0.6);
    } else if (TREATY_PARTS[x.kind]) {
      if (!judge(s, c, { kind: x.kind, from: other, to: c.id, terms: {} })) drop.push(x);
    }
  }
  return { give, get, drop, m };
}

function negotiatePackage(s, c, p) {
  const t = packageTerms(p.terms);
  if (rel(s, c.id, p.from) < -20 || atWar(s, c.id, p.from)) return NO;
  const w = weighPackage(s, c, p.from, t);
  const { m } = w;
  const fair = 1 + m.cold - m.warm;
  if (!w.drop.length && w.get >= w.give * fair - 1e-9) return YES;
  const ours = lastOffer(p, c.id);
  // Far apart: walk away (sooner once we have already countered)
  if (w.get < w.give * fair * (ours ? 0.85 : 0.6)) return NO;
  const parts = t.parts.filter((x) => !w.drop.includes(x));
  if (!parts.length) return NO;
  const rest = weighPackage(s, c, p.from, { ...t, parts });
  // What it takes to make it worth our while: our price at first, then half way between our last offer and theirs
  let add = rest.give * (fair + m.haggle) - rest.get;
  if (ours) {
    const before = weighPackage(s, c, p.from, asPackage(ours.kind, ours.terms, c.id));
    add = Math.max(rest.give * fair - rest.get, ((before.get - before.give) - (rest.get - rest.give)) / 2);
  }
  add = Math.ceil(Math.max(0, add) * 1000) / 1000;
  const out = parts.map((x) => ({ ...x }));
  if (add > 0) {
    const mine = out.find((x) => x.kind === 'money' && x.from === c.id);
    if (mine && mine.amount > add) mine.amount = r4(mine.amount - add);
    else {
      if (mine) { add = r4(add - mine.amount); out.splice(out.indexOf(mine), 1); }
      const theirs = out.find((x) => x.kind === 'money' && x.from === p.from);
      const payer = s.countries[p.from];
      const owed = out.filter((x) => (x.kind === 'money' || x.kind === 'loan') && x.from === p.from && x !== theirs).reduce((a, x) => a + x.amount, 0);
      const total = r4((theirs?.amount ?? 0) + add);
      if (total > payer.treasury - owed) return NO;
      if (theirs) theirs.amount = total; else if (add > 0) out.push({ kind: 'money', from: p.from, amount: total });
    }
  }
  return { counter: fromPackage({ parts: out, secret: t.secret }) };
}

// Proposals we bargain over (anything else, treaties offered on their own included, is a yes or a no)
const NEGOTIATE = { deal: negotiateDeal, loan: negotiateLoan, package: negotiatePackage };

// Now and then a computer-run country short of something offers to buy it from a leader with plenty, or one with
// plenty offers to sell to a leader running short: a monthly agreement for a year, near the world price. Rare: a
// leader hears such an offer at most once a quarter, and a country makes one at most once a year.
function offerDeals(s, c) {
  // About one check in thirty, picked without the dice (so the rest of the world's luck is unchanged)
  let hash = s.week * 31;
  for (const ch of c.id) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  if ((c.cooldown?.dealOffer ?? -1) > s.week || hash % 30 !== 0) return;
  c.cooldown ??= {};
  const best = { score: 0, h: null, r: null, buy: false, rate: 0 };
  for (const h of Object.values(s.countries)) {
    if (!h.human || !alive(s, h.id) || h.exile || atWar(s, c.id, h.id) || rel(s, c.id, h.id) < 10) continue;
    if ((h.cooldown?.dealOffered ?? -1) > s.week || sanctioning(s, c.id, h.id) || sanctioning(s, h.id, c.id)) continue;
    if (Object.values(s.proposals).some((p) => p.to === h.id && p.kind === 'deal' && !s.countries[p.from]?.human)) continue;
    for (const r of RESOURCES) {
      if (s.treaties.some((t) => t.kind === 'deal' && t.res === r && ((t.a === c.id && t.b === h.id) || (t.a === h.id && t.b === c.id)))) continue;
      const mine = (c.prod[r] ?? 0) - (c.demand[r] ?? 0);
      const theirs = (h.prod[r] ?? 0) - (h.demand[r] ?? 0);
      const iShort = (c.short[r] ?? 0) > 0 || (c.stock[r] ?? 0) < (c.demand[r] ?? 0) * 4;
      const theyShort = (h.short[r] ?? 0) > 0 || (h.stock[r] ?? 0) < (h.demand[r] ?? 0) * 4;
      let buy = null;
      let rate = 0;
      if (mine < 0 && iShort && theirs > 0) { buy = true; rate = Math.min(-mine, theirs * 0.5); }
      else if (mine > 0 && theirs < 0 && theyShort) { buy = false; rate = Math.min(mine * 0.5, -theirs); }
      if (buy == null || !(rate > 0)) continue;
      const score = rate * unitValue(s, r);
      if (score > best.score) Object.assign(best, { score, h, r, buy, rate });
    }
  }
  if (!best.h || best.score * 4 < 0.02) return;
  const qty = Math.round(best.rate * 4 * 1000) / 1000;
  const price = Math.round(marketValue(s, best.r, qty) * (best.buy ? 1.05 : 1.08) * 10000) / 10000;
  const err = propose(s, c.id, best.h.id, 'deal', { seller: best.buy ? best.h.id : c.id, res: best.r, qty, every: 'month', times: 12, price, pay: 'money', secret: false, exclusive: false });
  if (err) return;
  c.cooldown.dealOffer = s.week + 52;
  (best.h.cooldown ??= {}).dealOffered = s.week + 13;
}

function judgePeace(s, c, p) {
  const t = p.terms;
  const war = warBetween(s, c.id, p.from);
  if (!war) return false;
  const age = s.week - war.since;
  const mine = militaryPower(s, c.id);
  const theirs = militaryPower(s, p.from) + 1;
  const ratio = mine / theirs;
  const iLost = lostShare(s, c.id);
  const theyLost = lostShare(s, p.from);
  const giving = (t.cede ?? []).filter((x) => x.to !== c.id);
  const getting = (t.cede ?? []).filter((x) => x.to === c.id);
  const paying = t.reparations?.from === c.id ? Number(t.reparations.amount) : 0;
  // A bigger army on paper only frightens a country once the war is actually going badly for it: ground lost,
  // or clearly more men lost in battle than the enemy. Otherwise a strong country could declare war, fight
  // nothing, and collect reparations
  const myLoss = war.a === c.id ? war.lossA : war.lossB;
  const theirLoss = war.a === c.id ? war.lossB : war.lossA;
  const pressed = iLost >= 0.03 || (myLoss >= 3 && myLoss > theirLoss * 1.3) || c.civilWar;
  // Letting the enemy's troops through is a concession only the losing side makes
  if (t.access && !(iLost >= 0.08 || (ratio < 0.7 && pressed))) return false;
  // A new government imposed from outside: only when beaten
  if (t.regime === c.id) {
    if (!(iLost >= 0.35 || (ratio < 0.3 && pressed) || c.civilWar)) return false;
    if (!giving.length && !paying) return true;
  }
  if (!giving.length && !paying) {
    if (getting.length || t.reparations?.from === p.from) return true;
    if (t.armistice) return age >= 8 && (ratio < 1.6 || iLost > theyLost);
    return age >= 4 && (theyLost <= iLost + 0.05 || ratio < 1.2);
  }
  if (age < 6 && !c.civilWar) return false;
  const occupied = giving.every((x) => s.regions[x.region]?.ctrl === x.to);
  const desperate = iLost >= 0.3 || (ratio < 0.35 && pressed) || c.civilWar || (c.stability < 20 && pressed);
  const losing = iLost >= 0.12 || (ratio < 0.6 && pressed);
  if (paying > c.gdp * 0.03 && !desperate) return false;
  return (occupied && losing) || desperate;
}

/* ---------- War ---------- */

function war(s, c, gar) {
  const enemies = [...enemiesOf(s, c.id)];
  const theirPower = enemies.reduce((t, e) => t + militaryPower(s, e), 0);
  const ratio = militaryPower(s, c.id) / (theirPower + 1);
  const lost = lostShare(s, c.id);
  if (c.mob === 0 && ratio < 1.5) c.mob = 1;
  if (c.mob === 1 && (lost > 0.05 || ratio < 0.7)) c.mob = 2;
  // Outmatched: bring in the draft, harder the worse it gets
  const defending = s.wars.some((w) => w.b === c.id) || lost > 0;
  if (defending && c.conscription) {
    const want = ratio < 0.6 || lost > 0.08 ? 'total' : ratio < 1.2 ? 'national' : null;
    if (want && CONSCRIPTION[want].level > CONSCRIPTION[c.conscription].level) setConscription(s, c, want);
  }
  // Ask friends for help
  if (defending && ratio < 1 && (s.week - (c.ai.askedAt ?? -99)) >= 8) {
    c.ai.askedAt = s.week;
    for (const other of Object.values(s.countries)) {
      if (other.id === c.id || !alive(s, other.id) || allied(s, other.id, c.id)) continue;
      const foe = enemies.find((e) => !atWar(s, other.id, e) && !allied(s, other.id, e) && rel(s, other.id, e) < 0);
      if (foe && rel(s, c.id, other.id) >= 40) propose(s, c.id, other.id, 'joinWar', { enemy: foe });
    }
  }

  const enemySet = new Set(enemies);

  // The front as the armies see it: our ground next to the enemy's, cut into sectors, each to be held by an army
  const front = frontCells(s, c.id, enemySet);
  const sectors = sectorize(s, c.id, front, enemySet);
  const mineLand = () => Object.values(s.armies).filter((a) => a.owner === c.id && !a.sea);
  const invaded = lost > 0 || Object.values(s.battles ?? {}).some((b) => s.armies[b.def]?.owner === c.id);

  // Form army groups where the line needs them: one per sector, and a reserve, from forces at home (drafting
  // reservists straight into the line when the enemy is stronger). Invaded, two a week.
  const draftable = ratio < 1.2 ? Math.max(0, c.reserves) * 0.5 : 0;
  for (let i = 0; i < (invaded ? 2 : 1); i++) {
    const have = mineLand().length;
    const spare = freeForces(s, c);
    const want = Math.min(MAX_ARMIES - 2, sectors.length + 1);
    if (!(sectors.length && have < want && spare.troops + (i ? 0 : draftable) > 30)) break;
    const open = sectors.filter((sec) => !mineLand().some((a) => dist(a.x, a.y, sec.x, sec.y) < CONTACT * 1.5)).sort((a, b) => b.threat - a.threat)[0] ?? sectors[0];
    const spot = formingProvince(s, c.id, open);
    if (!spot) break;
    const share = 1 / Math.max(1, want - have);
    const troops = Math.floor(Math.max(30, (spare.troops + (i ? 0 : draftable)) * Math.min(0.6, share + 0.1)));
    if (createArmy(s, c, { region: spot, troops, tanks: Math.floor(spare.tanks * Math.min(0.6, share + 0.1)) })) break;
  }
  if (ratio < 0.8 && c.reserves > 20) {
    // Feed reservists into the weakest army on the line
    const weakest = mineLand().filter((a) => friendlyGround(s, c.id, s.regions[a.region].ctrl)).sort((x, y) => x.troops - y.troops)[0];
    if (weakest && (s.week - (c.ai.fedAt ?? -99)) >= 2) {
      c.ai.fedAt = s.week;
      const add = Math.floor(Math.min(c.reserves * 0.3, weakest.troops));
      c.reserves -= add; c.troops += add; c.reserveBase = (c.reserveBase ?? c.reserves) - add;
      weakest.troops += add;
      weakest.full = Math.max(weakest.full ?? weakest.troops, weakest.troops);
    }
  }
  // Dig in where the enemy is massing, and round the capital if they are close to it
  if (invaded || defending) fortifyFront(s, c, sectors);

  // Allies at war with the same enemy, with a front of their own and none of ours there: stand beside them
  expedition(s, c, sectors, enemySet, ratio);

  const assigned = new Set();
  // Surrounded: break out while there is strength left, else fly supplies in
  for (const a of mineLand()) {
    if (!a.pocket || a.pocketSea) continue;
    assigned.add(a.id);
    if (a.troops >= 0.5 * (a.pocketFrom ?? a.troops) && !(a.breakout > s.week) && breakOut(s, c, a) === null) continue;
    const freeAir = c.aircraft - c.airOps.reduce((t, o) => t + o.aircraft, 0) - (c.airlifts ?? []).reduce((t, o) => t + o.aircraft, 0);
    if (!(c.airlifts ?? []).some((x) => x.army === a.id) && freeAir > 30) setAirlift(s, c, a, Math.floor(Math.min(freeAir * 0.5, a.troops * 1.3)));
  }
  // Armies already in a battle or on an attack keep at it
  for (const a of mineLand()) if (a.battle || a.op.voyage || ((a.op.kind === 'advance' || a.op.kind === 'attack') && s.week - (a.orderedAt ?? 0) < 6)) assigned.add(a.id);

  // Every sector of the line gets an army: the most threatened first, each from the nearest free army
  const holders = new Map();
  for (const sec of [...sectors].sort((a, b) => b.threat - a.threat)) {
    const pick = mineLand().filter((a) => !assigned.has(a.id)).sort((a, b) => dist(a.x, a.y, sec.x, sec.y) - dist(b.x, b.y, sec.x, sec.y))[0];
    if (!pick) break;
    assigned.add(pick.id);
    holders.set(pick.id, sec);
    if (dist(pick.x, pick.y, sec.x, sec.y) > 3 && !(pick.op.kind === 'hold' && pick.op.at && dist(pick.op.at[0], pick.op.at[1], sec.x, sec.y) < 3)) {
      if (!orderArmy(s, c, pick, { kind: 'hold', x: sec.x, y: sec.y, aggr: 'balanced' })) { pick.orderedAt = s.week; pick.status = `Holding the line near ${regionName(regionAt(cellAt(sec.x, sec.y)))}`; }
    }
  }

  // Attacks. Being at war is not enough: a computer-run general attacks when the odds are good, to take back our
  // land, or as part of an offensive the country has decided on, and never with an army the line can't spare.
  // Counter-attacks and taking back our own land may pull an army off the line (it is retaking the line's own
  // ground); an offensive into enemy country only uses armies the line can spare
  const committed = new Set();
  const able = mineLand().filter((a) => !a.battle && !a.op.voyage && !(a.pocket && !a.pocketSea) && !(a.op.kind !== 'hold' && s.week - (a.orderedAt ?? 0) < 6));
  counterAttacks(s, c, able, committed, gar);
  liberate(s, c, able.filter((a) => !committed.has(a.id)), committed);
  const spare = able.filter((a) => !committed.has(a.id) && (!assigned.has(a.id) || (holders.has(a.id) && holders.get(a.id).threat < a.troops * 0.5)));
  if ((ratio > 1.4 && c.gov !== 'democracy') || ratio > 1.8 || (s.wars.some((w) => w.a === c.id) && ratio > 1.15)) offensive(s, c, spare, enemySet, committed);
  // Across the sea: the only way to fight an enemy with no land front, and a second front for the strong
  invasion(s, c, enemySet, ratio, lost, sectors.length > 0, gar);

  // Air, sea and missiles
  if (!c.airOps.length && c.aircraft > 40) {
    const attacking = Object.values(s.armies).filter((a) => a.owner === c.id && a.attacking).map((a) => a.attacking);
    const enemyArmies = Object.values(s.armies).filter((a) => enemySet.has(a.owner) && !a.sea && GEO[a.region].adj.some((x) => s.regions[x]?.ctrl === c.id)).map((a) => a.region);
    const targets = Object.values(s.regions).filter((reg) => enemySet.has(reg.ctrl) && GEO[reg.id].adj.some((x) => s.regions[x]?.ctrl === c.id));
    if (attacking.length) setAirCampaign(s, c, pick(s, attacking), Math.floor(c.aircraft * 0.35), 'support');
    else if (enemyArmies.length) setAirCampaign(s, c, pick(s, enemyArmies), Math.floor(c.aircraft * 0.3), 'interdict');
    else if (targets.length) setAirCampaign(s, c, pick(s, targets).id, Math.floor(c.aircraft * 0.3), 'strategic');
  }
  if (c.missiles > 50 && chance(s, 0.1)) {
    const targets = Object.values(s.regions).filter((reg) => enemySet.has(reg.ctrl) && s.countries[reg.ctrl]);
    if (targets.length) {
      const best = targets.sort((x, y) => (Object.keys(y.res).length + y.gdp / 500) - (Object.keys(x.res).length + x.gdp / 500))[0];
      const massed = Object.values(s.armies).find((a) => enemySet.has(a.owner) && !a.sea && a.troops > 50);
      if (massed) missileStrike(s, c, massed.region, Math.floor(c.missiles * 0.05), 'army');
      else missileStrike(s, c, best.id, Math.floor(c.missiles * 0.05), 'industry');
    }
  }
  for (const [key, cp] of Object.entries(CHOKEPOINTS)) {
    if (!s.chokepoints[key].policy && cp.regions.some((r) => s.regions[r]?.ctrl === c.id) && chance(s, 0.2)) setStraitPolicy(s, c, key, 'seize');
  }
  if (c.id === 'irn' && !s.chokepoints.hormuz.closedBy && enemies.some((e) => ['usa', 'sau', 'are', 'isr'].includes(e)) && chance(s, 0.08)) {
    setChokepoint(s, c, 'hormuz', true);
  }

  // Revolution at home: give up what the enemy holds to bring the army home (Brest-Litovsk, 1918)
  if ((c.civilWar || c.stability < 18) && (s.week - (c.ai.separateAt ?? -99)) >= 6) {
    c.ai.separateAt = s.week;
    for (const e of enemies) {
      const cede = Object.values(s.regions).filter((reg) => reg.owner === c.id && reg.ctrl === e).map((reg) => ({ region: reg.id, to: e }));
      if (s.countries[e]?.human) {
        propose(s, c.id, e, 'peace', { cede }, true);
        alert(s, e, `${c.name} is facing revolution at home and sues for a separate peace${cede.length ? `, offering the ${cede.length} province${cede.length > 1 ? 's' : ''} you hold` : ''}.`, 'proposal');
      } else {
        makePeace(s, c.id, e, { cede });
        news(s, `Facing revolution at home, ${c.name} signs a separate peace with ${nameOf(s, e)}${cede.length ? ' and gives up the land it lost' : ''}.`, 'peace', [c.id, e]);
      }
    }
    return;
  }
  // Peace
  for (const e of enemies) {
    const w = warBetween(s, c.id, e);
    const age = s.week - w.since;
    if (age < 8 || (s.week - (c.ai.peaceAt?.[e] ?? -99)) < 8) continue;
    c.ai.peaceAt = { ...(c.ai.peaceAt ?? {}), [e]: s.week };
    const enemy = s.countries[e];
    const myLoss = lostShare(s, c.id);
    const theirLoss = lostShare(s, e);
    if (!enemy) {
      // A war with a minor nation: settle once nothing changes hands
      if (theirLoss === 0 && myLoss === 0 && age > 16) makePeace(s, c.id, e, {});
      continue;
    }
    if (enemy.human) {
      const won = Object.values(s.regions).filter((reg) => reg.owner === e && reg.ctrl === c.id).map((reg) => ({ region: reg.id, to: c.id }));
      if (won.length && myLoss < 0.05 && age > 12) propose(s, c.id, e, 'peace', { cede: won }, true);
      else if (myLoss > 0.15 || ratio < 0.5) propose(s, c.id, e, 'peace', { armistice: myLoss > 0.3 }, true);
      else if (age > 26 && Math.abs(myLoss - theirLoss) < 0.05) propose(s, c.id, e, 'peace', {}, true);
      continue;
    }
    // Two computer-run countries settle between themselves
    if (age > 20 && chance(s, 0.4)) {
      const winner = theirLoss > myLoss ? c.id : e;
      const loser = winner === c.id ? e : c.id;
      const cede = Object.values(s.regions).filter((reg) => reg.owner === loser && reg.ctrl === winner).map((reg) => ({ region: reg.id, to: winner }));
      makePeace(s, c.id, e, Math.abs(myLoss - theirLoss) > 0.1 ? { cede } : {});
    }
  }
}

/* ---------- The front, as a computer-run general sees it ---------- */

// Our cells next to ground held by an enemy
function frontCells(s, cid, enemySet) {
  const out = [];
  for (const reg of Object.values(s.regions)) {
    if (reg.ctrl !== cid && !(reg.held?.[cid] > 0)) continue;
    for (const i of CELLS_OF[reg.id]) {
      if (holderAt(s, i) !== cid) continue;
      if (neighbours4(i).some((j) => isLand(j) && enemySet.has(holderAt(s, j)))) out.push(i);
    }
  }
  return out;
}

// The front cut into sectors an army each can hold (about 300 km of line), with how much enemy strength faces
// each: { x, y, cells, threat }
function sectorize(s, cid, cells, enemySet) {
  if (!cells.length) return [];
  const k = clamp(Math.round(cells.length / 6), 1, MAX_ARMIES - 3);
  // Seeds spread along the line (farthest-point sampling), then each cell joins the nearest seed
  const seeds = [cells[0]];
  const near = new Float64Array(cells.length).fill(Infinity);
  while (seeds.length < k) {
    const last = seeds[seeds.length - 1];
    let best = -1;
    let bd = -1;
    cells.forEach((i, n) => {
      near[n] = Math.min(near[n], dist(cellX(i), cellY(i), cellX(last), cellY(last)));
      if (near[n] > bd) { bd = near[n]; best = i; }
    });
    if (bd < 4) break;
    seeds.push(best);
  }
  const groups = seeds.map(() => []);
  for (const i of cells) {
    let g = 0;
    let gd = Infinity;
    seeds.forEach((sd, n) => { const d = dist(cellX(i), cellY(i), cellX(sd), cellY(sd)); if (d < gd) { gd = d; g = n; } });
    groups[g].push(i);
  }
  const foes = Object.values(s.armies).filter((b) => !b.sea && enemySet.has(b.owner));
  return groups.filter((g) => g.length).map((g) => {
    // The cell of the sector nearest its middle
    const mx = g.reduce((t, i) => t + cellX(i), 0) / g.length;
    const my = g.reduce((t, i) => t + cellY(i), 0) / g.length;
    const mid = g.reduce((m, i) => (dist(cellX(i), cellY(i), mx, my) < dist(cellX(m), cellY(m), mx, my) ? i : m), g[0]);
    const x = cellX(mid);
    const y = cellY(mid);
    const threat = 10 + foes.reduce((t, b) => t + (dist(b.x, b.y, x, y) < CONTACT * 3 ? b.troops : 0), 0) + g.length * 2;
    return { x, y, cells: g, threat };
  });
}

// Where to form an army for a sector: our province nearest it whose heart we hold
function formingProvince(s, cid, sec) {
  let best = null;
  let bd = Infinity;
  for (const reg of Object.values(s.regions)) {
    if (reg.ctrl !== cid) continue;
    const cell = provinceCell(reg.id);
    if (holderAt(s, cell) !== cid) continue;
    const d = dist(cellX(cell), cellY(cell), sec.x, sec.y);
    if (d < bd) { bd = d; best = reg.id; }
  }
  return best;
}

// Rough odds of a group of our armies against one enemy army where it stands
function oddsAgainst(s, ours, e, gar) {
  const region = e.region;
  const atk = ours.reduce((t, a) => t + armyAttackEstimate(s, a, region), 0);
  const ground = s.regions[region];
  const def = armyAttackEstimate(s, e, region) * holdFactor(terrainOf(region), holderAt(s, cellAt(e.x, e.y)) === e.owner ? ground.fort : 0) * (e.op.kind === 'hold' ? 1.1 : 1)
    + (gar.get(region)?.holder === e.owner ? (gar.get(region).troops * 0.3) * 0.7 : 0);
  return atk / Math.max(1, def);
}

// Strike an enemy army close to ours when together we clearly outmatch it: from as many sides as we can
function counterAttacks(s, c, spare, assigned, gar) {
  if ((s.week - (c.ai.strikeAt ?? -99)) < 2) return;
  // Only an enemy army inside our lines, attacking one of ours, or right up against our line: not one deep in its
  // own country
  const ours = (h) => h === c.id || (onSameSide(s, c.id, h) && !atWar(s, c.id, h));
  const attackingUs = new Set(Object.values(s.battles ?? {}).filter((b) => ours(s.armies[b.def]?.owner)).flatMap((b) => b.att));
  const line = Object.values(s.armies).filter((a) => a.owner === c.id && !a.sea);
  const foes = Object.values(s.armies).filter((b) => !b.sea && atWar(s, c.id, b.owner)
    && (ours(holderAt(s, cellAt(b.x, b.y))) || attackingUs.has(b.id) || line.some((a) => dist(a.x, a.y, b.x, b.y) < CONTACT * 1.3)));
  let best = null;
  for (const e of foes) {
    const near = spare.filter((a) => !assigned.has(a.id) && dist(a.x, a.y, e.x, e.y) < CONTACT * 3);
    if (!near.length) continue;
    const odds = oddsAgainst(s, near, e, gar);
    if (odds >= 1.35 && (!best || odds * e.troops > best.odds * best.e.troops)) best = { e, near, odds };
  }
  if (!best) return;
  c.ai.strikeAt = s.week;
  for (const a of best.near) {
    assigned.add(a.id);
    if (!orderArmy(s, c, a, { kind: 'attack', enemy: best.e.id, aggr: best.odds > 2 ? 'balanced' : 'allout' })) a.orderedAt = s.week;
  }
  if (best.near.length > 1) news(s, `${c.name} counter-attacks ${nameOf(s, best.e.owner)}'s ${best.e.name} with ${best.near.length} armies.`, 'war', [c.id, best.e.owner]);
}

// Take back our ground that the enemy holds with no army on it (or only a weak one): the nearest spare army
// advances into it
function liberate(s, c, spare, assigned) {
  if ((s.week - (c.ai.liberateAt ?? -99)) < 2) return;
  const enemies = enemiesOf(s, c.id);
  let target = null;
  for (const reg of Object.values(s.regions)) {
    if (reg.owner !== c.id || !reg.held && reg.ctrl === c.id) continue;
    const share = reg.held ? 1 - (reg.held[c.id] ?? 0) : reg.ctrl === c.id ? 0 : 1;
    if (share < 0.1) continue;
    // The heart of what they hold of it
    const cells = [...CELLS_OF[reg.id]].filter((i) => enemies.has(holderAt(s, i)));
    if (!cells.length) continue;
    const mx = cells.reduce((t, i) => t + cellX(i), 0) / cells.length;
    const my = cells.reduce((t, i) => t + cellY(i), 0) / cells.length;
    // Every enemy army standing on it or close by (a big one guards a wide stretch)
    const guard = Object.values(s.armies).filter((b) => !b.sea && enemies.has(b.owner) && (dist(b.x, b.y, mx, my) < CONTACT * 3 || cells.some((i) => dist(b.x, b.y, cellX(i), cellY(i)) < zocOf(b) + CONTACT))).reduce((t, b) => t + b.troops, 0);
    const score = reg.gdp * share * (CAPITALS.has(reg.id) ? 3 : 1) / (1 + guard / 50);
    if (!target || score > target.score) target = { reg, x: mx, y: my, guard, score };
  }
  if (!target) return;
  const team = spare.filter((a) => !assigned.has(a.id) && dist(a.x, a.y, target.x, target.y) < CONTACT * 8).sort((a, b) => dist(a.x, a.y, target.x, target.y) - dist(b.x, b.y, target.x, target.y));
  const need = target.guard * 1.4 + 20;
  let sum = 0;
  const go = [];
  for (const a of team) { if (sum >= need) break; go.push(a); sum += a.troops; }
  if (!go.length || sum < target.guard * 1.4) return;
  c.ai.liberateAt = s.week;
  for (const a of go) {
    assigned.add(a.id);
    if (!orderArmy(s, c, a, { kind: 'advance', x: target.x, y: target.y, aggr: 'balanced' })) a.orderedAt = s.week;
  }
  news(s, `${c.name} launches a counter-offensive to retake ${regionName(target.reg.id)}${go.length > 1 ? ` with ${go.length} armies` : ''}.`, 'war', [c.id]);
}

// An offensive into enemy country, every few weeks: a main thrust at the richest objective within reach, and a
// second army swinging round from another side to meet it behind the enemy's line (a pincer)
function offensive(s, c, spare, enemySet, assigned) {
  if ((s.week - (c.ai.offensiveAt ?? -99)) < 4) return;
  const ready = spare.filter((a) => !assigned.has(a.id));
  if (!ready.length) return;
  // The objective: the richest enemy province within reach of our strongest ready army, its capital above all
  const lead = ready.reduce((m, a) => (a.troops > m.troops ? a : m));
  let goal = null;
  for (const reg of Object.values(s.regions)) {
    if (!enemySet.has(reg.ctrl)) continue;
    const cell = provinceCell(reg.id);
    if (!enemySet.has(holderAt(s, cell))) continue;
    const d = dist(lead.x, lead.y, cellX(cell), cellY(cell));
    if (d > 50) continue;
    const score = (reg.gdp + Object.keys(reg.res).length * 40) * (CAPITALS.has(reg.id) ? 2.5 : 1) / (1 + d / 40);
    if (!goal || score > goal.score) goal = { reg, x: cellX(cell), y: cellY(cell), score };
  }
  if (!goal) return;
  c.ai.offensiveAt = s.week;
  const group = ready.sort((a, b) => dist(a.x, a.y, goal.x, goal.y) - dist(b.x, b.y, goal.x, goal.y)).slice(0, 3);
  // The second army aims past the objective from its own side, so the two close on it from different directions
  group.forEach((a, n) => {
    let tx = goal.x;
    let ty = goal.y;
    if (n === 1) {
      const dx = goal.x - group[0].x;
      const dy = goal.y - group[0].y;
      const len = Math.hypot(dx, dy) || 1;
      tx = goal.x + (dx / len) * CONTACT * 1.5;
      ty = goal.y + (dy / len) * CONTACT * 1.5;
    }
    assigned.add(a.id);
    if (orderArmy(s, c, a, { kind: 'advance', x: tx, y: ty, aggr: 'balanced' })) orderArmy(s, c, a, { kind: 'advance', x: goal.x, y: goal.y, aggr: 'balanced' });
    a.orderedAt = s.week;
  });
  news(s, `${c.name} launches an offensive toward ${regionName(goal.reg.id)}${group.length > 1 ? ` with ${group.length} armies` : ''}.`, 'war', [c.id, goal.reg.ctrl]);
}

const CAPITALS = new Set(PROVINCES.filter((p) => p.capital).map((p) => p.id));

// A seaborne invasion, every couple of months at most: an expeditionary army raised in our port nearest a rich,
// weakly held enemy coast within reach of our ships, sent across to land there and take province after province.
// The only way to fight an enemy we share no land front with; a second front only when we are clearly the
// stronger. Never into waters the enemy's fleets command, never with forces the country can't spare.
function invasion(s, c, enemySet, ratio, lost, hasFront, gar) {
  if ((s.week - (c.ai.invasionAt ?? -99)) < 8) return;
  if (ratio < 1 || lost > 0.05) return;
  if (hasFront && !(ratio > 1.6 && chance(s, 0.3))) return;
  if (Object.values(s.armies).filter((a) => a.owner === c.id).length >= MAX_ARMIES - 1) return;
  const spare = freeForces(s, c);
  const force = Math.floor(spare.troops * 0.4);
  if (force < 40) return;
  const ports = Object.keys(PORTS).filter((id) => s.regions[id]?.ctrl === c.id && s.regions[id].owner === c.id);
  if (!ports.length) return;
  // How far our ships go: carriers give the navy an ocean's reach
  const reach = (c.carriers > 0 ? 9500 : 3500) / KM_PER_PX;
  const punch = force * (0.6 + 0.08 * (c.tech?.army ?? 5));
  let best = null;
  for (const id of Object.keys(PORTS)) {
    const reg = s.regions[id];
    if (!reg || !enemySet.has(reg.ctrl) || !enemySet.has(holderAt(s, provinceCell(id)))) continue;
    const [px, py] = PORTS[id];
    const from = ports.reduce((m, p) => { const d = mapDistance(PORTS[p][0], PORTS[p][1], px, py); return !m || d < m.d ? { id: p, d } : m; }, null);
    if (!from || from.d > reach) continue;
    // Enemy fleets off that coast would sink the transports: only where they don't command the water
    const { mine, theirs } = controlAt(s, c.id, px, py, OFF_COAST + 8);
    if (theirs > mine * 1.2 + 2) continue;
    const defence = defenceEstimate(s, id, gar);
    if (punch < defence * 1.3) continue;
    const score = reg.gdp * (CAPITALS.has(id) ? 2.5 : 1) / (1 + defence / punch) / (1 + from.d / reach);
    if (!best || score > best.score) best = { id, from: from.id, score };
  }
  if (!best) return;
  const earlier = Object.values(s.armies).filter((a) => a.owner === c.id && /^Expeditionary Force/.test(a.name)).length;
  const name = earlier ? `Expeditionary Force ${earlier + 1}` : 'Expeditionary Force';
  if (createArmy(s, c, { region: best.from, troops: force, tanks: Math.floor(spare.tanks * 0.4), name })) return;
  const army = Object.values(s.armies).filter((a) => a.owner === c.id && a.region === best.from).sort((a, b) => (a.id < b.id ? 1 : -1))[0];
  if (!army || orderArmy(s, c, army, { kind: 'advance', target: best.id, aggr: 'balanced' })) return;
  // Ashore, it takes one province after another on its own
  army.auto = true;
  army.orderedAt = s.week;
  c.ai.invasionAt = s.week;
}

// Dig in on the most threatened stretch of the line, and round the capital if the enemy is close to it
function fortifyFront(s, c, sectors) {
  if ((s.week - (c.ai.fortAt ?? -99)) < 3 || c.projects.length >= maxProjects(c)) return;
  const spots = sectors.map((sec) => [regionAt(cellAt(sec.x, sec.y)), sec.threat]).filter(([id]) => id && s.regions[id].ctrl === c.id && s.regions[id].fort < 4 && !c.projects.some((p) => p.region === id && p.kind === 'fort'))
    .map(([id, threat]) => [s.regions[id], threat * (CAPITALS.has(id) || id === c.id ? 2 : 1) + s.regions[id].gdp / 50])
    .sort((a, b) => b[1] - a[1]);
  const pick = spots[0]?.[0];
  if (!pick) return;
  const cost = (pick.fort + 1) * 0.6 * costFactor(c);
  if (cost > (c.milFunds + c.treasury) * 0.3) return;
  const fromFunds = Math.min(c.milFunds, cost);
  c.milFunds -= fromFunds;
  c.treasury -= cost - fromFunds;
  c.projects.push({ id: `pj${s.nextId++}`, kind: 'fort', region: pick.id, left: 8, total: 8, cost });
  c.ai.fortAt = s.week;
}

// An ally fighting our common enemy on a front of its own, with none of ours there: send an army to stand beside
// it. It forms up in our province closest to that front and marches over friendly ground.
function expedition(s, c, sectors, enemySet, ratio) {
  if ((s.week - (c.ai.expeditionAt ?? -99)) < 6) return;
  const abroad = Object.values(s.armies).filter((a) => a.owner === c.id && !a.sea && s.regions[a.region].ctrl !== c.id);
  if (abroad.length >= (sectors.length ? 1 : 3)) return;
  const spare = freeForces(s, c);
  const need = sectors.reduce((t, sec) => t + sec.threat, 0);
  if (spare.troops - need * 0.5 < 40 || (sectors.length && ratio < 1)) return;
  // The ally's line under most pressure
  const allies = Object.values(s.countries).filter((o) => o.id !== c.id && alive(s, o.id) && onSameSide(s, c.id, o.id) && friendlyGround(s, c.id, o.id));
  let best = null;
  for (const o of allies) {
    const theirs = sectorize(s, o.id, frontCells(s, o.id, enemySet), enemySet);
    for (const sec of theirs) {
      if (Object.values(s.armies).some((a) => a.owner === c.id && dist(a.x, a.y, sec.x, sec.y) < CONTACT * 2)) continue;
      if (!best || sec.threat > best.sec.threat) best = { sec, ally: o.id };
    }
  }
  if (!best) return;
  const spot = formingProvince(s, c.id, best.sec);
  if (!spot) return;
  const troops = Math.floor(Math.min(spare.troops * 0.4, Math.max(40, best.sec.threat * 1.2)));
  if (troops < 20) return;
  if (createArmy(s, c, { region: spot, troops, tanks: Math.floor(spare.tanks * 0.4), name: `Expeditionary Force ${nameOf(s, best.ally).split(' ')[0]}`.slice(0, 28) })) return;
  const army = Object.values(s.armies).filter((a) => a.owner === c.id && a.region === spot).sort((a, b) => (a.id < b.id ? 1 : -1))[0];
  if (!army) return;
  army.assist = true;
  if (orderArmy(s, c, army, { kind: 'hold', x: best.sec.x, y: best.sec.y, aggr: 'balanced' })) return;
  army.orderedAt = s.week;
  c.ai.expeditionAt = s.week;
  const where = regionName(regionAt(cellAt(best.sec.x, best.sec.y)));
  news(s, `${c.name} sends ${army.name} (about ${Math.round(troops / 5) * 5}K troops) to fight beside ${nameOf(s, best.ally)}.`, 'war', [c.id, best.ally]);
  alert(s, best.ally, `${c.name} is sending an army of about ${Math.round(troops / 5) * 5}K troops to help us hold the line near ${where}.`, 'good', { region: regionAt(cellAt(best.sec.x, best.sec.y)) });
}

/* ---------- The home front ---------- */

function homeFront(s, c) {
  for (const pr of [...(c.protests ?? [])]) {
    if (pr.size < 35) continue;
    if (c.gov === 'autocracy') handleProtest(s, c, pr.id, 'police');
    else if (handleProtest(s, c, pr.id, 'concede')) handleProtest(s, c, pr.id, c.gov === 'hybrid' && pr.size > 60 ? 'police' : 'negotiate');
  }
  for (const reg of Object.values(s.regions)) {
    if (reg.ctrl !== c.id || !reg.revolt) continue;
    handleUprising(s, c, reg.id, c.gov === 'democracy' && reg.owner === c.id ? 'amnesty' : 'crush');
    // Send troops to hold it
    const army = Object.values(s.armies).find((a) => a.owner === c.id && !a.sea && a.op.kind === 'hold' && !enemiesOf(s, c.id).size);
    if (army && army.region !== reg.id) orderArmy(s, c, army, { kind: 'hold', target: reg.id });
    else if (!army && freeForces(s, c).troops > reg.revolt.rebels * 3 + 10) createArmy(s, c, { region: reg.id, troops: Math.floor(reg.revolt.rebels * 3 + 5), tanks: 0 });
  }
}

/* ---------- Ambition: computer-run countries pick their own fights ---------- */

const AGGRESSIVE = { autocracy: 1, hybrid: 0.55, democracy: 0.1 };

// The strait this country most needs that someone has shut (or tolls at 25% or more) for two months: the
// closer, if we can beat its navy
function straitGrievance(s, c) {
  for (const [key, st] of Object.entries(s.chokepoints)) {
    const cp = CHOKEPOINTS[key];
    if (!cp.users?.includes(c.id)) continue;
    const closer = st.closedBy ?? (st.toll && st.toll.rate >= 25 ? st.toll.by : null);
    if (!closer || closer === c.id || allied(s, closer, c.id) || atWar(s, closer, c.id) || !alive(s, closer)) continue;
    if (s.week - (st.closedBy ? st.closedAt ?? 0 : st.toll?.since ?? 0) < 8) continue;
    const them = s.countries[closer];
    if (them && navalPower(c) < navalPower(them) * 1.2) continue;
    return closer;
  }
  return null;
}

function ambition(s, c, gar) {
  if (s.week < 20 || c.stability < 40 || c.civilWar) return;
  // A strait we live on has been shut: open it by force
  if (!c.ai.plan && !c.minor) {
    const closer = straitGrievance(s, c);
    if (closer && chance(s, 0.15)) {
      c.ai.plan = closer;
      c.ai.planAt = s.week;
      c.ai.planWhy = 'strait';
      makeWarCase(s, c, closer);
      news(s, `${c.name} warns it will use force to reopen the shipping lanes ${nameOf(s, closer)} has shut.`, 'war', [c.id, closer]);
      return;
    }
  }
  const quota = c.minor ? (s.smallWars ??= []) : (s.aiWars ??= []);
  const plan = c.ai.plan;
  if (plan) {
    // A plan made weeks ago: strike if it still makes sense, else shelve it
    const ok = c.ai.planWhy === 'strait' || targetScore(s, c, plan) > 0;
    if (!ok) { c.ai.plan = null; return; }
    if (s.week - c.ai.planAt >= 6) {
      c.ai.plan = null;
      c.ai.planWhy = null;
      if (quota.filter((w) => w > s.week - 52).length >= 2) return;
      if (!declareWar(s, c, plan, 'conquest')) {
        quota.push(s.week);
        c.ai.warAt = s.week;
      }
    } else {
      // Get ready: mobilise and form up on the border
      if (c.mob === 0) c.mob = 1;
      const border = Object.values(s.regions).filter((reg) => reg.ctrl === c.id && GEO[reg.id].adj.some((x) => s.regions[x]?.ctrl === plan));
      const free = freeForces(s, c);
      if (border.length && free.troops > 30 && !Object.values(s.armies).some((a) => a.owner === c.id && border.some((b) => b.id === a.region))) {
        const spot = border.sort((x, y) => y.gdp - x.gdp)[0];
        createArmy(s, c, { region: spot.id, troops: Math.floor(free.troops * 0.5), tanks: Math.floor(free.tanks * 0.5) });
      }
    }
    return;
  }
  if ((s.week - (c.ai.warAt ?? -99)) < 104) return;
  if (quota.filter((w) => w > s.week - 52).length >= 2) return;
  const aggression = AGGRESSIVE[c.gov] ?? 0.3;
  let best = null;
  for (const n of neighbours(s, c.id)) {
    const score = targetScore(s, c, n);
    if (score > 0 && (!best || score > best[1])) best = [n, score];
  }
  if (best && chance(s, Math.min(0.5, 0.06 * aggression * best[1]))) {
    c.ai.plan = best[0];
    c.ai.planAt = s.week;
    // The case for the war is prepared in secret while the troops gather
    makeWarCase(s, c, best[0]);
  }
}

// How tempting (and safe) a war on this neighbour looks: 0 means no
function targetScore(s, c, t) {
  if (!alive(s, t) || allied(s, c.id, t) || atWar(s, c.id, t)) return 0;
  // A government doesn't turn on the power that installed it, nor that power on its client
  if (c.regime?.patron === t || s.countries[t]?.regime?.patron === c.id) return 0;
  const minor = s.minors[t];
  if (minor && (minor.puppetOf || minor.capitulated || minor.guarantor === c.id)) return 0;
  if (s.treaties.some((x) => ['nap', 'access', 'armistice'].includes(x.kind) && ((x.a === c.id && x.b === t) || (x.b === c.id && x.a === t)))) return 0;
  if (Object.values(s.alliances).some((al) => al.members.includes(c.id) && al.members.includes(t))) return 0;
  // Games start with no feuds, so a rival needn't be hated already: friends are safe, anyone else is fair game
  // for an ambitious government, and one it has fallen out with more so
  const r = s.countries[t] ? rel(s, c.id, t) : 0;
  if (r > 10) return 0;
  // Who would fight for them
  let theirs = militaryPower(s, t);
  for (const al of alliancesOf(s, t, 'military')) for (const m of al.members) if (m !== t && m !== c.id) theirs += militaryPower(s, m) * 0.6;
  if (minor?.guarantor && minor.guarantor !== c.id) theirs += militaryPower(s, minor.guarantor) * 0.8;
  const mine = militaryPower(s, c.id);
  if (mine < theirs * 2.5) return 0;
  // What there is to gain: claims, resources, a hated rival
  let prize = 0;
  for (const reg of Object.values(s.regions)) {
    if (reg.ctrl !== t) continue;
    if (c.claims.includes(reg.id)) prize += 2;
    if (GEO[reg.id].adj.some((x) => s.regions[x]?.ctrl === c.id)) prize += Object.keys(reg.res).length * 0.5;
  }
  if (r < -60) prize += 1;
  if (prize < 1) return 0;
  const hostility = r < -25 ? 1.5 : r < 0 ? 1 : 0.5;
  return prize * hostility * (AGGRESSIVE[c.gov] ?? 0.3) * Math.min(2, mine / (theirs * 2.5));
}

/* ---------- Standing in the world: trade, friends, spies and science ---------- */

function standing(s, c) {
  initSpies(c);
  if (c.minor) smallNation(s, c);
  const others = Object.values(s.countries).filter((o) => o.id !== c.id && alive(s, o.id) && !atWar(s, c.id, o.id));
  // Free trade with friends
  const ftas = (id) => s.treaties.filter((t) => t.kind === 'fta' && (t.a === id || t.b === id)).length;
  if (chance(s, c.minor ? 0.1 : 0.3) && !(c.minor && ftas(c.id) >= 4)) {
    const partner = others.filter((o) => !(o.minor && ftas(o.id) >= 4) && rel(s, c.id, o.id) > 30 && !treaty(s, 'fta', c.id, o.id) && !sanctioning(s, c.id, o.id) && !sanctioning(s, o.id, c.id) && !Object.values(s.proposals).some((p) => p.from === c.id && p.to === o.id))
      .sort((a, b) => b.gdp - a.gdp)[0];
    if (partner && !(partner.human && chance(s, 0.6))) propose(s, c.id, partner.id, 'fta');
  }
  // A defence pact with a close friend who shares a rival
  const pacts = alliancesOf(s, c.id, 'military');
  if (pacts.length < 2 && chance(s, 0.12)) {
    const rivals = others.filter((o) => rel(s, c.id, o.id) < -40).map((o) => o.id);
    const friend = others.filter((o) => !o.human && rel(s, c.id, o.id) > 60 && !allied(s, c.id, o.id) && alliancesOf(s, o.id, 'military').length < 2 && rivals.some((r) => rel(s, o.id, r) < -30))[0];
    if (friend) {
      const mineFounded = pacts.find((al) => al.founder === c.id && al.members.length < 6);
      if (mineFounded) propose(s, c.id, friend.id, 'alliance', { alliance: mineFounded.id });
      else {
        const made = createAlliance(s, c, { name: `${c.name}–${friend.name} Pact`, kind: 'military', secret: c.gov !== 'democracy' && chance(s, 0.5) });
        if (made?.id) propose(s, c.id, friend.id, 'alliance', { alliance: made.id });
      }
    }
  }
  // Spies on the most hostile major power
  const rival = others.filter((o) => rel(s, c.id, o.id) < -30).sort((a, b) => b.gdp - a.gdp)[0];
  if (rival && !c.spies[rival.id] && chance(s, 0.25)) plant(s, c, rival.id, 3 + Math.floor(rand(s) * 4));
  if (rival && c.counterIntel < 2 && c.gdp > 300) c.counterIntel = 2;
  // Science
  c.research ??= [];
  if (c.research.length < maxResearch(c) && chance(s, 0.4)) {
    const atWarNow = enemiesOf(s, c.id).size > 0;
    const field = atWarNow ? pick(s, ['army', 'air', 'missile']) : chance(s, 0.5) ? c.focus : pick(s, ['industry', 'army', 'energy', 'cyber', 'air', 'naval']);
    if (c.tech[field] < 12 && c.treasury > projectCost(c, c.tech[field] + 1) * 3) startResearch(s, c, field);
  }
}

// What the world's smaller nations do on top of the rest: band together with their neighbours in a trade bloc,
// and, when a much stronger rival threatens them, look for a protector among the powers that are their friends
function smallNation(s, c) {
  const pending = (from, to) => Object.values(s.proposals).some((p) => p.from === from && p.to === to && p.kind === 'alliance');
  // A trade bloc with the neighbours
  if (c.bloc && !alliancesOf(s, c.id, 'economic').length && chance(s, 0.2)) {
    const bloc = Object.values(s.alliances).find((al) => al.name === c.bloc);
    if (bloc) {
      const host = s.countries[bloc.founder] && !s.countries[bloc.founder].human ? bloc.founder : bloc.members.find((m) => !s.countries[m]?.human);
      if (host && bloc.members.length < 16 && !pending(host, c.id)) propose(s, host, c.id, 'alliance', { alliance: bloc.id });
    } else {
      const made = createAlliance(s, c, { name: c.bloc, kind: 'economic' });
      if (made?.id) {
        const others = Object.values(s.countries).filter((o) => o.id !== c.id && o.bloc === c.bloc && alive(s, o.id) && !atWar(s, c.id, o.id));
        for (const o of others) propose(s, c.id, o.id, 'alliance', { alliance: made.id });
      }
    }
  }
  // A pact we founded that no one joined is wound up
  for (const al of Object.values(s.alliances)) {
    if (al.founder === c.id && al.members.length === 1 && s.week - al.since > 8 && !Object.values(s.proposals).some((p) => p.terms?.alliance === al.id)) delete s.alliances[al.id];
  }
  // A protector against a rival far stronger than us
  if (alliancesOf(s, c.id, 'military').some((al) => al.members.length > 1) || !chance(s, 0.35)) return;
  const mine = militaryPower(s, c.id);
  const threat = Object.values(s.countries).filter((o) => o.id !== c.id && alive(s, o.id) && rel(s, c.id, o.id) < -30 && militaryPower(s, o.id) > mine * 1.5)
    .sort((a, b) => militaryPower(s, b.id) - militaryPower(s, a.id))[0];
  if (!threat) return;
  const protector = Object.values(s.countries)
    .filter((o) => o.id !== c.id && o.id !== threat.id && alive(s, o.id) && !o.minor && rel(s, c.id, o.id) >= 40 && rel(s, o.id, threat.id) < 10 && !atWar(s, c.id, o.id))
    .filter((o) => o.human || (rel(s, o.id, c.id) >= 45 && alliancesOf(s, o.id, 'military').length < 2))
    .sort((a, b) => militaryPower(s, b.id) - militaryPower(s, a.id))[0];
  if (!protector || pending(c.id, protector.id) || pending(protector.id, c.id)) return;
  const theirs = alliancesOf(s, protector.id, 'military').find((al) => al.founder === protector.id && al.members.length < 10 && !al.members.some((m) => rel(s, c.id, m) < -20));
  if (theirs && !protector.human) {
    propose(s, protector.id, c.id, 'alliance', { alliance: theirs.id });
  } else if (!alliancesOf(s, c.id, 'military').length) {
    const made = createAlliance(s, c, { name: `${c.name}–${protector.name} Defence Pact`, kind: 'military' });
    if (made?.id) {
      propose(s, c.id, protector.id, 'alliance', { alliance: made.id });
      news(s, `${c.name}, fearing ${threat.name}, asks ${protector.name} for protection.`, 'diplomacy', [c.id, protector.id, threat.id]);
    }
  }
}

function threatTo(s, cid, regionId, enemySet) {
  let t = 0;
  for (const id of GEO[regionId].adj) {
    const reg = s.regions[id];
    if (!reg || !enemySet.has(reg.ctrl)) continue;
    for (const a of Object.values(s.armies)) if (a.region === id && enemySet.has(a.owner)) t += a.troops;
    t += 5;
  }
  return t;
}

function defenceHere(s, cid, regionId) {
  let t = 0;
  for (const a of Object.values(s.armies)) if (a.region === regionId && a.owner === cid) t += a.troops;
  return t;
}

export { RESOURCES };
