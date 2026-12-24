// The world map: provinces, map modes, armies, fleets, operation arrows, front lines, pan and zoom, and picking
// targets.
// Between weekly updates, armies glide toward their new positions and front lines creep forward, so the war
// plays out continuously rather than in jumps.

import { GEO, ORDER, MAP_SIZE } from '../engine/data/geo.js';
import { PROVINCES, RESOURCE_INFO } from '../engine/data/regions.js';
import { CHOKEPOINTS } from '../engine/data/world.js';
import { route } from '../engine/military.js';
import { NODES, PORTS, seaRoute, mapDistance } from '../engine/navy.js';
import { PIPELINES, PIPELINE_PROJECTS } from '../engine/data/energy.js';
import { riskOf } from '../engine/climate.js';
import { citiesIn, CITIES_OF } from '../engine/cities.js';
import { cityCell, GW as GRID_W, CELL as GRID_CELL } from '../engine/land.js';
import { LandView } from './land-view.js';

// The real pipelines' routes; ones agreed during the game carry their own (state.pipelines[].def)
const PIPE_DEFS = Object.fromEntries([...PIPELINES, ...PIPELINE_PROJECTS].map((p) => [p.id, p]));
import { svg, colorOf, RES_COLORS, RES_LETTERS, regionName, nationName } from './dom.js';

const W = MAP_SIZE.w;
const H = MAP_SIZE.h;
const NEUTRAL = '#2a3142';
const NEUTRAL_LIGHT = '#343c50';
const CAPITALS = Object.fromEntries(PROVINCES.filter((p) => p.capital).map((p) => [p.country, p.id]));
const INDEX = Object.fromEntries(ORDER.map((id, i) => [id, i]));

// How far in (screen pixels per map unit) the automatic view turns into the city close-up
const CITY_ZOOM = 3;
// Below this zoom (screen pixels per map unit) armies are small pills with their size (or dots where those would
// crowd one another) and battles are shown by their arrows and a label with the numbers and odds
const ARMY_DOTS = 4.5;
// Sizes in screen pixels of the zoomed-out army pill and of a battle's label
const PILL_FONT = 9;
const PILL_H = 12;
const DOT = 9;
// How much extra map is painted on every side while it is being dragged: a share of the screen, and at most so many
// pixels
const DRAG_MARGIN = 0.35;
const MARGIN_MAX = 320;
// The map wraps round at the Pacific: lanes are drawn on it and on the copies either side
const LANE_SHIFTS = [0, -W, W];
// Width of one character of the map's monospaced labels, as a share of the font size
const CHAR_W = 0.6;

export class WorldMap {
  constructor(el, { onRegion, onArmy, onFleet, onCargo, onCity, onHover, onContext, onTargetHint, onViewChange }) {
    this.onCargo = onCargo;
    this.onCity = onCity;
    this.routePreview = null;
    this.onViewChange = onViewChange;
    this.el = el;
    this.onRegion = onRegion;
    this.onArmy = onArmy;
    this.onFleet = onFleet;
    this.onHover = onHover;
    this.onContext = onContext;
    this.onTargetHint = onTargetHint;
    this.tickMs = 9000;
    this.armyNodes = new Map();
    this.fleetNodes = new Map();
    this.selectedFleet = null;
    // What the map shows on top of the land: switched in the map tools
    this.layers = { armies: true, fleets: true, pipelines: true, trade: true };
    // 'auto': the strategic map, turning into the city close-up as you zoom in; 'strategic': provinces and armies
    // only; 'cities': every city with its output, and a ragged, close-up front, at any zoom
    this.view2 = 'auto';
    this.cityShown = false;
    this.tradeShips = new Map();
    this.fronts = new Map();
    this.samples = new Map();
    this.enemyKey = '';
    this.state = null;
    this.mode = 'political';
    this.resource = 'oil';
    this.view = { cx: W / 2, cy: H / 2 + 40, k: 1 };
    this.selected = null;
    this.selectedArmy = null;
    this.targeting = null;
    this.uses = new Map();
    this.fills = new Map();
    // Who holds each cell of ground, the occupied land and the front lines (land-view.js)
    this.land = new LandView();
    this.pointPreview = null;
  }

  async load() {
    const res = await fetch('data/map.json');
    const data = await res.json();
    const el = this.el;
    this.defs = svg('defs');
    this.d = Object.fromEntries(ORDER.map((id) => [id, data.regions[id] ?? '']));
    markerDefs = this.defs;
    this.gRegions = svg('g');
    this.gOcc = svg('g', { class: 'fronts', 'pointer-events': 'none' });
    this.gEnemy = svg('g', { class: 'enemy-outline', 'pointer-events': 'none' });
    this.gSel = svg('g', { 'pointer-events': 'none' });
    this.gRes = svg('g');
    this.gLabels = svg('g');
    this.gCities = svg('g', { class: 'cities' });
    this.gArrows = svg('g');
    // Offensive arrows and the selected army's ring: they travel with their armies
    this.gOffensives = svg('g');
    this.gBattles = svg('g');
    this.gArmies = svg('g');
    // Each battle's numbers and odds, on top of the armies (they are laid out around one another)
    this.gFightLabels = svg('g', { class: 'fight-labels', 'pointer-events': 'none' });
    this.fightNodes = new Map();
    this.gSeas = svg('g', { class: 'seas' });
    this.gLines = svg('g', { class: 'pipelines' });
    this.gTrade = svg('g', { class: 'trade' });
    this.gShips = svg('g', { class: 'trade' });
    this.gFleetArrows = svg('g', { 'pointer-events': 'none' });
    this.gFleets = svg('g');
    this.gPreview = svg('g', { 'pointer-events': 'none' });
    this.gPockets = svg('g', { class: 'pockets', 'pointer-events': 'none' });
    this.gRoutes = svg('g', { class: 'routes' });
    this.gRoutePreview = svg('g', { class: 'route-preview', 'pointer-events': 'none' });
    this.gIntel = svg('g', { class: 'intel-overlay', 'pointer-events': 'none' });
    // Bottom to top, split by how often each part changes. Painted as one drawing, a ship moving a hair repainted the
    // coastlines, borders, lanes and labels under and over it, sixty times a second.
    this.sheets = [
      [this.defs, svg('rect', { class: 'ocean', x: -W, y: -H, width: W * 3, height: H * 3 }), svg('path', { class: 'graticule', d: data.graticule }), this.gRegions],
      [this.gOcc, this.gEnemy, this.gPockets],
      [this.gLines, this.gTrade],
      [this.gShips],
      [this.gRoutes, this.gRes, this.gSeas, this.gCities, this.gLabels, this.gIntel],
      [this.gOffensives, this.gArrows, this.gBattles, this.gFleetArrows, this.gFleets, this.gArmies, this.gFightLabels, this.gSel, this.gPreview, this.gRoutePreview],
    ].map((parts) => svg('svg', { class: 'map-layer', preserveAspectRatio: 'xMidYMid meet' }, ...parts));
    this.stage = document.createElement('div');
    this.stage.className = 'map-stage';
    this.stage.append(...this.sheets);
    el.append(this.stage);
    for (const id of ORDER) {
      const u = svg('path', { d: this.d[id], class: 'region', 'data-id': id, fill: NEUTRAL });
      this.uses.set(id, u);
      this.gRegions.append(u);
    }
    this.#wire();
    this.#apply();
    new ResizeObserver(() => { this.size = null; this.#apply(); }).observe(el);
  }

  /* ---------- Drawing ---------- */

  // live: a real-time step (every second or so) rather than a full weekly update
  // Every update from the game moves the war along, so armies glide to where they now stand (a mid-week update
  // used to make them jump). A real-time step changes only armies, fleets, cargo ships and battles: the rest of
  // the map is left as it is.
  update(state, { live = false } = {}) {
    this.state = state;
    this.moving = true;
    // Ground that changed hands slides over to its new holder over the next real-time step, as the armies glide
    this.land.sync(state, { now: performance.now(), dur: (this.stepMs ?? this.tickMs) * 1.15 });
    this.#paint();
    this.#drawEnemies();
    this.#drawArmies();
    this.#drawFleets();
    if (!live) { this.#drawLabels(); this.#drawPipelines(); this.#drawTrade(); this.#drawRoutes(); this.#drawPockets(); this.#drawOverlays(); }
    else this.#moveShips();
    this.#drawBattles();
    // Cities change hands as the front passes them, so the close-up follows the battles
    if (!live || (state.fights ?? []).length) this.#drawCities();
    this.#animate();
  }

  // Strategic, city, or automatic (cities once zoomed in)
  setView(view) {
    this.view2 = ['cities', 'strategic'].includes(view) ? view : 'auto';
    this.#syncView();
    if (this.state) { this.#drawCities(); this.#drawFront(true); }
  }

  // Whether the city close-up is showing now
  get cityView() { return this.cityShown; }

  #syncView() {
    const on = this.view2 === 'cities' || (this.view2 === 'auto' && this.#unit() >= CITY_ZOOM);
    if (on === this.cityShown) return false;
    this.cityShown = on;
    this.el.classList.toggle('city-view', on);
    this.onViewChange?.(on);
    return true;
  }

  // Fly in to the city close-up of a province (a battle, usually)
  closeUp(id) {
    this.focus([id]);
    const unit = this.#unit();
    if (unit < CITY_ZOOM * 1.6) this.zoomBy((CITY_ZOOM * 1.6) / unit);
  }

  /* ---------- Cities (the close-up view) ---------- */

  // The cities of a province as the map sees them: output ($B a year), share of the nation's output, and who
  // holds each (in a battle, the cities the front has passed belong to the attacker)
  #cityInfo(id) {
    const r = this.#region(id);
    if (!r) return [];
    // Worked out again only when the game's figures or the ground have changed: dragging the close-up asks for every
    // province in view on every frame
    if (this.cityMemo?.st !== this.state || this.cityMemo.rev !== this.land.rev) this.cityMemo = { st: this.state, rev: this.land.rev, by: new Map() };
    const memo = this.cityMemo.by.get(id);
    if (memo && memo.ctrl === r.ctrl && memo.gdp === r.gdp && memo.pop === r.pop && memo.owner === r.owner) return memo.info;
    const keep = (info) => { this.cityMemo.by.set(id, { ctrl: r.ctrl, gdp: r.gdp, pop: r.pop, owner: r.owner, info }); return info; };
    const list = citiesIn(id, r.pop);
    if (!list.length) return keep([]);
    // A city's output goes to whoever holds the ground it stands on, so its share is of that country's economy
    return keep(list.map((c) => {
      const cell = cityCell(id, c.name);
      const holder = cell >= 0 ? this.land.holder(this.state, cell) ?? r.ctrl : r.ctrl;
      const national = this.state.countries[holder]?.gdp ?? this.state.minors?.[holder]?.gdp ?? null;
      return { ...c, output: c.share * r.gdp, national: national ? (c.share * r.gdp) / national : null, holder, fallen: holder !== r.owner };
    }));
  }

  #drawCities() {
    if (!this.cityShown || !this.state) { this.gCities.replaceChildren(); this.citiesKey = null; return; }
    const unit = this.#unit();
    const rect = this.#size();
    const vbW = W / this.view.k;
    const vbH = vbW * (rect.height / Math.max(1, rect.width));
    const x0 = this.view.cx - vbW / 2 - 10;
    const x1 = this.view.cx + vbW / 2 + 10;
    const y0 = this.view.cy - vbH / 2 - 10;
    const y1 = this.view.cy + vbH / 2 + 10;
    const money = (v) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}T` : v >= 1 ? `$${Math.round(v)}B` : `$${Math.round(v * 1000)}M`);
    const out = [];
    const labels = [];
    const near = [];
    for (const [id] of CITIES_OF) {
      const g = GEO[id];
      if (!g || g.x < x0 - 60 || g.x > x1 + 60 || g.y < y0 - 60 || g.y > y1 + 60) continue;
      near.push(id);
    }
    // Nothing the close-up shows has changed (the view, who holds what, how far each battle has got): leave it.
    // It is asked to redraw every second while there is fighting anywhere in the world.
    const st = this.state;
    const key = [unit, x0, y0, x1, y1, st.week, this.land.rev, ...near.map((id) => {
      const r = this.#region(id);
      return `${r.ctrl}${politicalColor(st, r.ctrl)}${r.gdp}${st.battleInfo?.[id]?.street ?? ''}`;
    })].join('|');
    if (key === this.citiesKey) return;
    this.citiesKey = key;
    // Every city in view, biggest first; towns appear as you zoom in, wherever they have room on the screen
    const seen = [];
    for (const id of near) {
      for (const c of this.#cityInfo(id)) if (c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1) seen.push([id, c]);
    }
    seen.sort((a, b) => Number(b[1].capital) - Number(a[1].capital) || b[1].pop - a[1].pop);
    const gap = 9 / unit;
    const dots = new Map();
    const crowded = (x, y, d, grid) => {
      const gx = Math.floor(x / d);
      const gy = Math.floor(y / d);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = grid.get((gx + i) * 1048576 + gy + j);
        if (cell) for (const o of cell) if (Math.hypot(o[0] - x, o[1] - y) < d) return true;
      }
      return false;
    };
    const shown = [];
    for (const [id, c] of seen) {
      const street = this.state.battleInfo?.[id]?.street === c.name;
      if (!street && !c.capital && crowded(c.x, c.y, gap, dots)) continue;
      const k = Math.floor(c.x / gap) * 1048576 + Math.floor(c.y / gap);
      (dots.get(k) ?? dots.set(k, []).get(k)).push([c.x, c.y]);
      shown.push([id, c]);
    }
    // Labels where they fit: biggest first, never over another
    const boxes = new Boxes(60 / unit);
    // A city's markers are kept and reused while they look the same, rather than built afresh every time
    const old = this.cityNodes ?? new Map();
    const kept = new Map();
    const reuse = (k, sig, make) => {
      const had = old.get(k);
      const node = had?.sig === sig ? had.node : make();
      kept.set(k, { sig, node });
      return node;
    };
    for (const [id, c] of shown) {
      const r = Math.max(1.6, Math.min(7, Math.sqrt(c.pop / 120))) / unit;
      const color = politicalColor(this.state, c.holder);
      const street = this.state.battleInfo?.[id]?.street === c.name;
      const title = c.titles?.[street] ?? ((c.titles ??= {})[street] = `${c.name}${c.capital ? ' (capital)' : ''}: ${(c.pop / 1000).toFixed(1)} million people, about ${money(c.output)} of output a year${c.national != null ? ` (${(c.national * 100).toFixed(1)}% of ${this.state.countries[c.holder]?.name ?? this.state.minors?.[c.holder]?.name ?? 'its holder'}'s economy)` : ''}. ${c.fallen ? `Taken by ${this.state.countries[c.holder]?.name ?? c.holder} in the fighting.` : `Held by ${this.state.countries[c.holder]?.name ?? this.state.minors?.[c.holder]?.name ?? c.holder}.`}${street ? ' Street fighting here now.' : ''} Click for details.`);
      const ck = `${id}|${c.name}`;
      if (street) out.push(reuse(`${ck}|ring`, String(unit), () => svg('circle', { class: 'street-ring', cx: c.x, cy: c.y, r: r * 4, 'stroke-width': 1.6 / unit, 'pointer-events': 'none' })));
      out.push(reuse(ck, `${unit}|${color}|${c.fallen}|${street}|${title}`, () => svg('g', { class: `city${c.fallen ? ' fallen' : ''}${street ? ' street' : ''}`, 'data-id': id, 'data-city': c.name },
        // The city's built-up area, in the colour of whoever holds it
        svg('circle', { class: 'city-area', 'data-id': id, cx: c.x, cy: c.y, r: r * 2.6, fill: color }),
        c.capital
          ? svg('rect', { 'data-id': id, x: c.x - r, y: c.y - r, width: r * 2, height: r * 2, fill: color, stroke: '#fff', 'stroke-width': 1.2 / unit, transform: `rotate(45 ${c.x} ${c.y})` })
          : svg('circle', { 'data-id': id, cx: c.x, cy: c.y, r, fill: color, stroke: c.fallen ? '#ff5a5a' : '#0b0f1a', 'stroke-width': (c.fallen ? 1.4 : 1) / unit }),
        svg('title', {}, title))));
      // Names (and output) once there is room for them
      const big = c.pop >= 4000 || c.capital;
      const tag = unit >= 2.3 ? money(c.output) : '';
      const fs = 8.5 / unit;
      const box = [c.x + r, c.y - fs * 0.7, c.x + r + 2 / unit + fs * 0.56 * (c.name.length + (tag ? tag.length + 1 : 0)), c.y + fs * 0.45];
      if ((unit >= 3.2 || (unit >= 1.6 && big) || (unit >= 2.3 && c.pop >= 1500)) && labels.length < 400 && boxes.free(box)) {
        boxes.add(box);
        labels.push(reuse(`${ck}|label`, `${unit}|${tag}`, () => svg('text', { class: 'city-label', x: c.x + r + 2 / unit, y: c.y, 'font-size': 8.5 / unit, 'stroke-width': 2.4 / unit },
          c.name, tag ? svg('tspan', { class: 'city-output', dx: 3 / unit }, tag) : null)));
      }
    }
    this.cityNodes = kept;
    // Redrawn every second while there is fighting: only the markers that changed are touched
    syncChildren(this.gCities, [...out, ...labels]);
  }

  /* ---------- Cargo ships between weekly updates ---------- */

  #moveShips() {
    const s = this.state;
    for (const sh of s.shipments ?? []) {
      const n = this.tradeShips.get(sh.id);
      if (!n || sh.x == null) continue;
      this.#sail(n, ((sh.x % W) + W) % W, sh.y);
    }
  }

  // Sends a cargo ship gliding to a new spot over the next real-time step. It is moved by the animation loop with
  // a transform attribute, not a CSS transition: the browser lifts every SVG element with an animated CSS
  // transform into a layer of its own, and with dozens of ships that made each frame of the map crawl.
  #sail(n, x, y) {
    const a = n.glide;
    if (a && a.tx === x && a.ty === y) return;
    const now = performance.now();
    // The first sighting, or a crossing of the Pacific edge, puts it straight there
    if (!a || Math.abs(a.tx - x) > W / 2) {
      n.glide = { x, y, fx: x, fy: y, tx: x, ty: y, t0: now, dur: 1 };
      n.setAttribute('transform', `translate(${x} ${y})`);
      return;
    }
    Object.assign(a, { fx: a.x, fy: a.y, tx: x, ty: y, t0: now, dur: (this.stepMs ?? 1000) * 1.05 });
  }

  // Oil (amber) and gas (blue) pipelines; dashed while shut, closed, cut by war, wrecked or still being built.
  // Ones agreed during the game carry their own route; a stretch under the sea is drawn finer and paler. The more a
  // pipeline carries (a large one, or one that has been enlarged) the thicker it is drawn. LNG terminals are small
  // diamonds on the coast: filled for export, hollow for import.
  #drawPipelines() {
    const s = this.state;
    const unit = this.#unit();
    const out = [];
    for (const p of s.pipelines ?? []) {
      const d = p.def ?? PIPE_DEFS[p.id];
      if (!d) continue;
      const pts = d.pts ?? [d.from, ...(d.via ?? []), d.to].map((id) => GEO[id]).filter(Boolean).map((g) => [g.x, g.y, 0]);
      if (pts.length < 2) continue;
      const color = d.res === 'gas' ? '#5ec3e6' : '#d89a3a';
      const live = p.status === 'open' && p.flowing;
      const thick = Math.max(0.85, Math.min(1.7, 0.75 + (p.share ?? d.share ?? 0.2) * 1.5));
      const state = p.status === 'building' ? `being built, ${p.left} weeks left` : p.status === 'sabotaged' ? 'wrecked by sabotage' : p.status === 'shut' ? 'shut' : p.closed?.length ? 'closed by a country it crosses' : live ? 'flowing' : 'cut by war';
      const title = `${d.name} pipeline (${d.res}${d.seaKm ? ', partly under the sea' : ''}): ${state}`;
      // Runs of land and of sea, each its own line; copies either side where it crosses the Pacific edge
      const runs = [];
      for (let i = 1; i < pts.length; i++) {
        const wet = Boolean(pts[i][2]);
        const last = runs[runs.length - 1];
        if (last && last.wet === wet) last.pts.push(pts[i]);
        else runs.push({ wet, pts: [pts[i - 1], pts[i]] });
      }
      const xs = pts.map((q) => q[0]);
      const shifts = [0, ...(Math.min(...xs) < 0 ? [W] : []), ...(Math.max(...xs) > W ? [-W] : [])];
      for (const shift of shifts) {
        for (const run of runs) {
          const path = run.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x + shift} ${y}`).join('');
          out.push(svg('path', {
            class: `pipeline${run.wet ? ' undersea' : ''}`, d: path, stroke: color,
            'stroke-width': ((live ? 2.2 : 1.6) * thick * (run.wet ? 0.75 : 1)) / unit, 'stroke-opacity': (live ? 0.85 : 0.5) * (run.wet ? 0.7 : 1),
            'stroke-dasharray': live ? (run.wet ? `${6 / unit} ${2 / unit}` : null) : `${4 / unit} ${3 / unit}`,
          }, svg('title', {}, title)));
        }
      }
    }
    out.push(...this.#lngMarkers(unit));
    this.gLines.replaceChildren(...out);
  }

  // LNG terminals: a diamond at each one's province, export ones filled and set a little to the right
  #lngMarkers(unit) {
    const s = this.state;
    const out = [];
    for (const [cid, list] of Object.entries(s.lng ?? {})) {
      for (const t of list) {
        const g = GEO[t.at];
        if (!g) continue;
        const r = 3.2 / unit;
        const x = g.x + (t.kind === 'export' ? 3.5 / unit : -3.5 / unit);
        const y = g.y + 4 / unit;
        const state = t.left > 0 ? `being built, ${t.left} weeks left` : t.works ? 'working' : 'lost';
        out.push(svg('path', {
          class: `lng-terminal ${t.kind}${t.left > 0 || !t.works ? ' idle' : ''}`, d: `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`, 'stroke-width': 1 / unit,
        }, svg('title', {}, `${nationName(s, cid)}: LNG ${t.kind} terminal, ${regionName(t.at)} (${state})`)));
      }
    }
    return out;
  }

  // Cargoes at sea: each shipment's real route between the seller's and the buyer's ports (round the land and
  // through the straits), coloured by what it carries, with the ship where it is now. Our own trade stands out.
  // Only real cargoes are drawn: there are no estimated world trade lanes.
  #drawTrade() {
    const s = this.state;
    if (!s?.shipments) return;
    const unit = this.#unit();
    // Most updates change nothing about the lanes (they come every second in a war): then only the ships move
    const key = JSON.stringify([unit, s.me, this.tradeRoutes?.size ?? 0,
      s.shipments.map((sh) => [sh.id, sh.mode, sh.lane, sh.path?.length ?? 0, sh.seller, sh.buyer, sh.res, sh.private, sh.seen, sh.deal, sh.left, sh.hunter?.name, sh.x == null])]);
    if (key === this.tradeKey) { this.#moveShips(); return; }
    this.tradeKey = key;
    const portsOf = new Map();
    const ports = (cid) => {
      if (!portsOf.has(cid)) {
        const list = [];
        for (const id of ORDER) {
          if (!PORTS[id]) continue;
          const r = this.#region(id);
          if (r?.ctrl === cid) list.push([id, r.gdp]);
        }
        portsOf.set(cid, list.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id));
      }
      return portsOf.get(cid);
    };
    // The pair of ports closest to each other, and the sea route between them (remembered: it doesn't change)
    const lane = (a, b) => {
      let best = null;
      for (const pa of ports(a)) for (const pb of ports(b)) {
        const d = mapDistance(PORTS[pa][0], PORTS[pa][1], PORTS[pb][0], PORTS[pb][1]);
        if (!best || d < best[2]) best = [pa, pb, d];
      }
      if (!best) return null;
      return this.#seaLane(best[0], best[1]) ?? null;
    };
    const at = (r, t) => {
      const want = r.cum[r.cum.length - 1] * Math.max(0, Math.min(1, t));
      let i = 1;
      while (i < r.cum.length - 1 && r.cum[i] < want) i++;
      const seg = r.cum[i] - r.cum[i - 1] || 1;
      const k = (want - r.cum[i - 1]) / seg;
      const [x0, y0] = r.pts[i - 1];
      const [x1, y1] = r.pts[i];
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    };
    const wrap = (x) => ((x % W) + W) % W;
    const path = (r) => [0, -W, W].map((shift) => r.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x + shift} ${y}`).join('')).join('');
    const pathGeom = (pts) => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return { pts, cum };
    };
    const lines = [];
    const lanes = [];
    const oldLanes = this.laneNodes ?? new Map();
    const laneNodes = new Map();
    // Hovering a lane shows what it carries. The pointer is caught by a plain invisible copy of the lane laid just
    // under it: the browser checks what is under the pointer every frame anything on the map moves, and checking a
    // dashed line means cutting it into its dashes first, which for every lane in the world took ~10 ms each time.
    const seen = new Set();
    // A cargo's own way: the route its seller planned, else its lane between the two ports, else the lane between
    // the two countries
    const ownLane = (sh) => {
      if (sh.path?.length >= 2) return pathGeom(sh.path);
      if (sh.mode !== 'sea') return null;
      if (!sh.lane || !PORTS[sh.lane.from] || !PORTS[sh.lane.to]) return lane(sh.seller, sh.buyer);
      const r = this.#seaLane(sh.lane.from, sh.lane.to);
      if (r === undefined) return null; // still being found
      return r ?? lane(sh.seller, sh.buyer);
    };
    for (const sh of s.shipments) {
      if (sh.mode !== 'sea' && !sh.path) continue;
      const r = ownLane(sh);
      // A ship whose lane is still being found is shown where it is, and its lane joins it shortly
      if (!r && sh.x == null) continue;
      const ours = sh.buyer === s.me || sh.seller === s.me;
      const color = RES_COLORS[sh.res] ?? '#9aa4b8';
      const info = RESOURCE_INFO[sh.res];
      const how = { spies: ', seen by our spies', satellite: ', seen from orbit', ships: ', spotted by our warships' }[sh.seen] ?? '';
      const title = `${s.countries[sh.seller]?.name ?? sh.seller} → ${s.countries[sh.buyer]?.name ?? sh.buyer}: ${info?.name ?? sh.res}${sh.mode === 'land' ? ' by road and rail' : ''}${sh.private ? ` (private${how})` : sh.exposed ? ' (exposed secret)' : sh.deal ? ' (deal convoy)' : ''}, arriving in ${sh.left} week${sh.left === 1 ? '' : 's'}${sh.straits?.length ? `, via ${sh.straits.map((k) => CHOKEPOINTS[k]?.name ?? k).join(', ')}` : ''}`;
      if (r) {
        // A lane's lines are kept while its route is the same: a zoom changes only their thickness and dashes
        const had = oldLanes.get(sh.id);
        const d = had?.pts === r.pts ? had.d : path(r);
        const lane = had?.d === d ? had : { d, hit: svg('path', { class: 'trade-hit', d }), copies: LANE_SHIFTS.map(() => svg('path')) };
        laneNodes.set(sh.id, lane);
        const dash = sh.private ? [2 / unit, 3 / unit] : [5 / unit, 4 / unit];
        Object.assign(lane, { pts: r.pts, cum: r.cum, period: dash[0] + dash[1] });
        const width = (ours ? 1.8 : 1.1) / unit;
        setAttr(lane.hit, 'stroke-width', Math.max(width, 3 / unit));
        if (lane.title !== title) { lane.title = title; lane.hit.replaceChildren(svg('title', {}, title)); }
        lane.copies.forEach((p) => {
          setAttr(p, 'class', `trade-lane${ours ? ' ours' : ''}${sh.private ? ' private' : ''}${sh.path ? ' planned' : ''}`);
          setAttr(p, 'stroke', color);
          setAttr(p, 'stroke-width', width);
          setAttr(p, 'stroke-dasharray', `${dash[0]} ${dash[1]}`);
        });
        lanes.push(lane);
        lines.push(lane.hit, ...lane.copies);
      }
      // The ship, gliding along the route over the week
      seen.add(sh.id);
      const p = sh.x != null ? [sh.x, sh.y] : at(r, (sh.total - sh.left) / Math.max(1, sh.total));
      let n = this.tradeShips.get(sh.id);
      if (!n) {
        n = svg('g', { class: `trade-ship${ours ? ' ours' : ''}${sh.mode === 'land' ? ' land' : ''}`, 'data-cargo': sh.id });
        this.tradeShips.set(sh.id, n);
      }
      n.classList.toggle('hunted', Boolean(sh.hunter));
      // Redrawing the map (a pan, a zoom) must not restart a ship's glide toward the same spot
      const x = wrap(p[0]);
      this.#sail(n, x, p[1]);
      const tip = `${title}${sh.hunter ? ` · ${sh.hunter.name} is after it` : ours ? '' : ' · click to stop it'}`;
      const key = `${unit}|${ours}|${color}|${Boolean(sh.hunter)}|${tip}`;
      if (n.dataset.key !== key) {
        n.dataset.key = key;
        n.replaceChildren(
          ours ? null : svg('circle', { r: 9 / unit, fill: 'transparent' }), // easier to click
          sh.hunter ? svg('circle', { class: 'hunt-ring', r: 7 / unit, fill: 'none', stroke: '#ff5a5a', 'stroke-width': 1.4 / unit }) : null,
          sh.mode === 'land'
            ? svg('rect', { x: -(ours ? 4 : 3) / unit, y: -(ours ? 3 : 2.2) / unit, width: (ours ? 8 : 6) / unit, height: (ours ? 6 : 4.4) / unit, rx: 1 / unit, fill: color, stroke: '#0b0f1a', 'stroke-width': 1.2 / unit })
            : svg('circle', { r: (ours ? 4 : 3) / unit, fill: color, stroke: '#0b0f1a', 'stroke-width': 1.2 / unit }),
          sh.private ? svg('circle', { r: (ours ? 6.5 : 5.5) / unit, fill: 'none', stroke: '#ffd166', 'stroke-width': 0.9 / unit, 'stroke-dasharray': `${1.5 / unit} ${1.5 / unit}` }) : null,
          svg('title', {}, tip));
      }
    }
    for (const [id, n] of this.tradeShips) if (!seen.has(id)) { n.remove(); this.tradeShips.delete(id); }
    this.lanes = lanes;
    this.laneNodes = laneNodes;
    this.#trimLanes(true);
    syncChildren(this.gTrade, lines);
    syncChildren(this.gShips, [...this.tradeShips.values()]);
  }

  // Draws only the stretch of each trade lane on (or near) the screen. The browser cuts a dashed line into its
  // dashes over its whole length each time it is painted, and with every lane in the world drawn in full, three
  // times over, that was most of the work of painting the map. The dashes stay exactly where they were:
  // each stretch starts a whole number of dashes along the lane.
  #trimLanes(force = false) {
    if (!this.lanes) return;
    const rect = this.#size();
    const vbW = W / this.view.k;
    const vbH = vbW * (rect.height / Math.max(1, rect.width));
    const { cx, cy } = this.view;
    const w = this.laneWindow;
    if (!force && w && cx - vbW / 2 >= w[0] && cy - vbH / 2 >= w[1] && cx + vbW / 2 <= w[2] && cy + vbH / 2 <= w[3]) return;
    // A little beyond the screen on every side, for the line's width and so that a drag can go some way before the
    // stretches are worked out again
    const pad = 0.65;
    const box = this.laneWindow = [cx - vbW * pad, cy - vbH * pad, cx + vbW * pad, cy + vbH * pad];
    for (const { pts, cum, period, copies } of this.lanes) {
      LANE_SHIFTS.forEach((shift, c) => {
        // The stretches inside the box, as distances along the lane; ones that nearly touch are one
        const runs = [];
        for (let i = 1; i < pts.length; i++) {
          const cut = within(pts[i - 1][0] + shift, pts[i - 1][1], pts[i][0] + shift, pts[i][1], box);
          if (!cut) continue;
          const len = cum[i] - cum[i - 1];
          const from = cum[i - 1] + cut[0] * len;
          const to = cum[i - 1] + cut[1] * len;
          const last = runs[runs.length - 1];
          if (last && from - last[1] < period * 2) last[1] = to;
          else runs.push([from, to]);
        }
        let d = '';
        for (const [from, to] of runs) {
          const start = Math.floor(from / period) * period;
          let i = 1;
          while (i < pts.length - 1 && cum[i] <= start) i++;
          d += `M${pointAt(pts, cum, i, start, shift)}`;
          for (; i < pts.length - 1 && cum[i] < to; i++) d += `L${pts[i][0] + shift} ${pts[i][1]}`;
          d += `L${pointAt(pts, cum, i, to, shift)}`;
        }
        setAttr(copies[c], 'd', d);
      });
    }
  }

  // The sea route between two ports, as { pts, cum } (cum: distance along it), null if there is none, or
  // undefined while it is still being found. Routes are found in a background worker, and the lanes are
  // redrawn as they come in; where workers are missing, they are found here.
  #seaLane(a, b) {
    const key = `${a}>${b}`;
    this.tradeRoutes ??= new Map();
    if (this.tradeRoutes.has(key)) return this.tradeRoutes.get(key);
    const from = PORTS[a];
    const keep = (way) => {
      if (!way) { this.tradeRoutes.set(key, null); return null; }
      const pts = [from, ...way];
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const r = { pts, cum };
      this.tradeRoutes.set(key, r);
      return r;
    };
    if (this.routeWorker === undefined) {
      this.routeWaiting = new Map();
      try {
        this.routeWorker = new Worker(new URL('./route-worker.js', import.meta.url), { type: 'module' });
        this.routeWorker.addEventListener('message', ({ data }) => {
          this.routeWaiting.get(data.key)?.(data.way);
          this.routeWaiting.delete(data.key);
          // Draw the new lanes a moment later, a batch at a time
          if (!this.routeRedraw) this.routeRedraw = setTimeout(() => { this.routeRedraw = null; if (this.state) this.#drawTrade(); }, 150);
        });
        // A worker that can't start: find the rest here
        this.routeWorker.addEventListener('error', () => {
          this.routeWorker = null;
          for (const k of this.routeWaiting.keys()) this.tradeRoutes.delete(k);
          this.routeWaiting.clear();
          if (this.state) this.#drawTrade();
        });
      } catch {
        this.routeWorker = null;
      }
    }
    if (!this.routeWorker) return keep(seaRoute(from, PORTS[b]));
    if (!this.routeWaiting.has(key)) {
      this.routeWaiting.set(key, keep);
      this.routeWorker.postMessage({ key, from, to: PORTS[b] });
    }
    return undefined;
  }

  // The routes our resource deals' convoys follow, as their sellers planned them
  #drawRoutes() {
    const s = this.state;
    const unit = this.#unit();
    const out = [];
    for (const t of s.treaties ?? []) {
      if (t.kind !== 'deal' || !t.route?.pts?.length || !(t.a === s.me || t.b === s.me)) continue;
      const pts = t.route.pts;
      const d = [0, -W, W].map((shift) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x + shift} ${y}`).join('')).join('');
      const name = `${s.countries[t.a]?.name ?? t.a} → ${s.countries[t.b]?.name ?? t.b}: ${RESOURCE_INFO[t.res]?.name ?? t.res} deal, ${t.route.km.toLocaleString('en')} km ${t.route.mode === 'land' ? 'overland' : 'by sea'}${t.secret && !t.exposed ? ' (secret)' : ''}`;
      out.push(svg('path', { class: `route-line ours${t.secret && !t.exposed ? ' private' : ''}`, d, stroke: RES_COLORS[t.res] ?? '#9aa4b8', 'stroke-width': 1.6 / unit, 'stroke-dasharray': t.secret && !t.exposed ? `${1.5 / unit} ${3 / unit}` : `${8 / unit} ${3 / unit}` }, svg('title', {}, name)));
      for (const [x, y] of pts.slice(1, -1)) out.push(svg('circle', { class: 'route-check', cx: ((x % W) + W) % W, cy: y, r: 2.2 / unit, 'stroke-width': 0.8 / unit }, svg('title', {}, name)));
    }
    this.gRoutes.replaceChildren(...out);
    this.#drawRoutePreview();
  }

  // A route being planned: { pts (unwrapped, from the start through the checkpoints to the end), bad (the number
  // of the leg that doesn't work, or 0) }. fit: zoom the map to it.
  previewRoute(p, fit = false) {
    this.routePreview = p;
    this.#drawRoutePreview();
    if (fit && p?.pts?.length) {
      const xs = p.pts.map((q) => q[0]);
      const ys = p.pts.map((q) => q[1]);
      this.#fitBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
    }
  }

  #drawRoutePreview() {
    const p = this.routePreview;
    if (!p?.pts?.length || !this.state) { this.gRoutePreview.replaceChildren(); return; }
    const unit = this.#unit();
    const out = [];
    const pts = p.pts;
    for (const shift of [0, -W, W]) {
      for (let i = 1; i < pts.length; i++) {
        const bad = p.bad === i;
        out.push(svg('line', { class: `route-leg${bad ? ' bad' : ''}`, x1: pts[i - 1][0] + shift, y1: pts[i - 1][1], x2: pts[i][0] + shift, y2: pts[i][1], 'stroke-width': (bad ? 3.2 : 2.6) / unit, 'stroke-dasharray': bad ? `${3 / unit} ${2 / unit}` : null }));
      }
      pts.forEach(([x, y], i) => {
        const end = i === 0 || i === pts.length - 1;
        out.push(svg('circle', { class: `route-end preview${end ? '' : ' check'}`, cx: x + shift, cy: y, r: (end ? 6 : 5) / unit, 'stroke-width': 1.6 / unit }));
        out.push(svg('text', { class: 'route-num', x: x + shift, y: y + 2.6 / unit, 'font-size': 7 / unit }, end ? (i === 0 ? 'A' : 'B') : String(i)));
      });
    }
    this.gRoutePreview.replaceChildren(...out);
  }

  // What our spies (or nothing) show of an enemy while a strike is being aimed: each province's output and the
  // armies in it, as rings sized by output. info: [{ id, gdp, troops }] or null to clear it.
  setIntel(info) {
    this.intel = info;
    this.#drawIntel();
  }
  #drawIntel() {
    const list = this.intel;
    if (!list?.length || !this.state) { this.gIntel.replaceChildren(); return; }
    const unit = this.#unit();
    const top = Math.max(1, ...list.map((r) => r.gdp));
    const out = [];
    for (const r of list) {
      const g = GEO[r.id];
      if (!g) continue;
      const rad = (4 + 14 * Math.sqrt(r.gdp / top)) / unit;
      out.push(svg('circle', { class: 'intel-ring', cx: g.x, cy: g.y, r: rad, 'stroke-width': 1.2 / unit }));
      if (unit >= 0.6) out.push(svg('text', { class: 'intel-label', x: g.x, y: g.y - rad - 2 / unit, 'font-size': 7.5 / unit, 'stroke-width': 2.2 / unit }, `$${r.gdp >= 10 ? Math.round(r.gdp) : r.gdp.toFixed(1)}B${r.troops ? ` · ${Math.round(r.troops)}K troops` : ''}`));
    }
    this.gIntel.replaceChildren(...out);
  }

  focusRoutes(list) {
    const pts = (list ?? []).flatMap((r) => r.pts ?? []);
    if (!pts.length) return;
    this.#fitBox(Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1])));
  }

  #fitBox(x0, y0, x1, y1) {
    this.size = null;
    const rect = this.#size();
    const aspect = rect.height / Math.max(1, rect.width);
    const spanX = Math.max(60, x1 - x0) * 1.3;
    const spanY = Math.max(40, y1 - y0) * 1.3;
    this.view.k = Math.max(1, Math.min(16, Math.min(W / spanX, W * aspect / spanY)));
    this.view.cx = (x0 + x1) / 2;
    this.view.cy = (y0 + y1) / 2;
    this.#apply();
  }

  // Encircled forces: a red ring around every pocket (dashed where it is still supplied by sea)
  #drawPockets() {
    const s = this.state;
    const out = [];
    const unit = this.#unit();
    for (const p of s.pockets ?? []) {
      // The ground inside the ring, cell by cell, clipped to the coast, with its outline drawn red
      let d = '';
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (const [i, len] of p.runs ?? []) {
        let start = i;
        let left = len;
        while (left > 0) {
          const gx = start % GRID_W;
          const gy = Math.floor(start / GRID_W);
          const run = Math.min(left, GRID_W - gx);
          d += `M${gx * GRID_CELL} ${gy * GRID_CELL}h${run * GRID_CELL}v${GRID_CELL}h${-run * GRID_CELL}z`;
          sx += (gx + run / 2) * GRID_CELL * run;
          sy += (gy + 0.5) * GRID_CELL * run;
          n += run;
          start += run;
          left -= run;
        }
      }
      if (!n) continue;
      out.push(svg('path', { d, class: `pocket-area${p.sea ? ' sea' : ''}` }));
      out.push(svg('text', { class: 'pocket-label', x: sx / n, y: sy / n - 14 / unit, 'font-size': 10 / unit, 'stroke-width': 2.4 / unit }, `${p.sea ? '⚓ Cut off' : '⭕ Encircled'}: ${p.name} (${s.countries[p.holder]?.name ?? p.holder})`));
    }
    this.gPockets.replaceChildren(...out);
  }

  setLayers(layers) {
    this.layers = { ...this.layers, ...layers };
    this.gArmies.style.display = this.layers.armies ? '' : 'none';
    this.gArrows.style.display = this.layers.armies ? '' : 'none';
    this.gOffensives.style.display = this.layers.armies ? '' : 'none';
    this.gFightLabels.style.display = this.layers.armies ? '' : 'none';
    this.gFleets.style.display = this.layers.fleets ? '' : 'none';
    this.gLines.style.display = this.layers.pipelines ? '' : 'none';
    this.gTrade.style.display = this.layers.trade ? '' : 'none';
    this.gShips.style.display = this.layers.trade ? '' : 'none';
    this.gRoutes.style.display = this.layers.trade ? '' : 'none';
  }

  setMode(mode, resource) {
    this.mode = mode;
    if (resource) this.resource = resource;
    // Switching map modes fades the provinces into their new colours. A province changing hands doesn't fade: its
    // new colour is there in the same frame as the occupied ground over it is redrawn, so nothing flashes.
    this.gRegions.classList.add('fade');
    clearTimeout(this.fadeTimer);
    this.fadeTimer = setTimeout(() => this.gRegions.classList.remove('fade'), 450);
    if (this.state) { this.#paint(); this.#drawOverlays(); }
  }

  #region(id) {
    const row = this.state.regions[INDEX[id]];
    return row && { owner: row[0], ctrl: row[1], dmg: row[2], infra: row[3], fort: row[4], battleBy: row[5], prog: row[6], unrest: row[7], gar: row[8], gdp: row[9], pop: row[10], rebels: row[11] ?? 0, from: row[12] || null, loyalty: row[13] ?? 50, policy: row[14] ?? 'integrate', people: row[15] ?? row[0], fallout: row[16] ?? 0, rail: row[17] ?? 0 };
  }

  #paint() {
    const s = this.state;
    const me = s.me;
    let maxRes = 0;
    let maxDensity = 0;
    if (this.mode === 'resources') for (const id of ORDER) maxRes = Math.max(maxRes, s.resources[id]?.[this.resource]?.[0] ?? 0);
    if (this.mode === 'economy') for (const id of ORDER) { const r = this.#region(id); maxDensity = Math.max(maxDensity, r.gdp / Math.max(30, GEO[id].area)); }
    const rel = relationIndex(s);
    for (const id of ORDER) {
      const r = this.#region(id);
      let fill;
      switch (this.mode) {
        case 'alliances': fill = blocColor(s, rel, r.ctrl); break;
        case 'resources': {
          const amount = s.resources[id]?.[this.resource]?.[0] ?? 0;
          const potential = s.resources[id]?.[this.resource]?.[1] ?? 0;
          if (amount > 0) fill = mix(NEUTRAL_LIGHT, RES_COLORS[this.resource], 0.35 + 0.65 * Math.sqrt(amount / maxRes));
          else if (potential > 0) fill = mix(NEUTRAL, RES_COLORS[this.resource], 0.25);
          else fill = '#1c2230';
          break;
        }
        case 'economy': {
          const d = r.gdp / Math.max(30, GEO[id].area);
          fill = mix('#1a2133', '#7fb6ff', Math.min(1, Math.log1p(d * 40) / Math.log1p(maxDensity * 40)));
          break;
        }
        case 'climate': {
          // How exposed each province is to a warmer world: heat, drought, floods and fire
          fill = mix('#2b3a4a', '#e0662f', riskOf(id).total);
          break;
        }
        case 'loyalty': {
          // Red where people hate their rulers, green where they are content; conquered land is hatched darker
          const v = r.loyalty;
          fill = v >= 50 ? mix('#c9a227', '#3fae6e', (v - 50) / 50) : mix('#c23b3b', '#c9a227', v / 50);
          if (r.people !== r.ctrl) fill = mix(fill, '#1a1f2c', 0.35);
          break;
        }
        case 'relations': {
          if (r.ctrl === me) fill = '#8f95ff';
          else if (!s.countries[r.ctrl]) fill = NEUTRAL;
          else {
            const v = s.rel[r.ctrl] ?? 0;
            fill = v >= 0 ? mix('#3a4154', '#4cc38a', v / 100) : mix('#3a4154', '#e5484d', -v / 100);
          }
          break;
        }
        default: fill = politicalColor(s, r.ctrl);
      }
      if (this.fills.get(id) !== fill) {
        this.uses.get(id).setAttribute('fill', fill);
        this.fills.set(id, fill);
      }
    }
    this.#drawFront();
  }

  /* ---------- The front: occupied ground and the lines where armies meet ---------- */

  // Ground taken by armies is painted in the colour of whoever holds it now (clipped to the coastline), and a front
  // line runs wherever two countries at war meet. Both slide smoothly as ground changes hands (land-view.js), so
  // while the front is moving this runs every frame: its elements are kept and only their shapes updated, and the
  // clip to the coast gains and loses provinces one by one rather than being built afresh (building them afresh,
  // clip and all, made the browser lay out and repaint the whole layer, and the map stutter and flash).
  #drawFront(force = false, now = performance.now()) {
    const s = this.state;
    const geom = this.land.frame(s, now);
    const unit = this.#unit();
    const showFills = !['resources', 'economy', 'climate'].includes(this.mode);
    const colors = [...geom.fills.keys()].map((h) => this.#holderColor(h)).join(',');
    const key = `${geom.rev}|${this.mode}|${colors}|${unit}`;
    if (!force && key === this.frontKey) return;
    this.frontKey = key;
    if (!this.occClip) {
      this.occClip = svg('clipPath', { id: 'occ-clip' });
      this.gOccFills = svg('g', { 'clip-path': 'url(#occ-clip)' });
      // The front line, a piece per tile of the map (land-view.js), over a darker shadow
      this.gFrontShadow = svg('g');
      this.gFrontLine = svg('g');
      this.frontTiles = new Map();
      this.occFills = new Map();
      this.occClipPaths = new Map();
      this.gOcc.replaceChildren(this.occClip, this.gOccFills, this.gFrontShadow, this.gFrontLine);
    }
    // The coast is kept: occupied ground is clipped to the provinces it lies in
    const fills = showFills ? geom.fills : new Map();
    const clip = fills.size ? geom.regions : new Set();
    for (const [k, p] of this.occClipPaths) if (!clip.has(k)) { p.remove(); this.occClipPaths.delete(k); }
    for (const k of clip) {
      if (this.occClipPaths.has(k)) continue;
      const p = svg('path', { d: this.d[ORDER[k]] });
      this.occClipPaths.set(k, p);
      this.occClip.append(p);
    }
    for (const [h, p] of this.occFills) if (!fills.has(h)) { p.remove(); this.occFills.delete(h); }
    for (const [h, d] of fills) {
      let p = this.occFills.get(h);
      if (!p) {
        p = svg('path', { class: 'occ-fill', 'fill-rule': 'evenodd' }, svg('title', {}, `Held by ${s.countries[h]?.name ?? s.minors?.[h]?.name ?? h}`));
        this.occFills.set(h, p);
        this.gOccFills.append(p);
      }
      setAttr(p, 'd', d);
      setAttr(p, 'fill', this.#holderColor(h));
    }
    for (const [k, t] of this.frontTiles) if (!geom.fronts.has(k)) { t.line.remove(); t.shadow.remove(); this.frontTiles.delete(k); }
    for (const [k, d] of geom.fronts) {
      let t = this.frontTiles.get(k);
      if (!t) {
        t = { shadow: svg('path', { class: 'front-shadow' }), line: svg('path', { class: 'front-line' }) };
        this.frontTiles.set(k, t);
        this.gFrontShadow.append(t.shadow);
        this.gFrontLine.append(t.line);
      }
      setAttr(t.shadow, 'd', d);
      setAttr(t.shadow, 'stroke-width', 4.2 / unit);
      setAttr(t.line, 'd', d);
      setAttr(t.line, 'stroke-width', 1.8 / unit);
    }
  }

  #holderColor(h) {
    return this.mode === 'alliances' ? blocColor(this.state, relationIndex(this.state), h) : politicalColor(this.state, h);
  }

  /* ---------- Enemies: a red line around everything held by a country at war with us ---------- */

  #drawEnemies() {
    const s = this.state;
    const enemies = relationIndex(s).enemies;
    const ids = enemies.size ? ORDER.filter((id) => enemies.has(this.#region(id).ctrl)) : [];
    const key = ids.join(',');
    if (key === this.enemyKey) return;
    this.enemyKey = key;
    if (!ids.length) { this.gEnemy.replaceChildren(); return; }
    const mask = svg('mask', { id: 'enemy-mask', maskUnits: 'userSpaceOnUse', x: -W, y: -H, width: W * 3, height: H * 3 },
      svg('rect', { x: -W, y: -H, width: W * 3, height: H * 3, fill: 'white' }),
      ...ids.map((id) => svg('path', { d: this.d[id], fill: 'black' })));
    this.gEnemy.replaceChildren(mask, svg('g', { mask: 'url(#enemy-mask)' }, ...ids.map((id) => svg('path', { d: this.d[id], class: 'enemy-edge' }))));
  }

  /* ---------- Animation between weekly updates ---------- */

  #animate() {
    cancelAnimationFrame(this.animRaf);
    const step = () => {
      const now = performance.now();
      let busy = false;
      // Cargo ships sail at an even speed
      for (const n of this.tradeShips.values()) {
        const a = n.glide;
        if (!a || (a.x === a.tx && a.y === a.ty)) continue;
        const k = Math.min(1, (now - a.t0) / a.dur);
        a.x = k >= 1 ? a.tx : a.fx + (a.tx - a.fx) * k;
        a.y = k >= 1 ? a.ty : a.fy + (a.ty - a.fy) * k;
        n.setAttribute('transform', `translate(${a.x} ${a.y})`);
        if (k < 1) busy = true;
      }
      // Armies and fleets: at an even pace in real time (see #glide), easing into place after a zoom
      for (const n of [...this.armyNodes.values(), ...this.fleetNodes.values()]) {
        if (n.x === n.tx && n.y === n.ty && n.ang === n.ta) continue;
        const k = Math.min(1, (now - n.t0) / n.dur);
        const e = n.ease ? k * (2 - k) : k;
        n.x = k >= 1 ? n.tx : n.fx + (n.tx - n.fx) * e;
        n.y = k >= 1 ? n.ty : n.fy + (n.ty - n.fy) * e;
        if (n.ta != null) n.ang = k >= 1 ? n.ta : n.fa + (n.ta - n.fa) * e;
        placeArmy(n);
        if (k < 1) busy = true;
      }
      // The front and the occupied ground slide toward where they now stand
      if (this.state && this.land.busy(now)) {
        this.#drawFront(false, now);
        busy = true;
      }
      if (busy) this.animRaf = requestAnimationFrame(step);
    };
    this.animRaf = requestAnimationFrame(step);
  }

  #drawLabels() {
    const s = this.state;
    const k = this.view.k;
    const unit = this.#unit();
    // Labels follow who owns what and the zoom; unchanged, they are left alone
    const key = `${k}|${unit}|${s.regions.map((r) => r[0]).join(',')}|${Object.values(s.countries).map((c) => c.name).join(',')}`;
    if (key === this.labelsKey) return;
    this.labelsKey = key;
    const out = [];
    const groups = new Map();
    for (const id of ORDER) {
      const r = this.#region(id);
      if (!s.countries[r.owner]) continue;
      (groups.get(r.owner) ?? groups.set(r.owner, []).get(r.owner)).push(id);
    }
    for (const [cid, ids] of groups) {
      const anchorId = ids.includes(CAPITALS[cid]) ? CAPITALS[cid] : ids.reduce((m, id) => (GEO[id].area > GEO[m].area ? id : m), ids[0]);
      const a = GEO[anchorId];
      let sx = 0, sy = 0, sw = 0, area = 0;
      for (const id of ids) {
        const g = GEO[id];
        if (Math.hypot(g.x - a.x, g.y - a.y) > 160) continue;
        sx += g.x * g.area; sy += g.y * g.area; sw += g.area; area += g.area;
      }
      if (!sw) continue;
      const screen = Math.max(9, Math.min(17, Math.sqrt(area) * 0.16 * k));
      // Only label a country that is wide enough on screen to hold its name
      if (Math.sqrt(area) * unit * 1.5 < screen * shortName(s.countries[cid].name).length * 0.55) continue;
      out.push(svg('text', { class: 'country-label', x: sx / sw, y: sy / sw, 'font-size': screen / unit, 'stroke-width': 2.6 / unit }, shortName(s.countries[cid].name)));
    }
    // Smaller labels appear once places are big enough on screen to hold them
    if (unit >= 1.2) {
      for (const id of ORDER) {
        const r = this.#region(id);
        const g = GEO[id];
        const onScreen = g.area * unit * unit;
        if (s.minors[id] && r.owner === id && onScreen > 400) {
          out.push(svg('text', { class: 'region-label', x: g.x, y: g.y, 'font-size': 10 / unit, 'stroke-width': 1.8 / unit }, s.minors[id].name));
        } else if (unit >= 2.4 && s.countries[r.owner] && !s.countries[id] && onScreen > 2500) {
          out.push(svg('text', { class: 'region-label', x: g.x, y: g.y + 12 / unit, 'font-size': 9 / unit, 'stroke-width': 1.8 / unit }, provinceShort(id)));
        }
      }
    }
    this.gLabels.replaceChildren(...out);
  }

  #drawArmies() {
    const s = this.state;
    const unit = this.#unit();
    const arrows = [];
    const drawn = [unit];
    const friendly = (owner) => owner === s.me || s.alliances.some((al) => al.kind === 'military' && al.members.includes(owner) && al.members.includes(s.me));
    // Zoomed out, an army is a small pill with its size (a dot where pills would crowd one another; hover it for
    // its size); close in, a labelled counter
    const compact = unit < ARMY_DOTS;
    const w = 34 / unit;
    const hgt = 14 / unit;
    const px = 1 / unit;
    const sizeText = (a) => (a.exact || a.seen ? '' : '~') + armyLabel(a.troops);
    // Where each army stands (one at sea is where its transports have got to on their route), and how it is drawn:
    // 'full' (the counter), 'pill' or 'dot'
    const spot = new Map();
    const look = new Map();
    const boxes = new Boxes(48 * px);
    // Where every army stands: a battle's label is never put over one, except those fighting in it (the label
    // gives their numbers)
    const stands = new Boxes(48 * px);
    const fights = (s.fights ?? []).filter((b) => b.x != null);
    const fightLabels = new Map();
    const anchor = (a) => {
      const x = a.x ?? GEO[a.region]?.x;
      const y = a.y ?? GEO[a.region]?.y;
      return x == null ? null : [x, y];
    };
    // A battle's label: both sides' numbers and the odds, just below the battle or else just above it (where no
    // pincer or street-fighting tag is); none if both are taken, so battles close together show only the biggest
    const markerR = (compact ? 4 : 8) * px;
    const tagsShown = (b) => unit >= ARMY_DOTS * 1.4 && (b.pincer || b.street);
    const placeFight = (b) => {
      const text = fightText(b, friendly);
      const fighting = new Set(`${b.att ?? ''},${b.def ?? ''}`.split(','));
      const hw = (text.length * PILL_FONT * CHAR_W + 10) * px / 2;
      const hh = PILL_H * px / 2;
      const near = markerR + 3 * px + hh;
      const offsets = tagsShown(b) ? [near] : [near, -near];
      // Where it was last time is tried first, so a label doesn't hop about as the armies around it move
      const was = this.fightNodes.get(b.id)?.slot;
      if (was != null) offsets.sort((x, y) => (y === was) - (x === was));
      for (const dy of offsets) {
        const box = [b.x - hw, b.y + dy - hh, b.x + hw, b.y + dy + hh];
        if (!boxes.free(box, px) || !stands.free(box, 0, fighting)) continue;
        boxes.add(box);
        fightLabels.set(b.id, { b, text, dy, w: hw * 2 });
        return;
      }
    };
    const fightSize = (b) => (b.attackTroops ?? 0) + (b.defendTroops ?? 0);
    const fightOrder = (x, y) => (friendly(y.by) || friendly(y.holder)) - (friendly(x.by) || friendly(x.holder)) || fightSize(y) - fightSize(x);
    if (!compact) {
      const placed = [];
      for (const a of [...s.armies].sort((x, y) => (x.owner === s.me ? -1 : 0) - (y.owner === s.me ? -1 : 0))) {
        const at = anchor(a);
        if (!at) continue;
        const [x, y] = at;
        // Armies standing together are fanned out so none hides another
        const near = placed.filter((p) => Math.abs(p[0] - x) < w * 0.9 && Math.abs(p[1] - y) < hgt * 0.9).length;
        placed.push([x, y]);
        const cx = x + (near % 2) * (w + 2 * px) - (near ? (w + 2 * px) / 2 : 0);
        const cy = y + Math.floor(near / 2) * (hgt + 2 * px);
        spot.set(a.id, [cx, cy]);
        look.set(a.id, 'full');
        boxes.add([cx - w / 2, cy - hgt / 2, cx + w / 2, cy + hgt / 2]);
      }
      for (const b of [...fights].sort(fightOrder)) placeFight(b);
    } else {
      // Laid out in order of importance, biggest first within each: the selected army, the battles we or our allies
      // are in, our and our allies' armies, the other battles, and everyone else's armies. Each army gets its pill
      // where that is clear of everything already placed, and otherwise becomes a dot beside where it stands.
      const items = [];
      for (const a of s.armies) {
        const at = anchor(a);
        if (!at) continue;
        items.push({ a, at, tier: this.selectedArmy === a.id ? 0 : friendly(a.owner) ? 2 : 4, size: a.troops ?? 0 });
      }
      for (const b of fights) items.push({ b, tier: friendly(b.by) || friendly(b.holder) ? 1 : 3, size: fightSize(b) });
      items.sort((x, y) => x.tier - y.tier || y.size - x.size || ((x.a ?? x.b).id < (y.a ?? y.b).id ? -1 : 1));
      const dotR = DOT * px / 2;
      for (const { a, at } of items) if (a) stands.add([at[0] - dotR, at[1] - dotR, at[0] + dotR, at[1] + dotR], a.id);
      for (const it of items) {
        if (it.b) { placeFight(it.b); continue; }
        const { a, at: [x, y] } = it;
        if (it.tier === 0) {
          spot.set(a.id, [x, y]);
          look.set(a.id, 'full');
          boxes.add([x - w / 2, y - hgt / 2, x + w / 2, y + hgt / 2]);
          continue;
        }
        const hw = pillWidth(sizeText(a)) * px / 2;
        const hh = PILL_H * px / 2;
        const box = [x - hw, y - hh, x + hw, y + hh];
        // A pill that was showing keeps its place more easily, so two pills side by side don't flicker in turn
        if (boxes.free(box, this.armyNodes.get(a.id)?.look === 'pill' ? 0 : 2 * px)) {
          boxes.add(box);
          spot.set(a.id, [x, y]);
          look.set(a.id, 'pill');
          continue;
        }
        let at = null;
        for (const [ox, oy] of DOT_SPOTS) {
          const cx = x + ox * px;
          const cy = y + oy * px;
          const b = [cx - dotR, cy - dotR, cx + dotR, cy + dotR];
          if (!boxes.free(b, px)) continue;
          boxes.add(b);
          at = [cx, cy];
          break;
        }
        spot.set(a.id, at ?? [x, y]);
        look.set(a.id, 'dot');
      }
    }
    for (const a of s.armies) {
      const at = spot.get(a.id);
      if (!at) continue;
      if (a.exact && a.sea && GEO[a.sea.to]) {
        // The rest of its voyage: the sea lanes still ahead of it, to the landing
        const pts = seaAhead(at, a.sea.route ?? [], GEO[a.sea.to]);
        arrows.push(() => routeLine(pts, colorOf(a.owner), unit, true));
        drawn.push(['sea', pts]);
      } else if (a.exact && a.path?.length && !a.battle && !(a.thrust && !a.sea)) {
        // Ours and our allies', and an enemy's when our spies are deep inside its government: its route
        const pts = [{ x: a.x, y: a.y }, ...a.path.map(([x, y]) => ({ x, y }))];
        const dashed = a.op?.kind === 'move' || a.op?.kind === 'hold';
        arrows.push(() => routeLine(pts, colorOf(a.owner), unit, dashed));
        drawn.push(['route', pts, colorOf(a.owner), dashed]);
      }
    }
    // Routes and landings change only now and then: they are left alone while they look the same
    const arrowsKey = sig(drawn);
    if (arrowsKey !== this.arrowsKey) {
      this.arrowsKey = arrowsKey;
      this.gArrows.replaceChildren(...arrows.map((f) => f()));
    }
    const now = performance.now();
    const seen = new Set();
    for (const a of s.armies) {
      const at = spot.get(a.id);
      if (!at) continue;
      const [cx, cy] = at;
      seen.add(a.id);
      const mine = friendly(a.owner);
      let n = this.armyNodes.get(a.id);
      if (!n) {
        n = { g: svg('g', { 'data-army': a.id }), x: cx, y: cy, fx: cx, fy: cy, tx: cx, ty: cy, t0: now, dur: 1, ang: null, fa: null, ta: null };
        this.armyNodes.set(a.id, n);
        this.gArmies.append(n.g);
      }
      // On the attack at the line: a sweeping arrow across it, the way it is pushing (everyone sees an offensive).
      // It is part of the army's glide, so it moves and turns with it.
      let ta = a.thrust && !a.sea ? thrustAngle(a) : null;
      if (ta == null) {
        n.arrow?.remove();
        n.arrow = null;
        n.ang = n.fa = n.ta = null;
      } else {
        const ak = `${unit}|${a.zoc}`;
        if (!n.arrow || n.arrowKey !== ak) {
          const el = thrustArrow(a, unit);
          if (n.arrow) n.arrow.replaceWith(el); else this.gOffensives.append(el);
          n.arrow = el;
          n.arrowKey = ak;
        }
        if (n.ang == null) n.ang = n.fa = n.ta = ta;
        // The short way round
        ta = n.ang + ((((ta - n.ang) % 360) + 540) % 360) - 180;
      }
      // The ground the selected army holds around it, travelling with it
      if (this.selectedArmy === a.id && a.zoc && !a.sea) {
        const rk = `${unit}|${a.zoc}|${colorOf(a.owner)}`;
        if (!n.ring || n.ringKey !== rk) {
          const el = svg('circle', { class: 'zoc-ring', r: a.zoc, stroke: colorOf(a.owner), 'stroke-width': 1.2 / unit });
          if (n.ring) n.ring.replaceWith(el); else this.gOffensives.prepend(el);
          n.ring = el;
          n.ringKey = rk;
        }
      } else if (n.ring) { n.ring.remove(); n.ring = null; }
      if (Math.abs(n.x - cx) > W / 2) { n.x = n.fx = n.tx = cx; n.y = n.fy = n.ty = cy; }
      if (Math.abs(n.tx - cx) > 0.01 || Math.abs(n.ty - cy) > 0.01 || (ta != null && Math.abs(n.ta - ta) > 0.5)) {
        n.fx = n.x; n.fy = n.y; n.tx = cx; n.ty = cy; n.t0 = now;
        n.fa = n.ang; n.ta = ta;
        this.#glide(n);
      }
      n.g.setAttribute('class', `army${this.selectedArmy === a.id ? ' sel' : ''}${mine ? '' : ' foe'}${a.battle ? ' fighting' : ''}${a.pocket ? ' trapped' : ''}`);
      n.g.setAttribute('opacity', a.sea ? '0.85' : '1');
      placeArmy(n);
      // Rebuilt only when what it shows changes: rebuilding it every second made its tooltip flicker
      const text = sizeText(a);
      const tip = `${a.name} (${s.countries[a.owner]?.name ?? ''})${a.status ? `: ${a.status}` : ''}`;
      const shape = look.get(a.id);
      n.look = shape;
      const key = `${unit}|${shape}|${colorOf(a.owner)}|${text}|${tip}|${a.op?.kind}|${this.selectedArmy === a.id}`;
      if (n.key !== key) {
        n.key = key;
        const stance = a.op?.kind === 'advance' || a.op?.kind === 'attack' ? '▲' : a.op?.kind === 'hold' ? '■' : '►';
        if (shape === 'dot') n.g.replaceChildren(
          svg('circle', { r: DOT * px / 2, fill: colorOf(a.owner), class: 'army-dot', 'stroke-width': 1.2 * px }),
          svg('title', {}, `${tip} (${text})`));
        else if (shape === 'pill') {
          const pw = pillWidth(text) * px;
          n.g.replaceChildren(
            svg('rect', { class: 'army-pill', x: -pw / 2, y: -PILL_H * px / 2, width: pw, height: PILL_H * px, rx: PILL_H * px / 2, fill: colorOf(a.owner) }),
            svg('text', { class: 'army-pill-text', x: 0, y: 0.5 * px, 'font-size': PILL_FONT * px, 'stroke-width': 2 * px }, text),
            svg('title', {}, `${tip} (${text})`));
        } else n.g.replaceChildren(
          svg('rect', { x: -w / 2, y: -hgt / 2, width: w, height: hgt, rx: 3 / unit, fill: colorOf(a.owner) }),
          svg('text', { x: 0, y: 0, 'font-size': 9 / unit }, a.exact ? `${stance} ${text}` : text),
          svg('title', {}, tip));
      }
    }
    for (const [id, n] of this.armyNodes) {
      if (seen.has(id)) continue;
      n.g.remove();
      n.arrow?.remove();
      n.ring?.remove();
      this.armyNodes.delete(id);
    }
    // Pills under dots (a dot with no clear place beside a pill still shows on top of it), the selected army on
    // top of all; only nodes out of place are moved
    const rank = { pill: 0, dot: 1, full: 2 };
    syncChildren(this.gArmies, [...this.armyNodes.entries()]
      .sort(([x, nx], [y, ny]) => (x === this.selectedArmy) - (y === this.selectedArmy) || rank[nx.look] - rank[ny.look])
      .map(([, n]) => n.g));
    this.#drawFightLabels(fightLabels, unit);
  }

  // Each battle's label, "1.2M vs ~300K · 3.1:1" (the attacker first), placed by #drawArmies. Rebuilt only when
  // what it shows changes, and moved with the battle.
  #drawFightLabels(labels, unit) {
    const px = 1 / unit;
    for (const [id, { b, text, dy, w }] of labels) {
      let n = this.fightNodes.get(id);
      if (!n) {
        n = { g: svg('g', { class: 'fight-label' }) };
        this.fightNodes.set(id, n);
        this.gFightLabels.append(n.g);
      }
      n.slot = dy;
      setAttr(n.g, 'transform', `translate(${Math.round(b.x * 100) / 100} ${Math.round((b.y + dy) * 100) / 100})`);
      setAttr(n.g, 'class', `fight-label ${b.trend ?? ''}`);
      const key = `${unit}|${text}|${colorOf(b.by)}`;
      if (n.key === key) continue;
      n.key = key;
      const h = PILL_H * px;
      n.g.replaceChildren(
        svg('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: h / 2, stroke: colorOf(b.by) }),
        svg('text', { x: 0, y: 0, 'font-size': PILL_FONT * px }, text));
    }
    for (const [id, n] of this.fightNodes) {
      if (labels.has(id)) continue;
      n.g.remove();
      this.fightNodes.delete(id);
    }
  }

  // How long an army or fleet takes to reach where it now stands. In real time it moves on at an even pace over a
  // little more than one step, so the next step's position arrives while it is still going and it never stops
  // and starts again between steps; after a zoom it settles quickly into its new place.
  #glide(n) {
    n.ease = !this.moving;
    n.dur = this.moving ? (this.stepMs ?? this.tickMs) * 1.15 : 250;
  }

  /* ---------- Fleets and the seas ---------- */

  // Sea names on the water; clicking one (or a strait) while a fleet is selected sends it there
  #drawSeas() {
    const unit = this.#unit();
    const out = [];
    for (const [key, n] of Object.entries(NODES)) {
      if (n.kind !== 'sea') continue;
      out.push(svg('text', { class: 'sea-name', x: n.x, y: n.y - 8 / unit, 'font-size': 11 / unit, 'data-node': key }, n.name));
    }
    this.gSeas.replaceChildren(...out);
  }

  #drawFleets() {
    const s = this.state;
    const unit = this.#unit();
    const fleets = s.fleets ?? [];
    const friendly = (owner) => owner === s.me || s.alliances.some((al) => al.kind === 'military' && al.members.includes(owner) && al.members.includes(s.me));
    const w = 40 / unit;
    const hgt = 13 / unit;
    // Fleets at (nearly) the same spot are fanned out side by side so none hides another
    const placed = [];
    const spot = new Map();
    const order = [...fleets].sort((a, b) => (a.owner === s.me ? -1 : 0) - (b.owner === s.me ? -1 : 0) || (a.id < b.id ? -1 : 1));
    for (const f of order) {
      const near = placed.filter((p) => Math.abs(p.x - f.x) < w * 0.9 && Math.abs(p.y - f.y) < hgt * 0.9).length;
      const cx = f.x + (near % 2) * (w + 2 / unit) - (near ? (w + 2 / unit) / 2 : 0);
      const cy = f.y + Math.floor(near / 2) * (hgt + 2 / unit);
      spot.set(f.id, [cx, cy]);
      placed.push({ x: f.x, y: f.y });
    }
    const now = performance.now();
    const seen = new Set();
    for (const f of fleets) {
      const [cx, cy] = spot.get(f.id);
      seen.add(f.id);
      let n = this.fleetNodes.get(f.id);
      if (!n) {
        n = { g: svg('g', { 'data-fleet': f.id }), x: cx, y: cy, fx: cx, fy: cy, tx: cx, ty: cy, t0: now, dur: 1 };
        this.fleetNodes.set(f.id, n);
        this.gFleets.append(n.g);
      }
      // Never glide across the whole map where a fleet crosses the Pacific edge
      if (Math.abs(n.tx - cx) > W / 2) { n.x = n.fx = n.tx = cx; n.y = n.fy = n.ty = cy; }
      if (Math.abs(n.tx - cx) > 0.01 || Math.abs(n.ty - cy) > 0.01) {
        n.fx = n.x; n.fy = n.y; n.tx = cx; n.ty = cy; n.t0 = now;
        this.#glide(n);
      }
      const mine = friendly(f.owner);
      n.g.setAttribute('class', `fleet${this.selectedFleet === f.id ? ' sel' : ''}${mine ? '' : ' foe'}${f.battle ? ' fighting' : ''}`);
      n.g.setAttribute('transform', `translate(${n.x} ${n.y})`);
      const label = `⚓ ${f.ships}${f.destroyers ? ` +${f.destroyers}DD` : ''}${f.carriers ? ` +${f.carriers}✈` : ''}`;
      const tip = `${f.name} (${s.countries[f.owner]?.name ?? ''}): ${f.ships} warships${f.destroyers ? `, ${f.destroyers} destroyers` : ''}${f.carriers ? `, ${f.carriers} aircraft carriers` : ''}${f.status ? ` · ${f.status}` : ''}`;
      const key = `${unit}|${colorOf(f.owner)}|${label}|${tip}`;
      if (n.key !== key) {
        n.key = key;
        n.g.replaceChildren(
          svg('rect', { x: -w / 2, y: -hgt / 2, width: w, height: hgt, rx: hgt / 2, fill: colorOf(f.owner) }),
          svg('text', { x: 0, y: 0, 'font-size': 8.5 / unit }, label),
          svg('title', {}, tip));
      }
    }
    for (const [id, n] of this.fleetNodes) if (!seen.has(id)) { n.g.remove(); this.fleetNodes.delete(id); }
    // Our fleets' courses: a dotted line along the route, to a ring where it will stop
    const lines = [];
    for (const f of fleets) {
      if (f.owner !== s.me || !f.route?.length) continue;
      const pts = [[f.x, f.y], ...f.route];
      // Draw each leg on the copy of the map it falls on (routes across the Pacific edge run past 0 or 2,000)
      for (const shift of [0, -W, W]) {
        const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x + shift} ${y}`).join('');
        lines.push(svg('path', { d, class: 'fleet-route', stroke: colorOf(f.owner), 'stroke-width': 2 / unit, 'stroke-dasharray': `${4 / unit} ${3 / unit}` }));
      }
      const [ex, ey] = f.route[f.route.length - 1];
      lines.push(svg('circle', { cx: ((ex % W) + W) % W, cy: ey, r: 5 / unit, class: 'fleet-dest', stroke: colorOf(f.owner), 'stroke-width': 1.5 / unit }));
    }
    this.gFleetArrows.replaceChildren(...lines);
    this.#drawSeas();
  }

  selectFleet(id) {
    this.selectedFleet = id;
    if (this.state) this.#drawFleets();
  }

  // A battle where two armies meet: crossed swords, a ring in the attacker's colour showing the odds (full at 2:1
  // or better), and what is special about it
  #drawBattles() {
    const unit = this.#unit();
    const out = [];
    const s = this.state;
    // Zoomed out, the arrows across the front show the fighting; battle markers appear closer in
    const fights = unit >= ARMY_DOTS ? s.fights ?? [] : [];
    // Asked for every second in a war: left alone while every marker would look the same
    const key = sig([unit, fights, ORDER.map((id) => { const r = this.#region(id).rebels; return r ? `${Math.round(r)}` : 0; })]);
    if (key === this.battlesKey) return;
    this.battlesKey = key;
    for (const b of fights) {
      if (b.x == null) continue;
      const rad = 8 / unit;
      const share = Math.max(0.03, Math.min(1, (b.ratio ?? 1) / 2));
      const cy = b.y;
      const end = [b.x + rad * Math.sin(share * 2 * Math.PI), cy - rad * Math.cos(share * 2 * Math.PI)];
      const tags = [b.pincer ? 'Pincer' : null, b.street ? `Street fighting: ${b.street}` : null].filter(Boolean);
      const name = (x) => s.countries[x]?.name ?? s.minors?.[x]?.name ?? x;
      const tip = `${name(b.by)} attacking ${name(b.holder)}: ${b.trend === 'advancing' ? 'pushing them back' : b.trend === 'stalled' ? 'held up' : 'thrown back'} (odds ${b.ratio}:1, ${troopsTip(b.attackTroops)} against ${troopsTip(b.defendTroops)})${tags.length ? `. ${tags.join('; ')}` : ''}`;
      if (tags.length && unit >= ARMY_DOTS * 1.4) out.push(svg('text', { class: 'battle-tag', x: b.x, y: cy - 14 / unit, 'font-size': 8 / unit, 'stroke-width': 2.2 / unit, 'text-anchor': 'middle' }, tags.join(' · ')));
      out.push(svg('g', { class: `battle${b.pincer ? ' pincer' : ''} ${b.trend ?? ''}` },
        svg('circle', { cx: b.x, cy, r: rad, fill: 'rgb(12 14 22 / 0.85)', stroke: '#e5484d', 'stroke-width': 1 / unit }),
        svg('path', { d: `M${b.x} ${cy - rad}A${rad} ${rad} 0 ${share > 0.5 ? 1 : 0} 1 ${end[0]} ${end[1]}`, fill: 'none', stroke: colorOf(b.by), 'stroke-width': 2.2 / unit }),
        svg('text', { x: b.x, y: cy, 'font-size': 9 / unit, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff' }, '⚔'),
        svg('title', {}, tip)));
    }
    for (const id of ORDER) {
      const r = this.#region(id);
      if (!r.rebels) continue;
      const g = GEO[id];
      const rad = 7 / unit;
      out.push(svg('g', { class: 'revolt' },
        svg('circle', { cx: g.x + 14 / unit, cy: g.y - 14 / unit, r: rad, fill: 'rgb(40 16 8 / 0.9)', stroke: '#ff9a3c', 'stroke-width': 1 / unit }),
        svg('text', { x: g.x + 14 / unit, y: g.y - 14 / unit, 'font-size': 9 / unit, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, '🔥'),
        svg('title', {}, `Uprising in ${regionName(id)}: about ${Math.round(r.rebels)}K rebels`)));
    }
    this.gBattles.replaceChildren(...out);
  }

  #drawOverlays() {
    const s = this.state;
    const unit = this.#unit();
    const out = [];
    if (this.mode === 'resources') {
      for (const id of ORDER) {
        const amt = s.resources[id]?.[this.resource];
        if (!amt || !(amt[0] > 0 || amt[1] > 0)) continue;
        const g = GEO[id];
        const r = 7 / unit;
        out.push(svg('g', { class: 'res-icon' },
          svg('circle', { cx: g.x, cy: g.y, r, fill: amt[0] > 0 ? RES_COLORS[this.resource] : 'none', stroke: RES_COLORS[this.resource], 'stroke-width': amt[0] > 0 ? 0.5 / unit : 1.2 / unit }),
          amt[0] > 0 ? svg('text', { x: g.x, y: g.y, 'font-size': 6.5 / unit }, RES_LETTERS[this.resource]) : null,
          svg('title', {}, `${regionName(id)}: ${amt[0]} now${amt[1] > amt[0] ? `, ${amt[1]} possible` : ''}`)));
      }
    }
    // Provinces poisoned by fallout
    for (const id of ORDER) {
      const r = this.#region(id);
      if (!r.fallout) continue;
      const g = GEO[id];
      out.push(svg('g', { class: 'fallout', 'pointer-events': 'none' },
        svg('circle', { cx: g.x, cy: g.y, r: 9 / unit, fill: 'rgb(214 236 64 / 0.85)', stroke: '#1a1f10', 'stroke-width': 1 / unit }),
        svg('text', { x: g.x, y: g.y + 0.5 / unit, 'font-size': 11 / unit, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#1a1f10' }, '☢')));
    }
    for (const [key, cp] of Object.entries(CHOKEPOINTS)) {
      const g = NODES[key] ?? GEO[cp.regions[0]];
      if (!g) continue;
      const st = s.chokepoints[key];
      const closed = Boolean(st?.closedBy) || Object.values(st?.patrols ?? {}).some((p) => p.mode === 'all');
      const r = 5 / unit;
      out.push(svg('g', { class: 'chokepoint', 'data-node': key },
        svg('rect', { 'data-node': key, x: g.x - r, y: g.y - r, width: r * 2, height: r * 2, rx: 1.5 / unit, fill: closed ? '#e5484d' : 'rgb(12 14 22 / 0.8)', stroke: closed ? '#fff' : '#5ec3e6', 'stroke-width': 0.8 / unit, transform: `rotate(45 ${g.x} ${g.y})` }),
        svg('title', {}, `${cp.name}${closed ? ' (CLOSED)' : ''}`)));
    }
    this.gRes.replaceChildren(...out);
  }

  /* ---------- Selection and targeting ---------- */

  select(id) {
    this.selected = id;
    this.gSel.replaceChildren(...(id ? [svg('path', { d: this.d[id], class: 'outline', fill: 'rgb(255 255 255 / 0.08)', stroke: '#fff', 'stroke-width': 2 })] : []));
  }

  selectArmy(id) {
    this.selectedArmy = id;
    if (this.state) this.#drawArmies();
  }

  startTargeting(opts) {
    this.targeting = opts;
    this.el.classList.add('targeting');
  }

  stopTargeting() {
    this.targeting = null;
    this.el.classList.remove('targeting');
    this.gPreview.replaceChildren();
    clearTimeout(this.pointTimer);
  }

  // The way an army would go to the point under the pointer (targeting.pointPath gives it), drawn at most a few
  // times a second
  #previewPoint(mx, my) {
    const t = this.targeting;
    if (!t?.pointPath) return;
    clearTimeout(this.pointTimer);
    this.pointTimer = setTimeout(() => {
      if (this.targeting !== t) return;
      const res = t.pointPath(((mx % W) + W) % W, my);
      const unit = this.#unit();
      if (!res) { this.gPreview.replaceChildren(); this.onTargetHint?.(null); return; }
      this.onTargetHint?.(res.why ?? null);
      const nodes = [];
      if (res.path?.length) {
        const pts = [res.from, ...res.path].map(([x, y]) => ({ x, y }));
        nodes.push(routeLine(pts, res.attack ? '#ff8a80' : '#ffffff', unit, !res.attack));
      }
      nodes.push(svg('circle', { cx: res.to?.[0] ?? mx, cy: res.to?.[1] ?? my, r: 5 / unit, class: `target-dot${res.why ? ' bad' : res.attack ? ' attack' : ''}`, 'stroke-width': 1.5 / unit }));
      if (res.label && unit >= 1) nodes.push(svg('text', { class: 'target-label', x: (res.to?.[0] ?? mx) + 8 / unit, y: res.to?.[1] ?? my, 'font-size': 9 / unit, 'stroke-width': 2.4 / unit }, res.label));
      this.gPreview.replaceChildren(...nodes);
    }, 60);
  }

  #preview(id) {
    const t = this.targeting;
    if (!t || !id) { this.gPreview.replaceChildren(); this.onTargetHint?.(null); return; }
    const ok = !t.filter || t.filter(id);
    this.onTargetHint?.(ok ? null : t.reason?.(id) ?? null);
    const unit = this.#unit();
    const nodes = [svg('path', { d: this.d[id], class: 'outline', fill: ok ? 'rgb(255 255 255 / 0.18)' : 'rgb(229 72 77 / 0.25)', stroke: ok ? '#fff' : '#e5484d', 'stroke-width': 1.5 })];
    if (ok && t.from) {
      let pts = null;
      const custom = t.path?.(id);
      if (custom) pts = [GEO[t.from], ...custom.map((x) => GEO[x])];
      else if (t.path) pts = null;
      else {
        const path = route(fauxState(this.state), this.state.me, t.from, id, { offensive: t.kind === 'attack' });
        if (path) pts = [GEO[t.from], ...path.map((x) => GEO[x])];
      }
      if (pts && pts.length > 1) nodes.push(arrowPath(pts, '#ffffff', unit, t.kind !== 'attack'));
    }
    this.gPreview.replaceChildren(...nodes);
  }

  /* ---------- Pan and zoom ---------- */

  // The map's size on screen, remembered until it is resized: measuring it right after the map has been redrawn
  // forces the browser to lay the whole page out again, which made every animation frame stutter
  #size() {
    if (!this.size) {
      const r = this.el.getBoundingClientRect();
      this.size = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    return this.size;
  }

  #unit() {
    // screen pixels per map unit at the current zoom
    const rect = this.#size();
    const vbW = W / this.view.k;
    const vbH = vbW * (rect.height / Math.max(1, rect.width));
    return Math.min(rect.width / vbW, rect.height / vbH) || 1;
  }

  // drag: the map is only being slid along, at the same zoom
  #apply(drag = false) {
    const rect = this.#size();
    if (!rect.width) { this.size = null; return; }
    const vbW = W / this.view.k;
    const vbH = vbW * (rect.height / rect.width);
    const v = this.view;
    v.cx = Math.max(0, Math.min(W, v.cx));
    v.cy = Math.max(-vbH / 4, Math.min(H + vbH / 4, v.cy));
    if (drag) this.#slide(); else this.#bake(0);
    this.el.classList.toggle('zoomed', this.#unit() >= 2.4);
    if (this.state) {
      cancelAnimationFrame(this.raf);
      this.#syncView();
      this.raf = requestAnimationFrame(() => {
        this.moving = false;
        // Dragging the map only changes which cities are in view; everything else is sized for the zoom, so it
        // is redrawn only when the zoom changes
        const unit = this.#unit();
        this.#trimLanes();
        if (unit === this.drawnUnit) { this.#drawCities(); return; }
        this.drawnUnit = unit;
        this.#drawLabels(); this.#drawArmies(); this.#drawFleets(); this.#drawPipelines(); this.#drawTrade(); this.#drawRoutes(); this.#drawPockets(); this.#drawBattles(); this.#drawOverlays(); this.#drawIntel(); this.#drawCities();
        this.#drawFront(true);
      });
    }
  }

  // Draws the map where the view is now, with a margin of extra map on every side (a share of the screen, in whole
  // pixels) for a drag to slide into
  #bake(margin) {
    clearTimeout(this.settle);
    const { width, height } = this.#size();
    const { cx, cy, k } = this.view;
    const mx = Math.round(Math.min(MARGIN_MAX, width * margin));
    const my = Math.round(Math.min(MARGIN_MAX, height * margin));
    const per = W / k / width; // map units per screen pixel
    const w = width + 2 * mx;
    const h = height + 2 * my;
    for (const s of this.sheets) {
      s.setAttribute('viewBox', `${cx - (w * per) / 2} ${cy - (h * per) / 2} ${w * per} ${h * per}`);
      Object.assign(s.style, { left: `${-mx}px`, top: `${-my}px`, width: `${w}px`, height: `${h}px` });
    }
    this.stage.style.transform = '';
    this.baked = { cx, cy, k, mx, my, width, height };
  }

  // A drag: the painted map is moved over, which costs the browser next to nothing, and painted afresh only when it
  // runs out of margin. It moves by whole screen pixels, so it stays exactly as sharp.
  #slide() {
    const b = this.baked;
    const { width, height } = this.#size();
    const { cx, cy, k } = this.view;
    if (!b || b.k !== k || b.width !== width || b.height !== height) { this.#bake(DRAG_MARGIN); return; }
    const per = W / k / width;
    const dx = (b.cx - cx) / per;
    const dy = (b.cy - cy) / per;
    if (Math.abs(dx) > b.mx || Math.abs(dy) > b.my) { this.#bake(DRAG_MARGIN); return; }
    const dpr = window.devicePixelRatio || 1;
    const x = Math.round(dx * dpr) / dpr;
    const y = Math.round(dy * dpr) / dpr;
    this.stage.style.transform = `translate(${x}px, ${y}px)`;
    // Stopped between two pixels (at the edge of the world, say): drawn exactly there once the drag pauses
    clearTimeout(this.settle);
    if (Math.abs(x - dx) > 0.01 || Math.abs(y - dy) > 0.01) this.settle = setTimeout(() => this.#bake(DRAG_MARGIN), 150);
  }

  #toMap(clientX, clientY) {
    const rect = this.#size();
    const vbW = W / this.view.k;
    const vbH = vbW * (rect.height / rect.width);
    return [this.view.cx - vbW / 2 + ((clientX - rect.left) / rect.width) * vbW, this.view.cy - vbH / 2 + ((clientY - rect.top) / rect.height) * vbH];
  }

  zoomBy(factor, clientX, clientY) {
    // A button's zoom measures the map afresh; the wheel and a pinch, many times a second, measure when they begin
    if (clientX == null) this.size = null;
    const rect = this.#size();
    clientX ??= rect.left + rect.width / 2;
    clientY ??= rect.top + rect.height / 2;
    const [mx, my] = this.#toMap(clientX, clientY);
    const k = Math.max(1, Math.min(40, this.view.k * factor));
    const vbW = W / k;
    const vbH = vbW * (rect.height / rect.width);
    this.view.k = k;
    this.view.cx = mx - ((clientX - rect.left) / rect.width - 0.5) * vbW;
    this.view.cy = my - ((clientY - rect.top) / rect.height - 0.5) * vbH;
    this.#apply();
  }

  // Centre on a sea, a strait, or a point
  focusPoint(node) {
    const n = typeof node === 'string' ? NODES[node] : node;
    if (!n) return;
    this.size = null;
    this.view.k = Math.max(this.view.k, 2.5);
    this.view.cx = n.x;
    this.view.cy = n.y;
    this.#apply();
  }

  focus(ids) {
    const pts = ids.map((id) => GEO[id]).filter(Boolean);
    if (!pts.length) return;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const spanX = Math.max(60, Math.max(...xs) - Math.min(...xs)) * 1.8;
    const spanY = Math.max(40, Math.max(...ys) - Math.min(...ys)) * 1.8;
    this.size = null;
    const rect = this.#size();
    const aspect = rect.height / Math.max(1, rect.width);
    this.view.k = Math.max(1, Math.min(16, Math.min(W / spanX, W * aspect / spanY)));
    this.view.cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.view.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    this.#apply();
  }

  #wire() {
    const el = this.el;
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    let hover = null;
    let rightTarget = null;

    let wheeled = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.timeStamp - wheeled > 250) this.size = null;
      wheeled = e.timeStamp;
      this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    }, { passive: false });

    el.addEventListener('pointerdown', (e) => {
      if (e.button === 2) { rightTarget = hitOf(e.target).id ?? null; return; }
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      this.size = null;
      // What was clicked is read now: armies, fleets, ships and cities are redrawn every second, and a click
      // that spanned a redraw used to land on a marker no longer on the map (and deselect everything)
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, cx: this.view.cx, cy: this.view.cy, moved: false, hit: hitOf(e.target) };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: this.view.k };
        drag = null;
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        this.zoomBy((pinch.k * d) / pinch.d / this.view.k, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > 5) { drag.moved = true; el.classList.add('dragging'); }
        if (drag.moved) {
          const rect = this.#size();
          const scale = (W / this.view.k) / rect.width;
          this.view.cx = drag.cx - dx * scale;
          this.view.cy = drag.cy - dy * scale;
          this.#apply(true);
          return;
        }
      }
      const id = e.target?.dataset?.id ?? null;
      if (this.targeting?.pointPath) { const [mx, my] = this.#toMap(e.clientX, e.clientY); this.#previewPoint(mx, my); }
      if (id !== hover) {
        if (hover) this.uses.get(hover)?.classList.remove('hover');
        hover = id;
        if (id) this.uses.get(id)?.classList.add('hover');
        this.onHover?.(id);
        if (this.targeting && !this.targeting.pointPath) this.#preview(id);
      }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!drag || pointers.size) return;
      const d = drag;
      drag = null;
      el.classList.remove('dragging');
      if (d.moved) return;
      const { army, fleet, node, cargo, city, id } = d.hit;
      if (this.targeting) {
        if (army && this.targeting.onArmy?.(army)) return;
        if (fleet && this.targeting.onFleet?.(fleet)) return;
        if (node && this.targeting.onNode?.(node)) return;
        // Armies go to the exact point clicked
        if (this.targeting.onPoint && (id || d.hit.city)) { const [mx, my] = this.#toMap(d.x, d.y); this.targeting.onPoint(((mx % W) + W) % W, my, id ?? d.hit.city?.id); return; }
        if (!id && !army && !fleet && !node && this.targeting.onWater) { const [mx, my] = this.#toMap(d.x, d.y); this.targeting.onWater(((mx % W) + W) % W, my); return; }
        if (id && (!this.targeting.filter || this.targeting.filter(id))) this.targeting.onPick(id);
        else if (id) this.targeting.onReject?.(id);
        return;
      }
      if (fleet) return this.onFleet?.(fleet);
      if (army) return this.onArmy?.(army);
      if (cargo && this.onCargo) return this.onCargo(cargo);
      if (city && this.onCity) return this.onCity(city.id, city.name);
      if (node) return;
      this.onRegion?.(id ?? null);
    };
    el.addEventListener('pointerup', end);
    // Right-click: a quick order for the selected army
    el.addEventListener('contextmenu', (e) => {
      const id = rightTarget ?? e.target?.dataset?.id;
      rightTarget = null;
      if (!id || this.targeting) return;
      e.preventDefault();
      this.onContext?.(id);
    });
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { if (hover) this.uses.get(hover)?.classList.remove('hover'); hover = null; this.onHover?.(null); });
  }
}

// What a click landed on, read at once: the marker may be redrawn before the button comes back up
function hitOf(target) {
  const cityEl = target?.closest?.('[data-city]');
  return {
    army: target?.closest?.('[data-army]')?.dataset.army ?? null,
    fleet: target?.closest?.('[data-fleet]')?.dataset.fleet ?? null,
    node: target?.closest?.('[data-node]')?.dataset.node ?? null,
    cargo: target?.closest?.('[data-cargo]')?.dataset.cargo ?? null,
    city: cityEl ? { id: cityEl.dataset.id, name: cityEl.dataset.city } : null,
    id: target?.dataset?.id ?? null,
  };
}

/* ---------- Colours ---------- */

function politicalColor(s, owner) {
  if (s.countries[owner]) return s.countries[owner].exile ? NEUTRAL : colorOf(owner);
  const m = s.minors[owner];
  if (m?.puppetOf) return mix(NEUTRAL_LIGHT, colorOf(m.puppetOf), 0.45);
  return NEUTRAL;
}

function relationIndex(s) {
  const allies = new Set();
  const partners = new Set();
  for (const al of s.alliances) {
    if (!al.members.includes(s.me)) continue;
    for (const m of al.members) (al.kind === 'military' ? allies : partners).add(m);
  }
  const enemies = new Set();
  for (const w of s.wars) {
    if (w.a === s.me) enemies.add(w.b);
    if (w.b === s.me) enemies.add(w.a);
  }
  return { allies, partners, enemies };
}

function blocColor(s, rel, owner) {
  if (owner === s.me) return '#8f95ff';
  if (rel.enemies.has(owner)) return '#e5484d';
  if (rel.allies.has(owner)) return '#4f8fe0';
  if (rel.partners.has(owner)) return '#3f9e7a';
  const m = s.minors[owner];
  if (m?.puppetOf === s.me) return '#6a70c8';
  if (s.countries[owner]) {
    const v = s.rel[owner] ?? 0;
    return v >= 0 ? mix('#3a4154', '#3f9e7a', v / 140) : mix('#3a4154', '#b0444a', -v / 120);
  }
  return NEUTRAL;
}

export function mix(a, b, t) {
  t = Math.max(0, Math.min(1, t));
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

/* ---------- Helpers ---------- */

const markers = new Set();
let markerDefs = null;
function arrowMarker(id, color = '#ffffff') {
  return svg('marker', { id, viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' },
    svg('path', { d: 'M0 0L10 5L0 10z', fill: color }));
}
function markerFor(color) {
  const id = `head-${color.replace('#', '')}`;
  if (!markers.has(id) && markerDefs) {
    markerDefs.append(arrowMarker(id, color));
    markers.add(id);
  }
  return id;
}

function arrowPath(points, color, unit, dashed) {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1];
    const q = points[i];
    const mx = (p.x + q.x) / 2 - (q.y - p.y) * 0.12;
    const my = (p.y + q.y) / 2 + (q.x - p.x) * 0.12;
    d += `Q${mx} ${my} ${q.x} ${q.y}`;
  }
  return svg('path', {
    class: 'arrow', d, stroke: color, 'stroke-width': 3.2 / unit, 'stroke-dasharray': dashed ? `${5 / unit} ${4 / unit}` : null,
    'marker-end': `url(#${markerFor(color)})`, 'stroke-opacity': 0.9,
  });
}

// An army on the attack: a sweeping dark arrow from just behind it across the line, the way it is pushing. Drawn
// round the army and pointing along +x: the animation moves and turns it with the army, so it glides with it.
function thrustArrow(a, unit) {
  const len = Math.max((a.zoc ?? 8) * 1.4, 34 / unit);
  const d = `M${(-len * 0.3).toFixed(2)} 0Q${(len * 0.35).toFixed(2)} ${(len * 0.16).toFixed(2)} ${len.toFixed(2)} 0`;
  return svg('g', { class: 'offensive', 'pointer-events': 'none' },
    svg('path', { d, class: 'offensive-halo', 'stroke-width': 6.5 / unit }),
    svg('path', { d, class: 'offensive-arrow', 'stroke-width': 3.6 / unit, 'marker-end': `url(#${markerFor(OFFENSIVE)})` }));
}
const OFFENSIVE = '#14161d';
// The direction an attack is pushing, in degrees
const thrustAngle = (a) => Math.atan2(a.thrust[1], a.thrust[0]) * 180 / Math.PI;

// Puts an army, and its offensive arrow and selection ring, where its glide has got to
function placeArmy(n) {
  const t = `translate(${n.x} ${n.y})`;
  n.g.setAttribute('transform', t);
  if (n.arrow) n.arrow.setAttribute('transform', `${t} rotate(${n.ang})`);
  if (n.ring) n.ring.setAttribute('transform', t);
}

// Sets an attribute only if it has changed: the browser redraws an element whenever one is set, even to the same
// value
function setAttr(el, name, value) {
  const v = String(value);
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
}

// The point a distance along a line of points, on the piece ending at point i, as path data
function pointAt(pts, cum, i, dist, shift) {
  const len = cum[i] - cum[i - 1];
  const t = len > 0 ? (dist - cum[i - 1]) / len : 0;
  return `${pts[i - 1][0] + shift + (pts[i][0] - pts[i - 1][0]) * t} ${pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t}`;
}

// The part of a straight line inside a box, as [from, to] along it (0 to 1), or null if none of it is
function within(x0, y0, x1, y1, box) {
  let from = 0;
  let to = 1;
  for (const [p, q] of [[x0 - x1, x0 - box[0]], [x1 - x0, box[2] - x0], [y0 - y1, y0 - box[1]], [y1 - y0, box[3] - y0]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    if (p < 0) from = Math.max(from, q / p); else to = Math.min(to, q / p);
  }
  return from <= to ? [from, to] : null;
}

// Puts exactly these nodes, in this order, into parent, moving only what is out of place. Taking every node out
// and putting it back (replaceChildren) makes the browser lay each one out, and shape its text, all over again.
function syncChildren(parent, nodes) {
  const want = new Set(nodes);
  for (let c = parent.firstChild; c;) {
    const next = c.nextSibling;
    if (!want.has(c)) c.remove();
    c = next;
  }
  let at = parent.firstChild;
  for (const n of nodes) {
    if (n === at) at = at.nextSibling;
    else parent.insertBefore(n, at);
  }
}

// What a list of drawn things looks like, to tell whether it needs drawing again
const sig = (v) => JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : x));

// An army's route over the land: a dotted (march) or solid (attack) line through its waypoints, with an arrowhead
// The part of a voyage still ahead of an army at sea: from where it is, along the sea-lane waypoints it hasn't passed
// yet, to the coast it is bound for
function seaAhead(at, route, landing) {
  const [x, y] = at;
  const near = (px) => px + Math.round((x - px) / W) * W;
  // The leg it is on: the segment of the route passing closest to it
  let best = 0;
  let bestD = Infinity;
  let prev = null;
  route.forEach(([rx, ry], k) => {
    const bx = near(rx);
    const [ax, ay] = prev ?? [bx, ry];
    const dx = bx - ax;
    const dy = ry - ay;
    const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
    if (d < bestD) { bestD = d; best = k; }
    prev = [bx, ry];
  });
  return [{ x, y }, ...route.slice(best).map(([px, py]) => ({ x: px, y: py })), landing];
}

function routeLine(points, color, unit, dashed) {
  const x0 = points[0].x;
  let d = '';
  let px = x0;
  points.forEach((p, i) => {
    let x = p.x;
    while (x - px > W / 2) x -= W;
    while (px - x > W / 2) x += W;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${p.y.toFixed(1)}`;
    px = x;
  });
  return svg('path', {
    class: 'arrow route', d, stroke: color, 'stroke-width': 2.6 / unit, 'stroke-dasharray': dashed ? `${4 / unit} ${3 / unit}` : null,
    'stroke-linejoin': 'round', 'marker-end': `url(#${markerFor(color)})`, opacity: 0.9,
  });
}

// Enough of the game state to run the engine's own checks and path-finding in the browser: who controls each
// province, the ground armies hold (rebuilt only when it changes), the wars and alliances, and the armies
let fauxOcc = { rev: null, occ: {} };
export function fauxState(s) {
  const regions = {};
  for (const id of ORDER) {
    const row = s.regions[INDEX[id]];
    regions[id] = { id, ctrl: row[1], owner: row[0], infra: row[3], fort: row[4], gdp: row[9], pop: row[10] };
  }
  if (fauxOcc.rev !== s.occRev) {
    const occ = {};
    for (const [i, n, h] of s.occ ?? []) for (let k = 0; k < n; k++) occ[i + k] = h;
    fauxOcc = { rev: s.occRev, occ };
  }
  return {
    regions,
    occ: fauxOcc.occ,
    week: s.week,
    wars: s.wars,
    alliances: Object.fromEntries(s.alliances.map((a) => [a.id, a])),
    treaties: s.treaties,
    minors: Object.fromEntries(Object.entries(s.minors).map(([id, m]) => [id, { puppetOf: m.puppetOf }])),
    countries: s.countries,
    fleets: Object.fromEntries((s.fleets ?? []).map((f) => [f.id, f])),
    armies: Object.fromEntries((s.armies ?? []).map((a) => [a.id, a])),
    battles: {},
  };
}

// A battle side's rounded size for a tooltip: "about 300K", or "under 5K" for a side that rounds to nothing
const troopsTip = (k) => (k >= 5 ? `about ${k}K` : 'under 5K');

function armyLabel(k) {
  if (k >= 1000) return `${(k / 1000).toFixed(1)}M`;
  return `${Math.round(k)}K`;
}

// Screen width of an army's zoomed-out pill
const pillWidth = (text) => text.length * PILL_FONT * CHAR_W + 8;

// Where a dot goes, in screen pixels from where its army stands, when its own place is taken: as close as there is
// room, nearest first
const DOT_SPOTS = [[0, 0], ...[10, 16, 22, 28].flatMap((r) => [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]])];

// A battle in a few characters: both sides' numbers, the attacker first, and the odds. The figures are rounded for
// everyone (to 5K), so a side that isn't ours or an ally's gets a "~", as its armies do, and a side that rounds to
// nothing reads "<5K" rather than "~0K".
function fightText(b, friendly) {
  const side = (who, k) => (!(k >= 5) ? '<5K' : `${friendly(who) ? '' : '~'}${armyLabel(k)}`);
  const r = b.ratio;
  const n = (x) => (x > 99 ? '>99' : x >= 10 ? Math.round(x) : x.toFixed(1));
  const odds = !(r > 0) ? '' : r >= 1 ? ` · ${n(r)}:1` : ` · 1:${n(1 / r)}`;
  return `${side(b.by, b.attackTroops)} vs ${side(b.holder, b.defendTroops)}${odds}`;
}

// Boxes already taken on the map (in map units), kept in a coarse grid so checking a new one looks only at its
// neighbours
class Boxes {
  constructor(cell) {
    this.cell = cell;
    this.cells = new Map();
  }

  #each(b, f) {
    const c = this.cell;
    for (let i = Math.floor(b[0] / c); i <= Math.floor(b[2] / c); i++) {
      for (let j = Math.floor(b[1] / c); j <= Math.floor(b[3] / c); j++) if (f(i * 65536 + j) === false) return false;
    }
    return true;
  }

  // Whether a box, grown by pad on every side, touches none already taken (but those of the owners in skip)
  free(b, pad = 0, skip = null) {
    const g = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
    return this.#each(g, (k) => !(this.cells.get(k) ?? []).some((o) => o[0] < g[2] && g[0] < o[2] && o[1] < g[3] && g[1] < o[3] && !skip?.has(o[4])));
  }

  // Takes a box [x0, y0, x1, y1], for an owner if given
  add(b, owner) {
    if (owner != null) b[4] = owner;
    this.#each(b, (k) => { (this.cells.get(k) ?? this.cells.set(k, []).get(k)).push(b); });
  }
}

const SHORT = { 'United States': 'USA', 'United Kingdom': 'UK', 'United Arab Emirates': 'UAE', 'South Korea': 'S. Korea', 'South Africa': 'S. Africa', 'Saudi Arabia': 'Saudi Arabia' };
function shortName(n) { return SHORT[n] ?? n; }
function provinceShort(id) {
  const name = regionName(id);
  return name.replace(/\s*\(.*\)$/, '');
}

export { CAPITALS, INDEX };
