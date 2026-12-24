// Gebouwen voor de sandbox: echte sprites uit assets/zomer/buildings/ met drielaags destructie.
// Heel → half → puin, geleidelijk via het destructiemasker.
import { Container, Sprite, Texture, CanvasSource, Graphics } from 'pixi.js';
import {
  createMaskFromImage, punchHole, scorchMark,
  buildCollisionGrid, destroyedFraction, countOpaque,
  spawnDebris, spawnSmoke,
} from '/sandbox/destruction.js';

const STYLE = 'zomer';

// Gebouwtypen met hun grondvlak in cellen (uit BUILDINGS.footprints/sizes in config.js)
const TYPES = [
  { name: 'huis-woon', fw: 10, fh: 10 },
  { name: 'boerderij', fw: 19, fh: 17 },
  { name: 'huis-rij',  fw: 20, fh: 8 },
  { name: 'kantoorblok', fw: 12, fh: 5 },
];

const STAGES = ['heel', 'half', 'puin'];

// Drempel: >50% van heel kapot → wissel naar half; >70% van half → alleen puin
const HEEL_THRESHOLD = 0.50;
const HALF_THRESHOLD = 0.70;

// ----- Afbeelding laden -----

const imgCache = new Map();

function loadImage(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Kan ${src} niet laden`));
    img.src = src;
  });
  imgCache.set(src, p);
  return p;
}

/** Teken een afbeelding op een offscreen canvas op de native resolutie. */
function imageToCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return { canvas: c, ctx };
}

/** Maak een PixiJS-texture uit een canvas (kopieer pixeldata om caching te omzeilen). */
function textureFromCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const copy = document.createElement('canvas');
  copy.width = canvas.width; copy.height = canvas.height;
  copy.getContext('2d').putImageData(imgData, 0, 0);
  const source = new CanvasSource({ resource: copy });
  return new Texture({ source });
}

/** Maak een PixiJS-texture rechtstreeks uit een Image-element. */
function textureFromImage(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  const source = new CanvasSource({ resource: c });
  return new Texture({ source });
}

/** Sample de dominante kleur uit een canvas rond een punt. */
function sampleColor(ctx, px, py, w, h) {
  const x0 = Math.max(0, Math.floor(px) - 3);
  const y0 = Math.max(0, Math.floor(py) - 3);
  const x1 = Math.min(w, x0 + 7);
  const y1 = Math.min(h, y0 + 7);
  if (x1 <= x0 || y1 <= y0) return 0x8b4513;
  const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  let rr = 0, gg = 0, bb = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    rr += data[i]; gg += data[i + 1]; bb += data[i + 2]; n++;
  }
  if (!n) return 0x8b4513;
  return ((rr / n) << 16) | ((gg / n) << 8) | (bb / n);
}

// ----- Hoofd-export -----

export function createBuildings({ fieldW, fieldH, px, puinLayer, halfLayer, buildingLayer, debugLayer, groundLayer, effectLayer }) {
  const buildings = [];
  const effects = { debris: [], smoke: [] };

  async function generate() {
    clear();

    // Kies 3–5 gebouwen met willekeurige typen
    const count = 3 + Math.floor(Math.random() * 3);
    const placed = [];

    for (let attempt = 0; attempt < 400 && placed.length < count; attempt++) {
      const typeIdx = Math.floor(Math.random() * TYPES.length);
      const type = TYPES[typeIdx];
      const fw = type.fw, fh = type.fh;
      const margin = 2;
      const cx = margin + fw / 2 + Math.random() * (fieldW - fw - margin * 2);
      const cy = margin + fh / 2 + Math.random() * (fieldH - fh - margin * 2);

      // Overlap-check
      let ok = true;
      for (const p of placed) {
        const dx = Math.abs(cx - p.cx), dy = Math.abs(cy - p.cy);
        if (dx < (fw + p.fw) / 2 + 2 && dy < (fh + p.fh) / 2 + 2) { ok = false; break; }
      }
      // Niet in het midden (tank-spawn)
      if (Math.abs(cx - fieldW / 2) < 6 && Math.abs(cy - fieldH / 2) < 6) ok = false;
      if (!ok) continue;

      placed.push({ cx, cy, fw, fh, type });
    }

    // Laad sprites en bouw gebouwen
    for (const p of placed) {
      const bld = await makeBuilding(p.cx, p.cy, p.type);
      if (bld) buildings.push(bld);
    }
  }

  async function makeBuilding(cx, cy, type) {
    const { name, fw, fh } = type;
    const basePath = `/assets/${STYLE}/buildings/${name}`;

    // Laad de drie fasen
    const [heelImg, halfImg, puinImg] = await Promise.all(
      STAGES.map((s) => loadImage(`${basePath}-${s}.png`)),
    );

    // Native sprite-afmetingen (alle drie dezelfde maat)
    const sprW = heelImg.naturalWidth, sprH = heelImg.naturalHeight;
    // Pixels per cel op het native canvas
    const cellPxX = sprW / fw, cellPxY = sprH / fh;

    // ----- Puin-sprite (onderlaag, ongewijzigd) -----
    const puinTex = textureFromImage(puinImg);
    const puinSprite = new Sprite(puinTex);
    puinSprite.anchor.set(0.5);
    puinSprite.position.set(cx, cy);
    puinSprite.width = fw; puinSprite.height = fh;
    puinLayer.addChild(puinSprite);

    // ----- Half-sprite (middenlaag, zichtbaar door gaten in heel) -----
    const halfCanvas = imageToCanvas(halfImg);
    let halfTex = textureFromCanvas(halfCanvas.canvas);
    const halfSprite = new Sprite(halfTex);
    halfSprite.anchor.set(0.5);
    halfSprite.position.set(cx, cy);
    halfSprite.width = fw; halfSprite.height = fh;
    halfLayer.addChild(halfSprite);

    // ----- Heel-canvas (bovenlaag, werkoppervlak voor destructie) -----
    const heelCanvas = imageToCanvas(heelImg);
    let heelTex = textureFromCanvas(heelCanvas.canvas);
    const heelSprite = new Sprite(heelTex);
    heelSprite.anchor.set(0.5);
    heelSprite.position.set(cx, cy);
    heelSprite.width = fw; heelSprite.height = fh;
    buildingLayer.addChild(heelSprite);

    // ----- Masker voor botsing/schadebepaling -----
    let mask = createMaskFromImage(heelImg, sprW, sprH);
    let originalOpaque = countOpaque(mask);
    let collision = buildCollisionGrid(mask, cellPxX);

    // Debug-overlay
    const debugGfx = new Graphics();
    debugGfx.position.set(cx - fw / 2, cy - fh / 2);
    debugLayer.addChild(debugGfx);
    drawDebugGrid(debugGfx, collision, fw, fh);

    // Fase: 'heel' of 'half'
    let phase = 'heel';
    let collapsed = false;

    return {
      cx, cy, fw, fh, sprW, sprH, cellPxX, cellPxY, name,
      heelSprite, halfSprite, puinSprite,
      heelCanvas, halfCanvas,
      get mask() { return mask; },
      collision, debugGfx,
      get phase() { return phase; },
      get collapsed() { return collapsed; },

      /** Vernieuw de texture van de actieve laag en het botsingsmasker. */
      refresh() {
        if (phase === 'heel') {
          const oldTex = heelSprite.texture;
          heelSprite.texture = textureFromCanvas(heelCanvas.canvas);
          oldTex.destroy(true);
        } else if (phase === 'half') {
          const oldTex = halfSprite.texture;
          halfSprite.texture = textureFromCanvas(halfCanvas.canvas);
          oldTex.destroy(true);
        }
        collision = buildCollisionGrid(mask, cellPxX);
        this.collision = collision;
        drawDebugGrid(debugGfx, collision, fw, fh);
      },

      /** Wissel van heel naar half: heel verdwijnt, half wordt het doelwit. */
      transitionToHalf() {
        if (phase !== 'heel') return;
        phase = 'heel→half';
        // Heel verwijderen
        heelSprite.visible = false;
        // Half wordt het nieuwe werkcanvas; masker opnieuw uit half-afbeelding
        mask = createMaskFromImage(halfImg, sprW, sprH);
        originalOpaque = countOpaque(mask);
        phase = 'half';
        // Stofwolk bij de overgang
        for (let i = 0; i < 3; i++) {
          effects.smoke.push(...spawnSmoke(effectLayer,
            cx + (Math.random() - 0.5) * fw * 0.5,
            cy + (Math.random() - 0.5) * fh * 0.5));
        }
        effects.debris.push(...spawnDebris(groundLayer, cx, cy,
          sampleColor(heelCanvas.ctx, sprW / 2, sprH / 2, sprW, sprH)));
        this.refresh();
      },

      /** Wissel van half naar puin: alleen het puinsprite blijft. */
      transitionToPuin() {
        if (phase !== 'half') return;
        collapsed = true;
        phase = 'puin';
        halfSprite.visible = false;
        // Masker leeg (geen botsing meer)
        mask.ctx.clearRect(0, 0, sprW, sprH);
        collision = buildCollisionGrid(mask, cellPxX);
        this.collision = collision;
        drawDebugGrid(debugGfx, collision, fw, fh);
        // Grote stofwolk
        for (let i = 0; i < 5; i++) {
          effects.smoke.push(...spawnSmoke(effectLayer,
            cx + (Math.random() - 0.5) * fw * 0.6,
            cy + (Math.random() - 0.5) * fh * 0.6));
        }
      },

      /** Geeft het actieve werkcanvas en de bijbehorende drempel. */
      activeCanvas() {
        if (phase === 'heel') return heelCanvas;
        if (phase === 'half') return halfCanvas;
        return null;
      },

      getOriginalOpaque() { return originalOpaque; },

      destroy() {
        puinSprite.destroy(); halfSprite.destroy(); heelSprite.destroy();
        debugGfx.destroy();
      },
    };
  }

  function clear() {
    for (const b of buildings) b.destroy();
    buildings.length = 0;
    effects.debris.length = 0;
    effects.smoke.length = 0;
  }

  // ----- Botsingscheck tank ↔ gebouwen -----

  function collides(tx, ty, tAng, tw, th) {
    const halfW = tw / 2, halfH = th / 2;
    const cos = Math.cos(tAng), sin = Math.sin(tAng);
    const corners = [
      [-halfH, -halfW], [-halfH, halfW], [halfH, halfW], [halfH, -halfW],
    ].map(([dx, dy]) => [tx + cos * dx - sin * dy, ty + sin * dx + cos * dy]);

    for (const b of buildings) {
      if (b.collapsed) continue;
      const bx0 = b.cx - b.fw / 2, by0 = b.cy - b.fh / 2;
      const bx1 = bx0 + b.fw, by1 = by0 + b.fh;

      for (const [px, py] of corners) {
        if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
        const gx = Math.floor(px - bx0);
        const gy = Math.floor(py - by0);
        if (gx < 0 || gy < 0 || gx >= b.collision.cols || gy >= b.collision.rows) continue;
        if (b.collision.grid[gy * b.collision.cols + gx]) return true;
      }

      const midPoints = [
        [tx + cos * halfH, ty + sin * halfH],
        [tx - cos * halfH, ty - sin * halfH],
        [tx - sin * halfW, ty + cos * halfW],
        [tx + sin * halfW, ty - cos * halfW],
      ];
      for (const [px, py] of midPoints) {
        if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
        const gx = Math.floor(px - bx0);
        const gy = Math.floor(py - by0);
        if (gx < 0 || gy < 0 || gx >= b.collision.cols || gy >= b.collision.rows) continue;
        if (b.collision.grid[gy * b.collision.cols + gx]) return true;
      }
    }
    return false;
  }

  /** Raakte de kogel op (bx, by) een gebouw? */
  function bulletHit(bx, by) {
    for (const b of buildings) {
      if (b.collapsed) continue;
      const lx = bx - (b.cx - b.fw / 2);
      const ly = by - (b.cy - b.fh / 2);
      if (lx < 0 || ly < 0 || lx >= b.fw || ly >= b.fh) continue;
      // Pixel-check op het masker (omgerekend naar native sprite-resolutie)
      const mpx = Math.floor(lx * b.cellPxX), mpy = Math.floor(ly * b.cellPxY);
      if (mpx < 0 || mpy < 0 || mpx >= b.sprW || mpy >= b.sprH) continue;
      const alpha = b.mask.ctx.getImageData(mpx, mpy, 1, 1).data[3];
      if (alpha > 128) return b;
    }
    return null;
  }

  /** Verwerk een inslag op een gebouw. */
  function impact(bld, worldX, worldY) {
    const active = bld.activeCanvas();
    if (!active) return;

    // Omrekenen naar native canvas-coördinaten
    const localCellX = worldX - (bld.cx - bld.fw / 2);
    const localCellY = worldY - (bld.cy - bld.fh / 2);
    const canvasPx = Math.floor(localCellX * bld.cellPxX);
    const canvasPy = Math.floor(localCellY * bld.cellPxY);

    // Schroeirand op het werkcanvas (vóór het gat, zodat de ring overblijft)
    scorchMark(active.ctx, canvasPx, canvasPy);

    // Gat in het werkcanvas (visueel)
    punchHole(active, canvasPx, canvasPy);

    // Gat in het masker (botsing/schadeberekening)
    punchHole(bld.mask, canvasPx, canvasPy);

    bld.refresh();

    // Puindeeltjes met kleur uit de sprite
    const color = sampleColor(active.ctx, canvasPx, canvasPy, bld.sprW, bld.sprH);
    effects.debris.push(...spawnDebris(groundLayer, worldX, worldY, color));
    effects.smoke.push(...spawnSmoke(effectLayer, worldX, worldY));

    // Fasewisseling
    const fraction = destroyedFraction(bld.mask, bld.getOriginalOpaque());
    if (bld.phase === 'heel' && fraction > HEEL_THRESHOLD) {
      bld.transitionToHalf();
    } else if (bld.phase === 'half' && fraction > HALF_THRESHOLD) {
      bld.transitionToPuin();
    }
  }

  function updateEffects(dt) {
    for (let i = effects.debris.length - 1; i >= 0; i--) {
      const p = effects.debris[i];
      p.age += dt;
      if (p.age >= p.life) { p.g.destroy(); effects.debris.splice(i, 1); continue; }
      p.vx *= 1 - dt * 3; p.vy *= 1 - dt * 3;
      p.g.x += p.vx * dt; p.g.y += p.vy * dt;
      p.g.alpha = 1 - p.age / p.life;
    }
    for (let i = effects.smoke.length - 1; i >= 0; i--) {
      const s = effects.smoke[i];
      s.age += dt;
      if (s.age >= s.life) { s.g.destroy(); effects.smoke.splice(i, 1); continue; }
      s.g.y -= 0.3 * dt;
      s.g.alpha = 0.5 * (1 - s.age / s.life);
      s.g.scale.set(1 + s.age * 3);
    }
  }

  async function reset() { clear(); }

  return { generate, collides, bulletHit, impact, updateEffects, reset, _buildings: buildings };
}

// ----- Hulpfuncties -----

function drawDebugGrid(gfx, col, w, h) {
  gfx.clear();
  for (let gy = 0; gy < col.rows; gy++) {
    for (let gx = 0; gx < col.cols; gx++) {
      if (col.grid[gy * col.cols + gx]) {
        gfx.rect(gx, gy, 1, 1).fill({ color: 0xff0000, alpha: 0.25 });
      }
    }
  }
}
