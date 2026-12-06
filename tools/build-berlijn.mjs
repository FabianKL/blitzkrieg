#!/usr/bin/env node
// Bouwt de vaste kaart Berlijn 1945 en schrijft het resultaat naar shared/maps/berlijn-data.json.
// Draai opnieuw als de spec verandert: node tools/build-berlijn.mjs
//
// De kaart is 300×240 cellen, seed 1945. Er is geen generator: dit script plaatst alles op
// vaste coördinaten volgens docs/Blitzkrieg spec map Berlijn 1945.md.

import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// --- shared imports (server-kant) ---
import {
  W, H, setMapSize, EMPTY as EMPTY_CELL, DIRT, ROCK, WATER, VEG, BUILDING, WALL, BASE,
  CLASS, BASE_W, BASE_H, DOOR_HALF, DOOR_CLEAR, ICE_BW, ICE_BH,
  mulberry32, makeNoise, indexVeg, inBounds, edgeBand,
} from '../shared/world.js';
import { T, BUILDINGS, BUILDING as BUILDING_CFG, INDESTRUCTIBLE, EDGE, ROW } from '../shared/config.js';
import { rleEncode, rleEncode16, toBase64 } from '../shared/codec.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// --- Constanten ---
const MAP_W = 300, MAP_H = 240;
const SEED = 1945;
const GRID = 15;         // rastermaat binnenstad: 12 blok + 3 straat
const BLOCK = 12;        // huizenblok
const STREET = 3;        // straatbreedte
const RING_THICK = 4;    // spoordijk dikte
const RING_R = 15;       // hoekstraal ring
const WATER_MARGIN = 2;  // kade langs water
const TRACK_MARGIN = 3;  // straat langs de dijk (binnenkant)
const ROAD_MARGIN = 3;   // vrije ruimte naast de oost-westas
const BUILDING_MARGIN = 3; // afstand tot vaste gebouwen
const BRIDGE_HEAD = 4;   // vrije ruimte bij brughoofden

// Initialiseer de kaartgrootte
setMapSize(MAP_W, MAP_H, edgeBand({ features: true }));
const N = W * H;

// --- Lagen ---
const map = new Uint8Array(N).fill(DIRT);
const terrain = new Uint8Array(N);  // wordt per zone ingevuld
const track = new Uint16Array(N);
const veg = new Uint16Array(N);
const scar = new Uint8Array(N);
const ice = new Uint8Array(ICE_BW * ICE_BH);

// vegHp: groeit dynamisch, we bouwen een array en converteren aan het eind
const vegHpList = [];
const vegCellsList = [];  // per veg-id de celindices

// buildingNames: veg-id → spritenaam
const buildingNames = {};

// rows: huizenrijen voor breukranden
const rows = [];

const rng = mulberry32(SEED);
const noise = makeNoise(SEED ^ 0x5bd1e995);

// --- Hulpfuncties ---
const idx = (x, y) => y * W + x;
const inMap = (x, y) => x >= 0 && x < W && y >= 0 && y < H;

// Alloceer een nieuw veg-id, retourneer het id (0-based)
function allocVeg(hp) {
  const id = vegHpList.length;
  vegHpList.push(hp);
  vegCellsList.push([]);
  return id;
}

// Plaats een rechthoekig gebouw op (x0,y0) met breedte w, hoogte h, spritenaam, hp
function placeBuilding(x0, y0, bw, bh, name, hp) {
  const id = allocVeg(hp);
  if (name) buildingNames[id] = name;
  for (let y = y0; y < y0 + bh; y++) {
    for (let x = x0; x < x0 + bw; x++) {
      if (!inMap(x, y)) continue;
      const i = idx(x, y);
      map[i] = BUILDING;
      veg[i] = id + 1; // veg is 1-based
      vegCellsList[id].push(i);
    }
  }
  return id;
}

// Plaats een boom op (cx,cy) als cirkel met straal r cellen
function placeTree(cx, cy, r, hp) {
  const id = allocVeg(hp);
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (!inMap(x, y)) continue;
      if (Math.hypot(x - cx, y - cy) > r) continue;
      const i = idx(x, y);
      if (map[i] !== DIRT) continue; // niet over water, gebouwen enz.
      map[i] = VEG;
      veg[i] = id + 1;
      vegCellsList[id].push(i);
    }
  }
  return id;
}

// ============================================================
// 1. TERREINZONES
// ============================================================
// Standaard: kasseien in de binnenstad, bosgrond west, akker oost, gras overig
// De terreinklassen: paved=0, hard=1, normal=2, soft=3
// Berlijn gebruikt: paved (kasseien/asfalt), normal (gras/park), soft (puin), hard (bosgrond)
// We zetten eerst alles op een basis en verfijnen per zone.

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = idx(x, y);
    if (x < 40) {
      terrain[i] = CLASS.hard; // bosgrond west
    } else if (x > 260) {
      terrain[i] = CLASS.normal; // akker oost (normal = gras/akker textuur)
    } else if (x >= 40 && x <= 260 && y >= 25 && y <= 215) {
      terrain[i] = CLASS.paved; // binnenstad kasseien
    } else {
      // buitengebied noord/zuid: mix akker en gras
      terrain[i] = y < 25 ? CLASS.normal : CLASS.normal;
    }
  }
}

// Tiergarten: gras
for (let y = 95; y <= 125; y++) {
  for (let x = 75; x <= 135; x++) {
    terrain[idx(x, y)] = CLASS.normal;
  }
}

// ============================================================
// 2. WATER (Spree, armen, Landwehrkanal)
// ============================================================
// Teken water als brede polylijnen

function strokePolyline(points, halfWidth, callback) {
  for (let k = 0; k < points.length - 1; k++) {
    const [ax, ay] = points[k], [bx, by] = points[k + 1];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const nx = -dy / len, ny = dx / len; // normaal
    const minX = Math.floor(Math.min(ax, bx) - halfWidth - 1);
    const maxX = Math.ceil(Math.max(ax, bx) + halfWidth + 1);
    const minY = Math.floor(Math.min(ay, by) - halfWidth - 1);
    const maxY = Math.ceil(Math.max(ay, by) + halfWidth + 1);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (!inMap(x, y)) continue;
        // projectie op het segment
        const px = x - ax, py = y - ay;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (len * len)));
        const cx = ax + t * dx, cy = ay + t * dy;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist <= halfWidth) callback(x, y);
      }
    }
  }
}

// Ronde eindkappen bij het begin/eind van een polyline
function strokePolylineRound(points, halfWidth, callback) {
  strokePolyline(points, halfWidth, callback);
  // ronde kappen op de eerste en laatste punt
  for (const [px, py] of [points[0], points[points.length - 1]]) {
    for (let y = Math.floor(py - halfWidth - 1); y <= Math.ceil(py + halfWidth + 1); y++) {
      for (let x = Math.floor(px - halfWidth - 1); x <= Math.ceil(px + halfWidth + 1); x++) {
        if (!inMap(x, y)) continue;
        if (Math.hypot(x - px, y - py) <= halfWidth) callback(x, y);
      }
    }
  }
}

const waterCells = new Uint8Array(N); // 1 = water, voor latere checks

// Spree hoofdloop
const spree = [[0,70],[60,68],[110,66],[130,72],[142,72],[160,74],[186,80]];
const spreeNa = [[210,88],[260,96],[300,100]];
const spreeFull = [...spree, ...spreeNa];
strokePolylineRound(spreeFull, 3, (x, y) => {
  const i = idx(x, y);
  map[i] = WATER; waterCells[i] = 1;
});

// Spree noordarm (rond Museumsinsel)
const spreeNoord = [[186,80],[196,78],[208,82],[210,88]];
strokePolylineRound(spreeNoord, 2, (x, y) => {
  const i = idx(x, y);
  map[i] = WATER; waterCells[i] = 1;
});

// Spree zuidarm
const spreeZuid = [[186,80],[190,95],[204,96],[210,88]];
strokePolylineRound(spreeZuid, 2, (x, y) => {
  const i = idx(x, y);
  map[i] = WATER; waterCells[i] = 1;
});

// Landwehrkanal
const kanal = [[0,150],[60,150],[110,142],[140,140],[175,142],[205,135]];
strokePolylineRound(kanal, 2, (x, y) => {
  const i = idx(x, y);
  map[i] = WATER; waterCells[i] = 1;
});

// ============================================================
// 3. S-BAHN-RING (spoordijk)
// ============================================================
// Rechthoek x 40-260, y 25-215, afgeronde hoeken r=15, 4 cellen dik
// De spoordijk is DIRT met terrein hard (berijdbaar, 70% snelheid).
// We markeren de cellen als spoordijk door ze in een spoor-data structuur te zetten.

const ringCells = new Uint8Array(N); // 1 = op de ring

function isOnRing(x, y) {
  // De ring is de rand van een afgeronde rechthoek
  const x0 = 40, y0 = 25, x1 = 260, y1 = 215, r = RING_R, thick = RING_THICK;
  // Afstand tot de rand van de afgeronde rechthoek
  // Binnenrand en buitenrand
  const inner = thick / 2;
  const outer = thick / 2;

  // Signed distance tot de afgeronde rechthoek (midden van de strook)
  // Het midden van de strook: x0+thick/2 .. x1-thick/2, y0+thick/2 .. y1-thick/2
  const mx0 = x0 + thick / 2, my0 = y0 + thick / 2;
  const mx1 = x1 - thick / 2, my1 = y1 - thick / 2;
  const mr = r - thick / 2; // straal van de middenrand

  // Signed distance tot de afgeronde rechthoek (midden)
  let dx = Math.max(mx0 - x, x - mx1, 0);
  let dy = Math.max(my0 - y, y - my1, 0);

  // In de hoeken: afstand tot de hoekpunt
  let dist;
  if (dx > 0 && dy > 0) {
    // In de hoekzone
    dist = Math.hypot(dx, dy) - mr;
  } else if (dx > 0) {
    dist = dx - mr;
  } else if (dy > 0) {
    dist = dy - mr;
  } else {
    // Binnen de rechthoek: negatieve afstand tot de rand
    dist = -Math.min(x - mx0, mx1 - x, y - my0, my1 - y);
  }
  // Maar we willen de afstand tot de RAND van de afgeronde rechthoek, niet de binnenkant
  // De ring is de buitenrand; afstand tot de rand = |signed distance tot de rand|
  // Laten we het simpeler doen: de afgeronde rechthoek zelf
  // Ring buitenrand: afgeronde rect (x0, y0, x1, y1, r)
  // Ring binnenrand: afgeronde rect (x0+thick, y0+thick, x1-thick, y1-thick, max(0, r-thick))
  return isInRoundedRect(x, y, x0, y0, x1, y1, r) &&
         !isInRoundedRect(x, y, x0 + thick, y0 + thick, x1 - thick, y1 - thick, Math.max(0, r - thick));
}

function isInRoundedRect(px, py, x0, y0, x1, y1, r) {
  // Is het punt (px,py) binnen de afgeronde rechthoek?
  if (px < x0 || px > x1 || py < y0 || py > y1) return false;
  // Check de hoeken
  const corners = [
    [x0 + r, y0 + r], // linksboven
    [x1 - r, y0 + r], // rechtsboven
    [x0 + r, y1 - r], // linksonder
    [x1 - r, y1 - r], // rechtsonder
  ];
  for (const [cx, cy] of corners) {
    // Zijn we in het hoekgebied?
    const inCorner = (px < x0 + r && py < y0 + r && cx === corners[0][0] && cy === corners[0][1]) ||
                     (px > x1 - r && py < y0 + r && cx === corners[1][0] && cy === corners[1][1]) ||
                     (px < x0 + r && py > y1 - r && cx === corners[2][0] && cy === corners[2][1]) ||
                     (px > x1 - r && py > y1 - r && cx === corners[3][0] && cy === corners[3][1]);
    if (inCorner && Math.hypot(px - cx, py - cy) > r) return false;
  }
  return true;
}

// Teken de ring
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (isOnRing(x, y)) {
      const i = idx(x, y);
      if (map[i] === WATER) continue; // water gaat voor (daar komt een spoorbrug)
      map[i] = DIRT;
      terrain[i] = CLASS.hard; // spoordijk: hard terrein, 80% snelheid
      ringCells[i] = 1;
    }
  }
}

// Spoorlijnen naar de rand (noord en zuid)
const railX = 150, railThick = RING_THICK;
for (let y = 0; y < 25; y++) { // noord: van de rand tot de ring
  for (let x = railX - railThick / 2; x < railX + railThick / 2; x++) {
    const i = idx(x, y);
    map[i] = DIRT;
    terrain[i] = CLASS.hard;
    ringCells[i] = 1;
  }
}
for (let y = 216; y < H; y++) { // zuid: van de ring tot de rand
  for (let x = railX - railThick / 2; x < railX + railThick / 2; x++) {
    const i = idx(x, y);
    map[i] = DIRT;
    terrain[i] = CLASS.hard;
    ringCells[i] = 1;
  }
}

// Spoordata voor de view (polylijnen van het midden van de ring)
const spoorPaths = [];
// Ring middenlijn: de 4 rechte stukken + 4 hoeken
const rx0 = 40, ry0 = 25, rx1 = 260, ry1 = 215, rr = RING_R;
const mid = RING_THICK / 2; // offset naar het midden
// Genereer de middenlijn van de ring als een enkele polyline met afgeronde hoeken
function ringMidline() {
  const pts = [];
  const cx0 = rx0 + rr, cy0 = ry0 + rr; // middelpunt LB hoek
  const cx1 = rx1 - rr, cy1 = ry1 - rr;
  const mr = rr - mid; // straal middenlijn

  // Start linksboven, ga met de klok mee
  // Bovenkant (links naar rechts)
  pts.push([cx0, ry0 + mid]);
  pts.push([cx1, ry0 + mid]);
  // Hoek rechtsboven
  for (let a = -Math.PI / 2; a <= 0; a += Math.PI / 16) {
    pts.push([cx1 + mr * Math.cos(a), cy0 + mr * Math.sin(a)]);
  }
  // Rechterkant (boven naar onder)
  pts.push([rx1 - mid, cy0]);
  pts.push([rx1 - mid, cy1]);
  // Hoek rechtsonder
  for (let a = 0; a <= Math.PI / 2; a += Math.PI / 16) {
    pts.push([cx1 + mr * Math.cos(a), cy1 + mr * Math.sin(a)]);
  }
  // Onderkant (rechts naar links)
  pts.push([cx1, ry1 - mid]);
  pts.push([cx0, ry1 - mid]);
  // Hoek linksonder
  for (let a = Math.PI / 2; a <= Math.PI; a += Math.PI / 16) {
    pts.push([cx0 + mr * Math.cos(a), cy1 + mr * Math.sin(a)]);
  }
  // Linkerkant (onder naar boven)
  pts.push([rx0 + mid, cy1]);
  pts.push([rx0 + mid, cy0]);
  // Hoek linksboven
  for (let a = Math.PI; a <= Math.PI * 1.5; a += Math.PI / 16) {
    pts.push([cx0 + mr * Math.cos(a), cy0 + mr * Math.sin(a)]);
  }
  // Sluit de lus
  pts.push([cx0, ry0 + mid]);
  return pts;
}
spoorPaths.push(ringMidline());
// Spoorlijn noord
spoorPaths.push([[railX, 0], [railX, ry0 + mid]]);
// Spoorlijn zuid
spoorPaths.push([[railX, ry1 - mid], [railX, H]]);

const spoor = { paths: spoorPaths, width: RING_THICK };

// ============================================================
// 4. BRUGGEN
// ============================================================
// Stadsbruggen over de Spree en het Landwehrkanal, plus spoorbruggen

// Hulpfunctie: zoek de y-waarde van het water op een x-positie (lineair interpoleren op de polyline)
function waterYAt(polyline, xPos) {
  for (let k = 0; k < polyline.length - 1; k++) {
    const [ax, ay] = polyline[k], [bx, by] = polyline[k + 1];
    if ((ax <= xPos && bx >= xPos) || (bx <= xPos && ax >= xPos)) {
      const t = (xPos - ax) / (bx - ax);
      return ay + t * (by - ay);
    }
  }
  return null;
}

const bridgeList = []; // voor het world-object

// Brug plaatsen: verticaal (haaks op water), van boven naar onder
function placeBridge(bx, waterY, halfWidth, waterHalfW, kind) {
  // De brug loopt verticaal, gecentreerd op (bx, waterY)
  // Lengte: waterHalfW + 3 cellen aan elke kant (op de oever)
  const by0 = Math.floor(waterY - waterHalfW - 3);
  const by1 = Math.ceil(waterY + waterHalfW + 3);
  const bx0 = Math.floor(bx - halfWidth / 2);
  const bx1 = bx0 + halfWidth - 1;

  const cells = [];
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      if (!inMap(x, y)) continue;
      const i = idx(x, y);
      if (map[i] === WATER) {
        map[i] = DIRT;
        terrain[i] = CLASS.paved;
      }
      cells.push(i);
    }
  }

  // Bridge object
  const bridge = {
    x0: bx0, y0: by0, x1: bx1, y1: by1,
    cells: cells.length, list: cells,
    a: [bx0 + halfWidth / 2, by0 - 0.5],
    z: [bx0 + halfWidth / 2, by1 + 0.5],
    w: halfWidth, ice: false,
  };
  if (kind) bridge.kind = kind;
  bridgeList.push(bridge);
  return bridge;
}

// Brugbreedte: minstens 2*TANK_R+2 zodat een tank (voetafdruk 2*TANK_R+1) er overheen past
const BW = 10; // stadsbrug: 10 cellen breed, dekt de hele rivier

// Stadsbruggen (kind: 'stad')
// Spree
const spreeY95 = waterYAt(spreeFull, 95);
placeBridge(95, spreeY95, BW, 3, 'stad');      // Spreebrug west
const spreeY143 = waterYAt(spreeFull, 143);
placeBridge(143, spreeY143, BW, 3, 'stad');     // Moltkebrücke
const spreeY214 = waterYAt(spreeNa, 214) ?? waterYAt(spreeFull, 214);
placeBridge(214, spreeY214, BW, 3, 'stad');     // Spreebrug oost
const spreeY245 = waterYAt(spreeFull, 245);
placeBridge(245, spreeY245, BW, 3, 'stad');     // Spreebrug buitenwijk

// Landwehrkanal
const kanalY95 = waterYAt(kanal, 95);
placeBridge(95, kanalY95, BW, 2, 'stad');       // Kanaalbrug west
const kanalY136 = waterYAt(kanal, 136);
placeBridge(136, kanalY136, BW, 2, 'stad');     // Kanaalbrug Potsdamer Platz
const kanalY190 = waterYAt(kanal, 190);
placeBridge(190, kanalY190, BW, 2, 'stad');     // Kanaalbrug oost

// Spoorbruggen (kind: 'spoor')
// West, Spree: ring bij x=40 kruist Spree bij y≈69
const spreeYRingW = waterYAt(spreeFull, 40);
placeBridge(40, spreeYRingW, BW, 3, 'spoor');
// West, kanaal: ring bij x=40 kruist kanaal bij y≈150
const kanalYRingW = waterYAt(kanal, 40);
placeBridge(40, kanalYRingW, BW, 2, 'spoor');
// Oost, Spree: ring bij x=260 kruist Spree bij y≈96
const spreeYRingE = waterYAt(spreeFull, 260);
placeBridge(260, spreeYRingE, BW, 3, 'spoor');

// ============================================================
// 5. WEGEN (middellijnen voor de view)
// ============================================================
// Oost-westas: y 106-110 (midden y=108), van x=42 tot x=140 (Brandenburger Tor)
// Unter den Linden: y 106-110, van x=144 tot x=188
// Breedte 4 cellen, middenberm 1 cel

const roads = [];
// Oost-westas
roads.push({ path: [[42, 108], [140, 108]], width: 4, class: 'paved' });
// Unter den Linden
roads.push({ path: [[144, 108], [188, 108]], width: 4, class: 'paved' });

// Teken de asfaltstrook op de kaart
function drawRoad(path, halfW) {
  strokePolyline(path, halfW, (x, y) => {
    const i = idx(x, y);
    if (map[i] === DIRT) terrain[i] = CLASS.paved;
  });
}
drawRoad([[42, 108], [140, 108]], 2);
drawRoad([[144, 108], [188, 108]], 2);
// Middenberm (1 cel breed, gras)
for (let x = 42; x <= 140; x++) { terrain[idx(x, 108)] = CLASS.normal; }
for (let x = 144; x <= 188; x++) { terrain[idx(x, 108)] = CLASS.normal; }

// ============================================================
// 6. BASES
// ============================================================
// Duitse basis: (20, 120), Sovjet: (280, 120)
const bases = [
  { x: 20, y: 120 },   // Duitsers (west, Panther)
  { x: 280, y: 120 },  // Sovjets (oost, T-34)
];

// Teken de bases (muur + deur) net als drawBases in mapgen.js
// Maar zonder de clearance-logica (vaste kaart: de omgeving is al goed)
for (let bi = 0; bi < bases.length; bi++) {
  const b = bases[bi];
  const x0 = b.x - (BASE_W >> 1), y0 = b.y - (BASE_H >> 1);
  // Ruim obstakels rond de basis op
  for (let y = y0 - 10; y < y0 + BASE_H + 10; y++) {
    for (let x = x0 - 10; x < x0 + BASE_W + 10; x++) {
      if (!inMap(x, y)) continue;
      const i = idx(x, y);
      if (map[i] === ROCK || map[i] === VEG || map[i] === BUILDING) {
        const dx = Math.max(x0 - x, 0, x - (x0 + BASE_W - 1));
        const dy = Math.max(y0 - y, 0, y - (y0 + BASE_H - 1));
        if (Math.hypot(dx, dy) < 5 + noise(x / 5, y / 5) * 7) {
          map[i] = DIRT;
          veg[i] = 0;
        }
      }
    }
  }
  // Uitrijstrook
  for (const [doorY, dir] of [[y0, -1], [y0 + BASE_H - 1, 1]]) {
    for (let d = 1; d <= DOOR_CLEAR; d++) {
      const y = doorY + dir * d;
      const half = 7 + d * 0.45 + noise(b.x / 4 + d / 5, doorY / 4) * 3;
      for (let x = Math.floor(b.x - half - 2); x <= b.x + half + 2; x++) {
        if (!inMap(x, y)) continue;
        const i = idx(x, y);
        if (map[i] === ROCK || map[i] === VEG || map[i] === BUILDING) {
          if (Math.abs(x - b.x) < half + noise(x / 3, y / 3) * 1.5) {
            map[i] = DIRT;
            veg[i] = 0;
          }
        }
      }
    }
  }
  // Basiscellen
  for (let y = y0; y < y0 + BASE_H; y++) {
    for (let x = x0; x < x0 + BASE_W; x++) {
      const edgeX = x === x0 || x === x0 + BASE_W - 1;
      const edgeY = y === y0 || y === y0 + BASE_H - 1;
      const door = edgeY && !edgeX && Math.abs(x - b.x) <= DOOR_HALF;
      map[idx(x, y)] = (edgeX || edgeY) && !door ? WALL + bi : BASE + bi;
      veg[idx(x, y)] = 0;
    }
  }
}

// ============================================================
// 7. VASTE GEBOUWEN
// ============================================================
// Elk gebouw krijgt een veg-id en een buildingNames-entry

const HP = BUILDING_CFG.hp; // 4

// Reichstag: x 136-150, y 80-90 → 14×10
placeBuilding(136, 80, 14, 10, 'reichstag', HP);

// Brandenburger Tor: x 140-143, y 103-113 → positie 140,103 als 10×3 90° gedraaid = 3×10 op de kaart
// "10 × 3, 90° gedraaid" → op de kaart is dat 3 breed, 10 hoog
placeBuilding(140, 103, 3, 10, 'brandenburger-tor', HP);

// Regeringsgebouw: x 150-166, y 114-120 → 16×6
placeBuilding(150, 114, 16, 6, 'regering', HP);

// Flakturm: x 66-74, y 120-128 → 8×8, onverwoestbaar
placeBuilding(66, 120, 8, 8, 'flakturm', INDESTRUCTIBLE);

// Museumsinsel: x 192-204, y 82-92 → 12×10
placeBuilding(192, 82, 12, 10, 'museumsinsel', HP);

// Kantoorblok noord: x 218-230, y 53-58 → 12×5
placeBuilding(218, 53, 12, 5, 'kantoorblok', HP);

// Kantoorblok oost: x 234-239, y 60-72 → 12×5 90° gedraaid = 5×12 op de kaart
// "12 × 5, 90° gedraaid" → 5 breed, 12 hoog
placeBuilding(234, 60, 5, 12, 'kantoorblok', HP);

// ============================================================
// 8. SCHUREN
// ============================================================
// 4 schuren in het buitengebied, 7×9 cellen
const schuren = [
  { cx: 110, cy: 12, rot: 0 },     // Noord
  { cx: 190, cy: 228, rot: 90 },   // Zuid
  { cx: 285, cy: 55, rot: 0 },     // Noordoost
  { cx: 285, cy: 185, rot: 90 },   // Zuidoost
];
for (const s of schuren) {
  const [bw, bh] = s.rot === 90 ? [9, 7] : [7, 9]; // 90° draait de maten om
  const x0 = Math.round(s.cx - bw / 2), y0 = Math.round(s.cy - bh / 2);
  placeBuilding(x0, y0, bw, bh, 'berlijn-schuur', HP);
}

// ============================================================
// 9. FORBIDDEN ZONES (voor huizenblokken)
// ============================================================
// Markeer cellen waar geen huizenblok mag staan

const forbidden = new Uint8Array(N);

// Water + kade
for (let i = 0; i < N; i++) {
  if (waterCells[i]) {
    const x = i % W, y = (i / W) | 0;
    for (let dy = -WATER_MARGIN; dy <= WATER_MARGIN; dy++) {
      for (let dx = -WATER_MARGIN; dx <= WATER_MARGIN; dx++) {
        if (inMap(x + dx, y + dy)) forbidden[idx(x + dx, y + dy)] = 1;
      }
    }
  }
}

// Spoordijk binnenkant + marge
for (let i = 0; i < N; i++) {
  if (ringCells[i]) {
    const x = i % W, y = (i / W) | 0;
    for (let dy = -TRACK_MARGIN; dy <= TRACK_MARGIN; dy++) {
      for (let dx = -TRACK_MARGIN; dx <= TRACK_MARGIN; dx++) {
        if (inMap(x + dx, y + dy)) forbidden[idx(x + dx, y + dy)] = 1;
      }
    }
  }
}

// Oost-westas en Unter den Linden + marge
for (let x = 42; x <= 188; x++) {
  for (let y = 106 - ROAD_MARGIN; y <= 110 + ROAD_MARGIN; y++) {
    if (inMap(x, y)) forbidden[idx(x, y)] = 1;
  }
}

// Tiergarten
for (let y = 95; y <= 125; y++) {
  for (let x = 75; x <= 135; x++) {
    forbidden[idx(x, y)] = 1;
  }
}

// Potsdamer Platz
for (let y = 126; y <= 136; y++) {
  for (let x = 130; x <= 142; x++) {
    forbidden[idx(x, y)] = 1;
  }
}

// Alexanderplatz
for (let y = 60; y <= 74; y++) {
  for (let x = 218; x <= 232; x++) {
    forbidden[idx(x, y)] = 1;
  }
}

// Vaste gebouwen + marge
for (let i = 0; i < N; i++) {
  if (map[i] === BUILDING || map[i] >= WALL) {
    const x = i % W, y = (i / W) | 0;
    for (let dy = -BUILDING_MARGIN; dy <= BUILDING_MARGIN; dy++) {
      for (let dx = -BUILDING_MARGIN; dx <= BUILDING_MARGIN; dx++) {
        if (inMap(x + dx, y + dy)) forbidden[idx(x + dx, y + dy)] = 1;
      }
    }
  }
}

// Brughoofden
for (const br of bridgeList) {
  for (let y = br.y0 - BRIDGE_HEAD; y <= br.y1 + BRIDGE_HEAD; y++) {
    for (let x = br.x0 - BRIDGE_HEAD; x <= br.x1 + BRIDGE_HEAD; x++) {
      if (inMap(x, y)) forbidden[idx(x, y)] = 1;
    }
  }
}

// Bases + beschermde zone
for (const b of bases) {
  const x0 = b.x - (BASE_W >> 1) - 5, y0 = b.y - (BASE_H >> 1) - 5;
  const x1 = b.x + (BASE_W >> 1) + 5, y1 = b.y + (BASE_H >> 1) + 5;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (inMap(x, y)) forbidden[idx(x, y)] = 1;
    }
  }
}

// ============================================================
// 10. HUIZENBLOKKEN IN HET RASTER
// ============================================================
// Raster begint bij (40, 25), stap 15, blok 12×12

const gridX0 = 40, gridY0 = 25;
const blockRng = mulberry32(SEED ^ 0xBE41_1945);

function canPlaceBlock(gx, gy) {
  const x0 = gx, y0 = gy;
  for (let y = y0; y < y0 + BLOCK; y++) {
    for (let x = x0; x < x0 + BLOCK; x++) {
      if (!inMap(x, y)) return false;
      if (forbidden[idx(x, y)]) return false;
      const cell = map[idx(x, y)];
      if (cell !== DIRT) return false;
    }
  }
  return true;
}

const placedBlocks = []; // { x0, y0, vegId }

for (let gy = gridY0; gy + BLOCK <= gridY0 + (MAP_H - gridY0); gy += GRID) {
  for (let gx = gridX0; gx + BLOCK <= gridX0 + (260 - gridX0); gx += GRID) {
    if (!canPlaceBlock(gx, gy)) continue;
    // Kies variant en draaiing
    const variant = Math.floor(blockRng() * 3) + 1;
    const name = `berlijn-huizenblok-0${variant}`;
    const id = placeBuilding(gx, gy, BLOCK, BLOCK, name, HP);
    placedBlocks.push({ x0: gx, y0: gy, vegId: id });
  }
}

// ============================================================
// 11. HUIZENRIJEN in gaten
// ============================================================
// Waar een volledig blok niet past, maar een strook langs een straat wel

const ROW_PART = ROW.partSize; // 6 cellen per deel
const rowRng = mulberry32(SEED ^ 0xA0_1945);

function canPlaceRow(x0, y0, w, h) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (!inMap(x, y)) return false;
      if (forbidden[idx(x, y)]) return false;
      if (map[idx(x, y)] !== DIRT) return false;
    }
  }
  return true;
}

function placeRowHorizontal(x0, y0, parts, axis) {
  // Horizontale rij: elk deel is ROW_PART × ROW_PART, naast elkaar in x
  const row = { parts: [], origins: [], versions: [], axis: axis || 'x', partSize: ROW_PART };
  for (let p = 0; p < parts; p++) {
    const px = x0 + p * ROW_PART;
    const version = Math.floor(rowRng() * 3) + 1;
    const pos = p === 0 ? 'begin' : p === parts - 1 ? 'eind' : 'midden';
    const name = `berlijn-rij-0${version}-${pos}`;
    const id = placeBuilding(px, y0, ROW_PART, ROW_PART, name, HP);
    row.parts.push(id);
    row.origins.push([px, y0]);
    row.versions.push(version);
  }
  rows.push(row);
  return row;
}

function placeRowVertical(x0, y0, parts, axis) {
  const row = { parts: [], origins: [], versions: [], axis: axis || 'y', partSize: ROW_PART };
  for (let p = 0; p < parts; p++) {
    const py = y0 + p * ROW_PART;
    const version = Math.floor(rowRng() * 3) + 1;
    const pos = p === 0 ? 'begin' : p === parts - 1 ? 'eind' : 'midden';
    const name = `berlijn-rij-0${version}-${pos}`;
    const id = placeBuilding(x0, py, ROW_PART, ROW_PART, name, HP);
    row.parts.push(id);
    row.origins.push([x0, py]);
    row.versions.push(version);
  }
  rows.push(row);
  return row;
}

// Scan het raster voor plekken waar een rij past
// Horizontale rijen: langs de oost-westas, kades, etc.
// Probeer rijen te plaatsen in de resterende ruimte van het raster
for (let gy = gridY0; gy + ROW_PART <= gridY0 + (ry1 - gridY0); gy += GRID) {
  for (let gx = gridX0; gx + ROW_PART <= gridX0 + (rx1 - gridX0); gx += GRID) {
    // Sla posities over waar al een blok staat
    if (map[idx(gx, gy)] === BUILDING) continue;

    // Probeer een horizontale rij (maximale lengte die past)
    let maxParts = 0;
    for (let p = 0; p < 4; p++) {
      const px = gx + p * ROW_PART;
      if (!canPlaceRow(px, gy, ROW_PART, ROW_PART)) break;
      maxParts = p + 1;
    }
    if (maxParts >= 2) {
      placeRowHorizontal(gx, gy, maxParts);
      // Markeer de cellen als forbidden voor verdere rijen
      for (let y = gy; y < gy + ROW_PART; y++) {
        for (let x = gx; x < gx + maxParts * ROW_PART; x++) {
          if (inMap(x, y)) forbidden[idx(x, y)] = 1;
        }
      }
      continue;
    }

    // Probeer een verticale rij
    maxParts = 0;
    for (let p = 0; p < 4; p++) {
      const py = gy + p * ROW_PART;
      if (!canPlaceRow(gx, py, ROW_PART, ROW_PART)) break;
      maxParts = p + 1;
    }
    if (maxParts >= 2) {
      placeRowVertical(gx, gy, maxParts);
      for (let y = gy; y < gy + maxParts * ROW_PART; y++) {
        for (let x = gx; x < gx + ROW_PART; x++) {
          if (inMap(x, y)) forbidden[idx(x, y)] = 1;
        }
      }
    }
  }
}

// ============================================================
// 12. BOMEN (Tiergarten en westers bos)
// ============================================================
const treeRng = mulberry32(SEED ^ 0x7EE_1945);
const treeHp = 2; // berlijn-loof en berlijn-den: 2 treffers
let treeCount = 0;

// Bomen niet te dicht bij bases (uitrijstrook DOOR_CLEAR + marge)
const treeNearBase = (x, y) => bases.some(b => {
  const bx0 = b.x - (BASE_W >> 1), by0 = b.y - (BASE_H >> 1);
  const bx1 = bx0 + BASE_W, by1 = by0 + BASE_H;
  return x >= bx0 - 3 && x <= bx1 + 3 && y >= by0 - DOOR_CLEAR - 3 && y <= by1 + DOOR_CLEAR + 3;
});

// Tiergarten: loofbomen verspreid in het parkgebied
// (forbidden blokkeert huizenblokken, niet bomen — park is juist voor bomen)
for (let attempts = 0; attempts < 5000 && treeCount < 120; attempts++) {
  const tx = 76 + treeRng() * 59;  // x 76-135
  const ty = 96 + treeRng() * 28;  // y 96-124
  const x = Math.round(tx), y = Math.round(ty);
  if (!inMap(x, y)) continue;
  const i = idx(x, y);
  if (map[i] !== DIRT || treeNearBase(x, y)) continue;
  // Niet te dicht bij een andere boom (straal ~3 cellen)
  let tooClose = false;
  for (let dy = -3; dy <= 3 && !tooClose; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (inMap(x + dx, y + dy) && map[idx(x + dx, y + dy)] === VEG) { tooClose = true; break; }
    }
  }
  if (tooClose) continue;
  placeTree(x, y, 2 + treeRng() * 1.5, treeHp);
  treeCount++;
}

// Westers bos: dennenbomen in het buitengebied west (x < 40)
let forestCount = 0;
for (let attempts = 0; attempts < 3000 && forestCount < 80; attempts++) {
  const tx = 2 + treeRng() * 36;   // x 2-38
  const ty = 2 + treeRng() * (H - 4);
  const x = Math.round(tx), y = Math.round(ty);
  if (!inMap(x, y)) continue;
  const i = idx(x, y);
  if (map[i] !== DIRT || treeNearBase(x, y)) continue;
  let tooClose = false;
  for (let dy = -5; dy <= 5 && !tooClose; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      if (inMap(x + dx, y + dy) && map[idx(x + dx, y + dy)] === VEG) { tooClose = true; break; }
    }
  }
  if (tooClose) continue;
  placeTree(x, y, 2 + treeRng() * 2, treeHp);
  forestCount++;
}

console.log(`Bomen: ${treeCount} Tiergarten, ${forestCount} westers bos`);

// ============================================================
// 13. BORDER (randzone)
// ============================================================
const border = new Uint8Array(N);
const band = edgeBand({ features: true });
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (x < band || y < band || x >= W - band || y >= H - band) {
      border[idx(x, y)] = 1;
    }
  }
}

// ============================================================
// 14. VEGCELLS en VEGHP finaliseren
// ============================================================
const vegHp = Uint8Array.from(vegHpList);

// ============================================================
// 15. WORLD OBJECT SAMENSTELLEN
// ============================================================
const world = {
  map, terrain, track, veg, vegHp, scar, ice,
  bases,
  fields: [],  // brandstof/munitie depots — Berlijn heeft er geen
  mines: [],
  border,
  landmarks: [],
  zone: new Uint8Array(N), // beschermde zones (leeg voor vaste kaart)
  rivers: [],  // wordt niet gebruikt door de view (water staat al in map[])
  roads,
  bridges: bridgeList,
  villages: [],
  spoor,
  rows,
  buildingNames,
};

// indexVeg voor de vegCells (wordt door de server gebruikt)
world.vegCells = Array.from(vegHp, () => []);
for (let i = 0; i < veg.length; i++) {
  if (veg[i]) world.vegCells[veg[i] - 1].push(i);
}

// ============================================================
// 16. SERIALISEREN EN WEGSCHRIJVEN
// ============================================================
const output = {
  w: MAP_W,
  h: MAP_H,
  seed: SEED,
  map: toBase64(rleEncode(map)),
  terrain: toBase64(rleEncode(terrain)),
  track: toBase64(rleEncode16(track)),
  veg: toBase64(rleEncode16(veg)),
  vegHp: [...vegHp],
  scar: toBase64(rleEncode(scar)),
  ice: toBase64(rleEncode(ice)),
  bases,
  fields: [],
  mines: [],
  border: toBase64(rleEncode(border)),
  landmarks: [],
  roads: roads.map(r => ({ path: r.path, width: r.width, class: r.class })),
  bridges: bridgeList.map(b => ({
    x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1,
    cells: b.cells, list: b.list,
    a: b.a, z: b.z, w: b.w, ice: b.ice,
    kind: b.kind || undefined,
  })),
  villages: [],
  spoor,
  rows,
  buildingNames,
};

const outPath = join(__dirname, '..', 'shared', 'maps', 'berlijn-data.json');
writeFileSync(outPath, JSON.stringify(output));
const sizeMB = (JSON.stringify(output).length / 1024 / 1024).toFixed(2);
console.log(`Geschreven: ${outPath} (${sizeMB} MB)`);
console.log(`Kaart: ${MAP_W}×${MAP_H}, ${vegHpList.length} objecten (veg), ${bridgeList.length} bruggen, ${rows.length} rijen`);
console.log(`Blokken: ${placedBlocks.length}, Schuren: ${schuren.length}`);
