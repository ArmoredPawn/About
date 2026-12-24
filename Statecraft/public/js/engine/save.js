// A solo game as text, ready for the browser's storage, which holds only about five million characters.
// Computer-run countries' letters, stories and charts are never shown to anyone and nothing in the simulation
// reads them, yet over the years they grew to most of the save, until it no longer fitted. They are left out.

export function packSave(state, version, now = Date.now()) {
  const countries = {};
  for (const [id, c] of Object.entries(state.countries)) countries[id] = c.human ? c : slim(c, state.week);
  return JSON.stringify({ v: version, saved: now, state: { ...state, countries, fresh: [] } });
}

function slim(c, week) {
  const out = { ...c };
  // This week's letters stay: a report from the front isn't sent twice in a week
  if (c.inbox) out.inbox = c.inbox.filter((m) => m.w >= week);
  if (c.story) out.story = [];
  if (c.annals) out.annals = [];
  if (c.finHist) out.finHist = { fx: [], stocks: [] };
  // The rankings measure growth from the start of the GDP series; the other series are only ever charts
  if (c.history) out.history = { ...Object.fromEntries(Object.keys(c.history).map((k) => [k, []])), gdp: c.history.gdp };
  // What its spies reported is remembered for twelve weeks, so as not to report it again; after that it means nothing
  if (c.reportSeen) out.reportSeen = Object.fromEntries(Object.entries(c.reportSeen).filter(([, w]) => w > week - 12));
  return out;
}
