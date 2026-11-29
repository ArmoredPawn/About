// Railways. A country can lay a national railway network, and later upgrade it to high-speed rail. The track goes
// down province by province, outward from the capital, and is paid for as it is laid. Over its own side's railways
// an army moves 2.5 times as fast, 4 times on high-speed rail (railBoost in land.js): troops can be rushed from one
// end of the country to the other. Only behind the lines: an invader can't ride the railways of the country it
// invaded, and bombers hitting the lines (interdiction) stop the trains there.
//
// A province's track is reg.rail (0 none, 1 railway, 2 high-speed); the programme under way is c.railway:
// { level, perWeek, total, laid, spent, since }.

import { GEO } from './data/geo.js';
import { REGION_NAMES } from './names.js';
import { alert, news, money } from './core.js';
import { capitalOf, RAIL_BOOST } from './land.js';

export const RAIL = {
  1: { name: 'Railway network', weeks: 26, perGdp: 0.03, fixed: 0.4, note: 'Heavy rail to every province: armies move 2.5× as fast over our own ground.' },
  2: { name: 'High-speed rail', weeks: 40, perGdp: 0.06, fixed: 1.2, note: 'High-speed lines everywhere: armies move 4× as fast over our own ground.' },
};
export { RAIL_BOOST };

// The railways countries start with, as in 2026: high-speed networks (China's 45,000 km, the Shinkansen, TGV, AVE,
// ICE, Frecciarossa, KTX, Taiwan's THSR, Turkey's YHT, Morocco's Al Boraq, Uzbekistan's Afrosiyob), and the great
// conventional networks (American and Canadian freight, the Trans-Siberian, Indian Railways, Ukraine's,
// Kazakhstan's, and Europe's dense lines). Everyone else starts with none: their railways are too sparse or run-down
// to move armies fast.
export const START_RAIL = {
  chn: 2, jpn: 2, fra: 2, esp: 2, deu: 2, ita: 2, kor: 2, twn: 2, tur: 2, 'm-morocco': 2, 'm-uzbekistan': 2,
  usa: 1, can: 1, rus: 1, ind: 1, kaz: 1, gbr: 1, pol: 1, cze: 1, aut: 1, che: 1, nld: 1, bel: 1,
  swe: 1, nor: 1, dnk: 1, fin: 1, sau: 1, 'm-ukraine': 1, 'm-belarus': 1, 'm-hungary': 1, 'm-slovakia': 1,
};

// Laying a province to this level, from whatever it has now ($ billions)
export function railCost(reg, level) {
  let cost = 0;
  for (let l = (reg.rail ?? 0) + 1; l <= level; l++) cost += reg.gdp * RAIL[l].perGdp + RAIL[l].fixed;
  return cost;
}

// The provinces still waiting for track of this level, nearest the capital first
function waiting(s, c, level) {
  const cap = GEO[capitalOf(c.id)] ?? GEO[Object.values(s.regions).find((r) => r.owner === c.id)?.id];
  const far = (r) => (cap && GEO[r.id] ? Math.hypot(GEO[r.id].x - cap.x, GEO[r.id].y - cap.y) : 0);
  return Object.values(s.regions)
    .filter((r) => r.owner === c.id && r.ctrl === c.id && (r.rail ?? 0) < level && !((r.fallout?.until ?? -1) > s.week))
    .sort((a, b) => far(a) - far(b));
}

// What a programme would take: { provinces, cost, weeks }
export function railPlan(s, c, level) {
  const list = waiting(s, c, level);
  return { provinces: list.length, cost: list.reduce((t, r) => t + railCost(r, level), 0), weeks: list.length ? RAIL[level].weeks : 0 };
}

// Start a programme (level 1 or 2), or stop the one under way (level 0). Returns an error, or null.
export function startRail(s, c, level) {
  if (!level) {
    if (!c.railway) return 'No railway programme is under way.';
    alert(s, c.id, `${RAIL[c.railway.level].name} programme stopped: the track already laid stays.`, 'info');
    c.railway = null;
    return null;
  }
  if (!RAIL[level]) return 'Unknown railway programme.';
  if (c.railway?.level === level) return `The ${RAIL[level].name.toLowerCase()} is already being built.`;
  const plan = railPlan(s, c, level);
  if (!plan.provinces) return `Every province we hold already has ${level === 2 ? 'high-speed rail' : 'a railway'}.`;
  c.railway = { level, total: plan.provinces, due: 0, laid: 0, spent: 0, since: s.week };
  return null;
}

// Every week: the work moves on at an even pace over the programme's weeks, and each province is finished in
// turn, nearest the capital first (the capital's own straight away)
export function railTick(s, c) {
  const p = c.railway;
  if (!p) return;
  p.due = (p.due ?? 0) + p.total / RAIL[p.level].weeks;
  const list = waiting(s, c, p.level);
  const now = Math.max(0, Math.min(list.length, Math.ceil(p.due - 1e-9) - p.laid));
  for (const reg of list.slice(0, now)) {
    const cost = railCost(reg, p.level);
    c.treasury -= cost;
    p.spent += cost;
    p.laid += 1;
    reg.rail = p.level;
  }
  if (list.length > now) return;
  const name = RAIL[p.level].name;
  alert(s, c.id, `${name} complete: ${p.laid} province${p.laid === 1 ? '' : 's'} laid for ${money(p.spent)}. Our armies now move ${RAIL_BOOST[p.level]}× as fast over our own ground.`, 'good');
  if (p.laid >= 10) news(s, `${c.name} completes a national ${p.level === 2 ? 'high-speed rail network' : 'railway network'}, running out from ${REGION_NAMES[capitalOf(c.id)] ?? 'its capital'}.`, 'economy', [c.id]);
  c.railway = null;
}
