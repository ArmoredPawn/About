// Market → Oil & pipelines: the producers' cartel (its cut, embargoes and cheats), our strategic reserves, and
// the pipelines that carry oil and gas across borders: requests to build new ones (ours, and those we are asked
// to agree to), a planner that finds the route and shows it on the map, and the long-planned projects.

import { h, flag, money, nationName, regionName } from '../dom.js';
import { confirmBox, modal, selectField, numberField } from '../dialogs.js';
import { CUTS, PIPELINES, PIPELINE_PROJECTS, PIPE_SIZES, MAX_FEE, ASK_WEEKS } from '../../engine/data/energy.js';
import { CHOKEPOINTS } from '../../engine/data/world.js';
import { GEO } from '../../engine/data/geo.js';
import { findPipelineRoute, pipelineQuote } from '../../engine/energy.js';

const DEFS = Object.fromEntries([...PIPELINES, ...PIPELINE_PROJECTS].map((p) => [p.id, p]));
const costFactor = (c) => 0.45 + 0.55 * Math.min(1.2, (c.gdp / Math.max(0.01, c.pop)) / 60);

export function energy(ctx) {
  return h('div', cartel(ctx), reserves(ctx), pipelines(ctx));
}

/* ---------- The cartel ---------- */

function cartel(ctx) {
  const s = ctx.state;
  const me = s.you;
  const ct = s.cartel;
  const price = s.market.price.oil;
  if (!ct) {
    return h('div.section', h('h3', 'Oil cartel'),
      h('p.muted.small', 'There is no producers\' cartel: every country pumps as much as it likes. A major producer (3% of the world\'s oil) can found one.'),
      h('div.actions', h('button.btn.small', { onclick: () => foundDialog(ctx) }, 'Found a cartel…')));
  }
  const member = ct.members.includes(s.me);
  const chair = ct.chair === s.me;
  return h('div.section', h('h3', ct.name),
    h('p.muted.small', `${ct.share}% of the world's oil. The members agree a cut in output that ${nationName(s, ct.chair)} sets as leader: fewer barrels, higher prices. Each member decides whether to keep to it or quietly pump more, and cheats get caught. The leader can also embargo a country, as in 1973.`),
    h('div.kpis', { style: { margin: '8px 0' } },
      h('div.kpi', h('span', 'Production cut'), h('b', `${ct.cut}%`), h('small', `oil at ${Math.round(price * 100)}% of 2025`)),
      h('div.kpi', h('span', 'Leader'), h('b', flag(ct.chair)), h('small', `${nationName(s, ct.chair)} · ${ct.members.length} members`)),
      h('div.kpi', h('span', 'Embargoes'), h('b', String(ct.embargo.length)), h('small', ct.embargo.map((e) => nationName(s, e)).join(', ') || 'none'))),
    h('div.row.wrap.gap', ct.members.map((m) => h('span.chip', { title: nationName(s, m) }, flag(m), nationName(s, m)))),
    ct.embargo.includes(s.me) ? h('div.warning.bad', { style: { marginTop: '8px' } }, `${ct.name} has embargoed our oil. Our reserve covers the gap for a while; rationing (Economy) stretches it, and pipelines and non-members still sell to us.`) : null,
    chair ? chairControls(ctx) : null,
    member && !chair ? h('div', { style: { marginTop: '10px' } },
      h('div.field', h('span', 'Our quota'),
        h('div.seg',
          h('button', { 'aria-pressed': String(!me.cartelCheat), onclick: () => ctx.send({ type: 'cartelCheat', on: false }) }, `Keep to the ${ct.cut}% cut`),
          h('button', { 'aria-pressed': String(Boolean(me.cartelCheat)), onclick: () => ctx.send({ type: 'cartelCheat', on: true }) }, 'Quietly pump more'))),
      h('p.muted.small', { style: { marginTop: '4px' } }, me.cartelCheat ? 'We are pumping above our quota: more oil to sell, until tanker data gives us away. The leader can expel us.' : 'We keep to the quota, which holds prices up for everyone in the cartel.'),
      h('div.actions', h('button.btn.small.ghost', { onclick: async () => { if (await confirmBox(`Leave ${ct.name}?`, 'We can pump as much as we like, but prices will be lower for everyone.')) ctx.send({ type: 'cartelLeave' }); } }, 'Leave the cartel'))) : null,
    !member ? h('div.actions', { style: { marginTop: '10px' } },
      h('button.btn.small', { disabled: (ct.expelledUntil ?? -1) > s.week, onclick: () => ctx.send({ type: 'cartelJoin' }) }, (ct.expelledUntil ?? -1) > s.week ? `Expelled until ${Math.floor(ct.expelledUntil / 52) + 2027}` : `Join ${ct.name}`),
      h('span.muted.small', 'Members must produce at least 1.5% of the world\'s oil.')) : null);
}

function chairControls(ctx) {
  const s = ctx.state;
  const ct = s.cartel;
  const outsiders = Object.keys(s.countries).filter((id) => id !== s.me && !ct.members.includes(id) && !ct.embargo.includes(id) && !s.countries[id].exile);
  const pick = selectField('Embargo', outsiders.sort((a, b) => nationName(s, a).localeCompare(nationName(s, b))).map((id) => [id, nationName(s, id)]));
  return h('div', { style: { marginTop: '10px' } },
    h('div.field', h('span', 'Cut output by'), h('div.seg', CUTS.map((c) => h('button', { 'aria-pressed': String(c === ct.cut), onclick: () => ctx.send({ type: 'cartelCut', cut: c }) }, `${c}%`)))),
    h('p.muted.small', { style: { marginTop: '4px' } }, 'A deeper cut raises the price every member gets, but each of them sells less, and the temptation to cheat grows.'),
    ct.embargo.length ? h('div.list', { style: { marginTop: '8px' } }, ct.embargo.map((e) => h('div.item', h('div.item-head', flag(e), h('span.name', `Embargo on ${nationName(s, e)}`),
      h('button.btn.small.ghost', { style: { marginLeft: 'auto' }, onclick: () => ctx.send({ type: 'cartelEmbargo', target: e, on: false }) }, 'Lift'))))) : null,
    h('div.row.gap', { style: { marginTop: '8px', alignItems: 'flex-end' } }, pick.el,
      h('button.btn.small.danger', { onclick: async () => { const t = pick.input.value; if (await confirmBox(`Embargo ${nationName(s, t)}?`, 'Every member stops selling it oil, pipelines included. It will be furious, and its friends with it.', { ok: 'Embargo', danger: true })) ctx.send({ type: 'cartelEmbargo', target: t, on: true }); } }, 'Embargo')),
    h('div.list', { style: { marginTop: '8px' } }, ct.members.filter((m) => m !== s.me && s.countries[m]).map((m) => h('div.item',
      h('div.item-head', flag(m), h('span.name', nationName(s, m)),
        h('button.btn.small.ghost', { style: { marginLeft: 'auto' }, onclick: async () => { if (await confirmBox(`Expel ${nationName(s, m)}?`, 'It can\'t rejoin for two years.', { ok: 'Expel', danger: true })) ctx.send({ type: 'cartelExpel', target: m }); } }, 'Expel'))))));
}

function foundDialog(ctx) {
  const name = h('input', { placeholder: 'Name', maxlength: 24, value: 'The Producers\' Cartel' });
  modal({
    title: 'Found an oil cartel',
    body: h('div.stack', h('label.field', h('span', 'Name'), name), h('p.muted.small', 'You lead it and set its production cut. Other producers can join.')),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Found it', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'cartelFound', name: name.value })) || false }],
  });
}

/* ---------- Strategic reserves ---------- */

function reserves(ctx) {
  const s = ctx.state;
  const me = s.you;
  // Before the first week's market there is no demand figure yet
  const weeks = (r) => (me.demand?.[r] ? (me.stock?.[r] ?? 0) / me.demand[r] : null);
  const releasing = (r) => (me.releasing?.[r] ?? 0) > 0.01;
  const wait = (me.cooldown?.release ?? -1) - s.week;
  const row = (r, label) => h('div.item',
    h('div.item-head', h('span.name', label), h('span.mono.small', { style: { marginLeft: 'auto' }, class: weeks(r) == null ? '' : weeks(r) < 2 ? 'bad' : weeks(r) < 5 ? 'warn' : '' }, weeks(r) == null ? 'measuring…' : `${weeks(r).toFixed(1)} weeks of need`)),
    releasing(r) ? h('div.meta', 'A release is under way.') : null,
    h('div.actions',
      h('button.btn.small', { disabled: wait > 0 || (weeks(r) ?? 0) < 1, onclick: () => ctx.send({ type: 'releaseReserve', res: r, share: 0.25 }) }, 'Release a quarter'),
      h('button.btn.small', { disabled: wait > 0 || (weeks(r) ?? 0) < 1, onclick: () => ctx.send({ type: 'releaseReserve', res: r, share: 0.5 }) }, 'Release half'),
      wait > 0 ? h('span.muted.small', `next release in ${wait} wk`) : null));
  return h('div.section', h('h3', 'Strategic reserves'),
    h('p.muted.small', 'Our reserves cover any shortfall on their own. Releasing puts part of them on the world market over a few weeks: more supply, lower prices for everyone, and money for us. Use it in a price shock, not under an embargo (rationing stretches the reserve instead).'),
    h('div.list', row('oil', 'Oil'), row('gas', 'Gas')),
    h('div.row.gap', { style: { marginTop: '8px' } }, h('span.small', me.ration ? 'Fuel and food rationing is on.' : 'No rationing.'),
      h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'ration', on: !me.ration }) }, me.ration ? 'End rationing' : 'Ration fuel and food')));
}

/* ---------- Pipelines ---------- */

// What the route finder needs, from what we can see: who holds each province, what it yields, who is at war
const worldFrom = (ctx) => {
  const s = ctx.state;
  return {
    ctrl: (id) => s.regions[ctx.regionIndex[id]]?.[1],
    has: (id, res) => (s.resources?.[id]?.[res]?.[0] ?? 0) > 0,
    war: (a, b) => (s.wars ?? []).some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a)),
  };
};
const holderOf = (ctx, id) => ctx.state.regions[ctx.regionIndex[id]]?.[1];
// Countries other than the seller and buyers holding ground the pipeline crosses
function transitOf(ctx, d) {
  const ends = new Set([d.seller, ...(d.buyers ?? [])]);
  const out = [];
  for (const r of [...(d.via ?? []), d.to]) {
    const c = holderOf(ctx, r);
    if (c && !ends.has(c) && !out.includes(c)) out.push(c);
  }
  return out;
}
const years = (weeks) => `${Math.round((weeks / 52) * 10) / 10} years`;
const kmText = (d) => (d.km ? `${d.km.toLocaleString('en')} km${d.seaKm ? d.seaKm >= d.km - 1 ? ', all under the sea' : `, ${d.seaKm.toLocaleString('en')} under the sea` : ''}` : null);
const ptsOf = (d) => d.pts ?? [d.from, ...(d.via ?? []), d.to].map((id) => GEO[id]).filter(Boolean).map((g) => [g.x, g.y, 0]);

// The route on the map with only the corners that matter (the map numbers each point), and the ends of any
// undersea stretch
function simplify(pts, tol = 7) {
  if (pts.length <= 2) return pts.map(([x, y]) => [x, y]);
  const keep = new Set([0, pts.length - 1]);
  for (let i = 1; i < pts.length; i++) if (pts[i][2] !== pts[i - 1][2]) { keep.add(i - 1); keep.add(i); }
  const split = (a, b) => {
    let best = -1;
    let far = tol;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
      if (d > far) { far = d; best = i; }
    }
    if (best >= 0) { keep.add(best); split(a, best); split(best, b); }
  };
  const marks = [...keep].sort((a, b) => a - b);
  for (let i = 1; i < marks.length; i++) split(marks[i - 1], marks[i]);
  return [...keep].sort((a, b) => a - b).map((i) => [pts[i][0], pts[i][1]]);
}
function showOnMap(ctx, d, ms = 6000) {
  ctx.previewRoute({ pts: simplify(ptsOf(d)), bad: 0 }, true);
  if (ms) setTimeout(() => ctx.previewRoute(null), ms);
}

function pipelines(ctx) {
  const s = ctx.state;
  const live = s.pipelines ?? [];
  const built = live.filter((p) => p.status !== 'building');
  const building = live.filter((p) => p.status === 'building');
  const requests = s.pipeRequests ?? [];
  const asked = requests.filter((r) => r.by !== s.me && !r.failed);
  const ours = requests.filter((r) => r.by === s.me);
  const proposed = new Set(requests.filter((r) => r.project && !r.failed).map((r) => r.project));
  const projects = PIPELINE_PROJECTS.filter((d) => !live.some((p) => p.id === d.id));
  const plan = ctx.draft('pipePlan', () => ({ open: false }));
  return h('div.section', h('h3', 'Pipelines'),
    h('p.muted.small', 'Oil and gas by pipeline arrive whatever happens at sea: blockades, closed straits and embargoes can\'t stop them. The country holding the start can shut one as leverage, and so can any country it crosses, for its own stretch; anyone else can try to blow it up. A bypass pipeline gets an exporter\'s oil round a strait.'),
    h('div.actions', { style: { margin: '8px 0' } },
      h('button.btn.small.primary', { onclick: () => { plan.open = !plan.open; if (!plan.open) ctx.previewRoute(null); ctx.rerender(); } }, plan.open ? 'Close the planner' : 'Build a new pipeline…'),
      h('span.muted.small', 'With any country: it, and every country on the way, must agree.')),
    plan.open ? planner(ctx, plan) : null,
    asked.length ? [h('h3', { style: { marginTop: '12px' } }, `Requests to us (${asked.filter((r) => r.answers[s.me] === null).length} to answer)`), h('div.list', asked.map((r) => requestCard(ctx, r)))] : null,
    ours.length ? [h('h3', { style: { marginTop: '12px' } }, 'Our requests'), h('div.list', ours.map((r) => requestCard(ctx, r)))] : null,
    building.length ? [h('h3', { style: { marginTop: '12px' } }, 'Under construction'), h('div.list', building.map((p) => pipelineCard(ctx, p)))] : null,
    h('h3', { style: { marginTop: '12px' } }, 'Built'),
    h('div.list', built.map((p) => pipelineCard(ctx, p))),
    projects.length ? [h('h3', { style: { marginTop: '12px' } }, 'Planned for years'), h('div.list', projects.map((d) => projectCard(ctx, d, proposed.has(d.id))))] : null);
}

const route = (s, d) => (d.bypass ? `${nationName(s, d.seller)}'s ${d.res}, round the ${CHOKEPOINTS[d.bypass].name}` : `${nationName(s, d.seller)} → ${d.buyers.map((b) => nationName(s, b)).join(', ')}`);
const defOf = (p) => p.def ?? DEFS[p.id];

function pipelineCard(ctx, p) {
  const s = ctx.state;
  const d = defOf(p);
  if (!d) return null;
  const holder = holderOf(ctx, d.from);
  const party = d.seller === s.me || d.buyers?.includes(s.me);
  const crossing = transitOf(ctx, d);
  const weCross = crossing.includes(s.me) && holder !== s.me;
  const closed = p.closed ?? [];
  const status = p.status === 'building' ? h('span.chip', `building, ${p.left} wk`)
    : p.status === 'sabotaged' ? h('span.chip.bad', `wrecked, ${p.until - s.week} wk`)
      : p.status === 'shut' ? h('span.chip.warn', 'shut')
        : closed.length ? h('span.chip.warn', `closed by ${closed.map((x) => nationName(s, x)).join(', ')}`)
          : p.flowing ? h('span.chip.good', 'flowing') : h('span.chip.bad', 'cut by war');
  return h('div.item.pipe-card',
    h('div.item-head', h('span.name', d.name), h('span.chip', d.res), d.undersea ? h('span.chip.accent', 'undersea') : null, status),
    h('div.meta', `${route(s, d)} · ${Math.round(d.share * 100)}% of ${d.bypass ? 'exports' : 'their need'}${d.km ? ` · ${kmText(d)}` : ''}`),
    crossing.length ? h('div.meta', `Crosses ${crossing.map((x) => nationName(s, x)).join(', ')}${p.fee ? `, each paid ${money(p.fee)} a year while it flows` : ''}`) : null,
    d.note ? h('div.meta.faint', d.note) : null,
    h('div.actions',
      h('button.btn.small.ghost', { onclick: () => showOnMap(ctx, d) }, 'Show on the map'),
      holder === s.me && p.status === 'open' ? h('button.btn.small.ghost', { onclick: async () => { if (await confirmBox(`Shut the ${d.name}?`, 'Buyers lose that supply and will be angry. A powerful lever, used sparingly.')) ctx.send({ type: 'pipeline', id: p.id, shut: true }); } }, 'Shut it') : null,
      holder === s.me && p.status === 'shut' ? h('button.btn.small', { onclick: () => ctx.send({ type: 'pipeline', id: p.id, shut: false }) }, 'Reopen it') : null,
      weCross && p.status !== 'building' && !closed.includes(s.me) ? h('button.btn.small.ghost', { onclick: async () => { if (await confirmBox(`Close the ${d.name} where it crosses our land?`, `No ${d.res} gets through until we open it again${p.fee && p.transit?.includes(s.me) ? ', and our transit fee stops' : ''}. ${nationName(s, d.seller)} and its buyers will be angry.`)) ctx.send({ type: 'pipeline', id: p.id, shut: true }); } }, 'Close it on our land') : null,
      weCross && closed.includes(s.me) ? h('button.btn.small', { onclick: () => ctx.send({ type: 'pipeline', id: p.id, shut: false }) }, 'Let it through again') : null,
      !party && p.status !== 'sabotaged' && p.status !== 'building' ? h('button.btn.small.danger', {
        onclick: async () => { if (await confirmBox(`Sabotage the ${d.name}?`, `Our agents try to blow it up (about ${money(3 * costFactor(s.you))}). If it works it is out of action for months. If we are caught, ${nationName(s, d.seller)} and its buyers will be furious.`, { ok: 'Do it', danger: true })) ctx.send({ type: 'pipelineSabotage', id: p.id }); },
      }, 'Sabotage…') : null));
}

// One of the long-planned pipelines: its seller or a buyer can put it to the others and to the countries on its
// route
function projectCard(ctx, d, proposed) {
  const s = ctx.state;
  const party = d.seller === s.me || d.buyers?.includes(s.me);
  const cost = d.cost * costFactor(s.you);
  const crossing = transitOf(ctx, d);
  return h('div.item',
    h('div.item-head', h('span.name', d.name), h('span.chip', d.res), h('span.muted.small', { style: { marginLeft: 'auto' } }, `${money(cost)} · ${years(d.weeks)}`)),
    h('div.meta', `${route(s, d)} · ${Math.round(d.share * 100)}% of ${d.bypass ? 'exports' : 'their need'}`),
    crossing.length ? h('div.meta', `Crosses ${crossing.map((x) => nationName(s, x)).join(', ')}`) : null,
    h('div.meta.faint', d.note),
    h('div.actions',
      h('button.btn.small.ghost', { onclick: () => showOnMap(ctx, d) }, 'Show on the map'),
      party && !proposed ? h('button.btn.small', { onclick: () => projectDialog(ctx, d) }, 'Propose it…') : null,
      proposed ? h('span.muted.small', 'Proposed: waiting for answers.') : null));
}

function projectDialog(ctx, d) {
  const s = ctx.state;
  const parties = [d.seller, ...(d.buyers ?? [])].filter((x) => x !== s.me);
  const crossing = transitOf(ctx, d).filter((x) => x !== s.me);
  const partner = s.me === d.seller ? parties.find((x) => s.countries[x]) : d.seller;
  let pay = 'us';
  const fee = numberField('Transit fee for each country it crosses', { value: crossing.length ? PIPE_SIZES.medium.fee : 0, min: 0, max: MAX_FEE, step: 0.1, suffix: '$ billion a year' });
  const payBox = h('div');
  const drawPay = () => payBox.replaceChildren(h('div.field', h('span', 'Who pays'), h('div.seg',
    h('button', { type: 'button', 'aria-pressed': String(pay === 'us'), onclick: () => { pay = 'us'; drawPay(); } }, `We pay it all (${money(d.cost * costFactor(s.you))})`),
    partner ? h('button', { type: 'button', 'aria-pressed': String(pay === 'split'), onclick: () => { pay = 'split'; drawPay(); } }, `Half each with ${nationName(s, partner)}`) : null)));
  drawPay();
  modal({
    title: `Propose the ${d.name}`,
    body: h('div.stack',
      h('p.muted.small', `${route(s, d)}. It takes ${years(d.weeks)} to build once everyone has agreed, and carries ${Math.round(d.share * 100)}% of ${d.bypass ? 'the exports' : 'the buyers\' need'}.`),
      h('div', h('b.small', 'Must agree: '), [...parties, ...crossing].map((x) => h('span.chip', { style: { marginRight: '4px' } }, flag(x), nationName(s, x), crossing.includes(x) ? ' (transit)' : ''))),
      payBox,
      crossing.length ? fee.el : null,
      h('p.muted.small', `Each has ${ASK_WEEKS} weeks to answer. Nothing is paid until all of them say yes; one refusal sinks it.`)),
    actions: [{ label: 'Cancel', kind: 'ghost' }, { label: 'Send the request', kind: 'primary', onClick: async () => !(await ctx.send({ type: 'pipelineBuild', id: d.id, pay, fee: Number(fee.input.value) || 0 })) || false }],
  });
}

/* ---------- Requests to build a pipeline ---------- */

function requestCard(ctx, r) {
  const s = ctx.state;
  const d = r.def;
  const mine = r.by === s.me;
  const ours = r.answers[s.me];
  const role = r.roles[s.me];
  const buyer = d.buyers?.[0];
  const myShare = r.pay === 'split' ? (r.by === s.me || r.partner === s.me ? 0.5 : 0) : r.by === s.me ? 1 : 0;
  const bill = r.cost * myShare * costFactor(s.you);
  const left = r.until - s.week;
  const status = r.failed ? h('span.chip.bad', 'failed')
    : ours === null ? h('span.chip.warn', `answer within ${Math.max(0, left)} wk`)
      : h('span.chip', `waiting, ${Math.max(0, left)} wk left`);
  const answer = (cid) => {
    const a = r.answers[cid];
    return h('span.chip', { class: a === 'yes' ? 'good' : a === 'no' ? 'bad' : '', title: r.roles[cid] === 'transit' ? 'The pipeline crosses its land' : 'The other end' },
      flag(cid), nationName(s, cid), a === 'yes' ? ' agreed' : a === 'no' ? ' refused' : ' waiting', r.roles[cid] === 'transit' ? ' · transit' : '');
  };
  // What it means for us, if we are asked
  const forUs = role === 'transit' ? (r.fee ? `It would cross our land, and we would be paid ${money(r.fee)} a year while it flows.` : 'It would cross our land, with no transit fee offered.')
    : d.seller === s.me ? `A market for our ${d.res} that no blockade or closed strait can cut.`
      : buyer === s.me || d.buyers?.includes(s.me) ? `${Math.round(d.share * 100)}% of our ${d.res} need, safe from blockades, closed straits and embargoes.` : null;
  const refused = r.failed?.refused ?? [];
  return h('div.item', { class: ours === null && !r.failed ? 'decision' : '' },
    h('div.item-head', h('span.name', d.name), h('span.chip', d.res), d.undersea ? h('span.chip.accent', 'undersea') : null, status),
    h('div.meta', `${mine ? 'We propose' : `${nationName(s, r.by)} proposes`}: ${route(s, d)} · ${Math.round(d.share * 100)}% of ${d.bypass ? 'exports' : 'their need'}${d.km ? ` · ${kmText(d)}` : ''} · ${years(r.weeks)} to build · ${money(r.cost)} before local costs`),
    h('div.meta', r.transit.length ? `Crosses ${r.transit.map((x) => nationName(s, x)).join(', ')}${r.fee ? `, each offered ${money(r.fee)} a year` : ', with no transit fee'}.` : 'Crosses no other country.'),
    h('div.meta', r.pay === 'split' ? `${nationName(s, r.by)} and ${nationName(s, r.partner)} pay half each.` : `${nationName(s, r.by)} pays for it all.`, bill ? ` Our share: ${money(bill)}.` : ''),
    forUs && !mine ? h('div.meta', h('b', 'For us: '), forUs) : null,
    h('div.row.wrap.gap', { style: { marginTop: '6px' } }, Object.keys(r.answers).map(answer)),
    r.failed ? h('div.meta.bad', `It won't be built: ${r.failed.why}.`) : null,
    h('div.actions',
      h('button.btn.small.ghost', { onclick: () => showOnMap(ctx, d) }, 'Show the route'),
      !mine && ours === null && !r.failed ? [
        h('button.btn.small.primary', { onclick: () => ctx.send({ type: 'pipelineAnswer', id: r.id, yes: true }) }, 'Agree'),
        h('button.btn.small.danger', { onclick: () => ctx.send({ type: 'pipelineAnswer', id: r.id, yes: false }) }, 'Refuse')] : null,
      mine && !r.failed ? h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'pipelineCancel', id: r.id }) }, 'Withdraw') : null,
      mine && r.failed && refused.length && !r.project ? h('button.btn.small', {
        onclick: () => {
          const plan = ctx.draft('pipePlan', () => ({ open: false }));
          const partner = d.seller === s.me ? buyer : d.seller;
          Object.assign(plan, { open: true, res: d.res, role: d.seller === s.me ? 'sell' : 'buy', partner, size: d.size ?? 'medium', pay: r.pay, fee: r.fee, sea: true, avoid: [...new Set([...(r.avoid ?? []), ...refused])] });
          ctx.send({ type: 'pipelineCancel', id: r.id });
          ctx.rerender();
        },
      }, `Re-route round ${refused.map((x) => nationName(s, x)).join(', ')}`) : null,
      mine && r.failed ? h('button.btn.small.ghost', { onclick: () => ctx.send({ type: 'pipelineCancel', id: r.id }) }, 'Dismiss') : null));
}

/* ---------- Planning a new pipeline ---------- */

let routeCache = { key: null, route: null };
let shownKey = null;

function planner(ctx, plan) {
  const box = h('div.pipe-plan');
  const draw = () => box.replaceChildren(...plannerBody(ctx, plan, draw));
  draw();
  return box;
}

function plannerBody(ctx, plan, redraw) {
  const s = ctx.state;
  plan.res ??= 'gas';
  plan.role ??= 'buy';
  plan.size ??= 'medium';
  plan.pay ??= 'us';
  plan.sea ??= true;
  plan.avoid ??= [];
  const set = (k, v) => { plan[k] = v; redraw(); };
  const seg = (label, key, options) => h('div.field', h('span', label), h('div.seg', options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(plan[key] === v), onclick: () => set(key, v) }, text))));

  // Who produces the fuel: those that do come first as sellers
  const output = {};
  for (const [id, res] of Object.entries(s.resources ?? {})) {
    const c = holderOf(ctx, id);
    if (c && res[plan.res]?.[0] > 0) output[c] = (output[c] ?? 0) + res[plan.res][0];
  }
  const nations = [...Object.keys(s.countries).filter((id) => !s.countries[id].exile), ...Object.keys(s.minors ?? {}).filter((id) => !s.minors[id].annexed)]
    .filter((id) => id !== s.me);
  const byName = (a, b) => nationName(s, a).localeCompare(nationName(s, b));
  const sorted = plan.role === 'buy'
    ? [...nations.filter((id) => output[id]).sort((a, b) => output[b] - output[a]), ...nations.filter((id) => !output[id]).sort(byName)]
    : nations.sort(byName);
  const partnerSel = h('select', { 'aria-label': 'Partner', onchange: (e) => set('partner', e.target.value || null) },
    h('option', { value: '' }, plan.role === 'buy' ? `Choose who sells us ${plan.res}…` : `Choose who buys our ${plan.res}…`),
    sorted.map((id) => h('option', { value: id, selected: id === plan.partner }, `${nationName(s, id)}${output[id] ? ` · produces ${plan.res}` : ''}${s.countries[id]?.human ? ' · led by a player' : ''}`)));

  const seller = plan.role === 'sell' ? s.me : plan.partner;
  const buyer = plan.role === 'sell' ? plan.partner : s.me;
  const key = JSON.stringify([s.week, plan.res, seller, buyer, plan.avoid, plan.sea]);
  if (routeCache.key !== key) routeCache = { key, route: plan.partner ? findPipelineRoute(worldFrom(ctx), { seller, buyer, res: plan.res, avoid: plan.avoid, sea: plan.sea }) : null };
  const r = routeCache.route;
  const showKey = r ? JSON.stringify([seller, buyer, r.from, r.to, r.via]) : null;
  if (showKey !== shownKey) {
    ctx.previewRoute(r ? { pts: simplify(r.pts), bad: 0 } : null, Boolean(r));
    shownKey = showKey;
  }
  const quote = r ? pipelineQuote(r, plan.size) : null;
  const fee = plan.fee ?? PIPE_SIZES[plan.size].fee;
  const partnerCountry = s.countries[plan.partner];
  const myBill = quote ? quote.cost * (plan.pay === 'split' ? 0.5 : 1) * costFactor(s.you) : 0;
  const theirBill = quote && plan.pay === 'split' && partnerCountry ? quote.cost * 0.5 * costFactor(partnerCountry) : 0;
  const feeInput = h('input', { type: 'number', min: 0, max: MAX_FEE, step: 0.1, value: fee, inputmode: 'decimal', onchange: (e) => set('fee', Math.max(0, Math.min(MAX_FEE, Number(e.target.value) || 0))) });
  const avoidSel = h('select', { 'aria-label': 'Avoid a country', onchange: (e) => { if (e.target.value && !plan.avoid.includes(e.target.value)) set('avoid', [...plan.avoid, e.target.value]); } },
    h('option', { value: '' }, 'Add a country to go round…'),
    nations.filter((id) => id !== plan.partner && !plan.avoid.includes(id)).sort(byName).map((id) => h('option', { value: id }, nationName(s, id))));
  const atWar = plan.partner && worldFrom(ctx).war(s.me, plan.partner);
  const send = async () => {
    const err = await ctx.send({ type: 'pipelinePropose', res: plan.res, partner: plan.partner, role: plan.role, size: plan.size, pay: plan.pay, fee, avoid: plan.avoid, sea: plan.sea, name: plan.name ?? '' });
    if (err) return;
    const n = 1 + (r?.transit.length ?? 0);
    ctx.toast(`Request sent to ${n} countr${n === 1 ? 'y' : 'ies'}. They have ${ASK_WEEKS} weeks to answer.`, 'good');
    ctx.clearDraft('pipePlan');
    ctx.previewRoute(null);
    shownKey = null;
    ctx.rerender();
  };

  return [
    h('div.pipe-grid',
      seg('Fuel', 'res', [['gas', 'Gas'], ['oil', 'Oil']]),
      seg('We', 'role', [['buy', 'Buy from them'], ['sell', 'Sell to them']]),
      h('label.field', h('span', 'Partner'), partnerSel),
      seg('Size', 'size', Object.entries(PIPE_SIZES).map(([k, z]) => [k, `${z.label} · ${Math.round(z.share * 100)}%`])),
      seg('Route', 'sea', [[true, 'Undersea allowed'], [false, 'Overland only']]),
      seg('Who pays', 'pay', [['us', 'We pay it all'], ['split', partnerCountry ? `Half each with ${nationName(s, plan.partner)}` : 'Half each']]),
      h('label.field', h('span', 'Transit fee for each country crossed ($ billion a year)'), feeInput),
      h('label.field', h('span', 'Name (optional)'), h('input', { maxlength: 32, placeholder: plan.partner ? `${nationName(s, seller)}–${nationName(s, buyer)}` : 'Name', value: plan.name ?? '', onchange: (e) => { plan.name = e.target.value; } }))),
    h('div.field', h('span', 'Go round'), h('div.row.wrap.gap',
      plan.avoid.map((id) => h('span.chip', flag(id), nationName(s, id), h('button.pipe-x', { type: 'button', title: 'Allow again', onclick: () => set('avoid', plan.avoid.filter((x) => x !== id)) }, '×'))),
      avoidSel)),
    h('div.pipe-preview',
      !plan.partner ? h('p.muted.small', 'Choose a partner to see the route, its cost and who must agree. The route is drawn on the map.')
        : atWar ? h('div.warning.bad', `We are at war with ${nationName(s, plan.partner)}.`)
          : !r ? h('div.warning.bad', `No route: every way to ${nationName(s, plan.partner)} crosses a country at war with one of us${plan.avoid.length ? ' or one we chose to go round' : ''}${plan.sea ? '' : '. Allowing undersea sections may help'}.`)
            : [
              h('div.kpis',
                h('div.kpi', h('span', 'Length'), h('b', `${r.km.toLocaleString('en')} km`), h('small', r.undersea ? r.seaKm >= r.km - 1 ? 'all under the sea' : `${r.seaKm.toLocaleString('en')} km under the sea` : 'all overland')),
                h('div.kpi', h('span', plan.pay === 'split' ? 'Our half' : 'Cost to us'), h('b', money(myBill)), h('small', theirBill ? `${nationName(s, plan.partner)} pays ${money(theirBill)}` : `we have ${money(s.you.treasury)}`)),
                h('div.kpi', h('span', 'Build time'), h('b', years(quote.weeks)), h('small', `once everyone agrees`))),
              h('div.meta', `From ${regionName(r.from)} to ${regionName(r.to)}, ${r.via.length + 2} provinces. Carries ${Math.round(quote.share * 100)}% of ${nationName(s, buyer)}'s ${plan.res} need, safe from blockades and closed straits.`),
              h('div.meta', r.transit.length
                ? [`Crosses ${r.transit.length} other countr${r.transit.length === 1 ? 'y' : 'ies'}: `, r.transit.map((id) => h('span.chip', { style: { marginRight: '4px' } }, flag(id), nationName(s, id),
                  h('button.pipe-x', { type: 'button', title: `Go round ${nationName(s, id)}`, onclick: () => set('avoid', [...plan.avoid, id]) }, '×'))),
                fee ? ` Transit fees: ${money(fee * r.transit.length)} a year in all, ${plan.pay === 'split' ? 'half each' : 'paid by us'}, while it flows.` : ' No transit fee offered: they are less likely to agree.']
                : 'It crosses no other country.'),
              h('div.meta', h('b', 'Must agree: '), [plan.partner, ...r.transit].map((id) => `${nationName(s, id)}${s.countries[id]?.human ? ' (a player)' : ''}`).join(', '), `. Each has ${ASK_WEEKS} weeks to answer; nothing is paid until all say yes.`),
              myBill > s.you.treasury ? h('div.warning.bad', `Our share, ${money(myBill)}, is more than we have.`) : null,
            ]),
    h('div.actions',
      h('button.btn.small.primary', { disabled: !r || atWar || myBill > s.you.treasury, onclick: send }, 'Send the request'),
      r ? h('button.btn.small.ghost', { onclick: () => { ctx.previewRoute({ pts: simplify(r.pts), bad: 0 }, true); } }, 'Show on the map') : null,
      h('button.btn.small.ghost', { onclick: () => { ctx.clearDraft('pipePlan'); ctx.previewRoute(null); shownKey = null; ctx.rerender(); } }, 'Cancel')),
  ];
}
