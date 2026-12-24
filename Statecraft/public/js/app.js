// Statecraft's interface: menus, the lobby, the situation room and the final verdict.

import { openDecision } from './ui/decisions.js';
import { $, h, flag, money, pct, nationName, regionName, colorOf, RES_COLORS, RES_LETTERS } from './ui/dom.js';
import { RemoteLink, LocalLink, hasSavedRoom, savedRoomCode, loadSolo, clearSolo, serverBase } from './net.js';
import { WorldMap, INDEX, CAPITALS } from './ui/map.js';
import { renderHud, liveDate } from './ui/hud.js';
import { Chat } from './ui/chat.js';
import { toast, confirmBox, closeModal } from './ui/dialogs.js';
import { showRegion, showArmy, showFleet, showCity, closeInspector, airStrike, missile } from './ui/inspector.js';
import { openHelp } from './ui/help.js';
import { orderDialog, waterOff } from './ui/panels/navy.js';
import { overview } from './ui/panels/overview.js';
import { storyView } from './ui/story.js';
import { economy } from './ui/panels/economy.js';
import { military } from './ui/panels/military.js';
import { diplomacy } from './ui/panels/diplomacy.js';
import { research } from './ui/panels/research.js';
import { world } from './ui/panels/world.js';
import { government } from './ui/panels/government.js';
import { market } from './ui/panels/market.js';
import { spies } from './ui/panels/spies.js';
import { news } from './ui/panels/news.js';
import { SPEEDS, SOLO_POOLS } from './engine/room.js';
import { COUNTRIES, COUNTRY_IDS } from './engine/data/countries.js';
import { rangeProblem } from './engine/science.js';
import { RESOURCES, RESOURCE_INFO } from './engine/data/regions.js';
import { GEO } from './engine/data/geo.js';
import { route } from './engine/military.js';
import { fauxState } from './ui/map.js';
import { sendArmy, sendArmyTo, pointPreview } from './ui/attack.js';
import { PORTS } from './engine/navy.js';
import { planRoute } from './ui/cargo-plan.js';
import { renderWarBar, cutSupplyDialog } from './ui/war-bar.js';
import { openDesigner } from './ui/design.js';

const NAME_KEY = 'statecraft.name';
const TABS = [
  ['overview', 'Cabinet', '<path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-6 10 6"/>', overview],
  ['government', 'Govern', '<path d="M12 3v3M5 21V11h14v10M3 21h18M8 11V8h8v3"/><path d="M10 21v-5h4v5"/>', government],
  ['economy', 'Economy', '<path d="M3 20h18M6 16V9M11 16V5M16 16v-5M21 16V8"/>', economy],
  ['market', 'Market', '<path d="M3 9l2-5h14l2 5M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8"/>', market],
  ['military', 'Military', '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>', military],
  ['diplomacy', 'Diplomacy', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-3 3-4 6-4 9s1 6 4 9M12 3c3 3 4 6 4 9s-1 6-4 9"/>', diplomacy],
  ['spies', 'Spies', '<circle cx="8" cy="15" r="3"/><circle cx="16" cy="15" r="3"/><path d="M11 15h2M3 10h18M6 10l2-6h8l2 6"/>', spies],
  ['research', 'Research', '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/><path d="M7.5 15h9"/>', research],
  ['news', 'News', '<path d="M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 13h7M7 16h4"/>', news],
  ['world', 'World', '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>', world],
];
const MODES = [['political', 'Political'], ['alliances', 'Blocs'], ['resources', 'Resources'], ['economy', 'Economy'], ['relations', 'Relations'], ['loyalty', 'Loyalty'], ['climate', 'Climate']];

const app = {
  net: null,
  screen: 'menu',
  state: null,
  lobby: null,
  myName: '',
  solo: false,
  tab: 'overview',
  subs: {},
  ui: {},
  drafts: {},
  req: 0,
  pending: new Map(),
  selection: null,
  panelBusy: false,
  panelDirty: false,
  finalShown: false,
  focused: false,
  newsLog: new Map(),
  lastTick: 0,
  tickMs: SPEEDS.normal,
};

/* ---------- The context handed to every panel ---------- */

const ctx = {
  get state() { return app.state; },
  get lobby() { return app.lobby; },
  get net() { return app.net; },
  get myName() { return app.myName; },
  get screen() { return app.screen; },
  get ui() { return app.ui; },
  regionIndex: INDEX,
  chat: null,
  send(cmd) {
    return new Promise((resolve) => {
      const req = ++app.req;
      app.pending.set(req, resolve);
      app.net.send({ type: 'cmd', req, cmd });
      setTimeout(() => { if (app.pending.delete(req)) resolve('No answer from the server.'); }, 15000);
    });
  },
  sub: (tab, fallback) => app.subs[tab] ?? fallback,
  setSub(tab, sub) { app.subs[tab] = sub; renderPanel(true); },
  draft(key, init) { return (app.drafts[key] ??= init()); },
  clearDraft(key) { delete app.drafts[key]; },
  rerender: () => renderPanel(true),
  go(tab, sub) { app.tab = tab; if (sub) app.subs[tab] = sub; if (tab !== 'diplomacy') app.ui.dossier = null; openPanel(); renderRail(); renderPanel(true); },
  openCountry(id) { app.ui.dossier = id; ctx.go('diplomacy'); },
  openDecision(id) { openDecision(ctx, id); },
  openRegion(id, focus) { selectRegion(id); if (focus) map.focus([id]); },
  closeUp(id) { if (app.ui.view === 'strategic') { app.ui.view = 'auto'; map.setView('auto'); } map.closeUp(id); renderMapTools(); },
  focusCountry(id) {
    // Frame the homeland around the capital, not far-flung islands (Guam, Hawaii, French Guiana)
    const ids = Object.entries(INDEX).filter(([, i]) => app.state.regions[i][0] === id).map(([rid]) => rid);
    const anchor = GEO[CAPITALS[id]] && ids.includes(CAPITALS[id]) ? GEO[CAPITALS[id]] : GEO[ids[0] ?? id];
    const near = anchor ? ids.filter((rid) => Math.hypot(GEO[rid].x - anchor.x, GEO[rid].y - anchor.y) < 180) : ids;
    map.focus(near.length ? near : [id]);
  },
  // Selecting one of our armies puts the map straight into "send it" mode: click anywhere and it goes there
  selectArmy(id, focus) {
    const a = app.state.armies.find((x) => x.id === id);
    if (!a) return;
    ctx.endTarget();
    app.selection = { army: id };
    map.selectArmy(id);
    map.selectFleet(null);
    map.select(null);
    showArmy(ctx, id);
    if (focus) map.focus([a.sea?.to ?? a.region]);
    if (a.owner === app.state.me && !a.sea) ctx.orderArmy(a, { keep: true });
  },
  // Selecting one of our fleets: click a sea, a strait or a coast and it sails there
  selectFleet(id, focus) {
    const f = app.state.fleets?.find((x) => x.id === id);
    if (!f) return;
    ctx.endTarget();
    app.selection = { fleet: id };
    map.selectFleet(id);
    map.selectArmy(null);
    map.select(null);
    showFleet(ctx, id);
    if (focus) map.focusPoint({ x: f.x, y: f.y });
    if (f.owner === app.state.me) ctx.orderFleet(f);
  },
  orderFleet(fleet) {
    const live = () => app.state.fleets.find((x) => x.id === fleet.id) ?? fleet;
    const enemyAt = (rid) => {
      const ctrl = app.state.regions[INDEX[rid]]?.[1];
      return app.state.wars.some((w) => (w.a === app.state.me && w.b === ctrl) || (w.b === app.state.me && w.a === ctrl)) ? ctrl : null;
    };
    ctx.target({
      keep: true,
      text: `Click anywhere on the water, a strait (◆) or a coast to send ${fleet.name} there`,
      filter: (rid) => Boolean(waterOff(rid)),
      reason: (rid) => `${regionName(rid)} is inland: click the water, or a coast.`,
      onReject: (rid) => hint(`${regionName(rid)} is inland: click the water, or a coast.`, 'bad', 5000),
      onWater: (x, y) => { ctx.endTarget(); orderDialog(ctx, live(), { x, y }); },
      onNode: (node) => { ctx.endTarget(); orderDialog(ctx, live(), { node }); return true; },
      onFleet: (fid) => {
        const x = app.state.fleets.find((y) => y.id === fid);
        if (!x) return false;
        if (x.owner === app.state.me) { if (fid !== fleet.id) ctx.selectFleet(fid); return true; }
        ctx.endTarget();
        orderDialog(ctx, live(), { x: x.x, y: x.y });
        return true;
      },
      onArmy: () => true,
      onPick: (rid) => { ctx.endTarget(); const w = waterOff(rid); orderDialog(ctx, live(), { x: w.x, y: w.y, prefer: enemyAt(rid) }); },
    });
  },
  closeSelection,
  orderArmy(army, { keep = false } = {}) {
    // The army keeps moving while the leader chooses: always work from where it is now
    const live = () => app.state.armies.find((x) => x.id === army.id) ?? army;
    ctx.target({
      keep,
      text: `Click anywhere to send ${army.name}: our ground to move there, enemy ground to advance and take it, an enemy army to attack it`,
      // The route to the point under the pointer, drawn as it moves
      pointPath: (x, y) => pointPreview(ctx, live(), x, y),
      // Clicking an army: one of ours selects it instead; a foreign one is attacked
      onArmy: (aid) => {
        const x = app.state.armies.find((y) => y.id === aid);
        if (!x) return false;
        if (x.owner === app.state.me) { if (aid !== army.id) ctx.selectArmy(aid); return true; }
        if (!x.sea) { ctx.endTarget(); sendArmyTo(ctx, live(), { enemy: aid }); }
        return true;
      },
      onPoint: (x, y) => { ctx.endTarget(); sendArmyTo(ctx, live(), { x, y }); },
      // A click on the sea next to a coast: go to that coast (across the sea if need be)
      onWater: (x, y) => {
        const coast = Object.keys(PORTS).filter((rid) => Math.hypot(PORTS[rid][0] - x, PORTS[rid][1] - y) < 25).sort((a, b) => Math.hypot(PORTS[a][0] - x, PORTS[a][1] - y) - Math.hypot(PORTS[b][0] - x, PORTS[b][1] - y))[0];
        if (!coast) return hint('Click the land you want it to go to: it takes ship by itself if it has to cross the sea.', 'info', 5000);
        ctx.endTarget();
        sendArmy(ctx, live(), coast);
      },
      onPick: (id) => { ctx.endTarget(); sendArmy(ctx, live(), id); },
    });
  },
  strikeTarget(kind) {
    const s = app.state;
    const enemy = (id) => {
      const ctrl = s.regions[INDEX[id]][1];
      return s.wars.some((w) => (w.a === s.me && w.b === ctrl) || (w.b === s.me && w.a === ctrl));
    };
    const why = (id) => (!enemy(id) ? `${regionName(id)} isn't held by a country we are at war with.` : rangeProblem(fauxState(s), s.you, id, kind === 'missile' ? 'missile' : 'air'));
    ctx.target({
      text: kind === 'missile' ? 'Pick an enemy-held province to strike' : 'Pick an enemy-held province to bomb',
      filter: (id) => !why(id),
      reason: why,
      onReject: (id) => hint(why(id), 'bad', 7000),
      onPick: (id) => { ctx.endTarget(); (kind === 'missile' ? missile : airStrike)(ctx, id); },
    });
  },
  target(opts) {
    if (!opts.keep) closeInspector();
    map.startTargeting(opts);
    $('target-bar').replaceChildren(h('span.command-mark', 'TARGET'), h('span.command-copy', opts.text), opts.extra ?? '', h('button.btn.small', { onclick: () => { opts.onCancel?.(); ctx.endTarget(); } }, 'Cancel'));
    $('target-bar').hidden = false;
    if (window.matchMedia('(max-width: 900px)').matches) closePanel();
  },
  endTarget() {
    map.stopTargeting();
    map.setIntel(null);
    $('target-bar').hidden = true;
    hint(null);
  },
  mapMode(mode, res) {
    app.ui.mapMode = mode;
    if (res) app.ui.resource = res;
    map.setMode(mode, res);
    renderMapTools();
  },
  toast: (text, kind, onClick) => toast(text, kind, onClick),
  hint: (text, kind, ms) => hint(text, kind, ms),
  // A cargo route being planned, drawn on the map: { pts, bad } or null
  previewRoute: (p, fit) => map.previewRoute(p, fit),
  // Plan the route of one of our resource deals' convoys
  planRoute: (id) => planRoute(ctx, id),
  // What our spies show of the enemy while a strike is aimed
  showIntel: (list) => map.setIntel(list),
  openDesigner: (opts) => openDesigner(ctx, opts),
  cutSupply: (army) => cutSupplyDialog(ctx, army),
  focusPoint: (p) => map.focusPoint(p),
  openCity: (region, name) => { map.select(region); showCity(ctx, region, name); },
  help: (topic) => openHelp(topic),
  newsLog: () => [...app.newsLog.values()].sort((a, b) => b.id - a.id),
  tickAge: () => (app.lastTick ? (performance.now() - app.lastTick) / app.tickMs : 0),
  tickMs: () => app.tickMs,
  chatUnread: () => ctx.chat?.unread() ?? 0,
  toggleChat: (force) => ctx.chat.toggle(force),
  refreshHud: () => { if (app.screen === 'game' && app.state) renderHud(ctx); },
  leave,
};

const map = new WorldMap($('map'), {
  onRegion: (id) => (id ? selectRegion(id) : closeSelection()),
  onArmy: (id) => ctx.selectArmy(id),
  onFleet: (id) => ctx.selectFleet(id),
  onCargo: (id) => { app.ui.cargo = id; ctx.go('market', 'ships'); },
  onCity: (region, name) => ctx.openCity(region, name),
  onViewChange: () => renderMapTools(),
  onContext: (id) => quickOrder(id),
  onTargetHint: (text) => hint(text, 'bad', 0),
});

// Messages along the bottom of the map: why an order can't be carried out, and other short notices
let hintTimer = null;
function hint(text, kind = 'bad', ms = 6000) {
  const el = $('map-hint');
  clearTimeout(hintTimer);
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.className = `map-hint ${kind}`;
  el.hidden = false;
  if (ms) hintTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// Right-click with an army selected: send it there too
function quickOrder(id) {
  const s = app.state;
  const armyId = app.selection?.army;
  const a = s?.armies.find((x) => x.id === armyId && x.owner === s.me);
  if (!a) return hint('Click one of your armies first, then click where it should go.', 'info');
  ctx.endTarget();
  sendArmy(ctx, a, id);
}
ctx.chat = new Chat(ctx);
const mapReady = map.load();
// A handle for automated tests and the curious; the server still checks every command
window.statecraft = { ctx, map, app };

/* ---------- Screens ---------- */

function show(screen) {
  app.screen = screen;
  $('app').dataset.screen = screen;
}

function menu() {
  show('menu');
  const saved = loadSolo();
  $('solo-continue').hidden = !saved;
  if (saved) {
    const c = Object.values(saved.state.countries).find((x) => x.human);
    $('solo-meta').textContent = c ? `Saved: ${c.name}, week ${saved.state.week}.` : '';
  } else $('solo-meta').textContent = '';
  if (!serverBase()) {
    $('menu-status').textContent = 'The multiplayer server isn\'t set up yet. Solo play works now.';
  }
}

function connect(kind) {
  app.net?.leave?.();
  app.finalShown = false;
  app.focused = false;
  app.state = null;
  app.lobby = null;
  app.drafts = {};
  app.ui = {};
  app.newsLog = new Map();
  ctx.chat.reset();
  app.solo = kind === 'local';
  app.saveFailed = false;
  const Link = kind === 'local' ? LocalLink : RemoteLink;
  app.net = new Link(onMessage, onStatus);
  return app.net;
}

function onStatus(status) {
  if (status === 'save-failed' || status === 'save-ok') {
    app.saveFailed = status === 'save-failed';
    const text = app.saveFailed
      ? 'This browser\'s storage is full or turned off, so the game is no longer being saved. If you leave, you go back to the last save.'
      : 'The game is being saved again.';
    toast(text, app.saveFailed ? 'bad' : 'good');
    return;
  }
  const text = {
    connecting: 'Connecting…',
    waking: 'Waking the server up. On the free plan this can take up to a minute…',
    reconnecting: 'Connection lost. Reconnecting…',
    'no-server': 'The multiplayer server isn\'t set up yet. Try solo play.',
    open: '',
  }[status] ?? '';
  $('menu-status').textContent = text;
  $('lobby-status').textContent = status === 'reconnecting' ? text : $('lobby-status').textContent;
  if (status === 'reconnecting' && app.screen === 'game') toast('Connection lost. Reconnecting…', 'warn');
}

// The room goes in the address so a reload or a copied link comes back to it. On the website the game sits in
// a frame, so the page around it gets the room too
function setAddress(code) {
  const query = code ? `?room=${code}` : '';
  history.replaceState(null, '', query || location.pathname);
  try {
    if (window.parent !== window && window.parent.location.origin === location.origin) {
      window.parent.history.replaceState(null, '', `${window.parent.location.pathname}${query}`);
    }
  } catch { /* a page on another site */ }
}

function onMessage(msg) {
  switch (msg.type) {
    case 'joined':
      if (!msg.solo) setAddress(msg.code);
      break;
    case 'lobby':
      app.lobby = msg;
      app.myName = msg.players.find((p) => p.id === msg.you)?.name ?? app.myName;
      if (msg.phase === 'lobby') {
        app.state = null;
        app.finalShown = false;
        show('lobby');
        renderLobby();
      }
      break;
    case 'state':
      onState(msg);
      break;
    case 'cmdResult': {
      const resolve = app.pending.get(msg.req);
      app.pending.delete(msg.req);
      if (msg.error) { hint(msg.error, 'bad', 8000); if ($('modal').open) toast(msg.error, 'warn'); }
      resolve?.(msg.error ?? null);
      break;
    }
    case 'chatInit': ctx.chat.init(msg.channels); break;
    case 'channels': ctx.chat.setChannels(msg.channels); break;
    case 'chat': ctx.chat.receive(msg.msg, msg.channel); break;
    case 'live': onLive(msg); break;
    case 'alert': onAlert(msg.item); break;
    case 'news': onNews(msg.item); break;
    case 'error':
      if (app.screen === 'menu') $('menu-status').textContent = msg.message;
      else toast(msg.message, 'warn');
      if (msg.code === 'resume-failed') menu();
      break;
    default:
  }
}

function onState(s) {
  // Other countries arrive as changes since the last update: fold them into what we already know
  if (s.countriesDelta) {
    const known = app.state?.countries ?? {};
    const merged = {};
    for (const id of new Set([...Object.keys(known), ...Object.keys(s.countries ?? {})])) merged[id] = { ...known[id], ...s.countries[id] };
    s.countries = merged;
  }
  const first = !app.state;
  const ticked = app.state && s.week !== app.state.week;
  if (ticked || first) app.lastTick = performance.now();
  app.tickMs = SPEEDS[s.speed] ?? SPEEDS.normal;
  map.tickMs = app.tickMs;
  map.stepMs = s.stepMs ?? app.tickMs;
  for (const n of s.news ?? []) app.newsLog.set(n.id, n);
  for (const m of s.you?.inbox ?? []) frontNews(m, s.me);
  if (app.newsLog.size > 1500) for (const k of [...app.newsLog.keys()].slice(0, app.newsLog.size - 1500)) app.newsLog.delete(k);
  app.state = s;
  if (s.phase === 'over' || s.over) {
    if (!app.finalShown) { app.finalShown = true; renderFinal(); show('final'); }
  } else if (app.screen !== 'game') show('game');
  if (app.screen === 'game' || first) renderGame();
  if (!app.focused && s.you) {
    app.focused = true;
    mapReady.then(() => ctx.focusCountry(s.me));
    if (first && s.week <= 1) toast(`You lead ${s.countries[s.me].name}. Open the Cabinet for your briefing.`, 'info');
  }
}

// Every second or so: armies and battles only. Moves the map along without redrawing the panels.
function onLive(m) {
  const s = app.state;
  if (!s || app.screen !== 'game' || m.week !== s.week) return;
  s.armies = m.armies;
  if (m.battleInfo) s.battleInfo = m.battleInfo;
  // Battles, the ground armies hold (only when it has changed), and the pockets
  if (m.fights) s.fights = m.fights;
  if (m.occ) { s.occ = m.occ; s.occRev = m.occRev; }
  if (m.ctrl) m.ctrl.forEach((h, i) => { if (s.regions[i]) s.regions[i][1] = h; });
  if (m.pockets) s.pockets = m.pockets;
  // Cargo ships move on between weekly updates
  if (m.ships && s.shipments) {
    const at = new Map(m.ships.map((x) => [x[0], x]));
    for (const sh of s.shipments) { const x = at.get(sh.id); if (x) { sh.x = x[1]; sh.y = x[2]; } }
  }
  // Moving and fighting fleets; the rest stay as the last weekly update left them
  if (m.fleetMoves && s.fleets) {
    const moves = new Map(m.fleetMoves.map((x) => [x[0], x]));
    for (const f of s.fleets) {
      const x = moves.get(f.id);
      if (x) {
        [, f.x, f.y, f.at, f.ships] = x;
        f.battle = Boolean(x[5]);
        // Waypoints already passed drop off our drawn course
        while (f.route?.length && Math.hypot(f.route[0][0] - f.x, f.route[0][1] - f.y) < 3) f.route.shift();
        f.moving = Boolean(f.route?.length) || f.moving;
      } else if (f.battle) f.battle = false;
    }
  }
  const battles = new Map(m.battles.map((b) => [b[0], b]));
  s.regions.forEach((row, i) => {
    const b = battles.get(i);
    if (b) { row[5] = b[1]; row[6] = b[2]; row[12] = b[3]; } else if (row[5]) { row[5] = 0; row[6] = 0; row[12] = 0; }
  });
  mapReady.then(() => {
    map.update(s, { live: true });
    const sel = app.selection?.army;
    if (sel) {
      if (s.armies.some((a) => a.id === sel)) showArmy(ctx, sel);
      else closeSelection();
    }
    const fsel = app.selection?.fleet;
    if (fsel && !$('modal').open) {
      if (s.fleets?.some((f) => f.id === fsel)) showFleet(ctx, fsel);
      else closeSelection();
    }
  });
}

// Reports from the front (and anything else about war) also run in the News section, beside the world news
function frontNews(m, me) {
  if (!(m.front || m.kind === 'war' || m.kind === 'nuclear') || app.newsLog.has(m.id)) return;
  app.newsLog.set(m.id, { id: m.id, w: m.w, text: m.text, kind: m.kind === 'nuclear' ? 'nuclear' : 'war', about: [me], ours: m.kind, region: m.region });
}

function onAlert(item) {
  if (app.state) frontNews(item, app.state.me);
  const kind = item.kind === 'war' ? 'war' : item.kind;
  const go = item.decision ? () => openDecision(ctx, item.decision) : item.plan ? () => planRoute(ctx, item.plan) : item.army ? () => ctx.selectArmy(item.army, true) : item.region ? () => ctx.openRegion(item.region, true) : item.sea ? () => map.focusPoint({ x: item.sea[0], y: item.sea[1] }) : item.pipeline ? () => ctx.go('market', 'energy') : item.proposal ? () => ctx.go('overview') : item.resolution ? () => ctx.go('diplomacy', 'un') : item.settle ? () => ctx.openCountry(item.settle) : item.country ? () => ctx.openCountry(item.country) : null;
  toast(item.text, kind, go);
}

function onNews(item) {
  if (!app.state) return;
  // News from the fighting arrives between weekly updates: straight into the news feed
  if (item.id != null) app.newsLog.set(item.id, { id: item.id, w: item.w, text: item.text, kind: item.kind, about: item.about });
  if (item.kind === 'nuclear') toast(item.text, 'nuclear');
  else if (item.kind === 'war' && /declares war/.test(item.text) && !item.about?.includes(app.state.me)) toast(item.text, 'war');
}

/* ---------- Lobby ---------- */

function renderLobby() {
  const l = app.lobby;
  const isHost = l.hostId === l.you;
  $('lobby-code').textContent = l.code;
  $('lobby-count').textContent = `${l.players.length}/${l.max}`;
  $('lobby-players').replaceChildren(...l.players.map((p) => h('li', { class: p.connected ? '' : 'away' }, h('span.dot'), h('span.grow', p.name, p.id === l.you ? h('span.faint', ' (you)') : null), p.id === l.hostId ? h('span.chip.accent', 'Host') : null)));
  const seg = (label, options, value, key, fmt) => h('div.field', h('span', label), h('div.seg', options.map((o) => h('button', {
    'aria-pressed': String(o === value), disabled: !isHost, onclick: () => app.net.send({ type: 'settings', [key]: o }),
  }, fmt(o)))));
  $('lobby-settings').replaceChildren(
    seg('Speed (a week passes every…)', l.speeds, l.settings.speed, 'speed', (sp) => ({ slow: '15 s', normal: '9 s', fast: '5 s', blitz: '2.5 s' }[sp] ?? sp)),
    seg('Countries handed out from', l.pools, l.settings.pool, 'pool', (p) => `Top ${p}`),
    h('p.muted.small', `Each leader gets a random country from the ${l.settings.pool} largest economies. The world runs in real time with no pausing, and there is no time limit: the game ends only when one country has conquered the entire world.`));
  $('start').hidden = !isHost;
  $('start').disabled = l.settings.pool < l.players.length;
  $('lobby-status').textContent = isHost ? (l.settings.pool < l.players.length ? 'More leaders than countries: pick a bigger pool.' : 'Start when everyone is in. Others can still join until then.') : 'Waiting for the host to start…';
  ctx.chat.render();
}

/* ---------- The game ---------- */

function renderGame() {
  renderHud(ctx);
  renderRail();
  renderPanel();
  renderMapTools();
  renderWarBar(ctx, $('war-bar'));
  mapReady.then(() => {
    map.update(app.state);
    if (app.selection?.region) showRegion(ctx, app.selection.region);
    else if (app.selection?.army) {
      if (app.state.armies.some((a) => a.id === app.selection.army)) showArmy(ctx, app.selection.army);
      else closeSelection();
    } else if (app.selection?.fleet) {
      if (app.state.fleets?.some((f) => f.id === app.selection.fleet)) showFleet(ctx, app.selection.fleet);
      else closeSelection();
    }
  });
}

function renderRail() {
  const s = app.state;
  const badges = {
    overview: s ? s.proposals.filter((p) => p.to === s.me).length + (s.you?.decisions?.length ?? 0) : 0,
    diplomacy: s ? s.un.filter((r) => !r.done && !r.votes[s.me]).length : 0,
    government: s?.you ? (s.you.protests ?? []).filter((p) => p.size >= 30).length + (s.you.civilWar ? 1 : 0) : 0,
    spies: s?.you ? (s.you.reports ?? []).filter((r) => (r.act === 'plan' && !r.used && r.w >= s.week - 8) || r.w >= s.week - 1).length : 0,
  };
  const panelOpen = !$('game').classList.contains('panel-closed');
  const mobile = window.matchMedia('(max-width: 900px)').matches;
  const mobileTabs = mobile ? [...TABS.slice(0, 4), ...(TABS.slice(4).some(([id]) => id === app.tab) ? [TABS.find(([id]) => id === app.tab)] : [])] : TABS;
  const visible = [...new Map(mobileTabs.filter(Boolean).map((x) => [x[0], x])).values()];
  const hidden = TABS.filter(([id]) => !visible.some((x) => x[0] === id));
  const hiddenAlerts = mobile ? hidden.reduce((n, [id]) => n + (badges[id] ?? 0), 0) : 0;
  $('rail').replaceChildren(...visible.map(([id, label, icon]) => {
    const b = h('button', { 'aria-current': String(panelOpen && app.tab === id), title: `${label}: ${tabHint(id)}`, 'aria-label': `${label}: ${tabHint(id)}`, onclick: () => {
      if (app.tab === id && panelOpen) closePanel();
      else { app.tab = id; if (id === 'diplomacy') app.ui.dossier = app.ui.dossier ?? null; openPanel(); renderPanel(true); }
      renderRail();
    } });
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    b.append(label);
    if (badges[id]) b.append(h('span.badge', String(badges[id])));
    return b;
  }), mobile ? moreButton(hiddenAlerts) : h('div.spacer'),
  ...(mobile && app.ui.moreOpen ? [h('div.rail-menu', hidden.map(([id, label]) => h('button', { onclick: () => { app.ui.moreOpen = false; app.tab = id; openPanel(); renderPanel(true); renderRail(); } },
    h('span', label), badges[id] ? h('span.menu-badge', { 'aria-label': `${badges[id]} needing attention` }, String(badges[id])) : null)))] : []));
}

// On a phone the tabs that don't fit go under More: its badge counts everything waiting in them
function moreButton(alerts) {
  const b = h('button.rail-more', { 'aria-expanded': String(Boolean(app.ui.moreOpen)), 'aria-label': alerts ? `More tabs: ${alerts} needing attention` : 'More tabs', onclick: () => { app.ui.moreOpen = !app.ui.moreOpen; renderRail(); } }, 'More⌄');
  if (alerts) b.append(h('span.badge', String(alerts)));
  return b;
}

function tabHint(id) { return ({ overview: 'Briefing and national priorities', government: 'Public policy, elections and internal affairs', economy: 'Budget, resources and trade', market: 'Resource exchange', military: 'Forces, deployments and wars', diplomacy: 'Countries, treaties and negotiations', spies: 'Intelligence and covert operations', research: 'Technology and national programmes', news: 'Recent events and reports', world: 'Global systems and crises' })[id] ?? id; }

function openPanel() { $('game').classList.remove('panel-closed'); }
function closePanel() { $('game').classList.add('panel-closed'); renderRail(); }

function renderPanel(force = false) {
  if (!app.state) return;
  if (app.panelBusy && !force) { app.panelDirty = true; return; }
  const body = $('panel-body');
  const scroll = body.scrollTop;
  const active = document.activeElement;
  const focusKey = active && body.contains(active) ? active.getAttribute('aria-label') ?? active.name ?? active.id : null;
  const selection = active && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const tab = TABS.find(([id]) => id === app.tab) ?? TABS[0];
  let content;
  try {
    content = tab[3](ctx);
  } catch (err) {
    console.error(err);
    content = h('div.warning.bad', `Something went wrong drawing this panel: ${err.message}`);
  }
  if (app.tab !== 'overview') content.prepend?.(h('p.panel-guidance', tabHint(app.tab) + '. Use this section to review the current situation and make related decisions.'));
  body.replaceChildren(content);
  if (focusKey) { const replacement = [...body.querySelectorAll('input,select,textarea,button')].find((el) => (el.getAttribute('aria-label') ?? el.name ?? el.id) === focusKey); if (replacement) { replacement.focus({ preventScroll: true }); if (selection && replacement.setSelectionRange) replacement.setSelectionRange(...selection); } }
  body.scrollTop = force ? 0 : scroll;
  if (force && app.lastTab === app.tab && app.lastSub === app.subs[app.tab]) body.scrollTop = scroll;
  app.lastTab = app.tab;
  app.lastSub = app.subs[app.tab];
  app.panelDirty = false;
}

// Don't redraw the panel under the leader's fingers: wait until they finish with a slider or field
{
  const panel = $('panel');
  const idle = () => { app.panelBusy = false; if (app.panelDirty) setTimeout(() => { if (!app.panelBusy) renderPanel(); }, 250); };
  panel.addEventListener('pointerdown', () => { app.panelBusy = true; });
  panel.addEventListener('pointerup', () => { if (!panel.contains(document.activeElement) || !document.activeElement.matches('input:not([type=range]),select,textarea')) idle(); });
  panel.addEventListener('focusin', (e) => { if (e.target.matches('input:not([type=range]),select,textarea')) app.panelBusy = true; });
  panel.addEventListener('focusout', idle);
}

// The legend sits just under the map's toolbar, however many rows the toolbar wraps to
function placeLegend() {
  const tools = $('map-tools');
  $('legend').style.top = `${tools.offsetTop + tools.offsetHeight + 8}px`;
}
if (typeof ResizeObserver === 'function') new ResizeObserver(placeLegend).observe($('map-tools'));

function renderMapTools() {
  const mode = app.ui.mapMode ?? 'political';
  const res = app.ui.resource ?? 'oil';
  const seg = h('div.seg', MODES.map(([id, label]) => h('button', { 'aria-pressed': String(id === mode), onclick: () => ctx.mapMode(id) }, label)));
  const sel = mode === 'resources'
    ? h('select', { 'aria-label': 'Resource', onchange: (e) => ctx.mapMode('resources', e.target.value) }, RESOURCES.map((r) => h('option', { value: r, selected: r === res }, RESOURCE_INFO[r].name)))
    : null;
  // What the map shows on top of the land
  app.ui.layers ??= { armies: true, fleets: true, pipelines: true, trade: true };
  app.ui.layers.trade ??= true;
  const layers = h('div.seg', { title: 'Show or hide on the map' }, [['armies', 'Armies'], ['fleets', 'Fleets'], ['trade', 'Cargoes'], ['pipelines', 'Pipelines']].map(([k, label]) => h('button', {
    'aria-pressed': String(app.ui.layers[k]),
    onclick: () => { app.ui.layers[k] = !app.ui.layers[k]; map.setLayers(app.ui.layers); renderMapTools(); },
  }, label)));
  map.setLayers(app.ui.layers);
  // Strategic (provinces) or city close-up (every city's output, and the front up close); on Auto the map
  // turns into the close-up as you zoom in
  app.ui.view ??= 'auto';
  if (map.view2 !== app.ui.view) map.setView(app.ui.view);
  const close = map.cityView;
  // Called on every weekly update; the tools and the map key are built again only when something in them is different
  const key = JSON.stringify([mode, res, app.ui.layers, app.ui.view, close, app.ui.mapOptions, app.ui.legendCollapsed]);
  if (key === app.toolsKey) return;
  app.toolsKey = key;
  const views = h('div.seg', { title: 'Auto: zoom in for the city close-up. Strategic: provinces only. Cities: the close-up at any zoom' }, [['auto', close && app.ui.view === 'auto' ? 'Auto: close-up' : 'Auto'], ['strategic', 'Strategic'], ['cities', 'Cities']].map(([k, label]) => h('button', {
    'aria-pressed': String(app.ui.view === k),
    onclick: () => { app.ui.view = k; map.setView(k); renderMapTools(); },
  }, label)));
  const compact = h('button.map-options-toggle', { 'aria-expanded': String(Boolean(app.ui.mapOptions)), onclick: () => { app.ui.mapOptions = !app.ui.mapOptions; renderMapTools(); } }, app.ui.mapOptions ? 'Map options −' : 'Map options +');
  $('map-tools').replaceChildren(compact, ...(app.ui.mapOptions ? [views, seg, sel ?? '', layers] : [views, seg, sel ?? '']));
  // (where the toolbar's size is watched, that places the legend, without laying the page out an extra time here)
  if (typeof ResizeObserver !== 'function') placeLegend();
  const legend = [];
  const item = (color, text, hatch) => h('div.row', h('span.swatch', { style: { background: hatch ? `repeating-linear-gradient(45deg, ${color} 0 2px, transparent 2px 4px)` : color } }), text);
  if (mode === 'political') legend.push(item('#e5e7ef', 'Land is coloured by who holds it now'), h('div.row', h('span.swatch', { style: { background: 'transparent', border: '2px dashed #ffffff' } }), 'Front line: who holds which side of a contested province'), h('div.row', h('span.swatch', { style: { background: 'transparent', border: '2px solid #ff3b3b' } }), 'Countries at war with you'), item('#6f5a6e', 'Muted colours: the 150 smaller nations, always run by the computer'));
  if (mode === 'political' && app.ui.layers.trade) legend.push(h('div.row', h('span.swatch', { style: { background: 'repeating-linear-gradient(90deg, #d89a3a 0 4px, transparent 4px 7px)' } }), 'Cargoes: each ship on its route, coloured by what it carries (a gold ring marks a private one)'));
  if (close) legend.push(h('div', h('b', 'City close-up'), ' (zoom out for the strategic map)'), h('div.row', h('span.swatch', { style: { background: '#e5e7ef', borderRadius: '50%' } }), 'Cities, sized by population, coloured by who holds them; gold figures are yearly output. Diamonds are capitals. Hover one for its share of the national economy'), h('div.row', h('span.swatch', { style: { background: 'transparent', border: '2px dashed #ff5a5a', borderRadius: '50%' } }), 'Taken in fighting still under way: the front has passed it'));
  if (mode === 'alliances') legend.push(item('#8f95ff', 'You'), item('#4f8fe0', 'Military allies'), item('#3f9e7a', 'Trade partners / friendly'), item('#e5484d', 'At war with you'), item('#b0444a', 'Hostile'));
  if (mode === 'resources') legend.push(h('div.row', h('span.res-dot', { style: { background: RES_COLORS[res], width: '14px', height: '14px', fontSize: '7px' } }, RES_LETTERS[res]), `${RESOURCE_INFO[res].name} (${RESOURCE_INFO[res].unit}). Brighter = more`), h('div.faint', 'Hollow circles: untapped reserves to develop'));
  if (mode === 'economy') legend.push(item('#7fb6ff', 'Economic output per area'));
  if (mode === 'relations') legend.push(item('#4cc38a', 'Friendly toward you'), item('#e5484d', 'Hostile toward you'));
  if (mode === 'climate') legend.push(item('#e0662f', 'Most exposed to heat, drought, floods and wildfires'), item('#2b3a4a', 'Least exposed'), h('div.faint', 'Damage grows as the world warms (World → Climate)'));
  if (mode === 'loyalty') legend.push(item('#3fae6e', 'Loyal to whoever rules it'), item('#c9a227', 'Restless'), item('#c23b3b', 'Hostile: uprisings and partisans likely'), item('#5a3b3b', 'Darker: a conquered people under foreign rule'));
  const legendEl = $('legend');
  legendEl.hidden = false;
  const collapsed = Boolean(app.ui.legendCollapsed);
  legendEl.replaceChildren(h('button.legend-toggle', { 'aria-expanded': String(!collapsed), onclick: () => { app.ui.legendCollapsed = !app.ui.legendCollapsed; renderMapTools(); } }, collapsed ? 'Map key +' : 'Map key −'), ...(collapsed ? [] : legend));
}

function selectRegion(id) {
  app.selection = { region: id };
  map.select(id);
  map.selectArmy(null);
  map.selectFleet(null);
  showRegion(ctx, id);
}

function closeSelection() {
  if (app.selection?.army || app.selection?.fleet) ctx.endTarget();
  app.selection = null;
  map.select(null);
  map.selectArmy(null);
  map.selectFleet(null);
  closeInspector();
}

/* ---------- Final ---------- */

function renderFinal() {
  const s = app.state;
  const ranks = s.final ?? s.ranks;
  const name = (r) => h('span.row.gap', flag(r.id), h('span', nationName(s, r.id)), r.human ? h('span.chip.accent', r.human) : null);
  const humans = ranks.filter((r) => r.human);
  const podium = (humans.length >= 3 ? humans : ranks).slice(0, 3);
  const byGrowth = [...ranks].sort((a, b) => b.growth - a.growth).slice(0, 8);
  const byLand = [...ranks].sort((a, b) => b.gained - a.gained).slice(0, 8);
  const victor = s.winner ? ranks.find((r) => r.id === s.winner) : null;
  $('final-title').textContent = s.winner ? `${nationName(s, s.winner)} rules the world` : 'The verdict of history';
  $('final-date').textContent = `${s.date} · ${s.week} weeks of history` + (victor?.human ? ` · led by ${victor.human}` : '') + (s.winner === s.me ? ' · you won' : '');
  const table = (title, rows, value) => h('div.card', h('h2', { style: { marginBottom: '10px' } }, title), h('table.tbl', h('tbody', rows.map((r, i) => h('tr', { class: r.id === s.me ? 'me' : '' }, h('td', i + 1), h('td', name(r)), h('td.num', value(r)))))));
  $('final-body').replaceChildren(
    h('div.podium', podium.map((r, i) => h('div.card', h('div.muted.small', ['First', 'Second', 'Third'][i]), flag(r.id, true), h('h2', nationName(s, r.id)), r.human ? h('div.muted', r.human) : null, h('div.small', `Power ${r.power.toFixed(1)} · ${money(r.gdp)}`)))),
    h('div.final-tables',
      table('Most powerful', ranks.slice(0, 8), (r) => r.power.toFixed(1)),
      table('Fastest growing', byGrowth, (r) => pct(r.growth, 1, true)),
      table('Territory gained', byLand, (r) => (r.gained > 0 ? `+${r.gained}` : String(r.gained)))),
    verdictCard(s, ranks),
    s.you ? h('div.card.final-story', h('h2', { style: { marginBottom: '10px' } }, `The story of ${nationName(s, s.me)}`), storyView(s, { newestFirst: false })) : null,
  );
  const isHost = app.lobby?.hostId === app.lobby?.you;
  $('final-again').hidden = !isHost && !app.solo;
}

// The player's own verdict: victory, defeat or a place among the survivors
function verdictCard(s, ranks) {
  if (!s.you) return null;
  const mine = ranks.find((r) => r.id === s.me);
  const won = s.winner === s.me;
  const fell = Boolean(s.you.exile);
  const title = won ? '🏆 Victory' : fell ? '🏳 Defeat' : '🌍 Survived';
  const text = won ? `${nationName(s, s.me)} rules every province in the world.`
    : fell ? `Your government fell and went into exile${s.winner ? `; ${nationName(s, s.winner)} went on to rule the world` : ''}.`
      : `${nationName(s, s.me)} endured to the end, ranked #${mine?.rank ?? '?'} in power with ${mine?.provinces ?? '?'} provinces${mine?.gained ? ` (${mine.gained > 0 ? '+' : ''}${mine.gained} since the start)` : ''}.`;
  return h('div.card.verdict', { class: won ? 'won' : fell ? 'lost' : '' }, h('h2', title), h('p', text));
}

/* ---------- Leaving ---------- */

async function leave() {
  if (app.screen === 'game' && !app.state?.over) {
    const ok = await confirmBox('Leave the game?', app.solo ? (app.saveFailed ? 'The latest part of your game could not be saved: this browser\'s storage is full or turned off. You would go back to the last save, if there is one.' : 'Your game is saved; continue it from the main menu.') : 'The computer will take over your country.', { ok: 'Leave' });
    if (!ok) return;
  }
  app.net?.leave?.();
  app.net = null;
  setAddress(null);
  closeModal();
  ctx.endTarget();
  closeSelection();
  menu();
}

/* ---------- Menu wiring ---------- */

const nameInput = $('name');
try { nameInput.value = localStorage.getItem(NAME_KEY) ?? ''; } catch { /* storage unavailable */ }
const myName = () => {
  const n = nameInput.value.trim();
  try { localStorage.setItem(NAME_KEY, n); } catch { /* ignore */ }
  return n;
};

$('create').addEventListener('click', () => {
  const name = myName();
  if (!name) { $('menu-status').textContent = 'Enter your name first.'; nameInput.focus(); return; }
  const net = connect('remote');
  if (!net.available) return onStatus('no-server');
  app.myName = name;
  net.session = null;
  net.open();
  net.send({ type: 'create', name });
});

$('join').addEventListener('click', () => {
  const name = myName();
  const code = $('code').value.trim().toUpperCase();
  if (!name) { $('menu-status').textContent = 'Enter your name first.'; nameInput.focus(); return; }
  if (code.length !== 4) { $('menu-status').textContent = 'Enter the four-letter game code.'; $('code').focus(); return; }
  const net = connect('remote');
  if (!net.available) return onStatus('no-server');
  app.myName = name;
  net.session = null;
  net.open();
  net.send({ type: 'join', code, name });
});
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });

// Solo: which countries the player may be handed, at random: the largest 50, 20 or 7 economies (remembered)
const POOL_KEY = 'statecraft.soloPool';
function soloPool() {
  let v = 50;
  try { v = Number(localStorage.getItem(POOL_KEY)) || 50; } catch { /* storage unavailable */ }
  return SOLO_POOLS.includes(v) ? v : 50;
}
function renderSoloPool() {
  const now = soloPool();
  const names = (n) => COUNTRY_IDS.slice(0, n).map((id) => COUNTRIES[id].name);
  const note = now <= 7 ? `One of ${names(now).join(', ')}.` : `Any of the ${now} largest economies, from ${names(1)[0]} down to ${names(now).at(-1)}.`;
  $('solo-pool').replaceChildren(
    h('span', 'Your country, picked at random from'),
    h('div.seg', SOLO_POOLS.map((n) => h('button', {
      type: 'button', 'aria-pressed': String(n === now),
      onclick: () => { try { localStorage.setItem(POOL_KEY, String(n)); } catch { /* ignore */ } renderSoloPool(); },
    }, `Top ${n}`))),
    h('p.muted.small', { style: { marginTop: '4px' } }, note));
}
renderSoloPool();

$('solo').addEventListener('click', async () => {
  if (loadSolo() && !(await confirmBox('Start a new solo game?', 'Your saved solo game will be replaced.', { ok: 'Start new' }))) return;
  clearSolo();
  const net = connect('local');
  app.myName = myName() || 'You';
  net.open({ name: app.myName, pool: soloPool() });
});
$('solo-continue').addEventListener('click', () => {
  const net = connect('local');
  app.myName = Object.values(loadSolo()?.state.countries ?? {}).find((c) => c.human)?.human.name ?? 'You';
  net.open({ name: app.myName, restore: true });
  toast('Game loaded. The world carries on from where you left it.', 'info');
});
$('help-btn').addEventListener('click', () => openHelp());
$('help').addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target === $('help')) $('help').close(); });

$('lobby-leave').addEventListener('click', leave);
$('copy-link').addEventListener('click', async () => {
  const link = (window.top !== window ? document.referrer.split('?')[0] || location.href.split('?')[0] : location.href.split('?')[0]) + `?room=${app.lobby?.code}`;
  try { await navigator.clipboard.writeText(link); toast('Invite link copied.', 'good'); } catch { toast(link, 'info'); }
});
$('start').addEventListener('click', () => app.net.send({ type: 'start' }));
$('final-map').addEventListener('click', () => { show('game'); renderGame(); });
$('final-again').addEventListener('click', () => {
  if (app.solo) { clearSolo(); $('solo').click(); return; }
  app.net.send({ type: 'again' });
});
$('final-menu').addEventListener('click', () => { app.net?.leave?.(); app.net = null; setAddress(null); menu(); });

$('zoom').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.zoom === 'in') map.zoomBy(1.6);
  if (b.dataset.zoom === 'out') map.zoomBy(1 / 1.6);
  if (b.dataset.zoom === 'home' && app.state) ctx.focusCountry(app.state.me);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('modal').open || $('help').open) return;
  if (!$('target-bar').hidden) ctx.endTarget();
  else if (app.selection) closeSelection();
  else if (ctx.chat.open) ctx.chat.toggle(false);
});

/* ---------- The live clock: the date runs day by day between weekly updates ---------- */

setInterval(() => {
  if (app.screen !== 'game' || !app.state || app.state.over) return;
  const el = document.getElementById('hud-date');
  if (el) el.textContent = liveDate(app.state, ctx.tickAge());
}, 1000);

/* ---------- Start ---------- */

// A room in the address, or the one this tab was playing in (the address can be lost when the page around
// the game is reloaded)
const invite = new URLSearchParams(location.search).get('room') ?? savedRoomCode();
menu();
if (window.matchMedia('(max-width: 900px)').matches) $('game').classList.add('panel-closed');
if (invite) {
  $('code').value = invite.toUpperCase();
  $('menu-status').textContent = 'Enter your name and press Join.';
  if (hasSavedRoom()) {
    const net = connect('remote');
    if (net.available) net.open();
  } else {
    nameInput.focus();
  }
}

export { colorOf, CAPITALS };
