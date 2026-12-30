// Computertegenstander: elk tick zet botThink() de input van een bot-tank, precies zoals een
// spelersbericht dat zou doen. Eerlijk zicht: de bot ziet alleen wat visibleCell() toelaat.
import * as G from '../shared/game.js';
import { BOT, BOT_NAMES, VISION, VIEW_CELLS } from '../shared/config.js';
import { visibleCell, lineOfSight } from '../shared/vision.js';
import { probeFootprint, FP_BLOCKED, stepCost } from '../shared/movement.js';

// ---------- Naamkeuze ----------
// Welke factienamen passen bij welke tanksleutel (ploeg A of B van de kaart)
const TANK_FACTION = {
  panther: 'german', t34: 'soviet', sherman: 'allied', comet: 'allied',
  landsverk: 'dutch', viper: 'neutral', kobalt: 'neutral',
};

export function pickBotName(room, slot) {
  const rules = room.rules || {};
  const side = slot % 2 === 0 ? 'A' : 'B';
  const tankKey = rules.tanks?.[side] || 'panther';
  const faction = TANK_FACTION[tankKey] || 'neutral';
  const pool = BOT_NAMES[faction] || BOT_NAMES.neutral;
  // vermijd dubbele namen: check wat al in gebruik is
  const used = new Set(room.tanks.filter(Boolean).map((t) => t.name));
  const free = pool.filter((n) => !used.has(n));
  return (free.length ? free : pool)[Math.floor(Math.random() * (free.length || pool.length))];
}

// ---------- Initialisatie ----------
export function initBot(t, level, room) {
  t.bot = {
    level,
    state: 'explore',       // explore | chase | attack | retreat
    target: null,            // {x, y} waar de bot naartoe rijdt
    enemy: null,             // id van de geziene vijand
    nextThink: 0,            // tick waarop de bot opnieuw nadenkt
    stuckX: t.x, stuckY: t.y, stuckCount: 0,
    dodgeDir: null,          // tijdelijke uitwijkrichting
    dodgeEnd: 0,
  };
}

// ---------- Hoofdfunctie: elke tick ----------
export function botThink(room, t) {
  if (!t.alive || !t.bot) return;
  const b = t.bot, tick = room.tick;
  const w = room.world;

  // Controleer of de bot vastloopt
  checkStuck(t, b, tick);

  // Tussen denkmomenten: houd de huidige input aan
  if (tick < b.nextThink && !b.dodgeDir) return;
  if (tick < b.nextThink && b.dodgeDir) {
    // uitwijken: blijf de dodge-richting volgen
    if (tick >= b.dodgeEnd) { b.dodgeDir = null; return; }
    applyDodge(t, b);
    return;
  }

  b.nextThink = tick + (BOT.reactionTicks[b.level] || 8);

  // Zicht: welke vijanden kan de bot zien?
  const enemies = findVisibleEnemies(room, t);
  const max = G.effectiveMax(room.settings);

  // Toestandsbepaling
  const fuelFrac = t.fuel / max.fuel;
  const shieldFrac = t.shield / max.shield;
  const needRetreat = fuelFrac < (BOT.retreatFuel[b.level] || 0.2) ||
                      shieldFrac < (BOT.retreatShield[b.level] || 0.25);

  if (needRetreat && hasBase(room, t)) {
    b.state = 'retreat';
    b.target = getBasePos(room, t);
    b.enemy = null;
  } else if (enemies.length > 0) {
    const closest = enemies.reduce((a, e) =>
      Math.hypot(e.x - t.x, e.y - t.y) < Math.hypot(a.x - t.x, a.y - t.y) ? e : a);
    const dist = Math.hypot(closest.x - t.x, closest.y - t.y);
    b.enemy = closest.id;
    if (dist < G.TANK_R * 4) {
      b.state = 'attack';
      b.target = { x: closest.x, y: closest.y };
    } else {
      b.state = 'chase';
      b.target = { x: closest.x, y: closest.y };
    }
  } else {
    b.state = 'explore';
    b.enemy = null;
    if (!b.target || Math.hypot(b.target.x - t.x, b.target.y - t.y) < 10) {
      b.target = randomTarget(room, t);
    }
  }

  // Zet de input op basis van de toestand
  const input = { dx: 0, dy: 0, fire: false };

  if (b.state === 'attack' && b.target) {
    // Richt op de vijand en schiet
    const aimDir = aimAtTarget(t, b.target, b.level);
    if (aimDir !== null) {
      const [adx, ady] = G.DIRS[aimDir];
      input.dx = adx; input.dy = ady;
      // schiet als we in de goede richting staan
      if (t.dir === aimDir && t.cooldown === 0 && t.ammo > 0) {
        input.fire = true;
      }
    }
  } else if (b.target) {
    // Rijd naar het doel
    const dir = steerToward(t, b.target, w, room);
    if (dir) { input.dx = dir[0]; input.dy = dir[1]; }
    // schiet opportunistisch als er een vijand in de vuurlijn staat
    if (enemies.length > 0 && t.cooldown === 0 && t.ammo > 0) {
      if (enemyInFireLine(t, enemies)) input.fire = true;
    }
  }

  t.input = input;
}

// ---------- Zicht ----------
function findVisibleEnemies(room, t) {
  const enemies = [];
  const radius = G.visionRadius(VIEW_CELLS.h, room.wx?.visionT ?? VISION.defaultT);
  const me = { x: t.x, y: t.y, ang: dirAngle(t.dir) };
  const smokes = room.hz?.smokes || [];
  for (const other of room.tanks) {
    if (!other || !other.alive || other.id === t.id) continue;
    if (other.buried) continue; // ingegraven tanks zijn onzichtbaar
    if (visibleCell(room.world.map, me, other.x, other.y, radius, smokes)) {
      enemies.push(other);
    }
  }
  return enemies;
}

// Rijrichting als hoek in radialen (y omlaag, 0 = noord)
function dirAngle(dir) {
  const [dx, dy] = G.DIRS[dir];
  return Math.atan2(dy, dx);
}

// ---------- Navigatie ----------
function steerToward(t, target, w, room) {
  const dx = target.x - t.x, dy = target.y - t.y;
  if (dx === 0 && dy === 0) return null;
  // Probeer de directe richting, daarna alternatieven
  const sdx = Math.sign(dx), sdy = Math.sign(dy);
  const candidates = buildCandidates(sdx, sdy);
  const others = room.tanks.filter((o) => o && o.alive && o.id !== t.id);
  for (const [cx, cy] of candidates) {
    const nx = t.x + cx, ny = t.y + cy;
    const cost = stepCost(w, nx, ny, t.dir);
    if (!cost) continue;
    // niet op een andere tank botsen
    if (others.some((o) => Math.abs(nx - o.x) <= 2 * G.TANK_R && Math.abs(ny - o.y) <= 2 * G.TANK_R)) continue;
    return [cx, cy];
  }
  return null;
}

// Geeft een gerangschikte lijst van richtingen: eerst de gewenste, dan varianten
function buildCandidates(sdx, sdy) {
  const dirs = [];
  if (sdx !== 0 && sdy !== 0) dirs.push([sdx, sdy]);
  if (sdx !== 0) dirs.push([sdx, 0]);
  if (sdy !== 0) dirs.push([0, sdy]);
  // flanken
  if (sdx !== 0 && sdy !== 0) {
    dirs.push([0, sdy], [sdx, 0]);
  }
  if (sdx === 0) dirs.push([1, sdy], [-1, sdy]);
  if (sdy === 0) dirs.push([sdx, 1], [sdx, -1]);
  // achteruit als noodgreep
  dirs.push([-sdx || 1, -sdy || 1]);
  // ontdubbelen
  const seen = new Set();
  return dirs.filter(([x, y]) => {
    if (x === 0 && y === 0) return false;
    const k = `${x},${y}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------- Richten en schieten ----------
// Kies de beste schietrichting naar het doel; aimAccuracy bepaalt of de bot de optimale kiest
function aimAtTarget(t, target, level) {
  const dx = target.x - t.x, dy = target.y - t.y;
  if (dx === 0 && dy === 0) return null;
  // Zoek de dichtstbijzijnde van de 8 richtingen
  const ang = Math.atan2(dy, dx);
  let bestDir = 0, bestDiff = Infinity;
  for (let d = 0; d < 8; d++) {
    const [rx, ry] = G.DIRS[d];
    const da = Math.atan2(ry, rx);
    let diff = Math.abs(ang - da);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;
    if (diff < bestDiff) { bestDiff = diff; bestDir = d; }
  }
  // aimAccuracy: soms mist de bot en kiest een richting ernaast
  const acc = BOT.aimAccuracy[level] || 0.7;
  if (Math.random() < acc) return bestDir;
  // één richting ernaast (links of rechts)
  return (bestDir + (Math.random() < 0.5 ? 1 : 7)) % 8;
}

// Staat er een vijand in de huidige vuurlijn (kijkrichting)?
function enemyInFireLine(t, enemies) {
  const [fdx, fdy] = G.DIRS[t.dir];
  for (const e of enemies) {
    const ex = e.x - t.x, ey = e.y - t.y;
    const dist = Math.hypot(ex, ey);
    if (dist < 3 || dist > 80) continue;
    // hoek tussen vuurlijn en vijand
    const dot = (ex * fdx + ey * fdy) / dist;
    if (dot > 0.9) return true; // binnen ~25°
  }
  return false;
}

// ---------- Vastlopen ----------
function checkStuck(t, b, tick) {
  if (t.x !== b.stuckX || t.y !== b.stuckY) {
    b.stuckX = t.x; b.stuckY = t.y; b.stuckCount = 0;
    return;
  }
  b.stuckCount++;
  const limit = BOT.stuckTicks[b.level] || 45;
  if (b.stuckCount >= limit) {
    b.stuckCount = 0;
    b.dodgeDir = randomDir();
    b.dodgeEnd = tick + 15;
    b.target = randomTarget({ world: { map: null } }, t); // nieuw doel
  }
}

function applyDodge(t, b) {
  const [dx, dy] = G.DIRS[b.dodgeDir];
  t.input = { dx, dy, fire: false };
}

function randomDir() {
  return Math.floor(Math.random() * 8);
}

// ---------- Doelen ----------
function randomTarget(room, t) {
  // willekeurige plek op de kaart (binnen de speelbare rand)
  const margin = G.BAND + 20;
  return {
    x: margin + Math.floor(Math.random() * (G.W - 2 * margin)),
    y: margin + Math.floor(Math.random() * (G.H - 2 * margin)),
  };
}

function hasBase(room, t) {
  if (room.rules?.noBases) return false;
  return !!room.world.bases[G.baseIndex(t.id, room.gameMode)];
}

function getBasePos(room, t) {
  const base = room.world.bases[G.baseIndex(t.id, room.gameMode)];
  return base ? { x: base.x, y: base.y } : { x: t.x, y: t.y };
}
