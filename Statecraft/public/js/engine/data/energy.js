// Oil and gas politics: the cartel's production cuts, the pipelines that carry oil and gas across borders, and
// pipelines that have been planned but not built.

// No cartel exists when the game begins: producers found one if they choose (see energy.js)
export const CUTS = [0, 5, 10, 20, 30];

// share: how much of each buyer's need for that fuel the pipeline can carry (for buyers), or how much of the
// seller's exports it lets round a strait (for a bypass). via: provinces or nations it crosses on the way.
export const PIPELINES = [
  { id: 'druzhba', name: 'Druzhba', res: 'oil', from: 'rus-vo', to: 'deu-be', via: ['m-belarus', 'pol-ea'], seller: 'rus', buyers: ['pol', 'deu', 'cze'], share: 0.25, note: 'The Soviet "Friendship" pipeline, still feeding Central Europe\'s refineries.' },
  { id: 'pos', name: 'Power of Siberia', res: 'gas', from: 'rus-es', to: 'chn-ne', seller: 'rus', buyers: ['chn'], share: 0.15, note: 'Russian gas to northeast China since 2019.' },
  { id: 'espo', name: 'ESPO spur', res: 'oil', from: 'rus-es', to: 'chn-ne', seller: 'rus', buyers: ['chn'], share: 0.1, note: 'The Eastern Siberia–Pacific Ocean pipeline\'s branch to Daqing.' },
  { id: 'keystone', name: 'Keystone', res: 'oil', from: 'can-ab', to: 'usa-pl', seller: 'can', buyers: ['usa'], share: 0.2, note: 'Oil-sands crude to the American Midwest.' },
  { id: 'turkstream', name: 'TurkStream', res: 'gas', from: 'rus-so', to: 'tur-is', seller: 'rus', buyers: ['tur'], share: 0.35, note: 'Under the Black Sea to Thrace.' },
  { id: 'btc', name: 'Baku–Tbilisi–Ceyhan', res: 'oil', from: 'm-azerbaijan', to: 'tur-me', via: ['m-georgia'], seller: 'm-azerbaijan', buyers: ['tur', 'isr', 'ita'], share: 0.12, note: 'Caspian oil to the Mediterranean, bypassing Russia and the Turkish Straits.' },
  { id: 'cac', name: 'Central Asia–China', res: 'gas', from: 'm-turkmenistan', to: 'chn-xj', via: ['kaz-al'], seller: 'm-turkmenistan', buyers: ['chn'], share: 0.15, note: 'Turkmen gas across Kazakhstan to Xinjiang.' },
  { id: 'langeled', name: 'Langeled & Europipe', res: 'gas', from: 'nor-we', to: 'gbr-nn', seller: 'nor', buyers: ['gbr', 'deu', 'fra', 'bel', 'nld'], share: 0.3, note: 'Norway\'s North Sea gas, now Europe\'s largest supply.' },
  { id: 'transmed', name: 'Trans-Mediterranean', res: 'gas', from: 'm-algeria', to: 'ita-si', via: ['m-tunisia'], seller: 'm-algeria', buyers: ['ita'], share: 0.25, note: 'Algerian gas to Sicily through Tunisia.' },
  { id: 'petroline', name: 'East–West Petroline', res: 'oil', from: 'sau-ep', to: 'sau-hj', seller: 'sau', bypass: 'hormuz', share: 0.6, note: 'Carries Saudi crude across the desert to the Red Sea, out of reach of a Hormuz closure.' },
  { id: 'adcop', name: 'Habshan–Fujairah', res: 'oil', from: 'are-ad', to: 'are-db', seller: 'are', bypass: 'hormuz', share: 0.4, note: 'Lets the Emirates export from the Gulf of Oman, outside Hormuz.' },
  { id: 'kirkuk', name: 'Kirkuk–Ceyhan', res: 'oil', from: 'irq-kk', to: 'tur-me', via: ['tur-se'], seller: 'irq', bypass: 'hormuz', share: 0.2, shut: true, note: 'Iraq\'s northern outlet to the Mediterranean, shut since 2023 by a legal dispute.' },
];

// Real projects that have been planned for years. cost in $ billions, weeks to build.
export const PIPELINE_PROJECTS = [
  { id: 'pos2', name: 'Power of Siberia 2', res: 'gas', from: 'rus-ws', to: 'chn-im', via: ['m-mongolia'], seller: 'rus', buyers: ['chn'], share: 0.15, cost: 25, weeks: 156, note: 'Yamal gas to China through Mongolia, replacing the lost European market.' },
  { id: 'eastmed', name: 'EastMed', res: 'gas', from: 'isr-nh', to: 'm-greece', seller: 'isr', buyers: ['ita', 'deu'], share: 0.06, cost: 8, weeks: 156, note: 'Israeli offshore gas to Europe under the sea.' },
  { id: 'ip', name: 'Iran–Pakistan', res: 'gas', from: 'irn-km', to: 'pak-kr', via: ['pak-ba'], seller: 'irn', buyers: ['pak'], share: 0.3, cost: 7, weeks: 104, note: 'The "peace pipeline", half-built for fifteen years under American sanctions pressure.' },
  { id: 'tapi', name: 'TAPI', res: 'gas', from: 'm-turkmenistan', to: 'ind-dl', via: ['m-afghanistan', 'pak-kp', 'pak-lh'], seller: 'm-turkmenistan', buyers: ['pak', 'ind'], share: 0.1, cost: 10, weeks: 156, note: 'Turkmenistan–Afghanistan–Pakistan–India: decades of plans, little pipe.' },
  { id: 'basra', name: 'Basra–Aqaba', res: 'oil', from: 'irq-bs', to: 'm-jordan', via: ['irq-an'], seller: 'irq', bypass: 'hormuz', share: 0.3, cost: 9, weeks: 130, note: 'Would give Iraq a way to export that avoids Hormuz.' },
];

// New pipelines that leaders agree between themselves. Each size carries that share of the buyer's need for the
// fuel; cost is relative to a medium one, and fee is the yearly transit fee ($ billions) suggested for each
// country it crosses.
export const PIPE_SIZES = {
  small: { label: 'Small', share: 0.1, cost: 0.6, fee: 0.3 },
  medium: { label: 'Medium', share: 0.2, cost: 1, fee: 0.5 },
  large: { label: 'Large', share: 0.3, cost: 1.5, fee: 0.8 },
};
// $ billions: a fixed sum for each pipeline, then per km over land and under the sea. Nord Stream cost about
// $8 billion for 1,224 km under the Baltic; TAPI's 1,800 km overland were costed at $10 billion.
export const PIPE_COST = { base: 0.5, land: 0.0035, sea: 0.006 };
// The longest stretch a pipeline can run under the sea (EastMed's would be 1,900 km)
export const MAX_SEA_KM = 2000;
// How long the countries asked have to answer a request to build one, in weeks
export const ASK_WEEKS = 4;
// The highest yearly transit fee ($ billions) that can be offered to each country on the route
export const MAX_FEE = 5;

/* ---------- Pipeline politics ---------- */

// A country a pipeline crosses can demand a higher transit fee once in this many weeks, at most
export const FEE_DEMAND_WEEKS = 26;
// Share of a pipeline's fuel a transit country quietly takes for itself when it siphons (as Ukraine was accused of
// in 2006 and 2009), and how many weeks it takes, at least and at most, for the meters to give it away
export const SIPHON = 0.3;
export const SIPHON_FOUND = [5, 12];
// Enlarging a pipeline: a new pipeline steps up a size (small, medium, large); beyond that, or for the real ones,
// each enlargement adds this much of each buyer's need, up to the cap (a bypass carries a share of exports instead)
export const ENLARGE = { step: 0.1, cap: 0.5, bypassCap: 0.9, cost: 2.5, weeks: 65 };

// Where an exporter's oil can reach the open sea without passing a strait: the coasts beyond it (a bypass
// pipeline runs from the exporter's fields to one of them). Hormuz: the Red Sea, the Gulf of Oman, the
// Mediterranean, the Arabian Sea. The Turkish Straits: the Baltic, the Mediterranean and the Aegean.
export const BYPASS_OUTLETS = {
  hormuz: ['sau-hj', 'are-db', 'm-oman', 'irn-km', 'tur-me', 'm-jordan', 'pak-ba'],
  bosporus: ['rus-sp', 'tur-me', 'm-greece', 'pol-wp'],
};

// LNG: gas crosses the sea only as liquefied natural gas, from an export terminal at the seller to an import
// terminal at the buyer.
// Export terminals at the start of 2027: the province each stands in.
export const LNG_EXPORT = {
  'm-qatar': 'm-qatar', usa: 'usa-tx', aus: 'aus-wa', rus: 'rus-ws', 'm-nigeria': 'm-nigeria', 'm-algeria': 'm-algeria',
  nor: 'nor-tr', mys: 'mys-sb', idn: 'idn-kl', 'm-oman': 'm-oman', are: 'are-ad', 'm-trinidad-and-tobago': 'm-trinidad-and-tobago',
  egy: 'egy-al', 'm-brunei': 'm-brunei', 'm-papua-new-guinea': 'm-papua-new-guinea', can: 'can-bc', per: 'per-li', 'm-angola': 'm-angola',
  'm-equatorial-guinea': 'm-equatorial-guinea', 'm-mozambique': 'm-mozambique',
};
// Import terminals at the start: the province, and how much of the country's gas need they can take in (Japan,
// Korea and Taiwan can land all of theirs; Germany has had floating terminals only since 2022)
export const LNG_IMPORT = {
  jpn: ['jpn-kn', 1.1], kor: ['kor-gs', 1.1], twn: ['twn-ts', 1.1], chn: ['chn-gd', 0.5], ind: ['ind-gj', 0.7],
  gbr: ['gbr-wa', 0.6], fra: ['fra-pr', 0.5], esp: ['esp-ct', 0.9], ita: ['ita-ve', 0.4], nld: ['nld-rd', 0.5],
  bel: ['bel-br', 0.6], pol: ['pol-wp', 0.4], tur: ['tur-ag', 0.5], deu: ['deu-no', 0.3], sgp: ['sgp-sg', 0.8],
  tha: ['tha-ea', 0.6], idn: ['idn-jk', 0.3], are: ['are-db', 0.3], 'm-kuwait': ['m-kuwait', 0.6], 'm-bahrain': ['m-bahrain', 0.7],
  'm-jordan': ['m-jordan', 0.8], pak: ['pak-kr', 0.5], bgd: ['bgd-ct', 0.4], vnm: ['vnm-hc', 0.5], phl: ['phl-mn', 1],
  bra: ['bra-rj', 0.6], chl: ['chl-vp', 0.9], arg: ['arg-ba', 0.3], col: ['col-cr', 0.5], mex: ['mex-gu', 0.3],
  prt: ['prt-li', 0.9], 'm-greece': ['m-greece', 0.6], 'm-lithuania': ['m-lithuania', 0.9], fin: ['fin-sw', 0.7],
  'm-croatia': ['m-croatia', 0.6], swe: ['swe-gb', 0.5], 'm-dominican-republic': ['m-dominican-republic', 1.2],
  'm-jamaica': ['m-jamaica', 1.2], 'm-panama': ['m-panama', 1.2], 'm-malta': ['m-malta', 1], egy: ['egy-sz', 0.3],
};
// How much of a country's gas need can reach it over land, through the regional grids (the pipelines the game
// doesn't draw one by one). The rest of its imports must come by pipeline or as LNG. Countries not listed are on a
// continental grid or need too little gas to matter: they are not held back.
export const GAS_OVERLAND = {
  jpn: 0, kor: 0, twn: 0, gbr: 0.05, chn: 0.35, ind: 0, fra: 0.6, esp: 0.35, ita: 0.5, nld: 0.6, bel: 0.5, pol: 0.6,
  tur: 0.45, deu: 0.75, sgp: 0.35, tha: 0.4, are: 0.6, 'm-kuwait': 0, 'm-bahrain': 0.5, 'm-jordan': 0.4, pak: 0, bgd: 0,
  vnm: 0.3, phl: 0, bra: 0.35, chl: 0.3, arg: 0.6, col: 0.4, mex: 0.8, prt: 0.2, 'm-greece': 0.5, 'm-lithuania': 0.3,
  fin: 0.4, 'm-croatia': 0.5, swe: 0.6, 'm-dominican-republic': 0, 'm-jamaica': 0, 'm-panama': 0, 'm-malta': 0.3,
  aus: 0, idn: 0.3, egy: 0.6,
};
// Building a terminal: cost in $ billions before the builder's own costs, weeks, and what it adds (an import
// terminal: that share of the country's gas need; an export terminal lets it sell gas by sea). Germany's first
// floating terminal took ten months; a liquefaction plant takes years.
export const LNG_BUILD = {
  import: { cost: 1.5, weeks: 52, cap: 0.3, max: 1.5 },
  export: { cost: 6, weeks: 104, cap: 1, max: 3 },
};
