// Plain-English descriptions of proposals, matching the engine's.

import { dealTerms, dealSentence } from '../engine/deals.js';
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
    case 'loan': return `a loan of ${money(Number(t.amount))} over ${t.years} years at ${t.rate}%`;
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
