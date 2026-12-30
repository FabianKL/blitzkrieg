// Gedeelde wereldweergave voor alle maps (stijlen zomer, winter, woestijn in styles/). Hier zit
// alles wat voor elke stijl hetzelfde is: zicht en mist, sporen, objecten, camera, tanks,
// deeltjes, storm en meldingen. De grond tekent view/ground-gpu.js (shader), bruggen
// view/bridges-view.js, bomen en rotsen view/objects-view.js (sprites); het zijpaneel staat in
// view/side-panel.js. Een stijl levert alleen kleuren en tekeningen.
//
// Tekenen gaat met PixiJS (WebGL) in lagen, zie L in startWorld. De gamestate is de enige bron:
// de weergave leest hem elk frame uit en zet sprites en Graphics klaar. Wat duur is om te tekenen
// (bases, tanks, de oude objecttekening) wordt één keer met Canvas 2D getekend en als texture gebruikt.
//
// De kleuren van terrein, tunnels, rots, water en begroeiing komen uit de kaartconfiguratie
// (config.js); de grondtexturen uit public/assets/ (manifest.json).
// De spelpagina (shell.js) heeft de verbinding, de menu's en de titel. Hij start een weergave met
// startWorld(style, game) en geeft de berichten door aan view.hooks; bij een kaart met een andere
// stijl ruimt hij hem op met view.destroy() en start de volgende op een nieuw canvas #game.
// Teams: style.teamLook(spec, i) maakt van het tankuiterlijk uit de config (G.teamsFor) de
// velden die de stijl tekent; style.onTeams() na een wissel (caches leeg).
//
// Een stijl is een object met (alles behalve de kleuren is optioneel):
//   viewCells, background, teams, fullText (melding als het potje vol is)
//   surface                    details van de grond in de shader (zie SURFACE in view/ground-gpu.js)
// De minikaart staat aan of uit via DISPLAY.minimap in config.js (of minimap per kaart);
// staat hij uit, dan verdwijnen het canvas en alles met data-minimap op de pagina.
//   mini(c, x, y)              kleur [r, g, b] van een cel op de minikaart
//   objects: {draw(ctx, x0, y0, x1, y1), over}   getekende bomen e.d. (Canvas 2D, in celmaten), als er
//                              geen sprites zijn (view/objects-view.js); over = boven de tanks
//   clouds, cloudAlpha         soorten rook/stof voor de deeltjes
//   onMap(map), onEvent(e, spawn)
//   drawUnder(g, cam, now)     extra's onder de tanks; g is een Pixi-Graphics in celmaten
//   overlay(cam, now)          canvas dat over het hele speelveld komt (witte mist), of niets
//   drawBase(ctx, base)        Canvas 2D in celmaten, één keer per kaart
//   drawTank(ctx, team, x, y, angle, now)   Canvas 2D in celmaten, zonder schaduw; één keer per
//                              ploeg (tankFrames plaatjes over tankPeriod ms als er iets beweegt)
//   shadow: {color, alpha, dx, dy}   schaduw van tanks en bases (licht van linksboven)
//   tracer: [kleur staart, kleur kop]
//   eraser                     stijl van de storm (zie drawEraser)
//   burialColor                kleur van de hoop sneeuw, zand of stof op je ingesneeuwde tank (BURIAL)
//   label(now)                 korte tekst linksboven of rechtsboven in het speelveld (ploeg, mist)
import * as G from '/shared/game.js';
import { BUILDING as BUILDING_CFG, BRIDGE as BRIDGE_CFG, CAMERA_ZOOM, FOG, HINTS, LOOK, LIGHT_DIRS, NIGHT_TINT, BASE_KIT, FX, BURIAL, EDGE } from '/shared/config.js';
import { sightOf, sightAt, visibleCell, hintDirection, hintSource, searchlightAt, searchlightBeams } from '/shared/vision.js';
import { updateRenderPositions } from '/shared/client-sim.js';
import { autoDetectRenderer, Container, Graphics, Sprite, Texture, DisplacementFilter, Filter, GlProgram, defaultFilterVert } from 'pixi.js';
import { createNoise2D } from 'simplex-noise';
import { KawaseBlurFilter } from 'pixi-filters';
import {
  hash, rgb, cellAt, obstacleFields, plantFelled, eraserInfo, findBases, blurField, createTileCanvases, TILE, camera,
  smoothTankAngles, createOverlay, statusOverlay, showBandwidth, R, paintRefillIcon,
} from '/render-common.js';
import { createSidePanel } from '/view/side-panel.js';
import { createHazardView } from '/view/hazards-view.js';
import { createGroundGpu } from '/view/ground-gpu.js';
import { createBridgeView } from '/view/bridges-view.js';
import { createObjectView } from '/view/objects-view.js';
import { createBuildingView } from '/view/buildings-view.js';
import { loadBaseKit, drawBaseKit } from '/view/base-kit.js';
import { createPlantView } from '/view/plants-view.js';
import { createEffectView } from '/view/effects-view.js';
import { createTankView } from '/view/tanks-view.js';
import { createWeatherView } from '/view/weather-view.js';
import { createSpoorView } from '/view/spoor-view.js';
import { createRowsView } from '/view/rows-view.js';
import { report as assetReport, loadManifest, loadImage, has } from '/assets.js';
import { TEX, textureOf, drawnTexture, tintOf, createTileSprites, createParticles, createLabel, spritePool } from '/pixi-scene.js';
import * as audio from '/audio.js';

const OBJ_PAD = 4; // zo ver steekt het grootste object (boom, rotsblok) buiten zijn cel uit
const ICE_CLS = G.CLASS.ice;

// Kleuren van de kaart als [r, g, b]; wat de kaart niet opgeeft, krijgt een neutrale kleur
const FALLBACK = { tunnel: '#2e2418', water: '#1f3440', rock: '#8d9196', veg: '#36502a' };
function makePalette(rules) {
  const hex = {
    tunnel: rules.tunnelColor || FALLBACK.tunnel, water: rules.water?.color || FALLBACK.water,
    rock: rules.rocks?.color || FALLBACK.rock, veg: rules.vegetation?.color || FALLBACK.veg, classes: {},
    building: rules.buildings?.color || BUILDING_CFG.color, bridge: BRIDGE_CFG.color,
  };
  const named = Object.values(rules.classes || {}).find((c) => c.color)?.color || '#8a7a5a';
  for (const n of G.CLASS_NAMES) hex.classes[n] = rules.classes?.[n]?.color || named;
  return {
    hex,
    cls: G.CLASS_NAMES.map((n) => rgb(hex.classes[n])),
    tunnel: rgb(hex.tunnel), water: rgb(hex.water), rock: rgb(hex.rock), veg: rgb(hex.veg), building: rgb(hex.building), bridge: rgb(hex.bridge),
  };
}

// Uiterlijk van een kaart: LOOK met wat de kaart overschrijft (grade, noise, light, ground, water, ice, road, bridge en objects per veld)
function lookFor(rules) {
  const own = rules?.look || {};
  return {
    ...LOOK, ...own, grade: { ...LOOK.grade, ...own.grade }, noise: { ...LOOK.noise, ...own.noise },
    light: { ...LOOK.light, ...own.light }, ground: { ...LOOK.ground, ...own.ground }, objects: { ...LOOK.objects, ...own.objects },
    water: { ...LOOK.water, ...own.water }, ice: { ...LOOK.ice, ...own.ice }, road: { ...LOOK.road, ...own.road },
    waterPlants: { ...LOOK.waterPlants, ...own.waterPlants },
    bridge: { ...LOOK.bridge, ...own.bridge },
  };
}
// Kleurfilter als 5x4-matrix (rijen, zoals Pixi's ColorMatrixFilter): verzadiging, contrast, helderheid, tint
function gradeMatrix({ saturation, brightness, contrast, tint, tintStrength }) {
  const s = 1 + saturation, lum = [0.3086, 0.6094, 0.082], t = rgb(tint).map((v) => 1 - tintStrength + (tintStrength * v) / 255);
  const m = [];
  for (let c = 0; c < 3; c++) {
    const k = contrast * brightness * t[c];
    const row = lum.map((l, i) => ((1 - s) * l + (i === c ? s : 0)) * k);
    m.push(...row, 0, 0.5 * (1 - contrast) * brightness * t[c]);
  }
  m.push(0, 0, 0, 1, 0);
  return m;
}

// Barsten in een ijsvak: per vak vaste grillige lijnen (in cellen), per stadium twee meer.
// Elke barst loopt vanuit een punt bij het midden twee kanten op, met een knik per stuk en
// soms een zijtakje. Zelfde vak = zelfde barsten, bij iedereen.
const crackCache = new Map();
function crackLines(b) {
  let cracks = crackCache.get(b);
  if (cracks) return cracks;
  const rnd = G.mulberry32((b * 2654435761) >>> 0), B = G.ICE_B;
  const cx = (b % G.ICE_BW) * B + B / 2, cy = ((b / G.ICE_BW) | 0) * B + B / 2;
  cracks = [];
  for (let k = 0; k < 6; k++) {
    const a = rnd() * Math.PI * 2, len = B * (0.3 + rnd() * 0.25);
    const x0 = cx + (rnd() - 0.5) * B * 0.4, y0 = cy + (rnd() - 0.5) * B * 0.4;
    const crack = [];
    for (const side of [1, -1]) { // twee armen vanuit het beginpunt
      let x = x0, y = y0, ang = side > 0 ? a : a + Math.PI;
      const arm = [[x, y]];
      for (let s = 0; s < 4; s++) {
        ang += (rnd() - 0.5) * 0.9;
        x += Math.cos(ang) * len / 4; y += Math.sin(ang) * len / 4;
        arm.push([x, y]);
        if (rnd() < 0.3) { // zijtakje
          const ta = ang + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.6), tl = len * (0.12 + rnd() * 0.15);
          crack.push({ twig: true, from: arm.length - 1, side, pts: [[x, y], [x + Math.cos(ta) * tl, y + Math.sin(ta) * tl]] });
        }
      }
      crack.push({ side, pts: arm });
    }
    cracks.push(crack);
  }
  crackCache.set(b, cracks);
  return cracks;
}
const easeOut = (t) => 1 - (1 - t) * (1 - t);
// Een barst: donkere lijn met een lichte rand ernaast (kleur, dekking, breedte en verschuiving in cellen)
const CRACK_LINES = [[0x1a3550, 0.5, 0.14, 0], [0xffffff, 0.45, 0.06, -0.08]];
const CRACK_MS = 450; // zo lang groeit een nieuwe barst

export function startWorld(style, game) {
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  // Lagen van onder naar boven: grond, markeringen, schaduwen, objecten, tanks, kruinen (bomen
  // die over de tanks hangen), effecten, mist. De wereld staat in cellen (de camera schaalt en
  // schuift hem); de UI-laag staat in schermpixels.
  const stage = new Container(), world = stage.addChild(new Container());
  const L = {};
  for (const name of ['ground', 'marks', 'shadows', 'objects', 'tanks', 'canopy', 'effects', 'fog']) L[name] = world.addChild(new Container());
  L.searchlights = world.addChild(new Container());
  // Lichtoverlay: kleurlaag over het speelveld voor zonstand en nacht
  const lightOverlay = world.addChild(new Sprite(Texture.WHITE));
  lightOverlay.tint = 0x000000; lightOverlay.alpha = 0; lightOverlay.visible = false;
  L.ui = stage.addChild(new Container());
  // Rand van de kaart (EDGE, G.BAND): over alles in de onbegaanbare strook een verloop van helder
  // (binnenrand, zacht begin: geen lijn) naar zwart (buitenrand), en zwart buiten de kaart. Zo lijkt
  // het land door te lopen. Onder de mist, zodat die er gewoon overheen ligt.
  // De rotsblokken liggen onder het verloop, zodat de rand buiten de kaart zwart blijft.
  const edgeRockLayer = world.addChildAt(new Container(), world.getChildIndex(L.fog));
  const edgeLayer = world.addChildAt(new Container(), world.getChildIndex(L.fog));
  const edgeTex = drawnTexture(256, 1, (g) => {
    const img = g.createImageData(256, 1);
    for (let x = 0; x < 256; x++) { // x = 0: buitenrand (zwart), x = 255: binnenrand (helder)
      const t = x / 255, s = t * t * (3 - 2 * t);
      img.data[x * 4 + 3] = Math.round(255 * Math.pow(1 - s, 1 / EDGE.curve));
    }
    g.putImageData(img, 0, 0);
  });
  function layoutEdge() {
    for (const s of edgeLayer.removeChildren()) s.destroy();
    const B = G.BAND, OUT = 400; // zwart buiten de kaart: ruim genoeg voor elke camera
    if (!B) return;
    // [x, y, lengte, draaiing]: het verloop staat langs x, de lengte langs y
    for (const [x, y, len, rot] of [[0, 0, G.H, 0], [G.W, G.H, G.H, Math.PI], [G.W, 0, G.W, Math.PI / 2], [0, G.H, G.W, -Math.PI / 2]]) {
      const s = edgeLayer.addChild(new Sprite(edgeTex));
      s.tint = 0x000000; s.position.set(x, y); s.rotation = rot; s.scale.set(B / 256, len);
    }
    for (const [x, y, w, h] of [[-OUT, -OUT, G.W + 2 * OUT, OUT], [-OUT, G.H, G.W + 2 * OUT, OUT], [-OUT, 0, OUT, G.H], [G.W, 0, OUT, G.H]]) {
      const s = edgeLayer.addChild(new Sprite(Texture.WHITE));
      s.tint = 0x000000; s.position.set(x, y); s.width = w; s.height = h;
    }
  }
  // De grond tekent de videokaart (view/ground-gpu.js)
  const gpu = createGroundGpu({ container: L.ground, game, style, getRenderer: () => renderer });
  let bases = [], rockField = null, fields = null;
  const at = (x, y) => cellAt(game.map, x, y);
  let pal = makePalette({});
  let look = lookFor({}), hasIce = false;

  // Brug die kan ontploffen (Market Garden): zijn cellen, voor de minikaart (gezet in loadMap).
  // De brug komt mee in het instapbericht, of (vanuit de wachtkamer) pas met 'hz' bij de start.
  let bridgeMask = null;
  function makeBridgeMask() {
    bridgeMask = null;
    if (!game.bridge?.cells?.length) return;
    bridgeMask = new Uint8Array(G.W * G.H);
    for (const i of game.bridge.cells) bridgeMask[i] = 1;
  }

  // ---------- Zijpaneel: minikaart, legenda en tankkaart (view/side-panel.js) ----------
  const side = createSidePanel({
    game, style, at,
    get pal() { return pal; }, get bases() { return bases; }, get bridgeMask() { return bridgeMask; },
    get objects() { return objectView.active ? objectView : objects; }, get cam() { return view.cam; },
    // stuk kaart (n x n cellen vanaf sx, sy) op het canvas van g; after() als het er staat
    paintRegion: (g, sx, sy, n, after) => gpu.swatch(g, sx, sy, n, after),
  });

  gpu.onAtlas = () => side.buildLegend(); // de legenda toont de echte grondtexturen

  // ---------- Objectlaag (bomen, rotsblokken, struikjes) ----------
  // box = [x0, y0, x1, y1] in cellen: alleen dat stuk opnieuw tekenen (na een omgeschoten
  // plant), anders de hele kaart. Objecten die over de rand hangen, worden mee getekend maar
  // afgeknipt, zodat het precies zo uitkomt als bij de hele kaart.
  let objects = null; // tegelcanvassen (createTileCanvases), alleen als de stijl objecten heeft
  function makeObjects() {
    objects = style.objects ? createTileCanvases(R) : null;
  }
  function buildObjects(box) {
    if (!objects) return;
    const [x0, y0, x1, y1] = box ? [box[0] - OBJ_PAD, box[1] - OBJ_PAD, box[2] + OBJ_PAD + 1, box[3] + OBJ_PAD + 1] : [0, 0, G.W, G.H];
    for (let ty = Math.max(0, Math.floor(y0 / TILE)); ty <= Math.min(objects.TILES_Y - 1, Math.floor((y1 - 1) / TILE)); ty++) {
      for (let tx = Math.max(0, Math.floor(x0 / TILE)); tx <= Math.min(objects.TILES_X - 1, Math.floor((x1 - 1) / TILE)); tx++) {
        // het stuk van de rechthoek in deze tegel, in cellen
        const cx0 = Math.max(x0, tx * TILE), cy0 = Math.max(y0, ty * TILE);
        const cx1 = Math.min(x1, (tx + 1) * TILE), cy1 = Math.min(y1, (ty + 1) * TILE);
        const t = ty * objects.TILES_X + tx, g = objects.get(t).getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.save();
        g.translate(-tx * TILE * R, -ty * TILE * R);
        g.beginPath(); g.rect(cx0 * R, cy0 * R, (cx1 - cx0) * R, (cy1 - cy0) * R); g.clip();
        g.clearRect(cx0 * R, cy0 * R, (cx1 - cx0) * R, (cy1 - cy0) * R);
        g.scale(R, R);
        style.objects.draw(g, cx0 - OBJ_PAD, cy0 - OBJ_PAD, cx1 + OBJ_PAD, cy1 + OBJ_PAD);
        g.restore();
        objects.touch(t);
      }
    }
  }

  // ---------- Effecten ----------
  const particles = createParticles(style.clouds || { smoke: '64, 60, 56' }, style.cloudAlpha || {});
  const ICE_BITS = ['#e8f2fa', '#c6dcea', '#9ebdd2', '#ffffff'];
  const crackGrow = new Map(); // ijsvak -> {from: vorig stadium, t0}: barsten die nog groeien
  // Mondingsvuur: een felle steekvlam voor de loop, vonken en een rookwolkje dat meedrijft
  function muzzle(e) {
    const [dx, dy] = G.DIRS[e.d], n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n, dir = Math.atan2(dy, dx);
    const x = e.x - ux * 1.2, y = e.y - uy * 1.2;
    particles.spawn('flash', x, y, 1, { life: 0.09, r0: 2.2, r1: 1 });
    particles.spawn('flash', x + ux * 1.4, y + uy * 1.4, 1, { life: 0.07, r0: 1.4, r1: 0.6 });
    particles.spawn('spark', x, y, 6, { speed: 26, life: 0.18, dir, spread: 0.6, cols: ['#ffd27a', '#ffb347', '#fff0c0'] });
    const cloud = style.clouds?.smoke ? 'smoke' : Object.keys(style.clouds || {})[0];
    if (cloud) particles.spawn(cloud, x + ux, y + uy, 3, { speed: 4, life: 1.1, dir, spread: 0.9, r0: 0.6, r1: 2.6 });
    fx.play('mondingsvuur', x + ux * 0.4, y + uy * 0.4, { size: FX.muzzle, rot: dir, add: true, speed: FX.speed * 1.5 });
    fx.light(x, y, 4);
  }
  // Flipbook-effecten bij treffers en ontploffingen, alleen als je de plek scherp ziet (of het je eigen kogel is)
  function flipbooks(e) {
    if (e.t === 'x' && !e.veg && (e.o === game.me || seesSharp(e.x, e.y))) {
      if (e.building || at(e.x, e.y) === G.ROCK) fx.play(FX.impact[game.rules?.style] || 'inslag-aarde', e.x + 0.5, e.y + 0.5, { size: FX.impactSize });
      else { fx.play('explosie', e.x + 0.5, e.y + 0.5, { size: FX.hit, add: true }); fx.light(e.x + 0.5, e.y + 0.5, 4); }
    }
    if (e.t === 'k' && seesSharp(e.x, e.y)) {
      fx.play('explosie', e.x + 0.5, e.y + 0.5, { size: FX.death, add: true });
      fx.play('rook', e.x + 0.5, e.y + 0.5, { size: FX.death * 1.2, delay: 250, speed: FX.speed * 0.5 });
      fx.light(e.x + 0.5, e.y + 0.5, 10, FX.lightColor, FX.lightLife * 3);
    }
    if (e.t === 'bridge' && e.blown && seesSharp(e.x, e.y)) {
      fx.play('explosie', e.x, e.y, { size: FX.bridge, add: true });
      fx.light(e.x, e.y, 12, FX.lightColor, FX.lightLife * 3);
    }
    if (e.t === 'zb' && e.craters) for (const [x, y] of e.craters) if (seesSharp(x, y)) { fx.play('explosie', x + 0.5, y + 0.5, { size: FX.hit * 1.5, add: true }); fx.light(x + 0.5, y + 0.5, 6); }
  }
  let shake = 0;
  function onEvent(e) {
    // Kraters zijn altijd zichtbaar (CLAUDE.md): markeer de cellen als gezien
    if (seenDug || seenAxes) {
      if ((e.t === 'x' || e.t === 'k' || e.t === 'm') && e.r) {
        markSeenBox([e.x - e.r, e.y - e.r, e.x + e.r, e.y + e.r]);
      }
      if (e.t === 'x' && e.fell && e.box) markSeenBox(e.box);
      if (e.t === 'zb' && e.craters) {
        for (const [cx, cy, r] of e.craters) markSeenBox([cx - r, cy - r, cx + r, cy + r]);
      }
      if (e.t === 'zb') markSeenBox(e.box);
    }
    if (e.t === 'x' && e.fell) { // plant of gebouw weg: alleen daar de randen en objecten opnieuw
      plantFelled(fields, game.map, gpu, e.box);
      buildObjects(e.box);
      objectView.rebuild(e.box);
    }
    if (e.t === 'x' && e.building && (style.clouds || { smoke: 1 }).smoke) { // stof en brokken van een gebouw
      particles.spawn('smoke', e.x, e.y, e.fell ? 14 : 3, { speed: e.fell ? 5 : 2, life: e.fell ? 2.4 : 1.2, r0: 1, r1: e.fell ? 7 : 3 });
    }
    if (e.t === 'c') { // ijsvak heeft een passage meer: nieuwe barsten groeien, ijs splintert
      const from = G.iceStage(e.n - 1), to = G.iceStage(e.n);
      if (to > from) { crackGrow.set(e.b, { from, t0: performance.now() }); gpu.iceChanged(); }
      const t = game.tanks.get(e.i);
      if (t && (e.i === game.me || t.seen === 'sharp')) particles.spawn('chunk', t.x, t.y, to > from ? 8 : 3, { speed: 8, life: 0.5, cols: ICE_BITS });
    }
    if (e.t === 'w' && e.box) { // ijs gebroken: waterrand bijwerken, schotsen en spatwater
      const [x0, y0, x1, y1] = e.box;
      blurField(game.map, (c) => c === G.WATER, fields.water, [x0 - 1, y0 - 1, x1 + 1, y1 + 1]);
      gpu.markRect(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
      gpu.waterChanged(e.box);
      gpu.iceChanged();
      plantView.rebuild(e.box);
      crackGrow.delete(e.b);
      const cx = (e.b % G.ICE_BW) * G.ICE_B + G.ICE_B / 2, cy = ((e.b / G.ICE_BW) | 0) * G.ICE_B + G.ICE_B / 2;
      particles.spawn('chunk', cx, cy, 30, { speed: 14, life: 0.9, cols: ICE_BITS });
      particles.spawn('ring', cx, cy, 1, { life: 0.6, r0: 1, r1: 7 });
      if (style.clouds?.puff) particles.spawn('puff', cx, cy, 6, { speed: 4, life: 1.2, r0: 1, r1: 4 });
      shake = Math.max(shake, 0.3);
    }
    if (e.t === 'b') { // schot: mondingsvuur en rook, alleen als je de schutter ziet
      const t = game.tanks.get(e.i);
      if (t && (e.i === game.me || t.seen === 'sharp')) muzzle(e);
    }
    if (e.t === 'W') loadMap(game.map); // het weer veranderde het terrein: alles opnieuw
    if (e.t === 'hz' && game.bridge && !bridgeMask) { // spel gestart: nu is bekend waar de brug ligt
      makeBridgeMask();
      const [x0, y0, x1, y1] = game.bridge.box;
      gpu.markRect(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) side.paintMini(x, y);
    }
    if (e.t === 'bridge') { // brug ontploft of hersteld
      const [x0, y0, x1, y1] = game.bridge?.box || [0, 0, 0, 0];
      blurField(game.map, (c) => c === G.WATER, fields.water, [x0 - 1, y0 - 1, x1 + 1, y1 + 1]);
      gpu.markRect(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
      gpu.waterChanged([x0, y0, x1, y1]);
      bridgeView.onBlast(e, seesSharp);
      if (e.blown) { particles.spawn('flash', e.x, e.y, 1, { life: 0.4, r0: 3, r1: 12 }); shake = Math.max(shake, 0.5); }
    }
    if (e.t === 'fb' && e.fell) { plantFelled(fields, game.map, gpu, e.box); buildObjects(e.box); objectView.rebuild(e.box); }
    if (e.t === 'fc') gpu.markRect(e.box[0] - 1, e.box[1] - 1, e.box[2] + 1, e.box[3] + 1);
    if (e.t === 'zi') {
      if (e.fell) { plantFelled(fields, game.map, gpu, e.box); buildObjects(e.box); objectView.rebuild(e.box); } // bomen weg
      if (e.cr) { // salvo-krater: terrein bijwerken en als gezien markeren
        gpu.markRect(e.x - e.r, e.y - e.r, e.x + e.r, e.y + e.r);
        if (seenDug || seenAxes) markSeenBox([e.x - e.r, e.y - e.r, e.x + e.r, e.y + e.r]);
      }
      objectView.addCrater(e.x, e.y, e.r); shake = Math.max(shake, 0.15);
    }
    if (e.t === 'zb') { // barrage: kapotte boomtoppen (bos) of artillerie
      const [x0, y0, x1, y1] = e.box;
      gpu.markRect(x0, y0, x1, y1);
      buildObjects(e.box);
      objectView.rebuild(e.box);
      if (e.kind !== 'bomb') { // bombardement: individuele inslagen doen het effect al via zi
        for (const [cx, cy, r] of e.craters || []) objectView.addCrater(cx, cy, r);
        for (let k = 0; k < 8; k++) {
          const x = x0 + Math.random() * (x1 - x0), y = y0 + Math.random() * (y1 - y0);
          particles.spawn('flash', x, y, 1, { life: 0.3, r0: 1.5, r1: 5 });
          if ((style.clouds || { smoke: 1 }).smoke) particles.spawn('smoke', x, y, 3, { speed: 3, life: 2, r0: 1, r1: 5 });
        }
        shake = Math.max(shake, 0.3);
      }
    }
    if (e.t === 'z' && e.kind === 'bomb') barrageGlow = { t0: performance.now(), dur: 1300 };
    hintFor(e);
    hz.onEvent(e);
    flipbooks(e);
    if (e.t === 'k') {
      objectView.addCrater(e.x, e.y, e.r ?? G.DEATH_DIG_R);
      const self = game.tanks.get(game.me);
      if (self && Math.hypot(self.x - e.x, self.y - e.y) < style.viewCells / 2) shake = Math.max(shake, 0.35);
    }
    style.onEvent?.(e, particles.spawn);
  }

  // ---------- Verbinding ----------
  const setOverlay = createOverlay($('overlay'));
  // Geziene tunnels en sporen: alleen wat de speler ooit heeft gezien, verschijnt op de grond.
  // seenDug[i] = 1 als cel i als tunnel gezien is; seenTrack[i] = laatst geziene spoorwaarde.
  // Op tracksOnly-maps: seenAxes[4] per as (geen tunnels). game.seen verwijst naar dezelfde
  // arrays zodat ground-gpu.js ze kan lezen.
  let seenDug = null, seenTrack = null, seenAxes = null;
  function initSeen() {
    const n = G.W * G.H;
    if (game.world?.tracksOnly) {
      seenDug = null;
      seenTrack = null;
      seenAxes = [new Uint16Array(n), new Uint16Array(n), new Uint16Array(n), new Uint16Array(n)];
      game.seen = { dug: null, track: null, trackAxes: seenAxes };
    } else {
      seenDug = new Uint8Array(n);
      seenTrack = new Uint16Array(n);
      seenAxes = null;
      game.seen = { dug: seenDug, track: seenTrack };
    }
  }
  // Kraters en omgevallen bomen altijd als gezien markeren (ze horen bij zichtbare/hoorbare events)
  function markSeenBox(box) {
    if (!seenDug && !seenAxes) return;
    const [x0, y0, x1, y1] = box;
    let any = false;
    for (let y = Math.max(0, y0); y <= Math.min(G.H - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(G.W - 1, x1); x++) {
        const i = y * G.W + x;
        if (seenDug) {
          if (game.map[i] === G.EMPTY && !seenDug[i]) { seenDug[i] = 1; any = true; }
          seenTrack[i] = game.track[i];
        }
        if (seenAxes && game.world.trackAxes) {
          for (let a = 0; a < 4; a++) seenAxes[a][i] = game.world.trackAxes[a][i];
        }
      }
    }
    if (any) gpu.markRect(Math.max(0, x0), Math.max(0, y0), Math.min(G.W - 1, x1), Math.min(G.H - 1, y1));
  }

  function loadMap(map) {
    G.setMapSize(game.mapW, game.mapH, G.edgeBand(game.rules)); // deze module kan een eigen kopie van game.js hebben (iframe)
    G.applyTerrainOverrides(game.rules);
    initSeen();
    layoutEdge();
    const specs = G.teamsFor(game.rules);
    if (specs && style.teamLook) {
      specs.forEach((spec, i) => { style.teams[i] = style.teamLook(spec, i); });
      style.onTeams?.();
    clearTankTextures();
    }
    tankView.load(specs || [], `${game.mapId}|${(specs || []).map((t) => t.sprite).join()}`);
    pal = makePalette(game.rules);
    makeBridgeMask();
    applyLook(lookFor(game.rules));
    const mapTracer = game.rules?.tracer || style.tracer;
    tracerTex = buildTracer(mapTracer);
    tracers.setTexture(tracerTex);
    view.colors = pal.hex;
    objects = null; // eerst kijken of er sprites zijn (objectView), anders de getekende objecten
    crackCache.clear();
    crackGrow.clear();
    hasIce = game.terrain.includes(ICE_CLS);
    rockField = blurField(map, (c) => c === G.ROCK);
    fields = obstacleFields(map);
    bases = findBases(map);
    style.onMap?.(map);
    gpu.load({ pal, look, fields, rockField, bases });
    spoorView.load(look);
    bridgeView.load(look);
    side.loadMap();
    objTiles.use(null);
    objectView.load(look).then((sprites) => {
      if (!alive || game.map !== map) return;
      if (!sprites) { makeObjects(); buildObjects(); objTiles.use(objects); }
      gpu.setObjects(sprites, objectView.vanishOnFell);
      plantView.load(look);
      side.buildLegend();
    });
    buildBases();
    loadBaseKit(game.rules?.style || 'zomer').then((kit) => { if (alive && game.map === map && kit) { baseKit = kit; buildBases(); } });
    buildingView.load(look, gpu);
    rowsView.load(look);
    clearTankTextures();
    side.buildLegend();
  }

  let mapReady = false;

  const hooks = {
    onMap(map) { mapReady = false; loadMap(map); mapReady = true; },
    onDig: (x, y) => {
      // Tunnels en sporen bij je eigen tank meteen als gezien markeren (geen frame vertraging)
      if ((seenDug || seenAxes) && G.inBounds(x, y)) {
        const me = game.tanks.get(game.me);
        if (me && me.a && (x - me.x) ** 2 + (y - me.y) ** 2 < (G.TANK_R * 3) ** 2) {
          const i = y * G.W + x;
          if (seenDug) {
            if (game.map[i] === G.EMPTY) seenDug[i] = 1;
            seenTrack[i] = game.track[i];
          }
          if (seenAxes && game.world.trackAxes) {
            for (let a = 0; a < 4; a++) seenAxes[a][i] = game.world.trackAxes[a][i];
          }
        }
      }
      side.paintMini(x, y); mapVersion++;
      gpu.markCell(x, y);
      plantView.cellChanged(x, y);
    },
    onEvent,
    onStatus: statusOverlay(setOverlay, style.fullText || 'alle vier de tanks zijn al bemand'),
  };
  if ($('net')) showBandwidth(game, $('net'));

  // ---------- Tekenen (PixiJS) ----------
  // De lagen staan bovenaan (L). Hier de onderdelen per laag; drawWorld zet ze elk frame klaar
  // vanuit de gamestate, daarna tekent Pixi alles in één keer.
  // Schone kaart: alleen te zien waar je geen zicht hebt (masker: wit = verborgen, zie drawSight).
  // Het masker staat naast de tegels, want use() ruimt alle tegels in hun laag op.
  // Zichtmasker (wit = geen zicht, zie drawSight): voor de grondshader (schone kaart) en de ijsbarsten.
  // Deze sprite staat nergens in beeld; hij houdt alleen de texture en zijn plek vast.
  const cleanMask = new Sprite();
  const objectsUnder = L.objects.addChild(new Container()), baseLayer = L.objects.addChild(new Container());
  // getekende objecten (als er geen sprites zijn); eigen containers, want use() ruimt de hele laag op
  const objTiles = createTileSprites((style.objects?.over ? L.canopy : objectsUnder).addChild(new Container()), R, TILE, L.shadows.addChild(new Container()));
  const marks = L.marks.addChild(new Graphics());
  // B/M-badge boven elke volle laadplek (brandstof, munitie), zoals op de minikaart
  const badgeTex = Object.fromEntries(['fuel', 'ammo'].map((kind) => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    paintRefillIcon(c, kind);
    return [kind, textureOf(c)];
  }));
  const badges = spritePool(L.effects.addChild(new Container()), badgeTex.fuel);
  const badgeRings = L.effects.addChild(new Graphics());
  // Kraters blijven altijd te zien, ook zonder zicht (keuze van de eigenaar): een inslag of een
  // ontplofte tank hoort iedereen toch al. IJsbarsten verraden waar iemand reed: alleen waar je
  // zicht hebt (omgekeerd masker, drawSight)
  const craterLayer = L.marks.addChild(new Container()), crackLayer = L.marks.addChild(new Container());
  const crackG = crackLayer.addChild(new Graphics());
  // Bomen, rotsen en kraters als sprites (view/objects-view.js); zonder atlas de getekende objecten
  // bij objTiles.
  const objectView = createObjectView({
    under: objectsUnder, over: L.canopy.addChild(new Container()), shadows: L.shadows.addChild(new Container()),
    craters: craterLayer, edgeRockLayer, game, shadowColor: style.shadow?.color ?? 0x000000,
  });
  const crackMask = crackLayer.addChild(new Sprite());
  crackLayer.setMask({ mask: crackMask, inverse: true });
  // Waterplanten (view/plants-view.js) onder alles in de markeringslaag; planten op gegraven cellen in
  // een laag met het gewone zichtmasker (alleen te zien waar je geen zicht hebt)
  const plantLayer = L.marks.addChildAt(new Container(), 0), plantHidden = L.marks.addChildAt(new Container(), 1);
  const plantMask = plantHidden.addChild(new Sprite());
  plantHidden.mask = plantMask;
  const plantView = createPlantView({ layer: plantLayer, hidden: plantHidden, game, texture: (name) => objectView.texture(name), shore: (x, y) => gpu.shoreAt(x, y) });
  // Flipbook-effecten en lichtvlekjes (view/effects-view.js); lichtvlekjes op de grond, onder de tanks
  const fx = createEffectView({ layer: L.effects.addChild(new Container()), lights: L.marks.addChild(new Container()), soft: TEX.soft });
  fx.load();
  const sparkles = spritePool(L.marks.addChild(new Container()), TEX.sparkle, (s) => { s.anchor.set(0.5); s.blendMode = 'add'; });
  const tankShadows = L.shadows.addChild(new Container()), baseShadows = L.shadows.addChild(new Container());
  const bulletLayer = L.tanks.addChild(new Container()), tankLayer = L.tanks.addChild(new Container());
  // Luchtspiegelingen (El Alamein): echte tank-sprites zonder vervaging
  const mirageLayer = L.tanks.addChild(new Container());
  const mirageSetup = (s) => { s.anchor.set(0.5); s.scale.set(1 / TANK_PX); };
  const miragePool = spritePool(mirageLayer, Texture.EMPTY, mirageSetup);
  const drift = L.tanks.addChild(new Sprite(driftTexture())); // hoop sneeuw op je ingesneeuwde tank
  drift.anchor.set(0.5); drift.visible = false;
  const effects = L.effects.addChild(new Graphics());
  L.effects.addChild(particles.layer);
  const smokes = spritePool(L.effects.addChild(new Container()), TEX.soft);
  const sightSprite = L.fog.addChild(new Sprite());
  const visionCanvas = document.createElement('canvas');
  visionCanvas.width = visionCanvas.height = 512;
  const visionSprite = L.fog.addChild(new Sprite(textureOf(visionCanvas)));
  visionSprite.anchor.set(0.5);
  const lights = L.fog.addChild(new Graphics());
  const spotG = L.searchlights.addChild(new Graphics());
  const overlaySprite = L.ui.addChild(new Sprite());
  const eraserG = L.ui.addChild(new Graphics());
  // Sneeuw, zand en regen vallen vóór de mist, de schaduw en de stormwaas (view/weather-view.js)
  let thunderFlash = false;
  const weatherView = createWeatherView({
    layer: L.ui.addChild(new Container()), world, game, lookOf: () => look,
    stormOf: () => eraserInfo(game), onThunder: (s) => { shake = Math.max(shake, s); thunderFlash = true; },
  });
  const eraserLabel = createLabel(L.ui);
  const blindOverlay = L.ui.addChild(new Graphics());
  const hintSprites = spritePool(L.ui.addChild(new Container()), TEX.fadeX, (s) => s.anchor.set(0));
  const hintCorners = spritePool(L.ui.addChild(new Container()), TEX.soft);
  const roundLabel = createLabel(L.ui), gaugeG = L.ui.addChild(new Graphics()), gaugeLabel = createLabel(L.ui);
  const zoomLabel = createLabel(L.ui);
  let zoomLabelUntil = 0;
  // maximumsnelheid (, en . van de host): de nieuwe stand staat even in beeld
  const speedLabel = createLabel(L.ui);
  let speedLabelUntil = 0, speedSeqSeen = game.speedSeq;
  // Schaduwen: dezelfde vorm in het zwart, iets verschoven (licht van linksboven)
  // Eén lichtbron (look.light) voor tanks, bases, bomen en rotsen; de stijl kiest de kleur
  const SHADOW = { dx: 0, dy: 0, alpha: 0, color: style.shadow?.color ?? 0x000000 };
  const tankView = createTankView({ layer: tankLayer, shadows: tankShadows, shadow: SHADOW, report: assetReport });
  const OBJ_SHADOW = 1.4; // bomen en rotsen zijn hoger dan een tank: langere schaduw
  // Gebouwen in drie stadia (view/buildings-view.js), in de objectlaag
  const buildingView = createBuildingView({
    layer: L.objects.addChildAt(new Container(), 0), shadows: L.shadows.addChild(new Container()),
    game, particles, shadowColor: SHADOW.color,
  });
  const rowsView = createRowsView({
    layer: L.objects.addChildAt(new Container(), 0), shadows: L.shadows.addChild(new Container()),
    game, particles, shadowColor: SHADOW.color,
  });
  // Spoordijk als getegelde strook (view/spoor-view.js), helemaal onder in de objectlaag
  const spoorView = createSpoorView({
    layer: L.objects.addChildAt(new Container(), 0), shadowLayer: L.shadows.addChildAt(new Container(), 0),
    game, shadowColor: SHADOW.color,
  });
  // Bruggen als sprites (view/bridges-view.js), onder alles in de objectlaag (boven de spoordijk)
  const bridgeView = createBridgeView({
    layer: L.objects.addChildAt(new Container(), 0), shadowLayer: L.shadows.addChildAt(new Container(), 0),
    game, particles, shadowColor: SHADOW.color,
  });
  // ziet de speler deze plek scherp? (effecten verraden niets)
  const seesSharp = (x, y) => {
    const me = eye();
    return DEBUG || (!!me && sightAt(game.map, me, Math.round(x), Math.round(y), { radius: visionRadius(), view: view.cam, smokes: game.smokes }) === 'sharp');
  };
  // zachte schaduwranden: de hele schaduwlaag in één keer vervaagd (goedkoper dan per sprite)
  const shadowBlur = new KawaseBlurFilter({ strength: 2, quality: 3 });
  L.shadows.filters = [shadowBlur];
  // Nabewerking in één pass: kleurfilter (look.grade), vignet en korrel (look.vignette, look.grain)
  const postFilter = new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: `
        in vec2 vTextureCoord;
        out vec4 finalColor;
        uniform sampler2D uTexture;
        uniform highp vec4 uInputSize;
        uniform highp vec4 uOutputFrame;
        uniform mat3 uGrade;    // kleurmatrix (rgb)
        uniform vec3 uOffset;   // en verschuiving
        uniform vec4 uScreen;   // breedte, hoogte (schermpixels), vignet, korrel
        uniform float uSeed;    // korrel beweegt per beeld
        void main(void) {
          vec4 c = texture(uTexture, vTextureCoord);
          vec3 rgb = c.a > 0.0 ? c.rgb / c.a : c.rgb;
          rgb = uGrade * rgb + uOffset;
          vec2 px = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
          vec2 q = px / uScreen.xy - 0.5;
          float r = length(q * vec2(uScreen.x / uScreen.y, 1.0)) / 0.75;
          rgb *= 1.0 - uScreen.z * smoothstep(0.35, 1.0, r);
          float n = fract(sin(dot(floor(px) + uSeed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          rgb += n * uScreen.w;
          finalColor = vec4(clamp(rgb, 0.0, 1.0) * c.a, c.a);
        }`,
      name: 'post',
    }),
    resources: {
      postUniforms: {
        uGrade: { value: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), type: 'mat3x3<f32>' },
        uOffset: { value: new Float32Array(3), type: 'vec3<f32>' },
        uScreen: { value: new Float32Array([1, 1, 0, 0]), type: 'vec4<f32>' },
        uSeed: { value: 0, type: 'f32' },
      },
    },
  });
  // kleurmatrix van gradeMatrix (5 x 4, rijen) naar de shader (mat3 in kolommen + verschuiving)
  function setGrade(grade) {
    const m = gradeMatrix(grade), u = postFilter.resources.postUniforms.uniforms;
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) u.uGrade[c * 3 + r] = m[r * 5 + c]; u.uOffset[r] = m[r * 5 + 4]; }
  }
  // Hittewaas (weer heatHaze): het beeld trilt licht via een verschuivingskaart van ruis die
  // langzaam meedrijft. Alleen aan als het weer het zegt; anders kost hij niets.
  const hazeTex = drawnTexture(256, 256, (g) => {
    const n = createNoise2D(G.mulberry32(7)), img = g.createImageData(256, 256);
    // naadloos: de ruis krijgt alleen sinussen en cosinussen van x en y, dus de randen sluiten aan
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const a = (x / 256) * Math.PI * 2, b = (y / 256) * Math.PI * 2, i = (y * 256 + x) * 4;
        img.data[i] = 128 + 127 * n(Math.cos(a) * 1.5 + Math.sin(b), Math.sin(a) * 1.5 + 7);
        img.data[i + 1] = 128 + 127 * n(Math.cos(b) * 1.5 + 13, Math.sin(b) * 1.5 + Math.cos(a));
        img.data[i + 2] = 128; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  });
  hazeTex.source.style.addressMode = 'repeat';
  const hazeSprite = stage.addChild(new Sprite(hazeTex));
  hazeSprite.renderable = false;
  const hazeFilter = new DisplacementFilter({ sprite: hazeSprite, scale: 0 });
  // Buiten de zichtcirkel steeds minder scherp: elke pixel mengt met zijn buren, sterker naarmate
  // hij verder van je tank ligt (van de cirkelrand tot de rand van het venster). Eén pass.
  const visionBlur = new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: `
        in vec2 vTextureCoord;
        out vec4 finalColor;
        uniform sampler2D uTexture;
        uniform highp vec4 uInputSize; // highp zoals in de vertex-shader, anders linkt hij niet
        uniform highp vec4 uOutputFrame;
        uniform vec2 uCenter;
        uniform vec3 uBlur; // straal, verste afstand, sterkte (in schermpixels)
        void main(void) {
          vec4 c = texture(uTexture, vTextureCoord);
          vec2 px = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
          float k = smoothstep(uBlur.x, uBlur.y, distance(px, uCenter)) * uBlur.z;
          if (k < 0.05) { finalColor = c; return; }
          vec2 o = uInputSize.zw * k;
          vec4 s = c * 2.0;
          s += texture(uTexture, vTextureCoord + vec2(o.x, 0.0)) + texture(uTexture, vTextureCoord - vec2(o.x, 0.0));
          s += texture(uTexture, vTextureCoord + vec2(0.0, o.y)) + texture(uTexture, vTextureCoord - vec2(0.0, o.y));
          s += texture(uTexture, vTextureCoord + o * 0.7) + texture(uTexture, vTextureCoord - o * 0.7);
          s += texture(uTexture, vTextureCoord + vec2(o.x, -o.y) * 0.7) + texture(uTexture, vTextureCoord + vec2(-o.x, o.y) * 0.7);
          finalColor = s / 10.0;
        }`,
      name: 'vision-blur',
    }),
    resources: { visionUniforms: { uCenter: { value: new Float32Array(2), type: 'vec2<f32>' }, uBlur: { value: new Float32Array(3), type: 'vec3<f32>' } } },
  });
  let filterKey = '';
  // Filters op de wereld: nabewerking (kleurfilter, vignet, korrel: altijd, één pass), hittewaas
  // (weer) en de vervaging buiten je zichtcirkel (alleen als je zicht hebt en het zichtveld in beeld
  // staat). De vervaging rekent op volle resolutie: op halve resolutie werd ook het scherpe midden
  // van het beeld zacht (de filter werkt op de hele wereld).
  function updateFilters(now) {
    const haze = !!game.weather?.flags.heatHaze && look.haze > 0 && weatherView.stormShown < 0.5; // in de storm geen hittewaas
    const blur = !DEBUG && !!eye() && game.visionOverlay !== false && FOG.blur > 0;
    const key = `${haze},${blur}`;
    if (key !== filterKey) {
      filterKey = key;
      world.filters = [postFilter, ...(haze ? [hazeFilter] : []), ...(blur ? [visionBlur] : [])];
    }
    if (blur) {
      const me = eye(), cam = view.cam, u = visionBlur.resources.visionUniforms.uniforms, r = visionRadius();
      u.uCenter[0] = (me.x + 0.5 - cam.drawX) * cam.Z; u.uCenter[1] = (me.y + 0.5 - cam.drawY) * cam.Z;
      u.uBlur[0] = r * cam.Z; u.uBlur[1] = Math.max(r + 1, Math.hypot(cam.w, cam.h) / 2) * cam.Z;
      u.uBlur[2] = FOG.blur * (devicePixelRatio || 1);
    }
    if (haze) {
      const s = devicePixelRatio || 1;
      hazeFilter.scale.set(look.haze * s, look.haze * s * 0.6);
      hazeSprite.scale.set(3 * s);
      hazeSprite.position.set((now * 0.012 * s) % (256 * 3 * s), (now * 0.03 * s) % (256 * 3 * s)); // drijft omhoog en opzij
    }
  }
  function applyLook(next) {
    look = next;
    Object.assign(SHADOW, { dx: look.light.dx, dy: look.light.dy, alpha: look.light.alpha });
    objTiles.shadow(SHADOW.dx * OBJ_SHADOW, SHADOW.dy * OBJ_SHADOW, SHADOW.color, SHADOW.alpha);
    tankView.setShadowAlpha(SHADOW.alpha);
    setGrade(look.grade);
    filterKey = '';
    shadowBlur.strength = look.light.blur * (devicePixelRatio || 1);
    gpu.setLook(look);
    spoorView.setLook(look);
    bridgeView.setLook(look);
    rowsView.setLook(look);
    visionKey = '';
  }

  // Tanks: per ploeg één keer getekend (neus naar rechts) als texture, daarna alleen gedraaid.
  // Een stijl met een bewegend onderdeel (wimpel) heeft tankFrames plaatjes over tankPeriod ms.
  const TANK_PX = 16, TANK_CELLS = 14;
  const tankTex = new Map(); // `${ploeg}|${plaatje}` -> texture
  function tankTexture(id, now) {
    const frames = style.tankFrames || 1, period = style.tankPeriod || 1000;
    const f = frames > 1 ? Math.floor((now / period) * frames) % frames : 0, key = `${id}|${f}`;
    let tex = tankTex.get(key);
    if (!tex) {
      tex = drawnTexture(TANK_CELLS * TANK_PX, TANK_CELLS * TANK_PX, (g) => {
        g.scale(TANK_PX, TANK_PX);
        style.drawTank(g, style.teams[id], TANK_CELLS / 2, TANK_CELLS / 2, 0, (f / frames) * period);
      });
      tankTex.set(key, tex);
    }
    return tex;
  }
  function clearTankTextures() {
    for (const t of tankTex.values()) t.destroy(true);
    tankTex.clear();
  }
  // Bases: per kaart één keer getekend (de stijl tekent ze in celmaten), met schaduw
  const BASE_PX = 12, BASE_PAD = 5;
  let baseKit = null; // bouwpakket van de stijl (view/base-kit.js), of null: dan tekent de stijl de basis
  function buildBases() {
    for (const s of baseShadows.removeChildren()) s.destroy();
    for (const s of baseLayer.removeChildren()) s.destroy(true);
    for (const b of bases) {
      if (!b) continue;
      const x0 = b.x0 - BASE_PAD, y0 = b.y0 - BASE_PAD, w = b.x1 - b.x0 + 1 + 2 * BASE_PAD, h = b.y1 - b.y0 + 1 + 2 * BASE_PAD;
      const px = baseKit ? BASE_KIT.px : BASE_PX;
      const tex = drawnTexture(w * px, h * px, (g) => {
        g.scale(px, px); g.translate(-x0, -y0);
        if (baseKit) { drawBaseKit(g, b, baseKit); style.baseLabel?.(g, b); } else style.drawBase(g, b);
      });
      const body = baseLayer.addChild(new Sprite(tex)), shadow = baseShadows.addChild(new Sprite(tex));
      body.scale.set(1 / px); shadow.scale.set(1 / px);
      body.position.set(x0, y0);
      shadow.position.set(x0 + SHADOW.dx * 0.6, y0 + SHADOW.dy * 0.6); // laag: kortere schaduw
      shadow.tint = SHADOW.color; shadow.alpha = SHADOW.alpha * 0.7;
    }
  }
  // de letters op de bases hebben een webfont: opnieuw tekenen zodra dat geladen is
  document.fonts?.ready.then(() => { if (alive && game.map) buildBases(); });

  // Kogel als lichtspoor met een felle kop; de kaart kan de kleur overschrijven (rules.tracer)
  let curTracerTint;
  function buildTracer(src) {
    const [tail, head, tint] = src || ['rgba(255, 170, 60, 0)', 'rgba(255, 220, 130, 1)'];
    curTracerTint = tint;
    return drawnTexture(64, 4, (g) => {
      const l = g.createLinearGradient(0, 0, 64, 0);
      l.addColorStop(0, tail); l.addColorStop(1, head);
      g.fillStyle = l; g.fillRect(0, 0, 64, 4);
    });
  }
  let tracerTex = buildTracer(style.tracer);
  const tracers = spritePool(bulletLayer, tracerTex, (s) => s.anchor.set(1, 0.5)), heads = spritePool(bulletLayer, TEX.disc);
  // Kogels van anderen pas als ze scherp in je zichtveld zijn (§9); je eigen altijd
  function drawBullets(cam) {
    tracers.begin(); heads.begin();
    const me = eye(), opts = { radius: visionRadius(), view: cam, smokes: game.smokes };
    for (const b of game.bullets.values()) {
      if (!DEBUG && b.i !== game.me && (!me || sightAt(game.map, me, Math.round(b.rx), Math.round(b.ry), opts) !== 'sharp')) continue;
      const [dx, dy] = G.DIRS[b.d], hx = b.rx + 0.5, hy = b.ry + 0.5;
      const t = tracers.next();
      t.position.set(hx, hy); t.rotation = Math.atan2(dy, dx);
      t.scale.set((b.trail * Math.hypot(dx, dy)) / 64, 0.45 / 4);
      const h = heads.next();
      h.tint = curTracerTint || 0xfff4cc; h.position.set(hx, hy); h.width = h.height = 0.66;
    }
    tracers.end(); heads.end();
  }

  // Tanks: de eigen altijd, tegenstanders als je ze ziet (§9): binnen je zichtcirkel, of erbuiten
  // in je kijkboog ('contour' in vision.js; die tank wordt gewoon getekend, keuze van de eigenaar)
  function drawTanks(now) {
    const me = eye(), opts = { radius: visionRadius(), view: view.cam, smokes: game.smokes };
    tankView.begin();
    drift.visible = false;
    for (const [id, t] of game.tanks) {
      if (!t.a || t.rx === undefined || t.ang === undefined) { t.seen = null; tankView.forget(id); continue; }
      const x = Math.round(t.rx), y = Math.round(t.ry);
      const seen = id === game.me || DEBUG ? 'sharp' : me && sightOf(game.map, me, { x, y, buried: t.b }, opts);
      t.seen = seen;
      if (!seen) { tankView.forget(id); continue; }
      const s = tankView.show(id, t, () => [tankTexture(id, now), TANK_PX], SHADOW);
      if (id === game.me) drawBuried(t, s, now);
    }
  }

  let appliedLightStep = undefined;
  function drawWorld(now, dt) {
    updateRenderPositions(game, now); // eigen tank voorspeld, de rest vloeiend uit de buffer
    smoothTankAngles(game, dt);
    if (shake > 0) shake -= dt;
    // lichtstand: [ ] draait de schaduwrichting voor iedereen
    if (game.lightStep !== appliedLightStep) {
      appliedLightStep = game.lightStep;
      const ld = game.lightStep != null ? LIGHT_DIRS[game.lightStep] : look.light;
      Object.assign(SHADOW, { dx: ld.dx, dy: ld.dy });
      objTiles.shadow(SHADOW.dx * OBJ_SHADOW, SHADOW.dy * OBJ_SHADOW, SHADOW.color, SHADOW.alpha);
    }
    // lichtoverlay: zonnetint of nacht
    {
      const night = game.night;
      const ld = game.lightStep != null ? LIGHT_DIRS[game.lightStep] : null;
      const t = night ? NIGHT_TINT : ld;
      if (t && t.alpha > 0) {
        lightOverlay.tint = t.tint; lightOverlay.alpha = t.alpha;
        lightOverlay.position.set(-500, -500);
        lightOverlay.width = G.W + 1000; lightOverlay.height = G.H + 1000;
        lightOverlay.visible = true;
      } else {
        lightOverlay.visible = false;
      }
    }
    const self = game.tanks.get(game.me);
    if (self?.s !== undefined) {
      if (lastShield !== null && self.s < lastShield && self.a) shake = Math.max(shake, look.shakeOnHit);
      lastShield = self.s;
    }
    const cam = view.cam = camera(game, canvas, style.viewCells / ZOOM, shake, FOCUS);
    // sightOn: de zichtregel geldt (je leeft, geen debug); overlayOn: het zichtveld staat ook in
    // beeld (mist, schaduw, vervaging; de checkbox ZICHT in de wachtkamer)
    const me = eye(), sightOn = !DEBUG && !!me, overlayOn = sightOn && game.visionOverlay !== false;
    world.scale.set(cam.Z);
    world.position.set(-cam.drawX * cam.Z, -cam.drawY * cam.Z);
    gpu.update(now);
    bridgeView.update();
    objectView.update(cam);
    buildingView.update(seesSharp);
    rowsView.update(seesSharp);
    fx.update(now);
    objTiles.sync(cam);

    marks.clear();
    drawIce(cam, now);
    style.drawUnder?.(marks, cam, now);
    hz.drawLandmarks();
    hz.drawDepots();
    hz.drawObjects();
    hz.drawRefillMarkers(now);
    drawBullets(cam);
    drawTanks(now);

    effects.clear();
    hz.drawBarrage(now);
    hz.drawShells(now);
    hz.drawDust();
    particles.update(dt);
    drawSmokes(now);
    drawWeather(cam, now, dt);
    // geluid: weertoestand doorgeven en motorsynth/ambiënt bijwerken
    audio.setWeather({ rain: weatherView.rainShown ?? 0, drift: weatherView.driftShown ?? 0, storm: weatherView.stormShown ?? 0, lightning: thunderFlash });
    thunderFlash = false;
    audio.update(game, dt);
    sightSprite.visible = visionSprite.visible = overlayOn;
    if (!sightOn) { crackMask.texture = plantMask.texture = Texture.EMPTY; gpu.setMask(null); } // leeg omgekeerd masker: alle barsten te zien
    miragePool.begin();
    if (sightOn) { drawSight(me, cam); if (weatherView.stormShown < 0.5) hz.drawMirages(me, cam, now); } // geen luchtspiegelingen in de storm
    if (overlayOn) drawFog(me, cam);
    miragePool.end();
    hz.drawSearchlights();
    // Zoeklichtspots (op de kaart) en verblinding (schermvullend als je erin staat)
    spotG.clear();
    blindOverlay.clear();
    const slCfg = game.weather?.flags.searchlights;
    if (slCfg) {
      // client-side beam tracking: beweeg stuck beams richting de gevolgde tank
      if (game.stuckBeams?.size && slCfg.trackSpeedT) {
        const trkPx = slCfg.trackSpeedT * G.T * dt;
        for (const [, st] of game.stuckBeams) {
          if (st.tankId == null) continue;
          const tgt = game.tanks?.get(st.tankId);
          if (!tgt || tgt.x === undefined) continue;
          const dx = tgt.x - st.x, dy = tgt.y - st.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > trkPx) { st.x += dx / dist * trkPx; st.y += dy / dist * trkPx; }
          else { st.x = tgt.x; st.y = tgt.y; }
        }
      }
      for (const b of searchlightBeams(slCfg, game.tick - game.mapTick, game.stuckBeams)) {
        spotG.ellipse(b.cx, b.cy, b.rx, b.ry).fill({ color: 0xfffad2, alpha: b.stuck ? 0.45 : 0.35 });
      }
      if (me && searchlightAt(slCfg, game.tick - game.mapTick, me.x, me.y)) {
        blindOverlay.rect(0, 0, canvas.width, canvas.height).fill({ color: 0xffffff, alpha: 0.55 + 0.15 * Math.sin(now / 200) });
      }
    }
    drawStyleOverlay(cam, now);
    updateFilters(now);
    const pu = postFilter.resources.postUniforms.uniforms;
    pu.uScreen[0] = canvas.width; pu.uScreen[1] = canvas.height; pu.uScreen[2] = look.vignette; pu.uScreen[3] = look.grain;
    pu.uSeed = (now * 0.06) % 1000;
    drawEraser(now);
    drawHints(now);
  }

  // IJs: barsten als lijnen (nieuwe groeien vanuit hun beginpunt) en glinstering die komt en
  // gaat. Alleen voor ijsvakken in beeld; een wak (water) heeft geen barsten meer.
  function drawIce(cam, now) {
    crackG.clear();
    sparkles.begin();
    if (hasIce) {
      const B = G.ICE_B, bx0 = Math.max(0, Math.floor(cam.x / B) - 1), by0 = Math.max(0, Math.floor(cam.y / B) - 1);
      const bx1 = Math.min(G.ICE_BW - 1, Math.ceil((cam.x + cam.w) / B)), by1 = Math.min(G.ICE_BH - 1, Math.ceil((cam.y + cam.h) / B));
      for (let by = by0; by <= by1; by++) {
        for (let bx = bx0; bx <= bx1; bx++) {
          const b = by * G.ICE_BW + bx, st = G.iceStage(game.world.ice[b]);
          if (!st) continue;
          const grow = crackGrow.get(b), p = grow ? easeOut(Math.min(1, (now - grow.t0) / CRACK_MS)) : 1;
          if (grow && p >= 1) crackGrow.delete(b);
          const cracks = crackLines(b);
          for (let k = 0; k < Math.min(st * 2, cracks.length); k++) {
            const part = grow && k >= grow.from * 2 ? p : 1;
            for (const line of cracks[k]) {
              if (line.twig && part < 0.8) continue; // zijtakjes pas als de barst bijna uit is
              const pts = line.pts, n = line.twig ? 1 : (pts.length - 1) * part;
              if (game.map[Math.round(pts[0][1]) * G.W + Math.round(pts[0][0])] === G.WATER) continue;
              // hoe verder het vak is, hoe dikker de barsten; vlak voor het breken ook een natte rand
              const wk = look.ice.crackWidth * (1 + look.ice.crackGrow * (st - 1));
              const passes = st >= 3 ? [[0x0c1c2c, 0.22, 0.42, 0], ...CRACK_LINES] : CRACK_LINES;
              for (const [col, alpha, w0, off] of passes) {
                const width = w0 * wk;
                crackG.moveTo(pts[0][0] + off, pts[0][1] + off);
                for (let i = 1; i <= Math.ceil(n); i++) {
                  const f = Math.min(1, n - (i - 1)), [ax, ay] = pts[i - 1], [qx, qy] = pts[i];
                  crackG.lineTo(ax + (qx - ax) * f + off, ay + (qy - ay) * f + off);
                }
                crackG.stroke({ color: col, alpha, width: line.twig ? width * 0.7 : width, cap: 'round', join: 'round' });
              }
            }
          }
        }
      }
    }
    // glinstering: vaste plekken op het ijs (elke 3 cellen een kans) die af en toe oplichten
    if (look.iceShine) {
      for (let gy = Math.floor(cam.y / 3) * 3; gy < cam.y + cam.h; gy += 3) {
        for (let gx = Math.floor(cam.x / 3) * 3; gx < cam.x + cam.w; gx += 3) {
          const h = hash(gx * 7 + 3, gy * 11 + 5);
          if (h % 5) continue;
          const x = gx + (h >>> 8) % 3, y = gy + (h >>> 12) % 3;
          if (!G.inBounds(x, y) || game.terrain[y * G.W + x] !== ICE_CLS || game.map[y * G.W + x] !== G.DIRT) continue;
          const tw = Math.sin(now / (600 + (h >>> 16) % 900) + (h % 628) / 100);
          if (tw < 0.85) continue;
          const s = sparkles.next(), k = (tw - 0.85) / 0.15;
          s.position.set(x + 0.5, y + 0.5); s.width = s.height = 1.2 + k * 0.8;
          s.alpha = k * look.iceShine; s.rotation = (h % 100) / 100;
        }
      }
    }
    sparkles.end();
  }

  // Stof in beeld (look.weather 'dust', Barbarossa en Berlijn): trage vlekjes in de wereld die
  // binnen de camera blijven, in een storm meer en harder. Sneeuw, stuifzand en regen tekent
  // view/weather-view.js.
  const flakes = [], flakeSprites = spritePool(L.effects.addChild(new Container()), TEX.soft);
  const DUST = { tint: 0xd8c09a, fall: [0.5, 0.5], wind: 7, size: [0.8, 1.4], alpha: [0.18, 0.15] };
  const wrap = (v, lo, len) => lo + ((((v - lo) % len) + len) % len);
  function drawWeather(cam, now, dt) {
    weatherView.update(cam, now, dt);
    const w = look.weather === 'dust' ? DUST : null, storm = eraserInfo(game)?.active ? look.stormFactor : 1;
    flakeSprites.begin();
    const n = w ? Math.round((look.amount * cam.w * cam.h * storm) / 10000) : 0;
    while (flakes.length < n) flakes.push({ x: cam.x + Math.random() * cam.w, y: cam.y + Math.random() * cam.h, z: Math.random(), ph: Math.random() * 6.3 });
    for (let k = 0; k < n; k++) {
      const f = flakes[k], wind = w.wind * storm * (0.6 + f.z);
      const vx = wind + Math.sin(now / 900 + f.ph) * 0.4, vy = w.fall[0] + w.fall[1] * f.z;
      f.x = wrap(f.x + vx * dt, cam.x - 2, cam.w + 4);
      f.y = wrap(f.y + vy * dt, cam.y - 2, cam.h + 4);
      const s = flakeSprites.next();
      s.tint = w.tint; s.alpha = w.alpha[0] + w.alpha[1] * f.z;
      s.position.set(f.x, f.y);
      s.width = s.height = w.size[0] + w.size[1] * f.z;
    }
    flakeSprites.end();
  }

  // Een eigen stijllaag over het beeld (witte mist): de stijl geeft een canvas terug dat over
  // het hele speelveld wordt uitgerekt, of niets
  let overlayCanvas = null;
  function drawStyleOverlay(cam, now) {
    const c = style.overlay?.(cam, now);
    overlaySprite.visible = !!c;
    if (!c) return;
    if (c !== overlayCanvas || overlaySprite.texture.width !== c.width || overlaySprite.texture.height !== c.height) {
      if (overlayCanvas) overlaySprite.texture.destroy(true);
      overlayCanvas = c;
      overlaySprite.texture = textureOf(c);
    } else overlaySprite.texture.source.update();
    overlaySprite.width = canvas.width; overlaySprite.height = canvas.height;
  }

  // Sporenwisser (storm): waas (die aanzwelt en afneemt) en waaiende strepen over het hele beeld zolang hij woedt, en een
  // melding bovenin (waarschuwing vooraf, aftellen tijdens). style.eraser: {name, haze, hazeAlpha, streak (null = geen), banner}
  function drawEraser(now) {
    eraserG.clear();
    const st = style.eraser, info = st && eraserInfo(game), W = canvas.width, H = canvas.height, s = devicePixelRatio || 1;
    if (st && weatherView.stormShown > 0) eraserG.rect(0, 0, W, H).fill({ color: tintOf(st.haze), alpha: st.hazeAlpha * weatherView.stormShown });
    if (!info || (!info.active && !info.warn)) { eraserLabel.hide(); return; }
    if (info.active) {
      for (let i = 0; st.streak && i < 140; i++) { // sneeuw en zand hebben geen strepen: daar waaien vlokken en korrels
        const speed = 0.35 + (i % 7) * 0.08, len = (18 + (i % 5) * 14) * s;
        const x = ((i * 137.3 + now * speed * s) % (W + 200 * s)) - 100 * s;
        const y = ((i * 71.9) % 100) / 100 * H + Math.sin(now / 900 + i) * 12 * s;
        eraserG.moveTo(x, y).lineTo(x + len, y + len * 0.18).stroke({ color: tintOf(st.streak), alpha: 0.45, width: (1 + (i % 3)) * s, cap: 'round' });
      }
    }
    const blink = !info.active && Math.floor(now / 400) % 2; // knipperen tijdens de waarschuwing
    if (st.banner === false || blink) { eraserLabel.hide(); return; }
    const name = st.name || info.label.toUpperCase();
    const txt = info.active ? `${name} — NOG ${info.secs} S` : `${name} OVER ${info.secs} S`;
    eraserLabel.set(txt, { size: 14 * s, pad: 10 * s, h: 26 * s, color: info.active ? 0xffd27a : 0xff8a5a, bg: 0x140e0a, alpha: 0.78 });
    eraserLabel.at((W - eraserLabel.width) / 2, 12 * s);
  }

  // ---------- Zicht (§9) ----------
  // ?debug=alles: alles zichtbaar (alleen op deze computer, voor het ontwikkelen)
  const DEBUG_HOST = ['localhost', '127.0.0.1'].includes(location.hostname);
  const debugParam = (k) => new URLSearchParams(location.search).get(k);
  const DEBUG = DEBUG_HOST && debugParam('debug') === 'alles';
  // ?zoom=3: dichter op de tank (alleen op deze computer, om details te bekijken)
  const requestedZoom = DEBUG_HOST ? Number(debugParam('zoom')) : NaN;
  let ZOOM = Number.isFinite(requestedZoom) && requestedZoom > 0
    ? Math.max(CAMERA_ZOOM.min, Math.min(CAMERA_ZOOM.max, requestedZoom))
    : CAMERA_ZOOM.default;
  // ?kijk=0.5,0.45: de camera kijkt naar die plek (fractie van de kaart) in plaats van naar je tank;
  // in de console ook blitzView.lookAt(0.5, 0.45), en lookAt() weer terug naar je tank
  let FOCUS = (DEBUG_HOST && debugParam('kijk')?.split(',').map(Number)) || null;
  // zichtcirkel in cellen: de halve hoogte van het beeld; het weer (game.vision, in T) kan hem
  // kleiner maken
  const visionRadius = () => {
    const cfg = game.weather?.flags.searchlights, me = eye(), viewH = view.cam?.h ?? style.viewCells;
    // M-toets (host): mist uit voor iedereen → standaardzicht
    if (game.fogOff) return G.visionRadius(viewH, G.VISION.defaultT);
    // in een zoeklicht zie je verder (§10.9)
    if (cfg && me && searchlightAt(cfg, game.tick - game.mapTick, me.x, me.y)) return G.visionRadius(viewH, cfg.visibility);
    return G.visionRadius(viewH, game.vision ?? G.VISION.defaultT);
  };
  // waar kijk je vandaan: je eigen tank en zijn rijrichting (null als je dood bent)
  function eye() {
    const self = game.tanks.get(game.me);
    if (self && self.a && self.rx !== undefined) return { x: Math.round(self.rx), y: Math.round(self.ry), ang: self.ang };
    return null;
  }
  // Eigen bedekte tank (storm): de tank blijft eronder te zien, verbleekt, met een hoop sneeuw, zand
  // of stof erover in de vorm van de tank. De hoop groeit aan (BURIAL.growMs) en valt eraf als je
  // weer gaat rijden of schiet. De loop steekt eruit, de toren schemert erdoor.
  function driftTexture() {
    const { px, length: len, width: wid, turret } = BURIAL, w = Math.ceil(len * px), h = Math.ceil(wid * px);
    const [r, g, b] = rgb(style.burialColor || '#ece8dc');
    return drawnTexture(w, h, (ctx) => {
      const rnd = G.mulberry32(4242), soft = 0.45 * px;
      // hoop: de vorm van de romp, met een zachte rand en een paar bulten langs de kant
      ctx.filter = `blur(${soft}px)`;
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.beginPath(); ctx.roundRect(1.3 * soft, 1.3 * soft, w - 2.6 * soft, h - 2.6 * soft, 1.6 * px); ctx.fill();
      for (let k = 0; k < 9; k++) {
        const side = k % 2 ? 1 : -1, u = 0.15 + rnd() * 0.7;
        ctx.beginPath(); ctx.ellipse(u * w, h / 2 + side * (h / 2 - 1.6 * soft), (0.5 + rnd() * 0.6) * px, (0.3 + rnd() * 0.4) * px, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.filter = 'none';
      // licht van linksboven, schaduw rechtsonder: een hoop, geen plakje
      ctx.globalCompositeOperation = 'source-atop';
      const lg = ctx.createLinearGradient(0, 0, w, h);
      lg.addColorStop(0, 'rgba(255, 255, 255, 0.35)'); lg.addColorStop(0.5, 'rgba(255, 255, 255, 0)'); lg.addColorStop(1, 'rgba(40, 46, 60, 0.3)');
      ctx.fillStyle = lg; ctx.fillRect(0, 0, w, h);
      // de toren schemert erdoor (iets voor het midden: het midden van de hoop ligt achter de toren)
      ctx.globalCompositeOperation = 'destination-out';
      const tx = w / 2 + BURIAL.turretAt * px, tg = ctx.createRadialGradient(tx, h / 2, 0, tx, h / 2, 1.4 * px);
      tg.addColorStop(0, `rgba(0, 0, 0, ${turret})`); tg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = tg; ctx.fillRect(0, 0, w, h);
    });
  }
  const burialTint = rgb(style.burialColor || '#ece8dc');
  const puff = style.clouds?.puff ? 'puff' : style.clouds?.dust ? 'dust' : Object.keys(style.clouds || { smoke: 1 })[0];
  let buriedSince = 0, wasBuried = false;
  // s: de tank in beeld (body: container met romp en rupsen, shadow), t: je tank
  function drawBuried(t, s, now) {
    if (!t.b) {
      if (wasBuried) { // de hoop valt eraf
        particles.spawn(puff, t.rx, t.ry, BURIAL.puff, { speed: 5, life: 1.1, r0: 1, r1: 3.5 });
        wasBuried = false;
      }
      drift.visible = false;
      return;
    }
    if (!wasBuried) { buriedSince = now; wasBuried = true; }
    const k = Math.min(1, (now - buriedSince) / BURIAL.growMs), c = Math.cos(t.ang), sn = Math.sin(t.ang);
    const base = s.body.tint, mix = (sh) => Math.round(((base >> sh) & 255) + (burialTint[2 - sh / 8] - ((base >> sh) & 255)) * BURIAL.fade * k);
    s.body.tint = (mix(16) << 16) | (mix(8) << 8) | mix(0);
    s.shadow.visible = k < 0.5;
    drift.visible = true;
    drift.position.set(t.rx + 0.5 + BURIAL.at * c, t.ry + 0.5 + BURIAL.at * sn);
    drift.rotation = t.ang;
    drift.scale.set((0.6 + 0.4 * k) / BURIAL.px);
    drift.alpha = k;
  }
  // Buiten de zichtstraal steeds vager en donkerder naar de rand van het venster. Het verloop
  // staat op een canvas dat alleen opnieuw getekend wordt als de verhouding verandert.
  let visionKey = '';
  function drawFog(me, cam) {
    const r = visionRadius(), far = Math.max(r + 1, Math.hypot(cam.w, cam.h) / 2 + Math.hypot(me.x + 0.5 - (cam.x + cam.w / 2), me.y + 0.5 - (cam.y + cam.h / 2)));
    const fade = (game.weather?.flags.night || game.night) ? 0.92 : FOG.fade; // 's nachts veel donkerder
    const ratio = Math.round((r / far) * 400) / 400, key = `${ratio},${fade},${look.fogSoft}`;
    if (key !== visionKey) {
      visionKey = key;
      const g = visionCanvas.getContext('2d'), c = visionCanvas.width / 2;
      const grad = g.createRadialGradient(c, c, c * ratio * (1 - look.fogSoft), c, c, c); // zachte rand
      grad.addColorStop(0, 'rgba(8, 8, 10, 0)');
      grad.addColorStop(0.55, `rgba(8, 8, 10, ${fade * 0.6})`);
      grad.addColorStop(1, `rgba(8, 8, 10, ${fade})`);
      g.clearRect(0, 0, 2 * c, 2 * c);
      g.fillStyle = grad; g.fillRect(0, 0, 2 * c, 2 * c);
      visionSprite.texture.source.update();
    }
    visionSprite.position.set(me.x + 0.5, me.y + 0.5);
    visionSprite.width = visionSprite.height = 2 * far;
  }
  // Waar heb je geen zicht? Achter gebouwen, begroeiing, rotsen en rook, en buiten de cirkel
  // naast en achter je. Per 2 cellen precies dezelfde regel als voor tanks (visibleCell), dus waar
  // het licht is, zie je een tank ook. Daaruit twee plaatjes: de schaduw (donkerder, alleen met
  // het zichtveld in beeld) en het masker (wit = verborgen) voor de schone kaart en de ijsbarsten,
  // zodat je daar nooit tunnels, sporen of barsten ziet. Opnieuw uitgerekend als je verplaatst of
  // draait, of als de zichtcirkel, de kaart of de rook verandert.
  const SH = 2, shadowCanvas = document.createElement('canvas'), shctx = shadowCanvas.getContext('2d');
  const maskCanvas = document.createElement('canvas'), maskCtx = maskCanvas.getContext('2d');
  let shadowKey = '', shadowAt = 0, mapVersion = 0, maskTex = null;
  const smoothstep = (edge0, edge1, x) => {
    const t = Math.min(1, Math.max(0, (x - edge0) / Math.max(1, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const shadowFalloffCells = () => Math.max(1, Math.round((FOG.shadowFalloffT || 1) * G.T / SH));
  // canvas naar de texture van een sprite (nieuwe texture als de maat veranderde)
  function putCanvas(sprite, c, resized) {
    if (resized || !sprite.texture.source.resource) {
      if (sprite.texture.source.resource) sprite.texture.destroy(true);
      sprite.texture = textureOf(c);
    } else sprite.texture.source.update();
  }
  function drawSight(me, cam) {
    const x0 = Math.floor(cam.x / SH) * SH, y0 = Math.floor(cam.y / SH) * SH;
    const gw = Math.ceil(cam.w / SH) + 2, gh = Math.ceil(cam.h / SH) + 2;
    const turn = me.ang === undefined ? '' : Math.round((me.ang * 90) / Math.PI); // per 2 graden
    const smoke = game.smokes.map((s) => s.until).join('.'), r = visionRadius();
    const falloff = shadowFalloffCells();
    // bedekte vijanden: de tunnel eronder verbergen in het clean-masker (niet de schaduw)
    let buriedKey = '';
    for (const [id, t] of game.tanks) if (id !== game.me && t.b && t.a) buriedKey += `${id},${t.x},${t.y};`;
    const key = `${me.x},${me.y},${turn},${Math.round(r)},${x0},${y0},${gw},${gh},${mapVersion},${smoke},${buriedKey},${falloff}`;
    const now = performance.now();
    if (key !== shadowKey && now - shadowAt > 80) {
      shadowKey = key; shadowAt = now;
      const resized = shadowCanvas.width !== gw || shadowCanvas.height !== gh;
      if (resized) { shadowCanvas.width = maskCanvas.width = gw; shadowCanvas.height = maskCanvas.height = gh; }
      const img = shctx.createImageData(gw, gh), mask = maskCtx.createImageData(gw, gh), a = Math.round(FOG.shadow * 255);
      const visible = Array.from({ length: gw * gh }, () => 0);
      for (let j = 0; j < gh; j++) {
        for (let i = 0; i < gw; i++) {
          const x = x0 + i * SH, y = y0 + j * SH;
          const isVisible = visibleCell(game.map, me, x, y, r, game.smokes);
          if (isVisible) visible[j * gw + i] = 1;
        }
      }
      // Geziene tunnels en sporen bijwerken: zichtbare cellen onthouden
      if (seenDug || seenAxes) {
        for (let j = 0; j < gh; j++) {
          for (let i = 0; i < gw; i++) {
            if (!visible[j * gw + i]) continue;
            for (let dy = 0; dy < SH; dy++) {
              for (let dx = 0; dx < SH; dx++) {
                const cx = x0 + i * SH + dx, cy = y0 + j * SH + dy;
                if (!G.inBounds(cx, cy)) continue;
                const ci = cy * G.W + cx;
                let dirty = false;
                if (seenDug) {
                  if (game.map[ci] === G.EMPTY && !seenDug[ci]) { seenDug[ci] = 1; dirty = true; }
                  if (game.track[ci] !== seenTrack[ci]) { seenTrack[ci] = game.track[ci]; dirty = true; }
                }
                if (seenAxes && game.world.trackAxes) {
                  for (let a = 0; a < 4; a++) {
                    if (game.world.trackAxes[a][ci] !== seenAxes[a][ci]) {
                      seenAxes[a][ci] = game.world.trackAxes[a][ci]; dirty = true;
                    }
                  }
                }
                if (dirty) gpu.markCell(cx, cy);
              }
            }
          }
        }
      }
      for (let j = 0; j < gh; j++) {
        for (let i = 0; i < gw; i++) {
          const idx = j * gw + i;
          if (visible[idx]) continue;
          let minDist = Number.POSITIVE_INFINITY;
          for (let dy = -falloff; dy <= falloff; dy++) {
            const yy = j + dy;
            if (yy < 0 || yy >= gh) continue;
            for (let dx = -falloff; dx <= falloff; dx++) {
              const xx = i + dx;
              if (xx < 0 || xx >= gw) continue;
              if (!visible[yy * gw + xx]) continue;
              const dist = Math.hypot(dx, dy);
              if (dist < minDist) minDist = dist;
            }
          }
          const k = idx * 4;
          const shadowAlpha = Number.isFinite(minDist)
            ? a * smoothstep(0, falloff, minDist)
            : a;
          img.data[k + 3] = Math.min(255, Math.round(Math.max(0, shadowAlpha)));
          mask.data[k] = mask.data[k + 1] = mask.data[k + 2] = mask.data[k + 3] = 255;
        }
      }
      // bedekte vijand: schone kaart over de tankvorm, zodat de tunnel niet zichtbaar is
      const TR = G.TANK_R;
      for (const [id, t] of game.tanks) {
        if (id === game.me || !t.b || !t.a) continue;
        for (let dy = -TR; dy <= TR; dy++) {
          const my = Math.round((t.y + dy - y0) / SH);
          if (my < 0 || my >= gh) continue;
          for (let dx = -TR; dx <= TR; dx++) {
            const mx = Math.round((t.x + dx - x0) / SH);
            if (mx < 0 || mx >= gw) continue;
            const k = (my * gw + mx) * 4;
            mask.data[k] = mask.data[k + 1] = mask.data[k + 2] = mask.data[k + 3] = 255;
          }
        }
      }
      shctx.putImageData(img, 0, 0);
      maskCtx.putImageData(mask, 0, 0);
      putCanvas(sightSprite, shadowCanvas, resized);
      putCanvas(cleanMask, maskCanvas, resized);
      maskTex = cleanMask.texture;
      // één pixel per SH cellen (schaal in plaats van breedte: het masker van de barsten wisselt
      // van texture, zie drawWorld)
      for (const s of [sightSprite, cleanMask, crackMask, plantMask]) { s.position.set(x0 - SH / 2, y0 - SH / 2); s.scale.set(SH); }
    }
    if (maskTex) crackMask.texture = plantMask.texture = maskTex; // zelfde masker (barsten: omgekeerd, zie crackLayer)
    // de grondshader leest hetzelfde masker: daar de schone kaart
    if (maskTex) gpu.setMask(maskTex, cleanMask.x, cleanMask.y, maskTex.width * SH, maskTex.height * SH);
  }
  // Rook: blokkeert het zicht zolang hij hangt (game.smokes, van de server)
  function drawSmokes(now) {
    smokes.begin();
    for (const s of game.smokes) {
      for (let k = 0; k < 5; k++) {
        const a = k * 1.3 + now / 3000, x = s.x + Math.cos(a) * s.r * 0.4, y = s.y + Math.sin(a * 1.3) * s.r * 0.35;
        const p = smokes.next();
        p.tint = 0x464440; p.alpha = 0.55;
        p.position.set(x, y); p.width = p.height = s.r * 1.5;
      }
    }
    smokes.end();
  }

  // ---------- Richtingshints (§8): gloed aan de rand in één van 8 richtingen ----------
  const hints = [];
  function addHint(x, y) {
    const me = eye();
    if (!me) return;
    hints.push({ dir: hintDirection(x - me.x, y - me.y), t0: performance.now() });
  }
  // zijde: [positie, draaiing, lengte] van het verloop (vol aan de rand, naar binnen weg)
  const HINT_SIDES = (W, H) => [[W, 0, Math.PI / 2, W], [W, H, Math.PI, H], [0, H, -Math.PI / 2, W], [0, 0, 0, H]];
  // ---------- Bombardementsgloed: alle schermranden rood (§10.8) ----------
  let barrageGlow = null; // { t0, dur } — actief tijdens de waarschuwingsfase
  function drawHints(now) {
    const W = canvas.width, H = canvas.height, d = Math.min(W, H) * 0.16;
    hintSprites.begin(); hintCorners.begin();
    for (let k = hints.length - 1; k >= 0; k--) {
      const age = (now - hints[k].t0) / 1000;
      if (age > HINTS.glowSeconds) { hints.splice(k, 1); continue; }
      const alpha = 0.75 * (age < 0.25 ? age / 0.25 : 1 - (age - 0.25) / (HINTS.glowSeconds - 0.25)); // oplichten en doven
      const dir = hints[k].dir;
      if (dir % 2 === 0) { // een zijde
        const [x, y, rot, len] = HINT_SIDES(W, H)[dir / 2], s = hintSprites.next();
        s.position.set(x, y); s.rotation = rot; s.scale.set(d / 64, len / 4);
        s.tint = 0xff4628; s.alpha = alpha;
      } else { // een hoek
        const [cx, cy] = [[W, 0], [W, H], [0, H], [0, 0]][(dir - 1) / 2], s = hintCorners.next();
        s.position.set(cx, cy); s.width = s.height = d * 4.4;
        s.tint = 0xff4628; s.alpha = alpha;
      }
    }
    // bombardementsgloed: alle randen tegelijk, pulserende rode gloed
    if (barrageGlow) {
      const age = now - barrageGlow.t0;
      if (age > barrageGlow.dur) { barrageGlow = null; }
      else {
        const fadeIn = Math.min(1, age / 100);
        const fadeOut = age > barrageGlow.dur - 300 ? (barrageGlow.dur - age) / 300 : 1;
        const pulse = 0.5 + 0.5 * Math.sin(now / 100);
        const a = fadeIn * fadeOut * (0.4 + 0.3 * pulse);
        const sides = HINT_SIDES(W, H), corners = [[W, 0], [W, H], [0, H], [0, 0]];
        for (const [x, y, rot, len] of sides) {
          const s = hintSprites.next();
          s.position.set(x, y); s.rotation = rot; s.scale.set(d / 64, len / 4);
          s.tint = 0xff2200; s.alpha = a;
        }
        for (const [cx, cy] of corners) {
          const s = hintCorners.next();
          s.position.set(cx, cy); s.width = s.height = d * 4.4;
          s.tint = 0xff2200; s.alpha = a;
        }
      }
    }
    hintSprites.end(); hintCorners.end();
  }
  // Welke gebeurtenissen geven een hint? Zie hintSource (shared/vision.js): geluiden binnen
  // gehoorafstand, grote gebeurtenissen overal, en nooit van een tegenstander die je scherp ziet.
  function hintFor(e) {
    if (DEBUG) return;
    const at = hintSource(e, {
      me: eye(), self: game.me,
      seenOf: (id) => game.tanks.get(id)?.seen ?? null,
      posOf: (id) => game.tanks.get(id) ?? null,
    });
    if (at) {
      addHint(at.x, at.y);
      const me = eye();
      if (me) audio.onHint(hintDirection(at.x - me.x, at.y - me.y));
    }
  }

  // ---------- Renderer en beeldlus ----------
  // Pixi tekent op het canvas #game, in schermpixels (devicePixelRatio zit in de maat zelf).
  let renderer = null, lastFrame = performance.now(), lastShield = null;
  let alive = true, resize = null; // alive = false na destroy(): de beeldlus stopt
  const panel = $('panel');
  const panelSize = () => [Math.max(1, Math.round(panel.clientWidth * (devicePixelRatio || 1))), Math.max(1, Math.round(panel.clientHeight * (devicePixelRatio || 1)))];
  autoDetectRenderer({ canvas, preference: 'webgl', width: panelSize()[0], height: panelSize()[1], resolution: 1, antialias: true, background: style.background })
    .then((r) => {
      renderer = r;
      if (!alive) { destroyRenderer(); return; } // al opgeruimd voordat de renderer klaar was
      resize = new ResizeObserver(() => renderer.resize(...panelSize()));
      resize.observe(panel);
      requestAnimationFrame(frame);
    });
  // De videokaart meteen vrijgeven (Pixi laat de WebGL-context los) en het canvas weghalen
  function destroyRenderer() {
    renderer.destroy({ removeView: true });
    renderer = null;
  }

  // ?fps=1 (alleen localhost): beelden per seconde en rekentijd per beeld linksboven
  const FPS = DEBUG_HOST && debugParam('fps'), fpsLabel = FPS ? createLabel(L.ui) : null;
  const fpsStat = { frames: 0, cpu: 0, worst: 0, t0: performance.now(), text: '' };
  function countFrame(now, cpu) {
    fpsStat.frames++; fpsStat.cpu += cpu; fpsStat.worst = Math.max(fpsStat.worst, cpu);
    if (now - fpsStat.t0 >= 1000) {
      const fps = (fpsStat.frames * 1000) / (now - fpsStat.t0);
      fpsStat.text = `${fps.toFixed(0)} FPS · ${(fpsStat.cpu / fpsStat.frames).toFixed(1)} ms (max ${fpsStat.worst.toFixed(1)})`;
      Object.assign(fpsStat, { frames: 0, cpu: 0, worst: 0, t0: now });
      view.fps = fpsStat.text;
    }
    const s = devicePixelRatio || 1;
    fpsLabel.set(fpsStat.text || '…', { size: 12 * s, pad: 8 * s, h: 22 * s });
    fpsLabel.at(8 * s, 8 * s);
  }

  // Meten zonder zichtbaar venster (alleen localhost, blitzView.bench() in de console van de
  // weergave): n beelden direct na elkaar tekenen en telkens wachten tot de videokaart klaar is
  function bench(n = 120) {
    const gl = renderer.gl, px = new Uint8Array(4), times = [];
    for (let k = 0; k < n; k++) {
      const t0 = performance.now();
      frame(t0, true);
      gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / n;
    return { avg: +avg.toFixed(2), p95: +times[Math.floor(n * 0.95)].toFixed(2), max: +times[n - 1].toFixed(2), ground: 'shader' };
  }

  function frame(now, once = false) {
    if (!alive) return;
    if (!once) requestAnimationFrame(frame);
    const t0 = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    world.visible = L.ui.visible = !!game.map;
    if (game.map && mapReady) { drawWorld(now, dt); drawRoundLabel(); drawGauge(); drawZoomLabel(now); drawSpeedLabel(now); side.drawMinimap(); }
    side.drawCard(now);
    if (game.status === 'playing') gameOverlay();
    gpu.flushSwatches(); // legenda: uitsnedes van de grond
    renderer.render(stage);
    if (FPS) countFrame(now, performance.now() - t0);
  }

  // ---------- Gevaren en schaarse middelen in beeld (view/hazards-view.js) ----------
  const hz = createHazardView({
    game, at, marks, effects, lights, badges, badgeRings, badgeTex, particles, miragePool, visionRadius, fx,
    tankTexture, TANK_PX,
    get pal() { return pal; }, get bridgeSprites() { return bridgeView.active; },
    texture: (name) => objectView.texture(name), props: L.marks.addChild(new Container()), seesSharp,
  });

  // ---------- Ronde en score (§2) ----------
  const nameOf = (id) => style.teams[id]?.name || `SPELER ${id + 1}`;
  function gameOverlay() {
    const g = game.game, self = game.tanks.get(game.me);
    const secs = Math.max(0, Math.ceil((g.until - game.tick) / G.TICK_RATE));
    if (g.phase === 'lobby') {
      setOverlay('WACHTKAMER', game.me === game.host ? 'jij bent de host: kies bovenin een kaart en grootte en druk op START' : 'wachten tot de host het spel start…');
    } else if (g.phase === 'over') setOverlay(`${g.w === game.me ? 'GEWONNEN' : 'WINNAAR: ' + nameOf(g.w)}`, `nieuw spel met een nieuwe kaart over ${secs} s`);
    else if (g.phase === 'pause') {
      const who = g.rw < 0 ? (game.tanks.size > 2 ? 'ronde voorbij' : 'niemand wint de ronde') : `${nameOf(g.rw)} wint de ronde`;
      setOverlay(`RONDE ${g.round + 1}`, `${who} · iedereen terug naar de basis over ${secs} s`);
    } else setOverlay(self && self.a === 0 ? 'UITGESCHAKELD' : '', 'wacht op de volgende ronde…');
  }
  // Meter van de kaart (zand, motorwarmte, temperatuur) boven het rondelabel
  function drawGauge() {
    gaugeG.clear();
    const m = game.rules.meter, self = game.tanks.get(game.me);
    if (!m || !self) { gaugeLabel.hide(); return; }
    const s = devicePixelRatio || 1, x = 8 * s, y = canvas.height - 58 * s, w = 180 * s, h = 22 * s, v = (self.g ?? 0) / 100;
    const warn = m.danger !== undefined && (m.low ? self.g <= m.danger : self.g >= m.danger);
    gaugeG.rect(x, y, w, h).fill({ color: 0x100c08, alpha: 0.7 });
    gaugeG.rect(x + 4 * s, y + 4 * s, (w - 8 * s) * v, h - 8 * s).fill(warn ? 0xe0533a : m.color || 0xe0b040);
    gaugeLabel.set(`${m.label.toUpperCase()} ${self.g ?? 0}`, { size: 11 * s, pad: 8 * s, h });
    gaugeLabel.at(x, y);
  }

  // Rondenummer en hoe je wint, linksonder in beeld
  function drawRoundLabel() {
    const goal = G.scoreMode(game.scorePlayers ?? game.tanks.size, game.gameMode) === 'rounds' ? `${game.rounds} RONDES WINT` : `${game.rounds} KILLS WINT`;
    const s = devicePixelRatio || 1;
    roundLabel.set(`RONDE ${game.game.round} · ${goal}`, { size: 12 * s, pad: 8 * s, h: 22 * s });
    roundLabel.at(8 * s, canvas.height - 30 * s);
  }

  function drawZoomLabel(now) {
    if (now >= zoomLabelUntil) { zoomLabel.hide(); return; }
    const s = devicePixelRatio || 1;
    zoomLabel.set(`ZOOM ${ZOOM.toFixed(1)}×`, { size: 14 * s, pad: 10 * s, h: 26 * s, color: 0xf0e6c8, bg: 0x100c08, alpha: 0.82 });
    zoomLabel.at((canvas.width - zoomLabel.width) / 2, 44 * s);
  }

  function drawSpeedLabel(now) {
    if (game.speedSeq !== speedSeqSeen) { speedSeqSeen = game.speedSeq; speedLabelUntil = now + G.SPEED.labelSeconds * 1000; }
    if (now >= speedLabelUntil) { speedLabel.hide(); return; }
    const s = devicePixelRatio || 1, pct = game.speedPct;
    const edge = pct <= G.SPEED.min ? ' (MIN)' : pct >= G.SPEED.max ? ' (MAX)' : '';
    speedLabel.set(`SNELHEID ${pct}%${edge}`, { size: 14 * s, pad: 10 * s, h: 26 * s, color: 0xf0e6c8, bg: 0x100c08, alpha: 0.82 });
    speedLabel.at((canvas.width - speedLabel.width) / 2, 76 * s); // onder het zoomlabel
  }

  // Wat een stijl nodig heeft voor zijn effecten, en wat de spelpagina gebruikt (hooks, destroy)
  const view = {
    game, canvas, hooks,
    cam: { x: 0, y: 0, w: 0, h: 0, Z: 1, drawX: 0, drawY: 0 },
    at,
    get bases() { return bases; },
    colors: pal.hex, // kaartkleuren als #rrggbb (rock, veg, water, tunnel, classes[naam])
    shake(s) { shake = Math.max(shake, s); },
    drawMinimap: () => side.drawMinimap(),
    eraserInfo: () => eraserInfo(game),
    bench: (n) => (DEBUG_HOST && renderer ? bench(n) : null),
    lookAt: (fx, fy) => { if (DEBUG_HOST) FOCUS = fx === undefined ? null : [fx, fy]; },
    setZoom(value) {
      if (!Number.isFinite(value) || value <= 0) throw new RangeError('Zoom moet een positief getal zijn');
      ZOOM = Math.max(CAMERA_ZOOM.min, Math.min(CAMERA_ZOOM.max, value));
      zoomLabelUntil = performance.now() + CAMERA_ZOOM.indicatorMs;
      return ZOOM;
    },
    zoomBy(delta) { return view.setZoom(ZOOM + delta); },
    triggerMirage: () => hz.triggerMirage(),
    // effect afspelen om te bekijken (localhost): blitzView.play('explosie', x, y, {size: 14, add: true})
    play: (name, x, y, o) => DEBUG_HOST && fx.play(name, x, y, o),
    assets: () => assetReport, // welke texturen en sprites er gebruikt worden (de rest is procedureel of de oude tekening)
    // Opruimen bij een kaart met een andere stijl: beeldlus stoppen, videokaart vrijgeven
    destroy() {
      alive = false;
      resize?.disconnect();
      if (renderer) destroyRenderer();
      stage.destroy({ children: true });
      gpu.destroy();
      objectView.destroy();
      buildingView.destroy();
      rowsView.destroy();
      spoorView.destroy();
      if (window.blitzView === view) delete window.blitzView;
    },
  };
  // De kaart kan er al zijn (kaartwissel, of de stijl laadde later dan het instapbericht). Pas na
  // deze functie, want de stijl heeft zijn view dan nog niet (view = startWorld(...)).
  if (game.map) queueMicrotask(() => { if (alive) { mapReady = false; loadMap(game.map); mapReady = true; hooks.onStatus(game.status); } });
  if (DEBUG_HOST) window.blitzView = view; // voor bench() in de console
  return view;
}
