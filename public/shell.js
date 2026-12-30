// De spelpagina (/): verbinding, titelregel, lobby (kaart kiezen, spelers, instellingen) en de
// weergave van de kaart. De stijl (zomer, winter, woestijn) is een tekenmodule in styles/; wisselt
// de host naar een kaart met een andere stijl, dan wordt alleen de weergave vervangen.
import * as G from '/shared/game.js';
import { CAMERA_ZOOM } from '/shared/config.js';
import { connect } from '/net.js';
import { touchControls } from '/touch.js';
import * as audio from '/audio.js';

const $ = (id) => document.getElementById(id);
const NAME_KEY = 'blitzkrieg.naam';
const savedName = (() => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } })();

// Berichten gaan door naar de weergave die er nu staat (view.hooks)
let view = null;
const game = connect({
  onMap: (map) => { if (!showView()) view?.hooks.onMap(map); update(); },
  onDig: (x, y) => view?.hooks.onDig(x, y),
  onEvent: (e) => { view?.hooks.onEvent(e); audio.onEvent(e, game); update(); },
  onStatus: (s) => { view?.hooks.onStatus(s); update(); },
}, { room: 'blitzkrieg', name: savedName });
game.visionOverlay = true;
window.blitz = { game }; // voor de console en de tests
touchControls($('panel'), game, $('view'));

// Geluid: initialiseer en unlock bij de eerste interactie
audio.init();
const unlockAudio = () => { audio.unlock(); document.removeEventListener('click', unlockAudio); document.removeEventListener('keydown', unlockAudio); document.removeEventListener('touchstart', unlockAudio); };
document.addEventListener('click', unlockAudio);
document.addEventListener('keydown', unlockAudio);
document.addEventListener('touchstart', unlockAudio);

// Zichtoverlay: alleen instelbaar via de checkbox in de wachtkamer.
const VISION_KEY = 'blitzkrieg.zicht';
try { game.visionOverlay = localStorage.getItem(VISION_KEY) !== 'uit'; } catch { /* geen opslag */ }
const syncVisionLabels = () => {
  const cb = $('set-vision');
  if (cb) cb.checked = game.visionOverlay;
};
syncVisionLabels();

// ---------- Lobby ----------
const STYLE_ICON = { zomer: '☀', winter: '❄', woestijn: '🏜', tunneler: '⛏' };
const TEAM_COLORS = ['var(--red)', 'var(--gold)', '#4a8a4a', '#6a6aaa'];

// Kaartlijst (eenmalig)
for (const m of G.MAP_MENU) {
  const built = Object.hasOwn(G.MAPS, m.id);
  const rules = G.MAPS[m.id];
  if (rules?.hidden) continue; // verborgen maps (bijv. Berlijn) niet in de lijst
  const icon = STYLE_ICON[rules?.style] || '☀';
  const item = document.createElement('div');
  item.className = `lobby-map-item${built ? '' : ' off'}`;
  item.dataset.id = m.id;
  item.innerHTML = `<span class="si">${icon}</span><span class="yr">${m.year}</span><span class="mn">${m.name}</span>`;
  if (built) item.addEventListener('click', () => { sendConfig(m.id); });
  $(m.cat === 'tunneler' ? 'lobby-map-list-tunneler' : 'lobby-map-list').append(item);
}

// Grootte-dropdown
for (const [id, s] of Object.entries(G.MAP_SIZES)) {
  $('lobby-size').add(new Option(`${s.label}${s.maxPlayers < G.MAX_PLAYERS ? ` (${s.maxPlayers} sp.)` : ''}`, id));
}
$('lobby-size').addEventListener('change', () => { syncPlayerDropdown(); sendConfig(); $('lobby-size').blur(); });

// Spelers-dropdown
for (const n of [2, 3, 4]) $('lobby-playercount').add(new Option(`${n}`, n));
$('lobby-playercount').value = String(G.MAX_PLAYERS);
$('lobby-playercount').addEventListener('change', () => { syncModeDropdown(); sendConfig(); $('lobby-playercount').blur(); });

// Modus-dropdown (alleen bij 4 spelers)
$('lobby-mode').add(new Option('Ieder voor zich', 'ffa'));
$('lobby-mode').add(new Option('Teams', 'teams'));
$('lobby-mode').addEventListener('change', () => { syncRoundsLabel(); sendConfig(); $('lobby-mode').blur(); });

function effectiveMaxPlayers() {
  const size = $('lobby-size').value;
  const mapId = game.mapId || G.DEFAULT_MAP;
  const rules = G.MAPS[mapId];
  const maxForSize = G.MAP_SIZES[size]?.maxPlayers ?? G.MAX_PLAYERS;
  const maxForMap = rules?.maxPlayers ?? G.MAX_PLAYERS;
  return Math.min(maxForSize, maxForMap);
}

function syncPlayerDropdown() {
  const max = effectiveMaxPlayers();
  let cur = Number($('lobby-playercount').value);
  for (const opt of $('lobby-playercount').options) opt.disabled = Number(opt.value) > max;
  if (cur > max) { cur = max; $('lobby-playercount').value = String(cur); }
  syncModeDropdown();
}

function syncModeDropdown() {
  const pc = Number($('lobby-playercount').value);
  $('lobby-mode-label').hidden = pc !== 4;
  if (pc !== 4) $('lobby-mode').value = 'ffa';
  syncRoundsLabel();
}

function syncRoundsLabel() {
  const pc = Number($('lobby-playercount').value);
  const gm = $('lobby-mode').value;
  const isKills = gm === 'ffa' && pc > 2;
  $('lobby-rounds-label').firstChild.textContent = isKills ? 'KILLS ' : 'RONDES ';
}

// Rondes-dropdown
for (const r of G.ROUND_OPTIONS) {
  $('lobby-rounds').add(new Option(`${r}`, r));
}
$('lobby-rounds').addEventListener('change', () => { sendConfig(); $('lobby-rounds').blur(); });

// Instellingen opbouwen in kolommen: toggles → checkboxes, ranges → sliders, rest → selects
const OPTIES_KEYS = new Set(['stormFreq', 'speed']);
for (const [key, def] of Object.entries(G.LOBBY_SETTINGS)) {
  const col = def.type === 'toggle' || OPTIES_KEYS.has(key)
    ? $('lobby-col-opties') : $('lobby-col-voorraden');
  if (def.type === 'toggle') {
    const label = document.createElement('label');
    label.className = 'lobby-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.id = `set-${key}`;
    const onVal = def.options.find(([, t]) => t === 'Aan')?.[0] ?? 1;
    const offVal = def.options.find(([, t]) => t === 'Uit')?.[0] ?? 0;
    cb.dataset.on = String(onVal); cb.dataset.off = String(offVal);
    cb.checked = String(def.default) === cb.dataset.on;
    cb.addEventListener('change', () => sendConfig());
    label.append(cb, ` ${def.label}`);
    col.append(label);
  } else if (def.type === 'range') {
    const label = document.createElement('label');
    label.className = 'lobby-range';
    const range = document.createElement('input');
    range.type = 'range'; range.id = `set-${key}`;
    range.min = def.min; range.max = def.max; range.step = def.step;
    range.value = def.default;
    const val = document.createElement('span');
    val.className = 'range-val'; val.textContent = `${def.default}${def.unit || ''}`;
    range.addEventListener('input', () => { val.textContent = `${range.value}${def.unit || ''}`; sendConfig(); });
    label.append(`${def.label} `, range, val);
    col.append(label);
  } else {
    const label = document.createElement('label');
    const select = document.createElement('select');
    select.id = `set-${key}`;
    for (const [val, text] of def.options) select.add(new Option(text, String(val)));
    select.value = String(def.default);
    select.addEventListener('change', () => { sendConfig(); select.blur(); });
    label.textContent = def.label + ' ';
    label.append(select);
    col.append(label);
  }
}
// Zicht-checkbox (niet onderdeel van LOBBY_SETTINGS, leeft op de client)
{
  const label = document.createElement('label');
  label.className = 'lobby-check';
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.id = 'set-vision';
  cb.checked = game.visionOverlay;
  cb.addEventListener('change', () => {
    game.visionOverlay = cb.checked;
    try { localStorage.setItem(VISION_KEY, game.visionOverlay ? 'aan' : 'uit'); } catch {}
    syncVisionLabels();
  });
  label.append(cb, ' Zicht');
  $('lobby-col-opties').append(label);
}
// Zoomslider (lokale instelling, niet naar de server)
{
  const label = document.createElement('label');
  label.className = 'lobby-range lobby-local';
  const range = document.createElement('input');
  range.type = 'range'; range.id = 'set-zoom';
  range.min = CAMERA_ZOOM.min; range.max = CAMERA_ZOOM.max; range.step = CAMERA_ZOOM.step;
  range.value = CAMERA_ZOOM.default;
  const val = document.createElement('span');
  val.className = 'range-val'; val.textContent = `${CAMERA_ZOOM.default}×`;
  range.addEventListener('input', () => { val.textContent = `${Number(range.value).toFixed(1)}×`; });
  label.append('Zoom ', range, val);
  $('lobby-col-opties').append(label);
}
// Naam
$('lobby-naam').value = savedName;
$('lobby-naam').addEventListener('input', () => {
  const name = $('lobby-naam').value.slice(0, 20);
  try { localStorage.setItem(NAME_KEY, name); } catch {}
  game.send({ t: 'naam', name });
});

// Campagne-toggle (host only)
let campaignOn = false;
// Welke maps zijn geselecteerd voor de campagne (alleen WW2-maps, geen tunneler/verborgen)
const campaignAllMaps = G.MAP_MENU.filter((m) => m.cat !== 'tunneler' && !G.MAPS[m.id]?.hidden && Object.hasOwn(G.MAPS, m.id));
let campaignSelected = new Set(G.CAMPAIGN.maps);
{
  const btn = document.createElement('button');
  btn.className = 'lobby-campaign-btn'; btn.id = 'lobby-campaign';
  btn.textContent = 'CAMPAGNE';
  btn.addEventListener('click', () => {
    campaignOn = !campaignOn;
    btn.classList.toggle('active', campaignOn);
    syncCampaignLobby();
    sendConfig();
    btn.blur();
  });
  $('lobby-controls').querySelector('.lobby-col')?.before(btn);
}

function syncCampaignLobby() {
  const maps = $('lobby-maps');
  const brief = $('lobby-brief');
  const existing = $('campaign-map-select');
  if (existing) existing.remove();

  if (!campaignOn) {
    // gewone modus: maplijst en briefing tonen
    if (maps) maps.style.display = '';
    if (brief) brief.style.display = '';
    return;
  }

  // campagnemodus: briefing verbergen, normale maplijst verbergen
  if (maps) maps.style.display = 'none';
  if (brief) brief.style.display = 'none';

  // campagne-mapselector in de plek van de maplijst
  const wrap = document.createElement('div');
  wrap.className = 'campaign-map-select'; wrap.id = 'campaign-map-select';
  wrap.style.cssText = 'flex: 1; min-height: 0; overflow-y: auto; padding: 16px 0;';
  const title = document.createElement('h2');
  title.style.cssText = 'margin: 0 0 10px; font: 400 13px/1 "Black Ops One", Impact, sans-serif; letter-spacing: 3px; color: var(--dim);';
  title.textContent = 'CAMPAGNE — KIES JE VELDSLAGEN';
  wrap.append(title);

  for (const m of campaignAllMaps) {
    const rules = G.MAPS[m.id];
    const row = document.createElement('label');
    row.className = `cm-row${rules ? '' : ' off'}`;
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'cm-cb'; cb.checked = campaignSelected.has(m.id);
    cb.dataset.mapId = m.id;
    cb.addEventListener('change', () => {
      if (cb.checked) campaignSelected.add(m.id);
      else if (campaignSelected.size > 3) campaignSelected.delete(m.id);
      else { cb.checked = true; return; }
      sendConfig();
    });
    row.innerHTML = `<span class="cm-year">${m.year}</span><span class="cm-name">${esc(rules?.name || m.name)}</span>`;
    row.prepend(cb);
    wrap.append(row);
  }

  // tiebreaker (altijd, niet selecteerbaar)
  const tbRules = G.MAPS[G.CAMPAIGN.tiebreaker];
  const tb = document.createElement('div');
  tb.className = 'cm-tb';
  tb.textContent = `⚑ ${tbRules?.name || 'Tunneler Classic'} — bij gelijkspel`;
  wrap.append(tb);

  // voeg het in op de plek van de maplijst (vóór de briefing)
  brief.before(wrap);
}

// START
$('lobby-start').addEventListener('click', () => { game.send({ t: 'start' }); $('lobby-start').blur(); });

// Config naar de server: kaart, grootte, rondes en instellingen
function sendConfig(mapOverride) {
  if (mapOverride && mapOverride !== game.mapId) {
    $('set-minimap').checked = G.minimapOn(G.MAPS[mapOverride]);
  }
  const settings = {};
  for (const [key] of Object.entries(G.LOBBY_SETTINGS)) {
    const el = document.getElementById(`set-${key}`);
    if (!el) continue;
    settings[key] = el.type === 'checkbox'
      ? Number(el.checked ? el.dataset.on : el.dataset.off)
      : Number(el.value);
  }
  const msg = {
    t: 'cfg',
    map: mapOverride || game.mapId,
    size: $('lobby-size').value,
    rounds: Number($('lobby-rounds').value),
    playerCount: Number($('lobby-playercount').value),
    gameMode: $('lobby-mode').value,
    settings,
    campaign: campaignOn,
  };
  if (campaignOn) msg.campaignMaps = campaignAllMaps.filter((m) => campaignSelected.has(m.id)).map((m) => m.id);
  if (game.bots) msg.bots = game.bots;
  game.send(msg);
}

// ---------- Oude bar-menu's (bewaard voor compatibiliteit, altijd verborgen) ----------
for (const m of G.MAP_MENU) {
  const built = Object.hasOwn(G.MAPS, m.id);
  $('map').add(new Option(`${m.year} · ${m.mission} — ${m.name}${built ? '' : ' (komt nog)'}`, m.id, false, false));
  $('map').options[$('map').options.length - 1].disabled = !built;
}
for (const [id, s] of Object.entries(G.MAP_SIZES)) $('size').add(new Option(`${s.label}${s.maxPlayers < G.MAX_PLAYERS ? ` (${s.maxPlayers} spelers)` : ''}`, id));
$('map').addEventListener('change', () => { sendConfig($('map').value); $('map').blur(); });
$('size').addEventListener('change', () => { sendConfig(); $('size').blur(); });
$('start').addEventListener('click', () => { game.send({ t: 'start' }); $('start').blur(); });

// STOP
$('stop').addEventListener('click', () => {
  $('stop').blur();
  if (game.status === 'left') location.reload();
  else if (game.me === game.host) game.send({ t: 'stop' });
  else game.leave();
});

// Volledig scherm
const root = document.documentElement;
const requestFull = root.requestFullscreen || root.webkitRequestFullscreen;
const fullElement = () => document.fullscreenElement || document.webkitFullscreenElement;
$('full').hidden = !requestFull;
$('full').addEventListener('click', async () => {
  $('full').blur();
  if (fullElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  try {
    await requestFull.call(root);
    await screen.orientation?.lock?.('landscape');
  } catch {}
});
const fullLabel = () => { $('full').querySelector('.label').textContent = fullElement() ? 'SCHERM VERKLEINEN' : 'VOLLEDIG SCHERM'; };
document.addEventListener('fullscreenchange', fullLabel);
document.addEventListener('webkitfullscreenchange', fullLabel);

// ---------- Weergave ----------
let style = '';
function showView() {
  const next = game.rules?.style || 'zomer';
  if (next === style) return false;
  style = next;
  view?.destroy();
  view = null;
  const canvas = document.createElement('canvas');
  canvas.id = 'game';
  $('game')?.remove();
  $('panel').prepend(canvas);
  document.body.dataset.style = next;
  import(`/styles/${next}.js`).then((mod) => {
    if (style === next) {
      view = mod.default(game);
      const lobbyZoom = Number($('set-zoom')?.value);
      if (Number.isFinite(lobbyZoom) && lobbyZoom > 0) view.setZoom(lobbyZoom);
      game.triggerMirage = () => view?.triggerMirage();
    }
  });
  return true;
}

addEventListener('keydown', (event) => {
  if (game.status !== 'playing' || (game.lobby && game.game.phase === 'lobby') || !view) return;
  const tag = event.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  // Backspace: shortkeys tonen/verbergen over de minikaart
  if (event.code === 'Backspace' && !event.repeat) { event.preventDefault(); toggleHotkeys(); return; }
  const delta = event.code === 'Digit9' || event.code === 'Numpad9' ? CAMERA_ZOOM.step
    : event.code === 'Digit0' || event.code === 'Numpad0' ? -CAMERA_ZOOM.step
      : 0;
  if (!delta) return;
  event.preventDefault();
  if (!event.repeat) view.zoomBy(delta);
});

// Shortkey-overlay over de minikaart (Backspace toggle)
function toggleHotkeys() {
  const el = $('hotkeys');
  if (!el) return;
  if (!el.hidden) { el.hidden = true; return; }
  const isHost = game.me === game.host;
  const hk = (key, label) => `<div class="hk"><kbd>${key}</kbd><span>${label}</span></div>`;
  const head = (t) => `<div class="hk-head">${t}</div>`;
  let h = hk('WASD / ←→↑↓', 'Rijden');
  h += hk('SPATIE', 'Schieten');
  h += hk('K', 'Zelfvernietiging');
  h += hk('H', 'Luchtspiegeling');
  h += hk('9 / 0', 'Zoom in/uit');
  if (isHost) {
    h += head('HOST');
    if (game.rules?.hazard?.levels) h += hk('B', 'Extra barrage'); // alleen op een kaart met bombardementen
    h += hk('O', G.FORCED_STORM.labels[game.rules?.style] ?? G.FORCED_STORM.labels.zomer);
    h += hk('M', 'Mist aan/uit (iedereen)');
    h += hk('N', 'Dag/nacht');
    h += hk('[ ]', 'Zon/maan draaien');
    h += hk(', .', 'Tanksnelheid −/+');
  }
  el.innerHTML = h;
  el.hidden = false;
}

// ---------- Lobby bijwerken ----------
let lastBriefMap = '';

function updateBriefing() {
  if (game.mapId === lastBriefMap) return;
  lastBriefMap = game.mapId;
  const rules = G.MAPS[game.mapId];
  if (!rules) { $('lobby-brief').innerHTML = ''; return; }
  const desc = rules.desc || {};
  const teams = G.teamsFor(rules);
  const tankA = teams?.[0]?.name || '?';
  const tankB = teams?.[1]?.name || '?';

  let h = `<h2>${rules.header || rules.name || ''}</h2>`;
  if (desc.setting) h += `<div class="desc">${esc(desc.setting)}</div>`;

  h += '<div class="st">TERREIN</div>';
  if (desc.terrain) h += `<div class="sb">${esc(desc.terrain)}</div>`;
  h += '<div class="lobby-chips">';
  for (const cls of Object.values(rules.classes || {})) {
    if (!cls.later) h += `<span class="lobby-chip"><span class="lobby-swatch" style="background:${cls.color}"></span>${esc(cls.label)}</span>`;
  }
  if (rules.rocks?.label) h += `<span class="lobby-chip"><span class="lobby-swatch" style="background:${rules.rocks.color}"></span>${esc(rules.rocks.label)}</span>`;
  if (rules.water?.label) h += `<span class="lobby-chip"><span class="lobby-swatch" style="background:${rules.water.color}"></span>${esc(rules.water.label)}</span>`;
  if (rules.vegetation?.label) h += `<span class="lobby-chip"><span class="lobby-swatch" style="background:${rules.vegetation.color}"></span>${esc(rules.vegetation.label)}</span>`;
  h += '</div>';

  h += '<div class="st">WEER</div>';
  if (desc.weather) h += `<div class="sb">${esc(desc.weather)}</div>`;

  if (desc.special) {
    h += '<div class="st">BIJZONDER</div>';
    h += `<div class="sb">${esc(desc.special)}</div>`;
  }

  h += `<div class="st">TANKS</div><div class="sb">${esc(tankA)} vs ${esc(tankB)}</div>`;
  $('lobby-brief').innerHTML = h;
}

function updatePlayers() {
  const el = $('lobby-players');
  let html = '';
  const isTeams = game.gameMode === 'teams';
  const isHost = game.me === game.host;
  const pc = game.playerCount || 2;
  const bots = game.bots || [];
  for (let id = 0; id < pc; id++) {
    const color = TEAM_COLORS[id] || TEAM_COLORS[0];
    const teamLabel = isTeams ? `<span class="lobby-team">${id % 2 === 0 ? 'A' : 'B'}</span> ` : '';
    const hasPlayer = game.tanks.has(id);
    const botLevel = bots[id] || null;
    if (hasPlayer && !botLevel) {
      // echte speler
      const name = game.names.get(id) || `Speler ${id + 1}`;
      const hostStar = id === game.host ? '★ ' : '';
      html += `<span class="lobby-player"><span class="lobby-dot" style="background:${color}"></span>${hostStar}${teamLabel}${esc(name)}</span>`;
    } else if (botLevel) {
      // bot
      const name = game.names.get(id) || 'Bot';
      const label = G.BOT.labels[botLevel] || botLevel;
      if (isHost) {
        html += `<span class="lobby-player"><span class="lobby-dot" style="background:${color}"></span>${teamLabel}`;
        html += `<select class="bot-select" data-slot="${id}">`;
        html += `<option value="">Leeg</option>`;
        for (const lv of G.BOT.levels) html += `<option value="${lv}"${lv === botLevel ? ' selected' : ''}>${G.BOT.labels[lv]}</option>`;
        html += `</select></span>`;
      } else {
        html += `<span class="lobby-player"><span class="lobby-dot" style="background:${color}"></span>${teamLabel}⚙ ${esc(name)} (${label})</span>`;
      }
    } else {
      // leeg slot
      if (isHost) {
        html += `<span class="lobby-player"><span class="lobby-dot" style="background:${color};opacity:0.3"></span>${teamLabel}`;
        html += `<select class="bot-select" data-slot="${id}">`;
        html += `<option value="" selected>Leeg</option>`;
        for (const lv of G.BOT.levels) html += `<option value="${lv}">${G.BOT.labels[lv]}</option>`;
        html += `</select></span>`;
      } else {
        html += `<span class="lobby-player" style="opacity:0.4"><span class="lobby-dot" style="background:${color};opacity:0.3"></span>${teamLabel}— leeg —</span>`;
      }
    }
  }
  el.innerHTML = html;
  // event listeners op de bot-dropdowns
  for (const sel of el.querySelectorAll('.bot-select')) {
    sel.onchange = () => {
      const bots = [];
      for (let i = 0; i < pc; i++) {
        const s = el.querySelector(`.bot-select[data-slot="${i}"]`);
        bots[i] = s ? (s.value || null) : (game.bots?.[i] || null);
      }
      game.send({ t: 'cfg', bots });
    };
  }
}

function syncLobbyControls(isHost) {
  // actieve kaart markeren
  for (const list of [$('lobby-map-list-tunneler'), $('lobby-map-list')]) {
    for (const item of list.children) {
      item.classList.toggle('active', item.dataset.id === game.mapId);
    }
  }
  // dropdowns syncen met de server
  if ($('lobby-size').value !== game.size) $('lobby-size').value = game.size;
  if ($('lobby-rounds').value !== String(game.rounds)) $('lobby-rounds').value = String(game.rounds);
  // spelers en modus syncen
  if ($('lobby-playercount').value !== String(game.playerCount)) $('lobby-playercount').value = String(game.playerCount);
  if ($('lobby-mode').value !== (game.gameMode || 'ffa')) $('lobby-mode').value = game.gameMode || 'ffa';
  syncPlayerDropdown();
  const players = game.tanks.size;
  for (const opt of $('lobby-size').options) opt.disabled = G.MAP_SIZES[opt.value].maxPlayers < players && opt.value !== game.size;
  // instellingen syncen (checkboxes en selects)
  for (const [key] of Object.entries(G.LOBBY_SETTINGS)) {
    const el = document.getElementById(`set-${key}`);
    const val = game.settings?.[key];
    if (!el || val === undefined) continue;
    if (el.type === 'checkbox') {
      el.checked = String(val) === el.dataset.on;
    } else {
      if (el.value !== String(val)) {
        el.value = String(val);
        const valSpan = el.parentElement?.querySelector('.range-val');
        const def = G.LOBBY_SETTINGS[key];
        if (valSpan && def?.unit) valSpan.textContent = `${val}${def.unit}`;
      }
    }
  }
  // campagne-toggle en mapselectie syncen (gasten volgen de host)
  const serverCampaign = !!game.campaignOn;
  let campaignChanged = false;
  if (campaignOn !== serverCampaign) {
    campaignOn = serverCampaign;
    $('lobby-campaign')?.classList.toggle('active', campaignOn);
    campaignChanged = true;
  }
  if (game.campaignMaps) {
    const serverSet = new Set(game.campaignMaps);
    if (campaignSelected.size !== serverSet.size || [...campaignSelected].some((id) => !serverSet.has(id))) {
      campaignSelected = serverSet;
      campaignChanged = true;
    }
  }
  if (campaignChanged) syncCampaignLobby();
  // zorg dat de layout altijd klopt (maps/briefing verborgen in campagnemodus)
  const maps = $('lobby-maps'), brief = $('lobby-brief');
  if (maps) maps.style.display = campaignOn ? 'none' : '';
  if (brief) brief.style.display = campaignOn ? 'none' : '';
  // in campagnemodus: rondes-selector verbergen (de campagne telt zelf)
  const rl = $('lobby-rounds-label');
  if (rl) rl.style.display = campaignOn ? 'none' : '';
  // host-klasse: gasten kunnen niets aanpassen
  $('lobby').classList.toggle('host', isHost);
}

// ---------- Titel en status ----------
function update() {
  if (game.status === 'left') { $('stop').textContent = 'OPNIEUW MEEDOEN'; $('stop').hidden = false; $('choose').hidden = true; $('lobby-start').hidden = true; return; }
  if (!game.mapId) return;
  const rules = game.rules || {}, players = game.tanks.size;
  const isHost = game.me === game.host;
  const inLobby = game.lobby && game.game.phase === 'lobby';

  // lobby of speelveld
  $('lobby').hidden = !inLobby;
  $('view').style.display = inLobby ? 'none' : '';
  $('choose').hidden = true; // bar-menu altijd verborgen, lobby neemt het over

  if (inLobby) {
    updateBriefing();
    updatePlayers();
    syncLobbyControls(isHost);
  }

  // titel
  const cp = game.campaign;
  const size = inLobby ? ` · ${G.MAP_SIZES[game.size]?.label.toLowerCase() ?? game.size}` : '';
  const header = `— ${rules.header || rules.name || ''}`;
  if ($('header').textContent !== header + size) { $('header').textContent = header + size; document.title = `BLITZKRIEG ${header}`; }
  $('header').hidden = false;

  $('lobby-start').hidden = !inLobby || !isHost;
  $('stop').hidden = !game.lobby || inLobby || game.status !== 'playing';
  if ($('map').value !== game.mapId) $('map').value = game.mapId;
  if ($('size').value !== game.size) $('size').value = game.size;
  for (const opt of $('size').options) opt.disabled = G.MAP_SIZES[opt.value].maxPlayers < players && opt.value !== game.size;

  // campagne-label in het speelveld
  const clabel = $('campaign-label');
  if (clabel) {
    if (cp && !inLobby) {
      const mapNum = cp.cur + 1;
      const total = cp.maps.length;
      const mapName = (G.MAPS[cp.maps[cp.cur]]?.name || '').toUpperCase();
      clabel.textContent = cp.tb && cp.cur === cp.maps.length - 1
        ? `BESLISSING — ${mapName}`
        : `MAP ${mapNum}/${total} — ${mapName}`;
      clabel.hidden = false;
    } else {
      clabel.hidden = true;
    }
  }

  // campagne-overlay: tussenstand bij mapwisseling (phase === 'over') en campagne-einde
  updateCampaignOverlay();

  if (game.message && game.tick < game.message.until) { $('info').textContent = game.message.text; return; }
  $('info').textContent = '';
}
setInterval(update, 500);

// Campagne-overlay: tussenstand tussen maps en eindscherm
let lastOverlayState = '';
function updateCampaignOverlay() {
  const el = $('campaign-overlay');
  if (!el) return;
  const cp = game.campaign;
  const phase = game.game?.phase;

  // toon de overlay als het spel 'over' is en er een campagne loopt
  if (!cp || phase !== 'over') { el.hidden = true; lastOverlayState = ''; return; }

  // voorkom herhaald opbouwen van dezelfde content
  const stateKey = `${cp.cur}-${phase}-${JSON.stringify(cp.scores)}`;
  if (stateKey === lastOverlayState) return;
  lastOverlayState = stateKey;

  const done = cp.cur >= cp.maps.length - 1;
  const isTiebreaker = cp.tb && cp.cur === cp.maps.length - 1;
  const scores = cp.scores || {};
  const maxScore = Math.max(0, ...Object.values(scores));
  const winners = Object.entries(scores).filter(([, v]) => v === maxScore);
  const tied = winners.length > 1;

  let h = '';
  if (done && !tied) {
    // campagne voorbij: eindscherm
    const winnerId = Number(winners[0][0]);
    const winnerName = game.names.get(winnerId) || `Speler ${winnerId + 1}`;
    h += `<div class="co-title">CAMPAGNE GEWONNEN</div>`;
    h += `<div class="co-winner">${esc(winnerName).toUpperCase()}</div>`;
  } else if (isTiebreaker) {
    h += `<div class="co-title">GELIJKSPEL</div>`;
    h += `<div class="co-sub">Beslissingsronde op ${esc(G.MAPS[G.CAMPAIGN.tiebreaker]?.name || 'Tunneler Classic')}</div>`;
  } else {
    // tussenstand
    const nextIdx = cp.cur + 1;
    const nextMapId = cp.maps[nextIdx];
    const nextName = G.MAPS[nextMapId]?.name || nextMapId;
    h += `<div class="co-title">TUSSENSTAND</div>`;
    h += `<div class="co-sub">Map ${cp.cur + 1} van ${cp.maps.length} gespeeld</div>`;
    if (nextMapId) h += `<div class="co-next">VOLGENDE: ${esc(nextName).toUpperCase()}</div>`;
  }

  // scores
  h += '<div class="co-scores">';
  for (const [id] of game.tanks) {
    const name = game.names.get(id) || `Speler ${id + 1}`;
    const pts = scores[id] ?? 0;
    const lead = pts === maxScore && pts > 0;
    h += `<div class="co-player"><span class="name">${esc(name)}</span><span class="pts${lead ? ' lead' : ''}">${pts}</span></div>`;
  }
  h += '</div>';

  // geschiedenis
  if (cp.history?.length) {
    h += '<div class="co-history">';
    for (const entry of cp.history) {
      const mapName = G.MAPS[entry.mapId]?.name || entry.mapId;
      const results = (entry.rounds || []).map((w) => {
        if (w === -1) return 'gelijk';
        return esc(game.names.get(w) || `Speler ${w + 1}`);
      }).join(', ');
      h += `<div class="ch-row"><span class="ch-map">${esc(mapName)}</span><span class="ch-result">${results || '—'}</span></div>`;
    }
    h += '</div>';
  }

  el.innerHTML = h;
  el.hidden = false;
}

// Simpele HTML-escaping
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
