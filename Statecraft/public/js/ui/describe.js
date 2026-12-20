// Plain-English descriptions of proposals, matching the engine's, and of the talks behind a counter-offer.

import { dealTerms, dealSentence, packageTerms, packageSentence, packageChanges, asPackage } from '../engine/deals.js';
import { nationName, regionName, money } from './dom.js';

export function describeProposal(s, p) {
  const text = terms(s, p);
  return p.terms?.secret && ['fta', 'nap', 'access', 'loan', 'pact'].includes(p.kind) ? `${text} (in secret)` : text;
}

function terms(s, p) {
  const t = p.terms ?? {};
  switch (p.kind) {
    case 'pact': return `a new ${t.kind === 'military' ? 'military alliance' : 'trade bloc'} of the two of us${t.name ? `, ${t.name}` : ''}`;
    case 'alliance': return `joining ${s.alliances.find((a) => a.id === t.alliance)?.name ?? 'an alliance'}`;
    case 'fta': return 'a free trade agreement';
    case 'nap': return 'a non-aggression pact';
    case 'access': return 'mutual military access';
    case 'deal': {
      const d = dealTerms(t);
      const buyer = d.seller === p.from ? p.to : p.from;
      return dealSentence(d, { seller: d.seller, buyer, name: (id) => nationName(s, id), money });
    }
    case 'package': return `a package: ${packageSentence(packageTerms(t), { a: p.from, b: p.to, name: (id) => nationName(s, id), money })}`;
    case 'loan': return t.lender != null && t.lender !== p.from
      ? `a loan from ${nationName(s, t.lender)} of ${money(Number(t.amount))} over ${t.years} years at ${t.rate}%`
      : `a loan of ${money(Number(t.amount))} over ${t.years} years at ${t.rate}%`;
    case 'peace': {
      const parts = [t.armistice ? 'an armistice along the current front' : 'peace'];
      for (const c of t.cede ?? []) parts.push(`${regionName(c.region)} goes to ${nationName(s, c.to)}`);
      if (t.reparations?.amount) parts.push(`${nationName(s, t.reparations.from)} pays ${money(Number(t.reparations.amount))} a year for ${t.reparations.years ?? 5} years`);
      if (t.regime) parts.push(`${nationName(s, t.regime === p.from ? p.to : p.from)} installs a new, friendly government in ${nationName(s, t.regime)}`);
      if (t.access) parts.push('military access for each other\'s troops');
      return parts.join('; ');
    }
    case 'joinWar': return `joining the war against ${nationName(s, t.enemy)}`;
    case 'callToArms': return `that you honour your alliance and defend ${nationName(s, t.ally)} against ${nationName(s, t.enemy)}`;
    default: return p.kind;
  }
}

// A sentence written with 'we' for our own country, made to read from our side: "We send Japan ...", "Japan pays
// us ..." (cap: start it with a capital)
export function ourWords(text, cap = true) {
  const out = text
    .replace(/\bwe (sends|sells|names|pays|lends|hands)\b/g, (m, v) => `we ${v.slice(0, -1)}`)
    .replace(/\b(sends|pays|lends|hands) we\b/g, '$1 us');
  return cap ? out.replace(/^./, (c) => c.toUpperCase()) : out;
}

const asked = (x) => x.kind === 'deal' && x.terms?.pay !== 'goods' && (x.terms?.price == null || x.terms?.price === '');

// The talks so far, one line a round: who offered what, and what each counter-offer changed ("week 12: Japan
// countered: price $1.0B → $0.9B a delivery")
export function talksLines(s, p) {
  const talks = p.talks ?? [];
  if (talks.length < 2) return [];
  const other = (id) => (id === p.from ? p.to : p.from);
  const out = [];
  talks.forEach((x, i) => {
    const who = x.by === s.me ? 'We' : nationName(s, x.by);
    if (i === 0) {
      out.push(`Week ${x.w}: ${who} ${asked(x) ? `asked ${x.by === s.me ? nationName(s, other(x.by)) : 'us'} to name a price` : 'proposed it'}.`);
      return;
    }
    const prev = talks[i - 1];
    const a = x.by;
    const b = other(x.by);
    const name = (id) => (id === s.me ? 'we' : nationName(s, id));
    let changes = packageChanges(asPackage(prev.kind, prev.terms, prev.by), asPackage(x.kind, x.terms, x.by), { a, b, name, money })
      .map((c) => c.replace(/^(adds|drops): (.*)$/, (m, verb, rest) => `${verb}: ${ourWords(rest, false)}`));
    if (asked(prev) && x.kind === 'deal') {
      changes = changes.filter((c) => !c.startsWith('price '));
      changes.unshift(`named ${x.by === s.me ? 'our' : 'its'} price, ${money(Number(x.terms.price) || 0)}${x.terms.every === 'once' ? '' : ' a delivery'}`);
    }
    out.push(`Week ${x.w}: ${who} ${i === 1 && asked(prev) ? '' : 'countered: '}${changes.length ? changes.join('; ') : 'the same terms'}.`);
  });
  return out;
}
