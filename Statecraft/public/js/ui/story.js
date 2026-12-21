// A country's story: its wars, peace treaties, alliances, conquests and famous generals, and how its economy, its
// people's approval and its land changed quarter by quarter. Shown from the Cabinet during the game and in the
// verdict of history at the end.

import { h, svg, money } from './dom.js';
import { monthLabel } from '../engine/core.js';

const ICONS = { war: '⚔', peace: '🕊', treaty: '🤝', conquest: '🏴', general: '🎖', info: '•' };
const KIND_NAMES = { war: 'War', peace: 'Peace', treaty: 'Treaty', conquest: 'Conquest', general: 'Generals' };

// A line chart of one figure over the years, with its first and last values and the years along the bottom
function chart(points, { label, format, color }) {
  if (points.length < 2) return null;
  const W = 300;
  const H = 90;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs) || 1;
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo || 1;
  const px = (x) => 4 + ((x - x0) / Math.max(1, x1 - x0)) * (W - 8);
  const py = (y) => H - 14 - ((y - lo) / span) * (H - 26);
  const el = svg('svg', { class: 'story-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${label}: from ${format(ys[0])} to ${format(ys[ys.length - 1])}` });
  el.append(svg('polyline', { points: points.map((p) => `${px(p[0])},${py(p[1])}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }));
  const years = new Set();
  for (const x of xs) {
    const y = 2027 + Math.floor(x / 52);
    if (years.has(y) || (x1 - x0 > 52 * 12 && y % 5)) continue;
    years.add(y);
    el.append(svg('text', { x: px(x), y: H - 2, 'font-size': 9, fill: 'var(--ink-faint)', 'text-anchor': 'middle' }, String(y)));
  }
  return h('div.story-chart-card',
    h('div.row.between.small', h('span.muted', label), h('span', `${format(ys[0])} → `, h('b', format(ys[ys.length - 1])))),
    el);
}

// The story so far. newestFirst: during the game the latest news matters most; at the end it reads as history.
export function storyView(state, { newestFirst = true } = {}) {
  const me = state.you;
  if (!me) return h('div.empty', 'You are watching this game: there is no country story to tell.');
  const annals = [...(me.annals ?? [])];
  // Where the country stands this week, so the charts run to the present
  if (annals.length && annals[annals.length - 1][0] !== state.week) {
    const held = annals[annals.length - 1][3];
    annals.push([state.week, Math.round(me.gdp), Math.round(me.approval), held]);
  }
  const story = me.story ?? [];
  const counts = {};
  for (const e of story) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  const events = newestFirst ? [...story].reverse() : story;
  const byYear = new Map();
  for (const e of events) {
    const y = 2027 + Math.floor(e.w / 52);
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(e);
  }
  return h('div.story',
    h('div.story-charts',
      chart(annals.map((a) => [a[0], a[1]]), { label: 'GDP', format: (v) => money(v), color: 'var(--accent)' }),
      chart(annals.map((a) => [a[0], a[2]]), { label: 'Approval', format: (v) => `${Math.round(v)}%`, color: 'var(--good)' }),
      chart(annals.map((a) => [a[0], a[3]]), { label: 'Provinces', format: (v) => String(Math.round(v)), color: 'var(--warn)' }),
      annals.length < 2 ? h('div.muted.small', 'The charts fill in quarter by quarter as the years go by.') : null),
    Object.keys(counts).length ? h('div.row.gap.small.story-counts', Object.entries(KIND_NAMES).filter(([k]) => counts[k]).map(([k, name]) => h('span.chip', `${ICONS[k]} ${name}: ${counts[k]}`))) : null,
    story.length
      ? h('div.story-timeline', [...byYear].map(([year, list]) => h('div.story-year',
        h('h4', String(year)),
        list.map((e) => h('div.story-event', { class: `k-${e.kind}` }, h('span.story-icon', { 'aria-hidden': 'true' }, ICONS[e.kind] ?? ICONS.info), h('span.faint.small', monthLabel(e.w)), h('span', e.text))))))
      : h('div.empty', 'No wars, treaties or conquests yet. History is still being written.'));
}
