// The war room: manpower, army groups and their operations, weapons and production, logistics, air and sea
// campaigns, and wars.

import { h, flag, money, nationName, regionName, troops, bar, num } from '../dom.js';
import { BUILD, lineProblem, hasLine, LINE_SETUP } from '../../engine/economy.js';
import { TRAITS, AGGRESSION, MIN_ARMY, draftCost, KITS, VETERAN_TRAITS, XP_PER_LEVEL } from '../../engine/military.js';
import { BARRELS } from '../../engine/core.js';
import { CAPITALS } from '../map.js';
import { GEO, ORDER } from '../../engine/data/geo.js';
import { modal, numberField, selectField, confirmBox } from '../dialogs.js';
import { peaceDialog } from './diplomacy.js';
import { CONSCRIPTION } from '../../engine/government.js';
import { RANGE_KINDS, rangeCost, RANGE_WEEKS } from '../../engine/science.js';
import { navy, blockadeDialog, myFleets } from './navy.js';
import { airOps } from './air.js';
import { doctrine } from './doctrine.js';
import { fmtQty } from '../../engine/trade.js';
import { designStats } from '../../engine/designs.js';
import { orderDialog } from '../design.js';
import { isArms } from '../../engine/data/regions.js';

const DESIGNABLE = ['tanks', 'vehicles', 'aircraft', 'ships'];

export function military(ctx) {
  const tab = ctx.sub('military', 'overview');
  const tabs = [['overview', 'Overview'], ['armies', 'Troops'], ['navy', 'Navy'], ['doctrine', 'Doctrine'], ['weapons', 'Weapons'], ['logistics', 'Logistics'], ['ops', 'Air & sea'], ['wars', 'Wars']];
  return h('div',
    h('div.panel-title', h('h2', 'Military'), h('span.muted.small', `${money(ctx.state.you.milFunds)} defence funds`)),
    deployable(ctx),
    h('div.tabs', { role: 'tablist' }, tabs.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => ctx.setSub('military', id) }, label))),
    ({ overview, armies, navy, doctrine, weapons, logistics, ops, wars, forces: overview, build: weapons }[tab] ?? overview)(ctx));
}

// Always on top: what the leader can actually send into battle right now
function deployable(ctx) {
  const s = ctx.state;
  const me = s.you;
  const free = freeForces(s);
  const inArmies = myArmies(s).reduce((t, a) => t + a.troops, 0);
  return h('div.kpis', { style: { marginBottom: '12px' } },
    h('div.kpi', h('span', 'Deployable now'), h('b', troops(free.troops)), h('small', `${num(free.tanks)} tanks at home`)),
    h('div.kpi', h('span', 'In army groups'), h('b', troops(inArmies)), h('small', `${myArmies(s).length} group${myArmies(s).length === 1 ? '' : 's'}`)),
    h('div.kpi', h('span', 'Can be drafted'), h('b', troops(Math.max(0, me.reserves))), h('small', `${CONSCRIPTION[me.conscription]?.name ?? 'reservists'}`)));
}

/* ---------- Overview: manpower and readiness ---------- */

function overview(ctx) {
  const s = ctx.state;
  const me = s.you;
  const free = freeForces(s);
  const l = me.logistics;
  const row = (label, v, note) => h('tr', h('td', label), h('td.num', v), h('td.faint.small', note ?? ''));
  return h('div',
    h('div.section', h('h3', 'Manpower'),
      h('table.tbl', h('tbody',
        row('Active troops', troops(me.troops), `${troops(free.troops)} free to deploy`),
        row('Trained reserves', troops(Math.max(0, me.reserves)), 'drafted on the spot into new army groups'),
        row('Called up by mobilisation', troops(me.mobTroops ?? 0), ['peacetime', 'partial', 'full'][me.mob]),
        row('Extra conscripts', troops(Math.max(0, me.conscripts ?? 0)), CONSCRIPTION[me.conscription]?.name),
        row('Killed so far', troops(me.dead ?? 0), 'counted off the population'),
        row('Casualties (all)', troops(me.losses), 'killed, wounded and captured')))),
    h('div.section', h('h3', 'Mobilisation'),
      h('div.seg', [['Peacetime', 0], ['Partial', 1], ['Full', 2]].map(([label, lvl]) => h('button', { 'aria-pressed': String(me.mob === lvl), onclick: () => ctx.send({ type: 'mobilize', level: lvl }) }, label))),
      h('p.muted.small', { style: { marginTop: '6px' } }, `Partial calls up 30% of reserves, full 80%, and puts factories on a war footing. Both slow the economy and cost approval. To grow the pool itself, change conscription in Government.`),
      h('button.btn.small', { style: { marginTop: '6px' }, onclick: () => ctx.go('government') }, 'Conscription…')),
    h('div.section', h('h3', 'Readiness'),
      h('div.budget',
        h('span', 'Defence budget'), h('span.num', `${money((me.gdp * me.spend.defence) / 100)}/yr`),
        h('span', 'Upkeep of forces'), h('span.num', `−${money(me.upkeep ?? 0)}/yr`),
        h('span', 'Armies in the field'), h('span.num', `−${money(l?.cost ?? 0)}/yr`),
        h('span.total', 'Defence funds now'), h('span.num.total', money(me.milFunds))),
      l && l.ratio < 0.95 ? h('div.warning', { style: { marginTop: '8px' } }, `Supply lines are strained: armies get ${Math.round(l.ratio * 100)}% of what they need. See Logistics.`) : null,
      me.readiness < 1 ? h('div.warning.bad', { style: { marginTop: '8px' } }, 'Defence funds and reserves ran out: unpaid troops are deserting. Raise defence spending in Economy.') : null),
    h('div.section', h('h3', 'Reach'),
      h('p.small', `Aircraft ${num(me.range?.air)} km · missiles ${num(me.range?.missile)} km${me.range?.nuke ? ` · nuclear delivery ${num(me.range.nuke)} km` : ''} from our nearest base. Allies' and access partners' bases count too.`),
      h('button.btn.small', { style: { marginTop: '6px' }, onclick: () => ctx.setSub('military', 'weapons') }, 'Extend range…')),
  );
}

/* ---------- Logistics ---------- */

function logistics(ctx) {
  const s = ctx.state;
  const me = s.you;
  const l = me.logistics ?? { cost: 0, factories: 1, guards: 1, ratio: 1, rear: 0, free: 0, capacity: 0, demand: 0 };
  const pctOf = (v) => `${Math.round(v * 100)}%`;
  const abroad = myArmies(s).filter((a) => a.sea || s.regions[ctx.regionIndex[a.region]]?.[0] !== s.me);
  return h('div',
    h('p.muted.small', 'An army far from home needs three things, as Germany found in Russia in 1941: money for fuel, food and ammunition; factories to make the shells and spare parts; and soldiers to guard the roads and railways behind the front. Run short of any and every army moves slower (up to 30%), however many men it has. Men are lost only to what happens where an army is: distance from home, partisans, bombed roads, a cut supply line or encirclement.'),
    h('div.kpis', { style: { marginTop: '10px' } },
      h('div.kpi', h('span', 'Money'), h('b', money(l.cost)), h('small', 'a year on armies in the field')),
      h('div.kpi', h('span', 'Factories'), h('b', { class: l.factories < 0.8 ? 'bad' : l.factories < 1 ? 'warn' : 'good' }, pctOf(l.factories)), h('small', 'of munitions needed')),
      h('div.kpi', h('span', 'Rear guards'), h('b', { class: l.guards < 0.8 ? 'bad' : l.guards < 1 ? 'warn' : 'good' }, pctOf(l.guards)), h('small', `${troops(l.rear)} needed, ${troops(l.free)} free`))),
    h('div.section', h('h3', 'What helps'),
      h('ul.small', { style: { paddingLeft: '18px', display: 'grid', gap: '4px' } },
        h('li', 'Money: defence spending (Economy). When defence funds run out, the treasury pays, then borrowing.'),
        h('li', `Factories: partial or full mobilisation puts industry on a war footing; Industry research and a supply of iron and critical metals raise output. Now making ${pctOf(l.factories)} of what the front uses.`),
        h('li', 'Rear guards: keep enough troops at home (don\'t send everyone to the front), or draft more through conscription.'),
        h('li', 'Shorter lines: armies close to home soil, and on allied ground, are cheaper to supply. Oil shortages cut supply everywhere.'))),
    h('div.section', h('h3', 'Armies abroad'),
      abroad.length ? h('div.list', abroad.map((a) => h('div.item.clickable', { onclick: () => ctx.selectArmy(a.id, true) },
        h('div.item-head', h('span.name', a.name), h('span.mono.small', troops(a.troops))),
        h('div.row.gap.small', { style: { marginTop: '6px' } }, h('span.muted', 'Supply'), h('div.grow', bar(a.supply * 100, 100, a.supply < 0.5 ? 'bad' : a.supply < 0.8 ? 'warn' : 'good')), h('span.mono', `${Math.round(a.supply * 100)}%`)),
        h('div.meta', a.sea ? 'At sea' : regionName(a.region)))))
        : h('div.empty', 'No armies beyond our borders.')),
  );
}

/* ---------- Weapons: inventory, production and range ---------- */

function weapons(ctx) {
  return h('div', forces(ctx), build(ctx), ranges(ctx));
}

function ranges(ctx) {
  const me = ctx.state.you;
  const work = me.rangeWork ?? [];
  return h('div.section', h('h3', 'Range'),
    h('p.muted.small', 'Aircraft need fuel and missiles have a fixed reach: neither can strike across the world from home. Range is measured from our nearest base, an ally\'s or an access partner\'s; carriers carry aircraft, and warships carry cruise missiles, toward coastal targets.'),
    h('div.list', { style: { marginTop: '8px' } }, Object.entries(RANGE_KINDS).map(([kind, k]) => {
      const w = work.find((x) => x.kind === kind);
      const cost = me.range ? rangeCost(me, kind) : 0;
      return h('div.item',
        h('div.item-head', h('span.name', k.name), h('span.mono', `${num(me.range?.[kind])} km`)),
        h('div.meta', k.note),
        w ? h('div', { style: { marginTop: '6px' } }, bar(w.total - w.left, w.total), h('div.meta', `Extending to ${num(w.to)} km: ${w.left} weeks left`)) : null,
        h('div.actions', h('button.btn.small', { disabled: Boolean(w) || (me.range?.[kind] ?? 0) >= k.max, onclick: async () => {
          if (await confirmBox(`Extend ${k.name.toLowerCase()}?`, `About +35% range. Costs ${money(cost)} from the defence budget and takes ${RANGE_WEEKS} weeks.`)) ctx.send({ type: 'range', kind });
        } }, w ? 'In progress' : `Extend (${money(cost)})`)));
    })));
}

export function myArmies(s) {
  return s.armies.filter((a) => a.owner === s.me);
}

export function freeForces(s) {
  const me = s.you;
  let t = me.troops;
  let k = me.tanks;
  for (const a of myArmies(s)) { t -= a.troops; k -= a.tanks; }
  return { troops: Math.max(0, t), tanks: Math.max(0, k) };
}

/* ---------- Army groups ---------- */

function armies(ctx) {
  const s = ctx.state;
  const list = myArmies(s);
  const free = freeForces(s);
  return h('div',
    h('div.item', h('div.item-head', h('span.name', 'Forces at home'), h('button.btn.small.primary', { onclick: () => formArmy(ctx) }, '＋ Draft & form army')),
      h('div.meta', `${troops(free.troops)} troops and ${num(free.tanks)} tanks garrison your provinces, with ${troops(Math.max(0, s.you.reserves))} reservists who can be drafted. Army groups are what you send to attack.`)),
    h('div.list', { style: { marginTop: '10px' } }, list.length ? list.map((a) => armyCard(ctx, a)) : [h('div.empty', 'No army groups yet. 1) Draft & form one where you want it. 2) Click it on the map, then click where it should go.')]));
}

export function armyCard(ctx, a, compact = false) {
  const s = ctx.state;
  const trait = TRAITS[a.gen.trait];
  const stars = '★'.repeat(a.gen.skill) + '☆'.repeat(5 - a.gen.skill);
  const others = myArmies(s).filter((x) => x.id !== a.id && x.region === a.region && !x.sea);
  return h('div.item', { class: compact ? '' : 'clickable', onclick: compact ? null : () => ctx.selectArmy(a.id, true) },
    h('div.item-head', h('span.swatch', { style: { background: 'var(--accent)' } }), h('span.name', a.name), h('span.mono.small', troops(a.troops))),
    h('div.meta', `${a.gen.name} · `, h('span', { title: 'Skill' }, stars), ` · ${trait?.name ?? ''}`, h('span.faint', ` (${trait?.note ?? ''})`)),
    generalRecord(a.gen),
    h('div.meta', `${a.sea ? 'At sea' : regionName(a.region)} · ${num(a.tanks)} tanks · supply ${Math.round(a.supply * 100)}%`),
    !a.sea && a.op ? h('div.meta', h('b', { class: a.op.kind === 'advance' || a.op.kind === 'attack' ? 'bad' : '' }, { hold: 'Holding', move: 'Marching', advance: 'Advancing', attack: 'Attacking' }[a.op.kind] ?? ''), h('span.faint', { hold: ': defends if attacked, starts no fight', move: ': over our own ground, stopping short of enemy armies', advance: ': takes the ground it crosses and attacks any army in its way', attack: ': going after an enemy army' }[a.op.kind] ?? '')) : null,
    a.speed != null && !a.sea ? h('div.meta', { title: 'Over open plains. Faster with Land warfare and Industry research, more tanks per thousand men, enough oil, and factories that keep up with the war. Hills, forests and mountains slow it; good roads speed it up.' }, `Marches about ${a.speed.toLocaleString('en-US')} km a week`,
      a.breakthrough != null ? h('span.faint', { title: 'How well it breaks through a line and runs on behind it: tanks per thousand men, land-warfare research and our doctrine. A high-breakthrough army attacking at good odds tears through faster, bypasses garrisons and keeps its momentum.' }, ` · breakthrough ${Math.round(a.breakthrough * 100)}`) : null) : null,
    a.pocket && !a.sea ? pocketBlock(ctx, a) : null,
    strengthRow(a),
    weatherBlock(ctx, a),
    h('div.meta', { style: { color: 'var(--ink)' } }, a.status),
    a.fuel ? h('div.meta', { title: 'Oil burned each week. Fighting burns the most (tanks, trucks, generators); holding a province very little. Without the oil, tanks stall and the army slows to a crawl.' },
      `⛽ ${barrels(a.fuel.now)} of oil a week now`, h('span.faint', ` · holding ${barrels(a.fuel.hold)}, marching ${barrels(a.fuel.march)}, fighting ${barrels(a.fuel.fight)}`)) : null,
    a.needs ? suppliesBlock(ctx, a, true) : null,
    a.sea?.to ? h('div.meta', { title: 'Troop transports sail at 60% of the speed of our warships. Enemy fleets in the waters it crosses sink some of them; our fleets there shield them.' },
      `⚓ At sea, bound for ${regionName(a.sea.to)}: lands in about ${Math.max(0.5, Math.round((a.sea.left ?? 0) * 2) / 2)} week${(a.sea.left ?? 0) > 1 ? 's' : ''}`) : null,
    !a.sea && a.op?.voyage ? h('div.meta', `⚓ Marching to ${regionName(a.op.voyage.from)} to take ship for ${regionName(a.op.voyage.to)}`) : null,
    a.sea ? null : h('div.row.gap.small', { style: { marginTop: '6px' }, onclick: (e) => e.stopPropagation() },
      h('label.row.gap', { style: { cursor: 'pointer', alignItems: 'center' }, title: 'The army takes one enemy province after another, nearest first, until no country at war with us holds ground within reach, or it is destroyed.' },
        h('input', { type: 'checkbox', checked: Boolean(a.auto), onchange: (e) => ctx.send({ type: 'armyAuto', id: a.id, on: e.target.checked }) }),
        h('span', h('b', 'Automatic capture'), h('span.muted', a.auto ? ': on. It will keep attacking.' : ': off')))),
    a.sea ? null : h('div.row.gap.small', { style: { marginTop: '4px' }, onclick: (e) => e.stopPropagation() },
      h('label.row.gap', { style: { cursor: 'pointer', alignItems: 'center' }, title: "When a province next to it, ours or an ally's, comes under attack, it moves in to defend it; when an ally attacks an enemy province next to it, it joins in." },
        h('input', { type: 'checkbox', checked: Boolean(a.assist), onchange: (e) => ctx.send({ type: 'armyAssist', id: a.id, on: e.target.checked }) }),
        h('span', h('b', 'Support the front'), h('span.muted', a.assist ? ': on. It helps wherever the fighting is next to it.' : ': off')))),
    a.sea ? null : h('div.actions', { onclick: (e) => e.stopPropagation() },
      h('button.btn.small.primary', { onclick: () => ctx.selectArmy(a.id, true) }, 'Send…'),
      a.op?.kind !== 'hold' || a.path?.length ? h('button.btn.small', { title: 'Stop where it stands and hold the ground around it. It defends if attacked, but starts no fight.', onclick: () => ctx.send({ type: 'armyOrder', id: a.id, kind: 'hold' }) }, 'Hold here') : null,
      h('button.btn.small.ghost', { onclick: () => reinforce(ctx, a) }, 'Reinforce'),
      others.length ? h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'armyMerge', ids: [a.id, ...others.map((o) => o.id)] }) }, 'Merge here') : null,
      h('button.btn.small.ghost', { onclick: () => rename(ctx, a) }, 'Rename'),
      h('button.btn.small.ghost', { onclick: async () => { if (await confirmBox(`Disband ${a.name}?`, 'Its troops return to the home garrisons.')) ctx.send({ type: 'armyDisband', id: a.id }); } }, 'Disband')));
}

// What an army needs each week to keep going (fuel, food, munitions), how long our stocks last, whether it has run
// out (it lives off what it carries for two weeks, then falls apart), and its supply line: what it costs the
// military budget each week, and whether the enemy has cut it (engineers rebuild it on their own). Spies inside a country see the same of its armies (mine: false).
export function suppliesBlock(ctx, a, mine) {
  const s = ctx.state;
  const me = s.you;
  const NAMES = { oil: ['⛽', 'Fuel'], food: ['🌾', 'Food'], iron: ['💥', 'Munitions'] };
  const stockOf = (r) => (mine ? me.stock?.[r] : s.countries[a.owner]?.spied?.stock?.[r]) ?? null;
  const need = (r) => {
    const per = a.needs[r];
    const out = a.out?.[r];
    const stock = stockOf(r);
    // How long the stockpile would last all our forces at this rate (our own armies only: we know our total needs)
    const all = mine ? (r === 'oil' ? me.fuel?.total : me.armyNeeds?.[r]) : null;
    const weeks = all > 0 && stock != null ? stock / all : null;
    const left = out != null ? Math.max(0, a.grace - (s.week - out)) : null;
    return h('div.need', { class: out != null ? 'out' : weeks != null && weeks < 4 ? 'low' : '', title: `${NAMES[r][1]} this army uses each week${stock != null ? `; ${mine ? 'our' : 'their'} stockpile: ${fmtQty(r, stock)}` : ''}` },
      h('span.faint', `${NAMES[r][0]} ${NAMES[r][1]}`),
      h('b', `${r === 'oil' ? barrels(per) : fmtQty(r, per)} a week`),
      h('span.small', out != null ? (left > 0 ? `OUT: ${left} wk left` : 'OUT: falling apart') : weeks != null ? (weeks >= 52 ? 'stocks: a year+' : `stocks: ${Math.floor(weeks)} wk`) : 'supplied'));
  };
  const l = a.line ?? {};
  const outAny = Object.keys(a.out ?? {}).length;
  return h('div', { onclick: (e) => e.stopPropagation() },
    h('div.needs', ['oil', 'food', 'iron'].map(need)),
    outAny ? h('div.meta.bad', `Nothing is getting through: it lives off what it carries for ${a.grace} weeks, then loses men, tanks and order fast${l.cut ? '. Its supply line is cut' : `. ${mine ? 'We have' : 'Its country has'} run out`}.`) : null,
    // The supply line runs itself: paid from the military budget, rebuilt by engineers when the enemy cuts it
    l.abroad ? h('div.meta', { class: l.cut ? 'bad' : '' },
      l.cut ? `✂ Supply line cut by ${nationName(s, l.cut.by)}${mine ? (l.broke ? `: we can't afford to rebuild it (${money(l.repair)}); engineers try again each week` : `: being rebuilt (${money(l.repair)} from the military budget)`) : ''}.`
        : `🚚 Supply line back home: ${money(l.cost)} a week${mine ? ' from the military budget' : ''}.`) : null);
}

// The weather where it stands, how ready it is, and the winter or desert gear we can buy it before (or after) we
// send it somewhere cold or hot
function weatherBlock(ctx, a) {
  const w = a.weather;
  if (!w) return null;
  const pct = (v) => `${Math.round(v * 100)}%`;
  const here = w.kind ? `${KITS[w.kind].icon} ${w.kind === 'winter' ? 'Winter' : 'Scorching heat'} here (${w.sev >= 0.66 ? 'severe' : w.sev >= 0.33 ? 'harsh' : 'mild'})` : 'No harsh weather here now';
  const hurt = w.exposure >= 0.02;
  return h('div', { onclick: (e) => e.stopPropagation() },
    h('div.meta', { class: hurt ? 'bad' : '', title: 'Armies on their own soil are used to its weather. Abroad, they are as ready as their own country\'s climate has made them, unless they are issued the gear. Unready armies in harsh cold or heat fight up to 40% worse, march up to 30% slower and lose up to 2% of their men a week.' },
      here, w.kind ? ` · ready ${pct(w.prep)}` : '',
      hurt ? `: fights ${pct(0.4 * w.exposure)} worse, marches ${pct(0.3 * w.exposure)} slower, loses about ${(2 * w.exposure).toFixed(1)}% of its men a week` : '',
      w.lost >= 0.5 ? h('span.faint', ` · ${troops(w.lost)} lost to the weather so far`) : null),
    w.mud >= 0.05 ? h('div.meta.warn', { title: 'The spring thaw (March and April) and the autumn rains (October and November) turn the northern plains, marshes and forests to mud. Every army slows, whatever its gear, and tanks and trucks worst of all.' }, `🟫 Mud season: marches ${pct(w.mud)} slower`) : null,
    w.air != null && w.air < 0.97 ? h('div.meta.warn', { title: 'Snow, low cloud and dust storms ground aircraft. Air research brings aircraft that fly in most weather.' }, `🌨 Poor flying weather: our air power here ${pct(1 - w.air)} weaker`) : null,
    h('div.row.gap.small', { style: { marginTop: '4px', flexWrap: 'wrap' } },
      Object.entries(KITS).map(([k, kit]) => {
        const g = w.kit?.[k] ?? { share: 0, cost: 0 };
        if (g.share >= 0.999 || g.cost <= 0) return h('span.faint', { title: kit.note }, `${kit.icon} ${kit.name}: every man equipped`);
        return h('button.btn.small.ghost', { title: `${kit.note} Every man in the army gets it now${g.share > 0 ? ` (${pct(g.share)} already have it; new men don't)` : ''}.`, onclick: () => ctx.send({ type: 'armyEquip', id: a.id, kind: k }) },
          `${kit.icon} Buy ${kit.name.toLowerCase()} (${money(g.cost)})`);
      })));
}

// A general's record: battles won, the traits earned in the field, and how close the next promotion is
function generalRecord(g) {
  if (!g || g.xp == null) return null;
  const into = (g.xp % XP_PER_LEVEL) / XP_PER_LEVEL;
  return h('div.meta', { title: 'Generals learn from every battle, most from winning. Each promotion either adds a star of skill or teaches a trait from what they fought through most: winter, heat, street fighting, holding a line, attacking or breaking through (up to three).' },
    h('span', `🎖 ${g.wins ? `${g.wins} victor${g.wins === 1 ? 'y' : 'ies'} · ` : ''}next promotion ${Math.round(into * 100)}%`),
    ...(g.earned ?? []).map((k) => h('span.chip.accent', { style: { marginLeft: '6px' }, title: VETERAN_TRAITS[k]?.note }, VETERAN_TRAITS[k]?.name ?? k)));
}

// What the fighting has cost it: an army fights as the men it has, nothing else. Its losses since it was formed
// (plus reinforcements), and its wounded who are coming back.
function strengthRow(a) {
  if (a.full == null) return null;
  const lost = a.full - a.troops;
  return h('div.meta', { style: { marginTop: '6px' }, title: 'An army fights as the men it has: battles, hunger, encirclement and bombing cost men, and nothing else weakens it.' },
    `${troops(a.troops)} men${lost >= 0.5 ? ` · ${troops(lost)} lost since it was formed` : ''}${a.wounded >= 0.1 ? ` · ${troops(a.wounded)} wounded coming back` : ''}`);
}

// Surrounded: the pocket's clock, and the ways out
function pocketBlock(ctx, a) {
  const s = ctx.state;
  if (a.pocketSea) return h('div.pocket-card.sea', h('b', '⚓ Cut off by land'), h('span', ' Supplies are still coming in by sea. If the enemy wins the waters off this coast, the army will be truly surrounded.'));
  const p = (s.pockets ?? []).find((x) => x.id === a.pocket);
  const weeks = a.pocketWeeks ?? 0;
  return h('div.pocket-card', { onclick: (e) => e.stopPropagation() },
    h('div.row.gap', h('b', `⭕ Encircled${p ? ` in the ${p.name} pocket` : ''}`), h('span.chip.bad', { style: { marginLeft: 'auto' } }, weeks ? `${weeks} week${weeks === 1 ? '' : 's'}` : 'just now')),
    h('div.small', `Cut off from supply: about 8% of the men and 12% of the tanks are lost every week${a.airlift ? `. The airlift (${a.lift} aircraft) covers ${Math.round(a.airlift * 100)}% of its needs` : ''}. It fights on with what it has left until it breaks out, is relieved or is destroyed.`),
    h('div.actions',
      h('button.btn.small.primary', { title: 'Attack toward our lines with everything: a quarter harder for three weeks, at a heavy price.', onclick: () => ctx.send({ type: 'armyBreakout', id: a.id }).then((err) => { if (!err) ctx.toast(`${a.name} is breaking out.`, 'info'); }) }, 'Break out'),
      h('button.btn.small', { title: 'Fly supplies in with aircraft from the air force, as at Stalingrad. The enemy air force shoots some down every week.', onclick: () => airliftDialog(ctx, a) }, a.lift ? `Airlift (${a.lift})…` : 'Airlift…'),
      h('button.btn.small.ghost', { onclick: async () => { if (await confirmBox(`Surrender ${a.name}?`, `About ${troops(a.troops)} soldiers go into captivity. It ends their suffering, and the army is lost.`, { ok: 'Surrender', danger: true })) ctx.send({ type: 'armySurrender', id: a.id }); } }, 'Surrender')),
    h('div.faint.small', 'Or relieve it: attack from outside to reopen a corridor to the pocket.'));
}

function airliftDialog(ctx, a) {
  const s = ctx.state;
  const me = s.you;
  const busy = (me.airOps ?? []).reduce((t, o) => t + o.aircraft, 0) + (me.airlifts ?? []).filter((x) => x.army !== a.id).reduce((t, o) => t + o.aircraft, 0);
  const free = Math.max(0, me.aircraft - busy);
  const doc = s.doctrines?.[s.me]?.picks?.air === 'transport' ? 2 : 1;
  const need = Math.ceil(a.troops / (0.8 * doc));
  const f = numberField('Aircraft on the airlift', { value: Math.min(free, a.lift || need), min: 0, max: free, step: 10 });
  const note = h('p.small.muted');
  const upd = () => { const n = Number(f.input.value) || 0; note.textContent = `${n} aircraft cover about ${Math.min(100, Math.round((n * 0.8 * doc) / Math.max(20, a.troops) * 100))}% of ${a.name}'s needs (${need} would cover all of it). ${free} aircraft are free. The enemy's fighters and flak shoot some down every week. Set 0 to end the airlift.`; };
  f.input.addEventListener('input', upd);
  upd();
  modal({
    title: `Airlift to ${a.name}`,
    body: h('div.stack', f.el, note),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Fly it in', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'armyAirlift', id: a.id, aircraft: Number(f.input.value) || 0 })) || false }],
  });
}

// Oil in millions of barrels (the market counts it in millions of barrels a day; a week of that is 7 million)
export function barrels(q) {
  const m = (q ?? 0) * BARRELS;
  return m >= 10 ? `${Math.round(m)}M bbl` : m >= 0.1 ? `${m.toFixed(1)}M bbl` : `${Math.round(m * 1000)}K bbl`;
}

// Provinces we hold, front lines first (then the capital), for choosing where an army forms
function formingGrounds(ctx) {
  const s = ctx.state;
  const enemies = new Set(s.wars.filter((w) => w.a === s.me || w.b === s.me).map((w) => (w.a === s.me ? w.b : w.a)));
  const holder = (id) => s.regions[ctx.regionIndex[id]]?.[1];
  const capital = CAPITALS[s.me];
  return Object.keys(ctx.regionIndex)
    .filter((id) => holder(id) === s.me)
    .map((id) => {
      const foes = [...new Set(GEO[id].adj.map(holder).filter((h2) => enemies.has(h2)))];
      const borders = [...new Set(GEO[id].adj.map(holder).filter((h2) => h2 && h2 !== s.me && !enemies.has(h2)))];
      return { id, front: foes.length > 0, foes, borders, capital: id === capital };
    })
    .sort((a, b) => (b.front - a.front) || (b.capital - a.capital) || regionName(a.id).localeCompare(regionName(b.id)));
}

// One dialog: how many troops (drafting reservists if needed) and which province they form up in
export function formArmy(ctx, region) {
  const s = ctx.state;
  const me = s.you;
  const free = freeForces(s);
  const freeT = Math.floor(free.troops);
  const reserves = Math.floor(Math.max(0, me.reserves));
  const grounds = formingGrounds(ctx);
  if (!grounds.length) return ctx.toast('You hold no provinces to form an army in.', 'warn');
  const label = (g) => `${regionName(g.id)}${g.front ? ` · front with ${g.foes.map((f) => nationName(s, f)).join(', ')}` : g.capital ? ' · capital' : g.borders.length ? ` · borders ${g.borders.slice(0, 2).map((f) => nationName(s, f)).join(', ')}` : ''}`;
  const where = selectField('Form up in', grounds.map((g) => [g.id, label(g)]), region ?? grounds[0].id);
  const t = numberField('Troops', { value: Math.max(MIN_ARMY, Math.floor(freeT * 0.5)), min: MIN_ARMY, max: freeT + reserves, step: 1, suffix: 'thousands' });
  const k = numberField('Tanks', { value: Math.floor(free.tanks * 0.5), min: 0, max: Math.floor(free.tanks), step: 10 });
  const name = h('input', { maxlength: 28, placeholder: 'Optional, e.g. Army Group South' });
  const quick = h('div.row.wrap.gap', [['Quarter', 0.25], ['Half', 0.5], ['All free', 1]].map(([lbl, f]) => h('button.btn.small.ghost', { type: 'button', onclick: () => { t.input.value = Math.max(MIN_ARMY, Math.floor(freeT * f)); k.input.value = Math.floor(free.tanks * f); hint(); } }, lbl)),
    reserves > 0 ? h('button.btn.small.ghost', { type: 'button', onclick: () => { t.input.value = freeT + reserves; k.input.value = Math.floor(free.tanks); hint(); } }, 'Everything + draft all reserves') : null);
  const note = h('p.small');
  const hint = () => {
    const want = Math.floor(Number(t.input.value) || 0);
    const draft = Math.max(0, want - freeT);
    if (want < MIN_ARMY) { note.className = 'small bad'; note.textContent = `An army group needs at least ${MIN_ARMY},000 troops.`; return; }
    if (draft > reserves) { note.className = 'small bad'; note.textContent = `Too many: ${troops(freeT)} are free and ${troops(reserves)} reservists can be drafted.`; return; }
    note.className = 'small muted';
    note.textContent = draft
      ? `${troops(want - draft)} from your garrisons + ${troops(draft)} newly drafted reservists. The draft costs about ${money(draftCost(me, draft))} and dents approval a little.`
      : `${troops(want)} from your garrisons. ${troops(freeT - want)} stay home${reserves ? `; go higher to draft from ${troops(reserves)} reservists` : ''}.`;
  };
  t.input.addEventListener('input', hint);
  hint();
  modal({
    title: 'Draft & form an army group',
    body: h('div.stack', t.el, quick, note, k.el, where.el, h('label.field', h('span', 'Name'), name),
      h('p.muted.small', 'A general is appointed. Next: click the army on the map, then click where it should go.')),
    actions: [{ label: 'Cancel', kind: 'ghost' }, {
      label: 'Form army', kind: 'primary', onClick: async () => {
        const err = await ctx.send({ type: 'armyCreate', region: where.input.value, troops: Number(t.input.value), tanks: Number(k.input.value), name: name.value });
        if (err) return false;
        ctx.toast(`Army formed in ${regionName(where.input.value)}. Press Send… on it to send it in.`, 'good');
        return true;
      },
    }],
  });
}

function reinforce(ctx, a) {
  const free = freeForces(ctx.state);
  const t = numberField('Troops to add (negative sends them home)', { value: Math.min(50, Math.floor(free.troops)), step: 1, suffix: 'thousands' });
  const k = numberField('Tanks to add', { value: 0, step: 10 });
  modal({
    title: `Reinforce ${a.name}`,
    body: h('div.stack', h('p.muted.small', `Free at home: ${troops(free.troops)} troops, ${num(free.tanks)} tanks. Armies are reinforced on friendly ground only.`), t.el, k.el),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Send', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'armyReinforce', id: a.id, troops: Number(t.input.value), tanks: Number(k.input.value) })) || false }],
  });
}

function rename(ctx, a) {
  const input = h('input', { value: a.name, maxlength: 28 });
  modal({ title: 'Rename army group', body: h('label.field', h('span', 'Name'), input), actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Save', kind: 'primary', onClick: () => ctx.send({ type: 'armyRename', id: a.id, name: input.value }) }] });
}

/* ---------- Forces ---------- */

function forces(ctx) {
  const s = ctx.state;
  const me = s.you;
  const free = freeForces(s);
  const row = (label, v, note) => h('tr', h('td', label), h('td.num', v), h('td.faint.small', note ?? ''));
  return h('div',
    h('div.section', h('h3', 'Inventory'),
      h('table.tbl', h('tbody',
        row('Active troops', troops(me.troops), `${troops(free.troops)} at home`),
        row('Tanks', num(me.tanks), `${num(free.tanks)} at home`),
        row('Armoured vehicles', num(me.vehicles ?? 0), 'trucks and carriers: faster marches, better supply'),
        row('Combat aircraft', num(me.aircraft), `${num(me.airOps.reduce((t, o) => t + o.aircraft, 0))} on campaigns`),
        row('Warships & submarines', num(me.ships), `${num(Object.values(me.blockades).reduce((t, v) => t + v, 0))} ships blockading`),
        row('Destroyers', num(me.destroyers ?? 0), 'each fights other fleets like three warships'),
        row('Aircraft carriers', num(me.carriers), me.carriers ? 'aircraft reach any distance at sea' : 'aircraft reach limited by range'),
        row('Missiles', num(me.missiles)),
        row('Nuclear warheads', num(me.nukes), me.nukeProgram.on ? `weapons programme ${Math.round(me.nukeProgram.progress * 100)}%` : ''),
        row('Losses so far', troops(me.losses))))),
    h('div.section', h('h3', 'Nuclear'),
      me.nukes > 0
        ? h('p.muted.small', `${me.nukes} warheads. To use one, select an enemy-held province on the map. Every country will turn against you, and nuclear-armed enemies may answer in kind.`)
        : h('div.item', h('div.item-head', h('span.name', 'Weapons programme'), h('button.btn.small', { class: me.nukeProgram.on ? 'danger' : '', onclick: async () => {
          if (!me.nukeProgram.on && !(await confirmBox('Start a nuclear weapons programme?', 'Enriching uranium to weapons grade will be detected. World standing will fall and sanctions are likely. It needs a uranium supply and takes years.', { ok: 'Start enrichment', danger: true }))) return;
          ctx.send({ type: 'nukeProgram', on: !me.nukeProgram.on });
        } }, me.nukeProgram.on ? 'Stop' : 'Start')), h('div.meta', me.nukeProgram.on ? `Progress ${Math.round(me.nukeProgram.progress * 100)}%` : 'No nuclear weapons.'))),
  );
}

/* ---------- Air and sea ---------- */

function ops(ctx) {
  const s = ctx.state;
  const me = s.you;
  const enemies = s.wars.filter((w) => w.a === s.me || w.b === s.me).map((w) => (w.a === s.me ? w.b : w.a));
  const fleets = myFleets(s);
  const blockading = fleets.filter((f) => f.mission === 'blockade');
  return h('div',
    !enemies.length ? h('div.warning.info', 'You are at peace. Air campaigns, blockades and missile strikes need a war.') : null,
    airOps(ctx, enemies),
    h('div.section', h('h3', 'Naval blockades'),
      h('div.list', blockading.length ? blockading.map((f) => h('div.item', h('div.item-head', flag(f.target), h('span.name', nationName(s, f.target)), h('span.mono.small', `${f.name}: ${num(f.ships)} ships`)),
        h('div.meta', f.path?.length ? f.status : `Cutting ${s.countries[f.target]?.blockaded ?? 0}% of their sea trade`),
        h('div.actions', h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'blockade', target: f.target }) }, 'Lift')))) : [h('div.empty', 'None. A blockade chokes an enemy\'s imports and exports by sea. Fleets do it: send one to the enemy\'s waters.')]),
      h('div.actions', { style: { marginTop: '8px' } },
        h('button.btn.small', { disabled: !enemies.length || !fleets.length, onclick: () => blockadeDialog(ctx, enemies) }, 'Send a fleet to blockade…'),
        h('button.btn.small.ghost', { onclick: () => ctx.setSub('military', 'navy') }, 'Navy'))),

  );
}

/* ---------- Production ---------- */

function build(ctx) {
  const s = ctx.state;
  const me = s.you;
  const cf = costFactorOf(me);
  const limit = 3 + Math.floor(me.gdp / 800);
  return h('div.section', h('h3', 'Production'),
    h('p.muted.small', `Paid from defence funds (${money(me.milFunds)}), then reserves (${money(me.treasury)}). Your industry can run ${limit} orders at once. Shortages of the listed resources slow production. New weapons are built in secret: only spies inside your government see them.`),
    h('div.list', { style: { marginTop: '10px' } }, Object.entries(BUILD).map(([kind, b]) => {
      const coast = ORDER.some((id) => GEO[id]?.coast && s.regions[ctx.regionIndex[id]]?.[1] === s.me);
      const noLine = lineProblem(me, kind, coast);
      const locked = (kind === 'nukes' && me.nukes <= 0) || (b.tech && me.tech[b.tech[0]] < b.tech[1]) || Boolean(noLine);
      const tooling = !noLine && !hasLine(me, kind);
      const designs = DESIGNABLE.includes(kind) ? Object.values(me.designs ?? {}).filter((d) => d.kind === kind) : [];
      return h('div.item',
        h('div.item-head', h('span.name', b.name), h('span.mono.small', money(b.cost * cf))),
        DESIGNABLE.includes(kind) ? h('div.meta', `In service: rating ×${(me.edge?.[kind] ?? 1).toFixed(2)}${kind === 'vehicles' ? ` · ${num(me.vehicles ?? 0)} vehicles` : ''}`) : null,
        h('div.meta', `${b.batch} ${b.unit} per order · ${b.weeks} weeks${b.needs.length ? ` · needs ${b.needs.join(', ')}` : ''}${(kind === 'nukes' && me.nukes <= 0) ? ' · needs a nuclear weapon first' : b.tech && me.tech[b.tech[0]] < b.tech[1] ? ` · needs ${b.tech[0]} level ${b.tech[1]}` : ''}`),
        noLine ? h('div.meta.warn', noLine) : null,
        tooling ? h('div.meta', `We have never built these: the first order sets up the factories and costs ${LINE_SETUP} times as much (${money(b.cost * cf * LINE_SETUP)}).`) : null,
        h('div.actions', [1, 5].map((n) => h('button.btn.small', { disabled: locked, onclick: () => ctx.send({ type: 'build', kind, batches: n }) }, `Order ${n} (standard)`)),
          designs.map((d) => h('button.btn.small.primary', { disabled: locked, title: `Rating ×${designStats(d.kind, d.parts).edge.toFixed(2)}`, onclick: () => orderDialog(ctx, d) }, `Build ${d.name}…`)),
          DESIGNABLE.includes(kind) ? h('button.btn.small.ghost', { onclick: () => ctx.openDesigner({ kind }) }, 'Design one…') : null,
          isArms(kind) ? h('button.btn.small.ghost', { title: 'Buy them ready-made from another country, or sell some of ours (Market → Exchange)', onclick: () => { ctx.ui.marketRes = kind; ctx.go('market', 'exchange'); } }, 'Buy abroad…') : null));
    })),
    h('div.section', h('h3', `Queue (${me.queue.length}/${limit})`),
      h('div.list', me.queue.length ? me.queue.map((o) => h('div.item',
        h('div.item-head', h('span.name', `${o.qty} ${o.design && me.designs?.[o.design] ? `${me.designs[o.design].name} ` : ''}${BUILD[o.kind].unit}`), h('span.muted.small', `${Math.ceil(o.left)} wk`)),
        h('div', { style: { marginTop: '6px' } }, bar(o.total - o.left, o.total)),
        h('div.actions', h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'cancelBuild', id: o.id }) }, 'Cancel')))) : [h('div.empty', 'Nothing on order.')])));
}

function costFactorOf(c) {
  return 0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60);
}

/* ---------- Wars ---------- */

function wars(ctx) {
  const s = ctx.state;
  const mine = s.wars.filter((w) => w.a === s.me || w.b === s.me);
  return h('div',
    h('div.list', mine.length ? mine.map((w) => {
      const foe = w.a === s.me ? w.b : w.a;
      const ourLoss = w.a === s.me ? w.lossA : w.lossB;
      const theirLoss = w.a === s.me ? w.lossB : w.lossA;
      const held = Object.values(s.regions).filter((r) => r[0] === foe && r[1] === s.me).length;
      const lost = Object.values(s.regions).filter((r) => r[0] === s.me && r[1] === foe).length;
      return h('div.item',
        h('div.item-head', flag(foe), h('span.name', nationName(s, foe)), h('span.chip.bad', `${s.week - w.since} wk`)),
        h('div.meta', `${w.a === s.me ? 'We declared war' : 'They declared war'} · our losses ${troops(ourLoss)}, theirs ${troops(theirLoss)}`),
        h('div.meta', `We hold ${held} of their provinces; they hold ${lost} of ours.`),
        h('div.actions',
          s.countries[foe] ? h('button.btn.small.primary', { onclick: () => peaceDialog(ctx, foe) }, 'Offer peace…') : h('span.muted.small', 'Minor nations surrender when all their land is taken.'),
          h('button.btn.small.ghost', { onclick: () => ctx.focusCountry(foe) }, 'Show on map')));
    }) : [h('div.empty', 'We are at peace.')]),
    otherWars(ctx));
}

function otherWars(ctx) {
  const s = ctx.state;
  const others = s.wars.filter((w) => w.a !== s.me && w.b !== s.me);
  return h('div.section', h('h3', 'Wars around the world'),
    others.length
      ? h('div.list', others.map((w) => h('div.item.clickable', { onclick: () => ctx.focusCountry(w.b) },
        h('div.item-head', flag(w.a), h('span.name', `${nationName(s, w.a)} vs ${nationName(s, w.b)}`), h('span.muted.small', `${s.week - w.since} wk`)))))
      : h('div.empty', 'No other wars.'));
}
