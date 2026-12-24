// Diplomacy: war and peace, alliances, treaties, deals, sanctions, the straits and the UN Security Council.

import { secretPactFound } from './cargo.js';
import {
  dealTerms, termsProblem, packageTerms, packageProblem, packageSentence, asPackage, TREATY_PARTS, MAX_ROUNDS, COUNTERABLE,
  COUNTER_KINDS, WEAPON_NAMES,
} from './deals.js';
import { startDeal, dealsTick, dealText } from './agreements.js';
import { regimeChange } from './coups.js';
import { RESOURCE_INFO } from './data/regions.js';
import { CHOKEPOINTS } from './data/world.js';
import { REGION_NAMES } from './names.js';
import {
  P5, clamp, news, alert, nameOf, nation, isMinor, alive, atWar, allied, enemiesOf, alliancesOf, treaty, rel, addRel,
  setRel, nextId, money, warBetween, warCaseMade, warCasePending,
  chronicle,
} from './core.js';
import { orderArmy, blockers, route, freeForces, placeArmyAt } from './military.js';
import { held, hasLine } from './arms.js';

const regionName = (id) => REGION_NAMES[id] ?? id;
export const PROPOSAL_WEEKS = 4;

export const PROPOSALS = {
  alliance: 'Join alliance',
  pact: 'Form an alliance',
  fta: 'Free trade agreement',
  nap: 'Non-aggression pact',
  access: 'Military access',
  deal: 'Resource agreement',
  package: 'Package deal',
  loan: 'Loan',
  peace: 'Peace treaty',
  joinWar: 'Join the war',
  callToArms: 'Call to arms',
};

/* ---------- War ---------- */

// With leaveShared, any alliance or trade bloc both sides belong to is left first, in the same step
export function declareWar(s, c, target, goal = 'conquest', { leaveShared = false } = {}) {
  const t = nation(s, target);
  if (!t || !alive(s, target) || target === c.id) return 'Pick a country to declare war on.';
  if (atWar(s, c.id, target)) return `You are already at war with ${t.name}.`;
  if (s.minors[target]?.puppetOf === c.id) return `${t.name} is already under your control.`;
  if (s.minors[target]?.capitulated) return `${t.name} has already surrendered.`;
  const shared = Object.values(s.alliances).filter((al) => al.members.includes(c.id) && al.members.includes(target));
  const blocking = shared.find((al) => al.kind === 'military');
  if (blocking && !leaveShared) return `You are both in ${blocking.name}. Leave it before going to war.`;
  if (leaveShared) for (const al of shared) leaveAlliance(s, c, al.id);

  // No war without a case for it, prepared in advance (Diplomacy, or when sending an army)
  if (!warCaseMade(s, c, target)) {
    const wait = warCasePending(s, c, target);
    return wait > 0
      ? `The case for war against ${t.name} is still being prepared: ready in about ${Math.ceil(wait)} week${Math.ceil(wait) === 1 ? '' : 's'}.`
      : `You must justify a war on ${t.name} before declaring it. Start preparing the case (it takes about 45 seconds); it stays secret unless their spies are deep inside our government.`;
  }
  const nap = treaty(s, 'nap', c.id, target);
  const claim = c.claims.some((rid) => s.regions[rid]?.ctrl === target);
  // A leader who has made the case to the nation goes to war with the public behind them
  const justified = warCaseMade(s, c, target);
  let cost = claim ? 5 : justified ? 10 : 18;
  if (nap) {
    s.treaties = s.treaties.filter((x) => x !== nap);
    cost += 25;
    news(s, `${c.name} tears up its non-aggression pact with ${t.name}.`, 'diplomacy', [c.id, target]);
  }
  c.rep = Math.max(0, c.rep - cost);
  if (justified) c.rally += 8;
  else if (c.gov !== 'autocracy' && rel(s, c.id, target) > -50 && !claim) c.boost -= 6;
  s.treaties = s.treaties.filter((x) => !(['fta', 'access', 'deal'].includes(x.kind) && ((x.a === c.id && x.b === target) || (x.b === c.id && x.a === target))));
  startWar(s, c.id, target, goal);
  if (justified || claim) warBetween(s, c.id, target).justified = c.id;
  // The case has served its purpose
  if (c.warCases) delete c.warCases[target];
  news(s, `${c.name} declares war on ${t.name}${claim ? ', pressing its territorial claims' : justified ? ' after its leader made the case to the nation' : ''}.`, 'war', [c.id, target]);
  if (s.countries[target]) {
    s.countries[target].rally += 14;
    alert(s, target, `${c.name} has declared war on us. Our people rally to the flag.`, 'war');
  }
  callAllies(s, c.id, target);
  reactToAggression(s, c.id, target);
  return null;
}

export function startWar(s, a, b, goal = 'conquest') {
  if (atWar(s, a, b)) return;
  s.wars.push({ id: nextId(s, 'w'), a, b, since: s.week, goal, lossA: 0, lossB: 0 });
  chronicle(s, [a, b], `${nameOf(s, a)} went to war with ${nameOf(s, b)}${goal === 'defence' ? ', honouring an alliance' : goal === 'alliance' ? ', alongside an ally' : ''}.`, 'war');
  addRel(s, a, b, -60);
  for (const p of Object.values(s.proposals)) {
    if ((p.from === a && p.to === b) || (p.from === b && p.to === a)) delete s.proposals[p.id];
  }
}

// Defensive allies and guarantors are called to fight
function callAllies(s, aggressor, victim) {
  const called = new Set();
  for (const al of alliancesOf(s, victim, 'military')) {
    for (const m of al.members) if (m !== victim && m !== aggressor) called.add(m);
  }
  const g = nation(s, victim)?.guarantor;
  if (g && g !== aggressor) called.add(g);
  for (const m of called) {
    const c = s.countries[m];
    if (!c || !alive(s, m) || atWar(s, m, aggressor) || allied(s, m, aggressor)) continue;
    if (c.human) {
      propose(s, victim, m, 'callToArms', { enemy: aggressor, ally: victim }, true);
      continue;
    }
    const guarantor = nation(s, victim)?.guarantor === m;
    const willing = rel(s, m, aggressor) < 40 && (guarantor || al(s, m, victim) || rel(s, m, victim) > 40);
    if (willing) {
      for (const pact of alliancesOf(s, victim, 'military')) if (pact.secret && pact.members.includes(m)) revealAlliance(s, pact, `as ${c.name} goes to war for ${nameOf(s, victim)}`);
      startWar(s, m, aggressor, 'defence');
      news(s, `${c.name} honours its commitments and declares war on ${nameOf(s, aggressor)} in defence of ${nameOf(s, victim)}.`, 'war', [m, aggressor, victim]);
      alert(s, aggressor, `${c.name} has entered the war against us.`, 'war');
    } else {
      news(s, `${c.name} declines to fight for ${nameOf(s, victim)}.`, 'diplomacy', [m, victim]);
    }
  }
}

const al = (s, a, b) => allied(s, a, b);

// Friends of the victim with no love for the aggressor impose sanctions
function reactToAggression(s, aggressor, victim) {
  const ag = s.countries[aggressor];
  const sanctioners = [];
  for (const c of Object.values(s.countries)) {
    if (c.human || c.id === aggressor || c.id === victim || !alive(s, c.id)) continue;
    if (allied(s, c.id, aggressor)) continue;
    const friend = allied(s, c.id, victim) || rel(s, c.id, victim) > 35;
    if (friend && rel(s, c.id, aggressor) < 20 && !s.sanctions[`${c.id}>${aggressor}`]) {
      s.sanctions[`${c.id}>${aggressor}`] = true;
      addRel(s, c.id, aggressor, -15);
      sanctioners.push(c.name);
    } else {
      addRel(s, c.id, aggressor, friend ? -20 : -6);
    }
  }
  if (sanctioners.length && ag) {
    news(s, `${sanctioners.length} countries impose sanctions on ${ag.name} over its attack on ${nameOf(s, victim)}.`, 'diplomacy', [aggressor]);
    alert(s, aggressor, `In response to the war, sanctions were imposed by: ${sanctioners.join(', ')}.`, 'bad');
  }
}

export function makePeace(s, a, b, terms = {}) {
  const war = warBetween(s, a, b);
  if (!war) return;
  s.wars = s.wars.filter((w) => w !== war);
  const cede = terms.cede ?? [];
  const ceded = new Set();
  for (const { region, to } of cede) {
    const reg = s.regions[region];
    if (!reg || (to !== a && to !== b)) continue;
    const from = to === a ? b : a;
    if ((reg.owner !== a && reg.owner !== b) || (reg.owner !== from && reg.ctrl !== from)) continue;
    reg.owner = to;
    reg.ctrl = to;
    reg.unrest = 50;
    reg.battle = null;
    ceded.add(region);
  }
  // The loser lets the winner's troops pass from now on
  if (terms.access && !treaty(s, 'access', a, b)) {
    s.treaties.push({ id: nextId(s, 't'), kind: 'access', a, b, since: s.week, until: s.week + 99999 });
    news(s, `${nameOf(s, a)} and ${nameOf(s, b)} agree to let each other's troops pass.`, 'diplomacy', [a, b]);
  }
  if (!terms.armistice) {
    for (const reg of Object.values(s.regions)) {
      if (ceded.has(reg.id)) continue;
      if ((reg.owner === a && reg.ctrl === b) || (reg.owner === b && reg.ctrl === a)) {
        reg.ctrl = reg.owner;
        reg.unrest = 0;
        reg.battle = null;
      }
    }
  } else {
    s.treaties.push({ id: nextId(s, 't'), kind: 'armistice', a, b, since: s.week, until: s.week + 9999 });
  }
  // Armies left standing on the other side's ground go home (not out of other wars or allies' land)
  for (const army of Object.values(s.armies)) {
    if (army.owner !== a && army.owner !== b) continue;
    const other = army.owner === a ? b : a;
    const holder = s.regions[army.region].ctrl;
    if (holder !== other) continue;
    const home = Object.values(s.regions).find((r) => r.ctrl === army.owner && r.owner === army.owner);
    if (home) { placeArmyAt(army, home.id); army.path = []; army.op = { kind: 'hold', target: home.id, at: [army.x, army.y], aggr: 'balanced' }; army.status = `Withdrawn to ${regionName(home.id)}`; }
  }
  for (const c of [s.countries[a], s.countries[b]]) if (c) { c.blockades[a === c.id ? b : a] && delete c.blockades[a === c.id ? b : a]; c.airOps = c.airOps.filter((o) => s.regions[o.region].ctrl !== (a === c.id ? b : a)); }
  // The loser gets a new government, friendly to the winner
  if (terms.regime && (terms.regime === a || terms.regime === b) && s.countries[terms.regime]) {
    regimeChange(s, s.countries[terms.regime], { kind: 'installed', patron: terms.regime === a ? b : a });
  }
  if (terms.reparations && terms.reparations.amount > 0) {
    const { from, amount, years = 5 } = terms.reparations;
    const to = from === a ? b : a;
    s.treaties.push({ id: nextId(s, 't'), kind: 'reparations', a: from, b: to, payment: amount / 52, since: s.week, until: s.week + years * 52 });
  }
  addRel(s, a, b, 25);
  const parts = [];
  if (ceded.size) parts.push(`ceding ${[...ceded].map(regionName).join(', ')}`);
  if (terms.reparations?.amount) parts.push(`with reparations of ${money(terms.reparations.amount)} a year`);
  if (terms.armistice) parts.push('freezing the front line');
  if (terms.regime) parts.push(`with a new government for ${nameOf(s, terms.regime)}`);
  news(s, `${nameOf(s, a)} and ${nameOf(s, b)} sign ${terms.armistice ? 'an armistice' : 'a peace treaty'}${parts.length ? `, ${parts.join(', ')}` : ''}.`, 'peace', [a, b]);
  chronicle(s, [a, b], `${terms.armistice ? 'Armistice' : 'Peace'} between ${nameOf(s, a)} and ${nameOf(s, b)}${parts.length ? `, ${parts.join(', ')}` : ''}.`, 'peace');
}

/* ---------- Proposals ---------- */

export function propose(s, from, to, kind, terms = {}, system = false) {
  if (!Object.hasOwn(PROPOSALS, kind)) return 'Unknown proposal.';
  // A call to arms is sent by the game itself when an ally is attacked; a leader asks for help with joinWar
  if (kind === 'callToArms' && !system) return 'Ask for help with a request to join the war.';
  if (!alive(s, to) || !s.countries[to]) return 'You can only make proposals to a country with a government.';
  if (from === to) return 'Pick another country.';
  terms = cleanTerms(kind, terms, from);
  const dup = Object.values(s.proposals).find((p) => p.from === from && p.to === to && p.kind === kind && JSON.stringify(p.terms) === JSON.stringify(terms));
  if (dup) return 'That proposal is already waiting for an answer.';
  const err = system ? null : validate(s, from, to, kind, terms);
  if (err) return err;
  const id = nextId(s, 'p');
  s.proposals[id] = { id, from, to, kind, terms, week: s.week, expires: s.week + PROPOSAL_WEEKS };
  alert(s, to, `${nameOf(s, from)} proposes: ${describe(s, s.proposals[id])}`, 'proposal', { proposal: id });
  return null;
}

// Terms as the engine keeps them: resource agreements and packages cleaned up, a loan naming its lender if it is
// not the side proposing it
function cleanTerms(kind, terms, from) {
  if (kind === 'deal') return dealTerms(terms);
  if (kind === 'package') return packageTerms(terms);
  if (kind === 'loan') {
    const out = { ...terms };
    if (out.lender == null || out.lender === from) delete out.lender;
    return out;
  }
  return terms;
}

// A resource agreement in which the buyer has asked the seller to name the price
const asksPrice = (p) => p.kind === 'deal' && p.terms.pay !== 'goods' && (p.terms.price == null || p.terms.price === '');

/* ---------- Counter-offers ---------- */

// The side a proposal was sent to answers it with terms of its own: the proposal goes back the other way, with
// the earlier offers kept so both can see how the talks went. A resource agreement, a loan, a treaty or a package
// can be countered with a resource agreement, a loan or a package, up to MAX_ROUNDS times in all; each counter-offer
// gives the other side the usual four weeks to answer.
export function counter(s, cid, id, { kind, terms } = {}) {
  const p = s.proposals[id];
  if (!p || p.to !== cid) return 'That proposal is no longer open.';
  if (!COUNTERABLE.includes(p.kind)) return 'This proposal can only be accepted or declined.';
  const round = p.round ?? 0;
  if (round >= MAX_ROUNDS) return `After ${MAX_ROUNDS} counter-offers the talks are at an end: accept or decline.`;
  kind ??= COUNTER_KINDS.includes(p.kind) ? p.kind : 'package';
  if (!COUNTER_KINDS.includes(kind)) return 'A counter-offer is a resource agreement, a loan or a package.';
  terms = terms && typeof terms === 'object' ? terms : {};
  // A loan countered with a loan keeps its lender unless the counter names another
  if (kind === 'loan') terms = { ...terms, lender: terms.lender ?? (p.kind === 'loan' ? p.terms.lender ?? p.from : p.from) };
  terms = cleanTerms(kind, terms, cid);
  const same = asksPrice({ kind, terms }) === asksPrice(p) && JSON.stringify(asPackage(kind, terms, cid)) === JSON.stringify(asPackage(p.kind, p.terms, p.from));
  if (same) return 'Change something to make a counter-offer, or accept it as it is.';
  if (asksPrice({ kind, terms }) && round + 1 >= MAX_ROUNDS) return 'There is no round left for them to name a price: set one.';
  const err = validate(s, cid, p.from, kind, terms);
  if (err) return err;
  const named = asksPrice(p) && kind === 'deal';
  p.talks ??= [{ by: p.from, kind: p.kind, terms: p.terms, w: p.week }];
  p.talks.push({ by: cid, kind, terms, w: s.week });
  Object.assign(p, { from: cid, to: p.from, kind, terms, round: round + 1, week: s.week, expires: s.week + PROPOSAL_WEEKS });
  const left = MAX_ROUNDS - p.round;
  const after = left ? ' Accept, decline or counter it in Diplomacy, Proposals.' : ' That was the last counter-offer: accept or decline it.';
  if (named) alert(s, p.to, `${nameOf(s, cid)} named its price for the private ${RESOURCE_INFO[terms.res]?.name.toLowerCase() ?? ''} agreement: ${money(Number(terms.price) || 0)}${terms.every === 'once' ? '' : ' a delivery'}.${after}`, 'proposal', { proposal: id });
  else alert(s, p.to, `${nameOf(s, cid)} answers with a counter-offer: ${describe(s, p)}.${after}`, 'proposal', { proposal: id });
  return null;
}

function validate(s, from, to, kind, t) {
  const a = s.countries[from];
  const b = s.countries[to];
  switch (kind) {
    case 'alliance': {
      const al = s.alliances[t.alliance];
      if (!al || !al.members.includes(from)) return 'You can only invite countries to an alliance you belong to.';
      if (al.members.includes(to)) return `${b.name} is already a member.`;
      if (atWar(s, from, to)) return 'You are at war with them.';
      return null;
    }
    case 'pact': {
      if (!['military', 'economic'].includes(t.kind)) return 'Pick a military alliance or a trade bloc.';
      if (atWar(s, from, to)) return 'You are at war with them.';
      if (Object.values(s.alliances).some((al) => al.kind === t.kind && al.members.includes(from) && al.members.includes(to))) return `You are already in ${t.kind === 'military' ? 'a military alliance' : 'a trade bloc'} together.`;
      return null;
    }
    case 'fta':
      if (treaty(s, 'fta', from, to)) return 'You already have a free trade agreement.';
      if (atWar(s, from, to)) return 'You are at war with them.';
      return null;
    case 'nap':
      if (treaty(s, 'nap', from, to)) return 'You already have a non-aggression pact.';
      if (atWar(s, from, to)) return 'Make peace first.';
      return null;
    case 'access':
      if (treaty(s, 'access', from, to)) return 'You already have military access.';
      if (atWar(s, from, to)) return 'You are at war with them.';
      return null;
    case 'deal': {
      t = dealTerms(t);
      if (t.seller !== from && t.seller !== to) return 'Choose who sells.';
      if (atWar(s, from, to)) return 'You are at war with them.';
      const bad = termsProblem(t);
      if (bad) return bad;
      // In a private deal the seller can be asked to name the price: a buyer asks, and the seller answers with it
      if (t.pay === 'money' && t.price == null && !(t.secret && t.seller === to)) return 'Set a price for each delivery.';
      const exclusive = s.treaties.find((x) => x.kind === 'deal' && x.a === t.seller && x.res === t.res && x.exclusive && !x.done);
      if (exclusive) return `${nameOf(s, t.seller)} has promised all its ${RESOURCE_INFO[t.res].name.toLowerCase()} to ${nameOf(s, exclusive.b)}.`;
      return null;
    }
    case 'loan': {
      const amount = Number(t.amount);
      const lender = t.lender ?? from;
      if (lender !== from && lender !== to) return 'Choose who lends.';
      const borrower = lender === from ? to : from;
      if (s.countries[borrower]?.defaulted) return `${nameOf(s, borrower)} cannot borrow while in default.`;
      if (lender === from) { if (!(amount > 0) || amount > a.treasury) return `You can lend up to ${money(a.treasury)} from your reserves.`; }
      else if (!(amount > 0)) return 'Set how much is lent.';
      else if (amount > b.treasury) return `${b.name} can lend at most ${money(b.treasury)} from its reserves.`;
      if (!(t.years >= 1 && t.years <= 30) || !(t.rate >= 0 && t.rate <= 25)) return 'Loans run 1 to 30 years at 0–25% interest.';
      return null;
    }
    case 'package': return packageInvalid(s, from, to, packageTerms(t));
    case 'peace': {
      if (!atWar(s, from, to)) return 'You are not at war with them.';
      for (const c of t.cede ?? []) {
        const reg = s.regions[c.region];
        if (!reg || (c.to !== from && c.to !== to)) return 'A ceded province is not valid.';
        const giver = c.to === from ? to : from;
        if ((reg.owner !== giver && reg.ctrl !== giver) || ![from, to].includes(reg.owner)) return `${regionName(c.region)} is not theirs to give.`;
      }
      for (const id of [from, to]) {
        const owned = Object.values(s.regions).filter((reg) => reg.owner === id).length;
        const ceded = (t.cede ?? []).filter((c) => c.to !== id && s.regions[c.region]?.owner === id).length;
        if (owned > 0 && ceded >= owned) return `${nameOf(s, id)} cannot cede its last province.`;
      }
      if (t.reparations) {
        const payer = s.countries[t.reparations.from];
        if (!payer || ![from, to].includes(t.reparations.from)) return 'Reparations must be paid by one side of the war.';
        const amount = Number(t.reparations.amount);
        const years = Number(t.reparations.years ?? 5);
        if (!(amount > 0) || !(years >= 1 && years <= 30)) return 'Set reparations as an amount a year, for 1 to 30 years.';
        if (amount > payer.gdp * 0.1) return 'Reparations can be at most 10% of the payer\'s GDP a year.';
      }
      if (t.regime != null && ![from, to].includes(t.regime)) return 'A new government can only be installed on one side of the war.';
      return null;
    }
    case 'callToArms':
      if (t.ally !== from || !atWar(s, from, t.enemy)) return `${nameOf(s, from)} is no longer at war with ${nameOf(s, t.enemy)}.`;
      if (atWar(s, to, t.enemy)) return `${b.name} is already at war with them.`;
      return null;
    case 'joinWar':
      if (!atWar(s, from, t.enemy)) return `You are not at war with ${nameOf(s, t.enemy)}.`;
      if (atWar(s, to, t.enemy)) return `${b.name} is already at war with them.`;
      if (allied(s, to, t.enemy)) return `${b.name} is allied with ${nameOf(s, t.enemy)}.`;
      return null;
    default:
      return null;
  }
}

// Why a package can't go ahead, part by part: the goods (as for a resource agreement), the money each side pays
// or lends at signing (it must have it), the weapons handed over (from what is not with an army), and treaties
// the two do not have already
function packageInvalid(s, from, to, t) {
  const bad = packageProblem(t, from, to);
  if (bad) return bad;
  if (atWar(s, from, to)) return 'You are at war with them.';
  const due = { [from]: 0, [to]: 0 };
  for (const x of t.parts) {
    if (x.kind === 'goods') {
      const exclusive = s.treaties.find((d) => d.kind === 'deal' && d.a === x.seller && d.res === x.res && d.exclusive && !d.done);
      if (exclusive) return `${nameOf(s, x.seller)} has promised all its ${RESOURCE_INFO[x.res].name.toLowerCase()} to ${nameOf(s, exclusive.b)}.`;
    } else if (x.kind === 'money' || x.kind === 'loan') {
      due[x.from] += x.amount;
    } else if (x.kind === 'arms') {
      const c = s.countries[x.from];
      const have = { tanks: held(s, x.from, 'tanks'), aircraft: held(s, x.from, 'aircraft'), missiles: held(s, x.from, 'missiles') };
      for (const k of ['tanks', 'aircraft', 'missiles']) {
        if (x[k] > have[k]) return `${c.name} has ${have[k] ? `only ${have[k].toLocaleString('en')}` : 'no'} ${WEAPON_NAMES[k][1]} to hand over${k === 'tanks' ? ' (tanks with its armies stay with them)' : ''}.`;
      }
    } else if (TREATY_PARTS[x.kind] && treaty(s, x.kind, from, to)) {
      return `${s.countries[from].name} and ${s.countries[to].name} already have ${TREATY_PARTS[x.kind]}.`;
    }
  }
  for (const id of [from, to]) {
    const c = s.countries[id];
    if (due[id] > c.treasury + 1e-9) return `${c.name} can't find ${money(due[id])} at signing (money up front and loans): it holds ${money(Math.max(0, c.treasury))} in reserves.`;
  }
  return null;
}

// Secret agreements say so
export function describe(s, p) {
  const text = describeTerms(s, p);
  return p.terms?.secret && ['fta', 'nap', 'access', 'loan'].concat('pact').includes(p.kind) ? `${text} (in secret)` : text;
}
function describeTerms(s, p) {
  const t = p.terms;
  switch (p.kind) {
    case 'alliance': return `join ${s.alliances[t.alliance]?.name ?? 'an alliance'}`;
    case 'pact': return `a new ${t.kind === 'military' ? 'military alliance' : 'trade bloc'} of the two of us${t.name ? `, ${t.name}` : ''}`;
    case 'fta': return 'a free trade agreement';
    case 'nap': return 'a non-aggression pact';
    case 'access': return 'mutual military access';
    case 'deal': {
      const d = dealTerms(t);
      return dealText(s, { ...d, a: d.seller, b: d.seller === p.from ? p.to : p.from });
    }
    case 'loan': return t.lender != null && t.lender !== p.from
      ? `a loan from ${nameOf(s, t.lender)} of ${money(Number(t.amount))} over ${t.years} years at ${t.rate}%`
      : `a loan of ${money(Number(t.amount))} over ${t.years} years at ${t.rate}%`;
    case 'package': return `a package: ${packageSentence(packageTerms(t), { a: p.from, b: p.to, name: (id) => nameOf(s, id), money })}`;
    case 'peace': {
      const parts = [];
      if (t.armistice) parts.push('an armistice along the current front');
      else parts.push('peace');
      for (const c of t.cede ?? []) parts.push(`${regionName(c.region)} to ${nameOf(s, c.to)}`);
      if (t.reparations?.amount) parts.push(`${nameOf(s, t.reparations.from)} pays ${money(Number(t.reparations.amount))} a year for ${t.reparations.years ?? 5} years`);
      if (t.regime) parts.push(`${nameOf(s, t.regime === p.from ? p.to : p.from)} installs a new, friendly government in ${nameOf(s, t.regime)}`);
      if (t.access) parts.push('military access for each other\'s troops');
      return parts.join('; ');
    }
    case 'joinWar': return `join the war against ${nameOf(s, t.enemy)}`;
    case 'callToArms': return `honour your alliance and defend ${nameOf(s, t.ally)} against ${nameOf(s, t.enemy)}`;
    default: return p.kind;
  }
}

// Several countries asked to let the same army through: those still in its way over land, if every one of them
// has yet to answer (none if it can now get there over land, or someone it hasn't asked is in the way too)
function stillAsked(s, owner, army, target) {
  if (route(s, owner, army.region, target, { offensive: true })) return [];
  const holder = s.regions[target]?.ctrl;
  const block = blockers(s, owner, army.region, target).filter((x) => x !== holder);
  const asked = (x) => Object.values(s.proposals).some((q) => q.from === owner && q.to === x && q.kind === 'access' && q.terms?.army === army.id && q.terms?.target === target);
  return block.length && block.every(asked) ? block : [];
}

// Access granted: the army that was waiting at the border sets off for where it was sent
function resumeMarch(s, p) {
  const t = p.terms ?? {};
  const army = s.armies[t.army];
  const c = s.countries[p.from];
  if (!army || !c || army.owner !== p.from || !t.target) return;
  const granted = `${nameOf(s, p.to)} granted access`;
  if (army.sea) {
    alert(s, p.from, `${granted}, but ${army.name} has already sailed: it lands as planned.`, 'info', { front: true });
    return;
  }
  // Still waiting for the others asked for the same march: it sets off once the last one agrees
  const waiting = stillAsked(s, p.from, army, t.target);
  if (waiting.length) {
    const names = waiting.map((x) => nameOf(s, x));
    const list = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    const moving = army.op && army.op.kind !== 'hold';
    const text = moving ? `${granted}. Once ${list} ${names.length > 1 ? 'agree' : 'agrees'} too, ${army.name} takes the land route.`
      : `${granted}. ${army.name} waits for ${names.length > 1 ? `answers from ${list}` : `${list}'s answer`}.`;
    alert(s, p.from, text, 'info', { front: true });
    return;
  }
  const err = orderArmy(s, c, army, { kind: 'go', target: t.target });
  alert(s, p.from, err ? `${granted}, but ${army.name} still can't reach its objective: ${err}` : `${granted}: ${army.name} is on its way.`, err ? 'warn' : 'good', { front: true });
}

export function respond(s, cid, id, accept, { price } = {}) {
  const p = s.proposals[id];
  if (!p || p.to !== cid) return 'That proposal is no longer open.';
  if (!alive(s, p.from) || !alive(s, p.to)) {
    delete s.proposals[id];
    return 'That proposal is no longer valid because one side is no longer active.';
  }
  // A buyer asked us to name our price for a private deal: our answer is a counter-offer with the price in it
  if (accept && asksPrice(p)) {
    price = price == null || price === '' ? NaN : Number(price);
    if (!(price >= 0) || !Number.isFinite(price)) return 'Name a price for each delivery.';
    return counter(s, cid, id, { kind: 'deal', terms: { ...p.terms, price: Math.round(price * 10000) / 10000 } });
  }
  delete s.proposals[id];
  // A call to arms that no longer stands (the war is over) can't be honoured, nor is refusing it a betrayal
  const err = accept || p.kind === 'callToArms' ? validate(s, p.from, p.to, p.kind, p.terms) : null;
  if (err) {
    alert(s, cid, `The proposal can no longer go ahead: ${err}`, 'warn');
    return null;
  }
  const from = nameOf(s, p.from);
  const to = nameOf(s, p.to);
  if (!accept) {
    if ((p.round ?? 0) > 0 && COUNTERABLE.includes(p.kind)) alert(s, p.from, `${to} walked away from the talks, turning down our last offer: ${describe(s, p)}.`, 'warn');
    else if (p.kind === 'access') alert(s, p.from, `${to} refused our troops passage. They can't march across ${to}: they will go round by sea instead, or a war against it opens the way (Diplomacy, or its provinces on the map).`, 'warn', { country: p.to });
    else alert(s, p.from, `${to} declined: ${describe(s, p)}.`, 'warn');
    if (p.kind === 'callToArms') {
      const c = s.countries[cid];
      c.rep = Math.max(0, c.rep - 8);
      addRel(s, cid, p.terms.ally, -25);
      news(s, `${to} refuses to come to ${nameOf(s, p.terms.ally)}'s defence.`, 'diplomacy', [cid, p.terms.ally]);
    }
    return null;
  }
  alert(s, p.from, `${to} accepted: ${describe(s, p)}.`, 'good');
  const t = p.terms;
  switch (p.kind) {
    case 'alliance': {
      const al = s.alliances[t.alliance];
      if (!al) break;
      al.members.push(p.to);
      chronicle(s, al.members, `${to} joined ${al.name}${al.secret ? ' (in secret)' : ''}.`, 'treaty');
      for (const m of al.members) if (m !== p.to) addRel(s, m, p.to, 20);
      if (al.secret) for (const m of al.members) alert(s, m, `${to} has secretly joined ${al.name}.`, 'good');
      else news(s, `${to} joins ${al.name}.`, 'diplomacy', [p.to]);
      break;
    }
    case 'pact': {
      // An alliance of two, founded only now that both have agreed
      let name = String(t.name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 40) || `${from}–${to} ${t.kind === 'military' ? 'Pact' : 'Trade Bloc'}`;
      for (let n = 2; Object.values(s.alliances).some((al) => al.name.toLowerCase() === name.toLowerCase()); n++) name = `${name.replace(/ \d+$/, '')} ${n}`;
      const id = nextId(s, 'al');
      s.alliances[id] = { id, name, kind: t.kind, members: [p.from, p.to], founder: p.from, since: s.week, secret: Boolean(t.secret) };
      addRel(s, p.from, p.to, 20);
      chronicle(s, [p.from, p.to], `${from} and ${to} founded ${name}, ${t.kind === 'military' ? 'a military alliance' : 'a trade bloc'}${t.secret ? ' (in secret)' : ''}.`, 'treaty');
      if (t.secret) for (const m of [p.from, p.to]) alert(s, m, `${name} is founded in secret. Only its members, and spies inside them, will know.`, 'good');
      else news(s, `${from} and ${to} form ${t.kind === 'military' ? 'a military alliance' : 'a trade bloc'}: ${name}.`, 'diplomacy', [p.from, p.to]);
      break;
    }
    case 'fta': case 'nap': case 'access':
      signPact(s, p.kind, p.from, p.to, Boolean(t?.secret));
      if (p.kind === 'access') resumeMarch(s, p);
      break;
    case 'deal':
      startDeal(s, p);
      break;
    case 'loan': {
      const lender = t.lender ?? p.from;
      signLoan(s, lender, lender === p.from ? p.to : p.from, t, Boolean(t.secret));
      break;
    }
    case 'package':
      signPackage(s, p);
      break;
    case 'peace':
      makePeace(s, p.from, p.to, t);
      break;
    case 'joinWar':
    case 'callToArms': {
      if (atWar(s, p.to, t.enemy)) break;
      for (const pact of alliancesOf(s, p.to, 'military')) if (pact.secret && pact.members.includes(t.ally ?? p.from)) revealAlliance(s, pact, `as ${to} enters the war`);
      startWar(s, p.to, t.enemy, p.kind === 'callToArms' ? 'defence' : 'alliance');
      addRel(s, p.to, p.from, 15);
      news(s, `${to} enters the war against ${nameOf(s, t.enemy)} alongside ${from}.`, 'war', [p.to, t.enemy, p.from]);
      alert(s, t.enemy, `${to} has declared war on us.`, 'war');
      break;
    }
  }
  return null;
}

// Free trade, a non-aggression pact or military access, signed. quiet: part of a package, which makes its own
// headline.
function signPact(s, kind, a, b, secret, quiet = false) {
  const pact = { id: nextId(s, 't'), kind, a, b, since: s.week, until: s.week + 99999, secret };
  s.treaties.push(pact);
  addRel(s, a, b, kind === 'fta' ? 12 : 8);
  chronicle(s, [a, b], `${nameOf(s, a)} and ${nameOf(s, b)} signed ${kind === 'fta' ? 'a free trade agreement' : kind === 'nap' ? 'a non-aggression pact' : 'a military access agreement'}${secret ? ' (in secret)' : ''}.`, 'treaty');
  // A secret one makes no headlines: only spies inside either country find out (and neutral ones may tell)
  if (pact.secret) secretPactFound(s, pact);
  else if (!quiet && !(kind === 'fta' && s.countries[a]?.minor && s.countries[b]?.minor)) {
    news(s, `${nameOf(s, a)} and ${nameOf(s, b)} sign ${kind === 'fta' ? 'a free trade agreement' : kind === 'nap' ? 'a non-aggression pact' : 'a military access agreement'}.`, 'diplomacy', [a, b]);
  }
  return pact;
}

// The money changes hands at once; the borrower repays it, with interest, in the budget each week
function signLoan(s, from, to, t, secret, quiet = false) {
  const amount = Number(t.amount);
  const rate = Number(t.rate);
  const years = Number(t.years);
  s.countries[from].treasury -= amount;
  s.countries[to].treasury += amount;
  const yearly = amount * (rate / 100) / (1 - Math.pow(1 + rate / 100, -years)) || amount / years;
  const loan = { id: nextId(s, 't'), kind: 'loan', a: from, b: to, payment: yearly / 52, since: s.week, until: s.week + years * 52, secret, amount };
  s.treaties.push(loan);
  addRel(s, from, to, 10);
  if (loan.secret) secretPactFound(s, loan);
  else if (!quiet) news(s, `${nameOf(s, from)} lends ${nameOf(s, to)} ${money(amount)}.`, 'trade', [from, to]);
  return loan;
}

// A package deal: every part takes effect together. Goods become resource agreements of their own (sailing on their
// own schedules, tied together so cancelling one cancels the package's other deliveries too), money up front and
// weapons change hands at once, a loan is paid out, and the treaties are signed.
function signPackage(s, p) {
  const t = packageTerms(p.terms);
  const pkg = nextId(s, 'pk');
  const other = (id) => (id === p.from ? p.to : p.from);
  for (const x of t.parts) {
    switch (x.kind) {
      case 'goods': {
        const { kind, ...terms } = x;
        void kind;
        startDeal(s, { from: p.from, to: p.to, terms: { ...terms, secret: t.secret } }, { pkg, quiet: true });
        break;
      }
      case 'money':
        s.countries[x.from].treasury -= x.amount;
        s.countries[other(x.from)].treasury += x.amount;
        break;
      case 'loan':
        signLoan(s, x.from, other(x.from), x, t.secret, true).pkg = pkg;
        break;
      case 'arms': {
        const giver = s.countries[x.from];
        const taker = s.countries[other(x.from)];
        for (const k of ['tanks', 'aircraft', 'missiles']) {
          giver[k] -= x[k];
          taker[k] = (taker[k] ?? 0) + x[k];
          if (!hasLine(taker, k)) taker.lines = { ...(taker.lines ?? {}), [k]: false };
        }
        break;
      }
      default:
        if (TREATY_PARTS[x.kind]) signPact(s, x.kind, p.from, p.to, t.secret, true).pkg = pkg;
    }
  }
  const text = packageSentence(t, { a: p.from, b: p.to, name: (id) => nameOf(s, id), money });
  if (!t.secret) news(s, `${nameOf(s, p.from)} and ${nameOf(s, p.to)} agree a package deal: ${text}.`, 'trade', [p.from, p.to]);
  else for (const id of [p.from, p.to]) alert(s, id, `Our private package with ${nameOf(s, other(id))} is signed: ${text}.`, 'good');
}

/* ---------- Alliances ---------- */

export function createAlliance(s, c, { name, kind, secret = false }) {
  name = String(name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 40);
  if (!name) return 'Give the alliance a name.';
  if (!['military', 'economic'].includes(kind)) return 'Pick a military alliance or a trade bloc.';
  if (Object.values(s.alliances).some((a) => a.name.toLowerCase() === name.toLowerCase())) return 'An alliance with that name exists.';
  const id = nextId(s, 'al');
  s.alliances[id] = { id, name, kind, members: [c.id], founder: c.id, since: s.week, secret: Boolean(secret) };
  if (secret) alert(s, c.id, `${name} is founded in secret. Only its members, and spies inside them, will know.`, 'info');
  else news(s, `${c.name} founds ${kind === 'military' ? 'a new military alliance' : 'a new trade bloc'}: ${name}.`, 'diplomacy', [c.id]);
  return { id };
}

export function revealAlliance(s, al, why) {
  if (!al?.secret) return;
  al.secret = false;
  news(s, `A secret pact is revealed: ${al.name}, binding ${al.members.map((m) => nameOf(s, m)).join(', ')}${why ? `, ${why}` : ''}.`, 'diplomacy', al.members);
}

export function setAllianceSecrecy(s, c, id, secret) {
  const al = s.alliances[id];
  if (!al || !al.members.includes(c.id)) return 'You are not a member.';
  if (secret) return al.secret ? null : 'Once a pact is public it can\'t be made secret again.';
  revealAlliance(s, al, `announced by ${c.name}`);
  return null;
}

export function leaveAlliance(s, c, id) {
  const al = s.alliances[id];
  if (!al || !al.members.includes(c.id)) return 'You are not a member.';
  al.members = al.members.filter((m) => m !== c.id);
  for (const m of al.members) addRel(s, m, c.id, al.kind === 'military' ? -15 : -8);
  if (al.secret) for (const m of al.members) alert(s, m, `${c.name} has quietly left ${al.name}.`, 'warn');
  else news(s, `${c.name} leaves ${al.name}.`, 'diplomacy', [c.id]);
  if (!al.members.length) delete s.alliances[id];
  else if (al.founder === c.id) al.founder = al.members[0];
  return null;
}

/* ---------- One-sided measures ---------- */

export function setSanctions(s, c, target, on) {
  if (!nation(s, target) || target === c.id) return 'Pick a country.';
  const key = `${c.id}>${target}`;
  if (on === Boolean(s.sanctions[key])) return null;
  if (on) {
    s.sanctions[key] = true;
    addRel(s, c.id, target, -20);
    news(s, `${c.name} imposes sanctions on ${nameOf(s, target)}.`, 'diplomacy', [c.id, target]);
    alert(s, target, `${c.name} has imposed sanctions on us.`, 'bad');
  } else {
    delete s.sanctions[key];
    addRel(s, c.id, target, 8);
    news(s, `${c.name} lifts its sanctions on ${nameOf(s, target)}.`, 'diplomacy', [c.id, target]);
  }
  return null;
}

export const TARIFF_LEVELS = [0, 10, 25, 50, 100];
export function setTariff(s, c, target, level) {
  if (!s.countries[target] || target === c.id) return 'Pick a country.';
  level = Number(level);
  if (!TARIFF_LEVELS.includes(level)) return 'Pick a tariff level.';
  const key = `${c.id}>${target}`;
  const old = s.tariffs[key] ?? 0;
  if (level === old) return null;
  if (level) s.tariffs[key] = level; else delete s.tariffs[key];
  addRel(s, c.id, target, (old - level) / 4);
  news(s, level ? `${c.name} sets ${level}% tariffs on goods from ${nameOf(s, target)}.` : `${c.name} drops its tariffs on ${nameOf(s, target)}.`, 'trade', [c.id, target]);
  if (level > old) alert(s, target, `${c.name} raised tariffs on our exports to ${level}%.`, 'bad');
  return null;
}

export function giveAid(s, c, target, amount) {
  const t = s.countries[target];
  amount = Number(amount);
  if (!t || target === c.id) return 'Pick a country.';
  if (!(amount > 0) || amount > c.treasury) return `You can give up to ${money(c.treasury)}.`;
  c.treasury -= amount;
  t.treasury += amount;
  addRel(s, c.id, target, clamp((amount / Math.max(1, t.gdp)) * 400, 2, 25));
  news(s, `${c.name} sends ${money(amount)} in aid to ${t.name}.`, 'trade', [c.id, target]);
  alert(s, target, `${c.name} sent us ${money(amount)} in aid.`, 'good');
  return null;
}

export function shareTech(s, c, target, field) {
  const t = s.countries[target];
  if (!t || !c.tech[field]) return 'Pick a country and a field.';
  if (c.tech[field] <= t.tech[field]) return `${t.name} is not behind you in that field.`;
  if ((c.cooldown[`tech:${target}`] ?? -1) > s.week) return 'You shared technology with them recently.';
  c.cooldown[`tech:${target}`] = s.week + 26;
  t.progress[field] += 0.5 * 1.5 * Math.pow(1.55, t.tech[field]);
  addRel(s, c.id, target, 10);
  alert(s, target, `${c.name} shared ${field} technology with us.`, 'good');
  return null;
}

export function embassy(s, c, target, action) {
  if (!s.countries[target] || target === c.id) return 'Pick a country.';
  const key = `emb:${target}`;
  if ((c.cooldown[key] ?? -1) > s.week) return `Your diplomats need ${c.cooldown[key] - s.week} more weeks before another démarche.`;
  c.cooldown[key] = s.week + 6;
  if (action === 'improve') {
    addRel(s, c.id, target, 6);
    return null;
  }
  if (action === 'condemn') {
    addRel(s, c.id, target, -8);
    s.countries[target].rep = Math.max(0, s.countries[target].rep - 2);
    news(s, `${c.name} publicly condemns ${nameOf(s, target)}.`, 'diplomacy', [c.id, target]);
    return null;
  }
  if (action === 'expel') {
    addRel(s, c.id, target, -15);
    news(s, `${c.name} expels ${nameOf(s, target)}'s diplomats.`, 'diplomacy', [c.id, target]);
    alert(s, target, `${c.name} expelled our diplomats.`, 'bad');
    return null;
  }
  return 'Unknown action.';
}

export function annex(s, c, regionId) {
  const reg = s.regions[regionId];
  if (!reg || reg.ctrl !== c.id || reg.owner === c.id) return 'You can only annex territory your forces occupy.';
  if (isMinor(reg.owner) && s.minors[reg.owner]?.capitulated) return 'Decide the surrendered nation\'s fate from the Diplomacy tab.';
  const prev = reg.owner;
  reg.owner = c.id;
  reg.unrest = 60;
  const claim = c.claims.includes(regionId);
  c.rep = Math.max(0, c.rep - (claim ? 6 : 15));
  if (s.countries[prev]) {
    s.countries[prev].claims.push(regionId);
    addRel(s, c.id, prev, -40);
  }
  for (const other of Object.values(s.countries)) if (other.id !== c.id && other.id !== prev && !allied(s, other.id, c.id)) addRel(s, other.id, c.id, -4);
  news(s, `${c.name} annexes ${regionName(regionId)}${claim ? ', claiming it as its own' : ''}. Most of the world refuses to recognise it.`, 'diplomacy', [c.id, prev]);
  return null;
}

export function setChokepoint(s, c, key, close) {
  const cp = CHOKEPOINTS[key];
  if (!cp) return 'Unknown strait.';
  if (!cp.regions.some((r) => s.regions[r]?.ctrl === c.id)) return `You don't control the ${cp.name}.`;
  const state = s.chokepoints[key];
  if (close) {
    if (state.closedBy) return `The ${cp.name} is already closed.`;
    state.closedBy = c.id;
    state.closedAt = s.week;
    c.rep = Math.max(0, c.rep - 10);
    // Every country whose trade runs through it takes it personally
    for (const u of cp.users ?? []) if (s.countries[u] && u !== c.id && !allied(s, u, c.id)) addRel(s, u, c.id, -20);
    for (const other of Object.values(s.countries)) if (other.id !== c.id && !allied(s, other.id, c.id)) addRel(s, other.id, c.id, -8);
    news(s, `${c.name} closes the ${cp.name} to shipping. ${cp.note}`, 'trade', [c.id]);
  } else {
    if (state.closedBy !== c.id) return 'You did not close it.';
    state.closedBy = null;
    news(s, `${c.name} reopens the ${cp.name}.`, 'trade', [c.id]);
  }
  return null;
}

// A strait reopens when whoever closed it no longer holds any of its shores
export function checkChokepoints(s) {
  for (const [key, state] of Object.entries(s.chokepoints)) {
    if (!state.closedBy) continue;
    if (!CHOKEPOINTS[key].regions.some((r) => s.regions[r]?.ctrl === state.closedBy)) {
      news(s, `The ${CHOKEPOINTS[key].name} is open again.`, 'trade');
      state.closedBy = null;
    }
  }
}

/* ---------- The UN Security Council ---------- */

export const RESOLUTIONS = {
  condemn: 'Condemn',
  sanction: 'Impose sanctions on',
  ceasefire: 'Demand a ceasefire from',
};

export function proposeResolution(s, c, kind, target) {
  if (!RESOLUTIONS[kind]) return 'Pick a resolution.';
  if (!s.countries[target] || target === c.id) return 'Pick a country.';
  if ((c.cooldown.un ?? -1) > s.week) return `You can table another resolution in ${c.cooldown.un - s.week} weeks.`;
  if (s.un.some((r) => !r.done && r.target === target)) return 'A resolution on that country is already being voted on.';
  c.cooldown.un = s.week + 13;
  const id = nextId(s, 'un');
  s.un.push({ id, kind, target, by: c.id, week: s.week, ends: s.week + 2, votes: { [c.id]: 'yes' }, done: false, passed: null });
  news(s, `${c.name} tables a UN Security Council resolution: ${RESOLUTIONS[kind].toLowerCase()} ${nameOf(s, target)}.`, 'un', [c.id, target]);
  for (const other of Object.values(s.countries)) {
    if (other.human && other.id !== c.id && alive(s, other.id)) alert(s, other.id, `UN vote: ${RESOLUTIONS[kind].toLowerCase()} ${nameOf(s, target)}. Cast your vote in the Diplomacy tab.`, 'un', { resolution: id });
  }
  return null;
}

export function vote(s, c, id, choice) {
  const r = s.un.find((x) => x.id === id);
  if (!r || r.done) return 'That vote has closed.';
  if (!['yes', 'no', 'abstain'].includes(choice)) return 'Vote yes, no or abstain.';
  r.votes[c.id] = choice;
  return null;
}

export function unTick(s) {
  for (const r of s.un) {
    if (r.done || s.week < r.ends) continue;
    for (const c of Object.values(s.countries)) {
      if (!alive(s, c.id) || r.votes[c.id] || c.human) continue;
      r.votes[c.id] = aiVote(s, c.id, r);
    }
    r.done = true;
    const tally = { yes: 0, no: 0, abstain: 0 };
    for (const v of Object.values(r.votes)) tally[v]++;
    const vetoes = P5.filter((p) => r.votes[p] === 'no' && alive(s, p));
    r.passed = tally.yes > tally.no && !vetoes.length;
    r.tally = tally;
    r.vetoes = vetoes;
    const name = nameOf(s, r.target);
    if (!r.passed) {
      news(s, vetoes.length
        ? `The UN resolution against ${name} is vetoed by ${vetoes.map((v) => nameOf(s, v)).join(' and ')} (${tally.yes}–${tally.no}).`
        : `The UN resolution against ${name} fails, ${tally.yes}–${tally.no}.`, 'un', [r.target]);
      continue;
    }
    const t = s.countries[r.target];
    news(s, `The UN Security Council passes a resolution to ${RESOLUTIONS[r.kind].toLowerCase()} ${name} (${tally.yes}–${tally.no}).`, 'un', [r.target]);
    if (r.kind === 'condemn' && t) t.rep = Math.max(0, t.rep - 15);
    if (r.kind === 'sanction') {
      for (const [cid, v] of Object.entries(r.votes)) if (v === 'yes' && cid !== r.target) s.sanctions[`${cid}>${r.target}`] = true;
      if (t) t.rep = Math.max(0, t.rep - 8);
    }
    if (r.kind === 'ceasefire' && t) {
      t.rep = Math.max(0, t.rep - 6);
      s.modifiers.push({ id: nextId(s, 'm'), cid: r.target, kind: 'ceasefire', value: 0, until: s.week + 26 });
    }
  }
  s.un = s.un.filter((r) => !r.done || s.week - r.ends < 26);
}

function aiVote(s, voter, r) {
  if (voter === r.target || allied(s, voter, r.target)) return 'no';
  const toTarget = rel(s, voter, r.target);
  const toSponsor = rel(s, voter, r.by);
  const aggressor = s.wars.some((w) => w.a === r.target);
  const score = -toTarget * 0.7 + toSponsor * 0.3 + (aggressor ? 30 : 0) + (r.kind === 'condemn' ? 10 : r.kind === 'ceasefire' ? 15 : -5);
  if (score > 20) return 'yes';
  if (score < -15) return 'no';
  return 'abstain';
}

/* ---------- Weekly upkeep ---------- */


export function diplomacyTick(s) {
  for (const p of Object.values(s.proposals)) {
    if (p.expires > s.week) continue;
    if (p.kind === 'callToArms') { respond(s, p.to, p.id, false); continue; }
    delete s.proposals[p.id];
    alert(s, p.from, `${nameOf(s, p.to)} let your proposal lapse: ${describe(s, p)}.`, 'warn');
  }
  // Resource agreements send their convoys as deliveries fall due (agreements.js); loans and reparations are paid
  // in the budget
  dealsTick(s);
  s.treaties = s.treaties.filter((t) => t.until > s.week && alive(s, t.a) && alive(s, t.b));
  checkChokepoints(s);
  unTick(s);
  // Ceasefire resolutions weigh on whoever keeps fighting
  for (const m of s.modifiers) {
    if (m.kind !== 'ceasefire') continue;
    const c = s.countries[m.cid];
    if (c && enemiesOf(s, c.id).size) c.rep = Math.max(0, c.rep - 0.3);
  }
  // Puppet states pay tribute
  for (const m of Object.values(s.minors)) {
    if (!m.puppetOf || m.annexed) continue;
    const lord = s.countries[m.puppetOf];
    if (!lord || !alive(s, lord.id)) { m.puppetOf = null; continue; }
    lord.treasury += (m.gdp * 0.05) / 52;
  }
  // Relations drift slowly back toward neutral
  for (const k of Object.keys(s.rel)) s.rel[k] *= 0.999;
  for (const al of Object.values(s.alliances)) {
    if (al.kind !== 'military') continue;
    for (const a of al.members) for (const b of al.members) if (a < b && rel(s, a, b) < 30) setRel(s, a, b, 30);
  }
}

export { setRel };
