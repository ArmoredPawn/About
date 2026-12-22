// Weapons as goods: tanks, aircraft, missiles and warships are traded on the same exchange and under the same
// agreements as oil or grain (trade.js, agreements.js). They are counted in whole units, come out of the seller's own
// forces and join the buyer's when the cargo arrives. What a country can sell is what isn't in use: not tanks with
// its armies, aircraft on a campaign or an airlift, or (for a leader) ships in a fleet.

import { ARMS, NAVAL, isArms } from './data/regions.js';
import { nation, allied, atWar, rel } from './core.js';
import { edgeOf } from './designs.js';

export { ARMS, NAVAL, isArms };

// The arms whose quality depends on their design (designs.js): bought ones bring their maker's quality with them
const EDGED = ['tanks', 'aircraft', 'ships'];
// The most of its forces a computer-run country sells off in about a year
const EXPORT_SHARE = { tanks: 0.06, aircraft: 0.05, missiles: 0.08, ships: 0.05, destroyers: 0.05, carriers: 0.1 };
const FORGET = 0.98; // a week: about a year until sales are made good
// Relations below which a computer-run country won't sell weapons at all, or needed before it sells a carrier
export const ARMS_TRUST = -10;
export const CARRIER_TRUST = 25;

// Does it have factories for these? Those it built itself (or started with) count; bought ones don't come with any.
export const hasLine = (c, kind) => !isArms(kind) || (c.lines?.[kind] ?? (c[kind] ?? 0) > 0);

// What a nation has in hand to trade: its stockpile of a resource, or its weapons not in use
export function held(s, id, r) {
  if (!isArms(r)) return Math.max(0, nation(s, id)?.stock?.[r] ?? 0);
  const c = s.countries[id];
  if (!c) return 0;
  let n = c[r] ?? 0;
  if (r === 'tanks') for (const a of Object.values(s.armies ?? {})) { if (a.owner === id) n -= a.tanks ?? 0; }
  if (r === 'aircraft') for (const o of [...(c.airOps ?? []), ...(c.airlifts ?? [])]) n -= o.aircraft ?? 0;
  // Computer-run navies keep every ship at sea: one that is sold simply leaves its fleet (navyTick)
  if (NAVAL.includes(r) && c.human) for (const f of Object.values(s.fleets ?? {})) if (f.owner === id) n -= f[r] ?? 0;
  return Math.max(0, Math.floor(n + 1e-6));
}

// Goods leave a nation's stockpile or forces
export function takeGoods(s, id, r, qty) {
  const n = nation(s, id);
  if (!n) return;
  if (!isArms(r)) { n.stock[r] = Math.max(0, (n.stock[r] ?? 0) - qty); return; }
  n[r] = Math.max(0, (n[r] ?? 0) - qty);
  if (!n.human) (n.armsSold ??= {})[r] = { w: s.week, n: soldLately(s, n, r) + qty };
}

// Goods arrive. Weapons join the forces; a buyer with no factories for them doesn't gain any by it.
export function putGoods(s, id, r, qty, edge = 1) {
  const n = nation(s, id);
  if (!n) return;
  if (!isArms(r)) { n.stock[r] = (n.stock[r] ?? 0) + qty; return; }
  if (!s.countries[id]) return;
  if (!hasLine(n, r)) n.lines = { ...(n.lines ?? {}), [r]: false };
  const before = Math.max(0, n[r] ?? 0);
  n[r] = before + qty;
  if (EDGED.includes(r)) n.edge = { ...(n.edge ?? {}), [r]: Math.round(((edgeOf(n, r) * before + edge * qty) / Math.max(1, before + qty)) * 1000) / 1000 };
}

function soldLately(s, c, r) {
  const x = c.armsSold?.[r];
  return x ? x.n * FORGET ** Math.max(0, s.week - x.w) : 0;
}

// How many more a computer-run country would sell just now
export function exportRoom(s, c, r) {
  const sold = soldLately(s, c, r);
  return Math.max(0, Math.floor(Math.min(held(s, c.id, r), ((c[r] ?? 0) + sold) * EXPORT_SHARE[r] - sold) + 1e-6));
}

// Why a computer-run country won't sell these weapons to that buyer, or null
export function armsRefusal(s, sellerId, buyerId, r) {
  if (!isArms(r) || !s.countries[sellerId] || s.countries[sellerId].human) return null;
  const trust = rel(s, sellerId, buyerId);
  if (trust < ARMS_TRUST) return 'Won\'t sell weapons to a country it distrusts.';
  if (r === 'carriers' && trust < CARRIER_TRUST) return 'Sells aircraft carriers only to friends.';
  if (Object.keys(s.countries).some((x) => x !== sellerId && atWar(s, x, buyerId) && allied(s, x, sellerId))) return 'Won\'t arm a country at war with its ally.';
  return null;
}
