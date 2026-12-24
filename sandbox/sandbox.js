// Hoofdmodule van de destructie-sandbox: PixiJS-app, gameloop, input en debug-overlays.
import { Application, Container } from 'pixi.js';
import { createTank, TANK_W, TANK_H } from '/sandbox/tank.js';
import { createBuildings } from '/sandbox/buildings.js';

const PX = 32; // pixels per cel (zelfde als de game)

// Speelveld in cellen — één scherm, niet scrollend
const FIELD_W = 40;
const FIELD_H = 28;

// ---------- PixiJS-app ----------
const app = new Application();
await app.init({
  width: FIELD_W * PX,
  height: FIELD_H * PX,
  backgroundColor: 0x3d3524,
  antialias: false,
  resolution: window.devicePixelRatio || 1,
  autoDensity: true,
});
document.body.prepend(app.canvas);

// Alles werkt in cellen; de stage schaalt naar pixels
app.stage.scale.set(PX);

// Lagen (van onder naar boven)
const groundLayer = app.stage.addChild(new Container());    // achtergrond + puindeeltjes op de grond
const puinLayer = app.stage.addChild(new Container());      // puinsprites (onderlaag)
const halfLayer = app.stage.addChild(new Container());      // halfkapotte sprites (middenlaag)
const buildingLayer = app.stage.addChild(new Container());  // intacte daklagen (bovenlaag)
const debugLayer = app.stage.addChild(new Container());     // botsings-/destructiemasker overlay
const projectileLayer = app.stage.addChild(new Container()); // kogels
const tankLayer = app.stage.addChild(new Container());      // tank
const effectLayer = app.stage.addChild(new Container());    // rook, mondingsvuur, inslagflitsen

// ---------- Invoer ----------
const keys = {};
window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyR') reset();
  if (e.code === 'F1') { e.preventDefault(); toggleDebug(); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

// ---------- Spelonderdelen ----------
let tank, buildings;
let hitCount = 0;
let debugVisible = false;

const fpsEl = document.getElementById('fps');
const hitsEl = document.getElementById('hits');

async function init() {
  buildings = createBuildings({
    fieldW: FIELD_W, fieldH: FIELD_H, px: PX,
    puinLayer, halfLayer, buildingLayer, debugLayer, groundLayer, effectLayer,
  });
  await buildings.generate();
  window.__buildings = buildings; // debug

  tank = await createTank({
    layer: tankLayer, effectLayer, projectileLayer,
    px: PX, fieldW: FIELD_W, fieldH: FIELD_H,
  });
  tank.spawn(FIELD_W / 2, FIELD_H / 2, 0);
}

async function reset() {
  hitCount = 0;
  hitsEl.textContent = 'Inslagen: 0';
  await buildings.reset();
  await buildings.generate();
  tank.spawn(FIELD_W / 2, FIELD_H / 2, 0);
}

function toggleDebug() {
  debugVisible = !debugVisible;
  debugLayer.visible = debugVisible;
}
debugLayer.visible = false;

// ---------- Gameloop ----------
let lastTime = performance.now();
let frameCount = 0;
let fpsTimer = 0;

app.ticker.add(() => {
  if (!tank || !buildings) return; // wacht tot init() klaar is
  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 1 / 30); // cap bij ~30 fps
  lastTime = now;

  // FPS-teller
  frameCount++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    fpsEl.textContent = `${Math.round(frameCount / fpsTimer)} fps`;
    frameCount = 0;
    fpsTimer = 0;
  }

  // Tank bewegen
  const input = {
    forward: keys['ArrowUp'] || keys['KeyW'],
    backward: keys['ArrowDown'] || keys['KeyS'],
    left: keys['ArrowLeft'] || keys['KeyA'],
    right: keys['ArrowRight'] || keys['KeyD'],
    fire: keys['Space'],
  };
  tank.update(dt, input, buildings);

  // Kogels
  const impacts = tank.updateProjectiles(dt, buildings);
  for (const imp of impacts) {
    hitCount++;
    hitsEl.textContent = `Inslagen: ${hitCount}`;
  }

  // Effecten
  buildings.updateEffects(dt);
});

await init();
