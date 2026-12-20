// Gebouwen voor de sandbox: plaatsing, procedurale sprites, botsing, destructie.
import { Container, Sprite, Texture, ImageSource, CanvasSource, Graphics } from 'pixi.js';
import {
  createMask, punchHole, scorchMark,
  buildCollisionGrid, destroyedFraction,
  spawnDebris, spawnSmoke,
} from '/sandbox/destruction.js';

// Gebouwformaten in cellen [breedte, hoogte]
const SIZES = [
  [6, 6],   // schuurtje
  [8, 6],   // garage
  [8, 8],   // woonhuis
  [10, 8],  // boerderij
  [12, 8],  // rij
  [10, 10], // kerk-achtig
];

const ROOF_COLORS = [0x8b4513, 0x9b5523, 0x7a3e10, 0xa0522d, 0x6b3a1a];
const RUIN_FLOOR = [0x2a2520, 0x302828, 0x25201c];

const COLLAPSE_THRESHOLD = 0.7; // >70% kapot → instorting

/** Maak een set gebouwen voor het speelveld. */
export function createBuildings({ fieldW, fieldH, px, ruinLayer, buildingLayer, debugLayer, groundLayer, effectLayer }) {
  const buildings = [];
  const effects = { debris: [], smoke: [] };

  function generate() {
    clear();
    const count = 6 + Math.floor(Math.random() * 3); // 6–8
    const placed = [];

    for (let attempt = 0; attempt < 500 && placed.length < count; attempt++) {
      // Naarmate meer pogingen falen: vaker kleine gebouwen proberen
      const sizeIdx = attempt < 300
        ? Math.floor(Math.random() * SIZES.length)
        : Math.floor(Math.random() * Math.min(3, SIZES.length));
      const size = SIZES[sizeIdx];
      const w = size[0], h = size[1];
      const margin = 2;
      const cx = margin + w / 2 + Math.random() * (fieldW - w - margin * 2);
      const cy = margin + h / 2 + Math.random() * (fieldH - h - margin * 2);

      // Afstand tot andere gebouwen
      let ok = true;
      for (const p of placed) {
        const dx = Math.abs(cx - p.cx), dy = Math.abs(cy - p.cy);
        if (dx < (w + p.w) / 2 + 2 && dy < (h + p.h) / 2 + 2) { ok = false; break; }
      }
      // Niet in het midden (daar spawnt de tank)
      if (Math.abs(cx - fieldW / 2) < 5 && Math.abs(cy - fieldH / 2) < 5) ok = false;
      if (!ok) continue;

      placed.push({ cx, cy, w, h });
    }

    for (const p of placed) {
      buildings.push(makeBuilding(p.cx, p.cy, p.w, p.h));
    }
  }

  function makeBuilding(cx, cy, w, h) {
    const wpx = w * px, hpx = h * px;
    const roofColor = ROOF_COLORS[Math.floor(Math.random() * ROOF_COLORS.length)];

    // ----- Ruïnelaag (Canvas2D) -----
    const ruinCanvas = document.createElement('canvas');
    ruinCanvas.width = wpx; ruinCanvas.height = hpx;
    const rCtx = ruinCanvas.getContext('2d', { willReadFrequently: true });
    // Vloer
    const floorColor = RUIN_FLOOR[Math.floor(Math.random() * RUIN_FLOOR.length)];
    rCtx.fillStyle = colorStr(floorColor);
    rCtx.fillRect(0, 0, wpx, hpx);
    // Puinvlekken
    for (let i = 0; i < 8 + Math.random() * 6; i++) {
      rCtx.save();
      rCtx.translate(Math.random() * wpx, Math.random() * hpx);
      rCtx.rotate(Math.random() * Math.PI);
      rCtx.scale(1, 0.5 + Math.random() * 0.5);
      rCtx.beginPath();
      rCtx.arc(0, 0, 6 + Math.random() * 14, 0, Math.PI * 2);
      rCtx.fillStyle = `rgba(${50 + Math.random() * 40}, ${40 + Math.random() * 30}, ${30 + Math.random() * 20}, ${0.3 + Math.random() * 0.4})`;
      rCtx.fill();
      rCtx.restore();
    }
    // Balken
    for (let i = 0; i < 3 + Math.random() * 3; i++) {
      rCtx.strokeStyle = `rgba(60, 40, 20, ${0.4 + Math.random() * 0.3})`;
      rCtx.lineWidth = 2 + Math.random() * 3;
      rCtx.beginPath();
      rCtx.moveTo(Math.random() * wpx, Math.random() * hpx);
      rCtx.lineTo(Math.random() * wpx, Math.random() * hpx);
      rCtx.stroke();
    }

    // ----- Intacte laag (Canvas2D) -----
    const intactCanvas = document.createElement('canvas');
    intactCanvas.width = wpx; intactCanvas.height = hpx;
    const iCtx = intactCanvas.getContext('2d', { willReadFrequently: true });
    // Dak
    iCtx.fillStyle = colorStr(roofColor);
    iCtx.fillRect(0, 0, wpx, hpx);
    // Dakpannenpatroon (horizontale lijnen)
    for (let y = 0; y < hpx; y += 6) {
      iCtx.strokeStyle = `rgba(0, 0, 0, ${0.08 + Math.random() * 0.06})`;
      iCtx.lineWidth = 1;
      iCtx.beginPath();
      iCtx.moveTo(0, y); iCtx.lineTo(wpx, y);
      iCtx.stroke();
    }
    // Nok (donkere lijn over de lengte)
    iCtx.strokeStyle = `rgba(40, 25, 10, 0.6)`;
    iCtx.lineWidth = 3;
    iCtx.beginPath();
    iCtx.moveTo(0, hpx / 2); iCtx.lineTo(wpx, hpx / 2);
    iCtx.stroke();
    // Schoorsteen
    const chW = 10 + Math.random() * 8, chH = 12 + Math.random() * 8;
    const chX = wpx * (0.2 + Math.random() * 0.6);
    const chY = hpx * 0.1 + Math.random() * hpx * 0.3;
    iCtx.fillStyle = '#5a4a3a';
    iCtx.fillRect(chX, chY, chW, chH);
    // Rand
    iCtx.strokeStyle = 'rgba(30, 20, 10, 0.5)';
    iCtx.lineWidth = 2;
    iCtx.strokeRect(0, 0, wpx, hpx);

    // ----- Destructiemasker (alleen voor botsingsberekening) -----
    const mask = createMask(wpx, hpx);

    // ----- PixiJS sprites -----
    const ruinTex = textureFromCanvas(ruinCanvas);
    const ruinSprite = new Sprite(ruinTex);
    ruinSprite.anchor.set(0.5);
    ruinSprite.position.set(cx, cy);
    ruinSprite.scale.set(1 / px);
    ruinLayer.addChild(ruinSprite);

    // Het intacte canvas IS de texture — gaten worden er rechtstreeks in geslagen
    const intactTex = textureFromCanvas(intactCanvas);
    const compSprite = new Sprite(intactTex);
    compSprite.anchor.set(0.5);
    compSprite.position.set(cx, cy);
    compSprite.scale.set(1 / px);
    buildingLayer.addChild(compSprite);

    // Botsingsmasker
    let collision = buildCollisionGrid(mask, px);

    // Debug-overlay (botsingsraster)
    const debugGfx = new Graphics();
    debugGfx.position.set(cx - w / 2, cy - h / 2);
    debugLayer.addChild(debugGfx);
    drawDebugGrid(debugGfx, collision, w, h);

    let collapsed = false;

    return {
      cx, cy, w, h, wpx, hpx, roofColor,
      mask, intactCanvas, iCtx, ruinCanvas, rCtx,
      compSprite, intactTex,
      ruinSprite, ruinTex,
      collision, debugGfx, collapsed,

      /** Vernieuw de texture en het botsingsmasker na een inslag. */
      refresh() {
        // Vernietig de oude texture zodat de GPU hem loslaat
        const oldTex = compSprite.texture;
        const newTex = textureFromCanvas(intactCanvas);
        compSprite.texture = newTex;
        oldTex.destroy(true);

        collision = buildCollisionGrid(mask, px);
        this.collision = collision;
        drawDebugGrid(debugGfx, collision, w, h);
      },

      /** Laat het hele gebouw instorten. */
      collapse() {
        if (collapsed) return;
        collapsed = true;
        this.collapsed = true;
        // Wis het hele masker en de intacte laag
        mask.ctx.clearRect(0, 0, wpx, hpx);
        iCtx.clearRect(0, 0, wpx, hpx);
        this.refresh();
        // Stofwolk
        for (let i = 0; i < 4; i++) {
          effects.smoke.push(...spawnSmoke(effectLayer,
            cx + (Math.random() - 0.5) * w * 0.6,
            cy + (Math.random() - 0.5) * h * 0.6));
        }
      },

      destroy() {
        ruinSprite.destroy();
        compSprite.destroy();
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

  /** Is de tank-AABB (geroteerd) in botsing met een intact gebouwdeel? */
  function collides(tx, ty, tAng, tw, th) {
    const halfW = tw / 2, halfH = th / 2;
    const cos = Math.cos(tAng), sin = Math.sin(tAng);
    // Vier hoeken van de tank in wereldcoördinaten
    const corners = [
      [-halfH, -halfW], [-halfH, halfW], [halfH, halfW], [halfH, -halfW],
    ].map(([dx, dy]) => [tx + cos * dx - sin * dy, ty + sin * dx + cos * dy]);

    for (const b of buildings) {
      if (b.collapsed) continue;
      const bx0 = b.cx - b.w / 2, by0 = b.cy - b.h / 2;
      const bx1 = bx0 + b.w, by1 = by0 + b.h;

      // Snelle AABB-check: valt een hoek van de tank binnen het gebouw?
      for (const [px, py] of corners) {
        if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
        // Fijne check: is die cel dicht in het botsingsraster?
        const gx = Math.floor((px - bx0));
        const gy = Math.floor((py - by0));
        if (gx < 0 || gy < 0 || gx >= b.collision.cols || gy >= b.collision.rows) continue;
        if (b.collision.grid[gy * b.collision.cols + gx]) return true;
      }

      // Extra: bemonstering langs de rand (midden van elke zijde)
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

  /** Raakte de kogel op (bx, by) een gebouw? Geeft het gebouwobject of null. */
  function bulletHit(bx, by) {
    for (const b of buildings) {
      if (b.collapsed) continue;
      const lx = bx - (b.cx - b.w / 2);
      const ly = by - (b.cy - b.h / 2);
      if (lx < 0 || ly < 0 || lx >= b.w || ly >= b.h) continue;
      // Pixel-check op het destructiemasker
      const mpx = Math.floor(lx * px), mpy = Math.floor(ly * px);
      if (mpx < 0 || mpy < 0 || mpx >= b.wpx || mpy >= b.hpx) continue;
      const alpha = b.mask.ctx.getImageData(mpx, mpy, 1, 1).data[3];
      if (alpha > 128) return b;
    }
    return null;
  }

  /** Verwerk een inslag op een gebouw. */
  function impact(bld, worldX, worldY) {
    const localPx = Math.floor((worldX - (bld.cx - bld.w / 2)) * px);
    const localPy = Math.floor((worldY - (bld.cy - bld.h / 2)) * px);

    // Gat in het destructiemasker (voor botsingsberekening)
    punchHole(bld.mask, localPx, localPy);

    // Schroeirand alleen op de ruïnelaag (voordat het gat in de intacte laag komt)
    scorchMark(bld.rCtx, localPx, localPy);

    // Gat rechtstreeks in het intacte canvas stansen
    punchHole({ canvas: bld.intactCanvas, ctx: bld.iCtx }, localPx, localPy);
    // Ruïne-texture bijwerken
    const oldRuinTex = bld.ruinSprite.texture;
    const newRuinTex = textureFromCanvas(bld.ruinCanvas);
    bld.ruinSprite.texture = newRuinTex;
    oldRuinTex.destroy(true);

    bld.refresh();

    // Puindeeltjes en rook
    effects.debris.push(...spawnDebris(groundLayer, worldX, worldY, bld.roofColor));
    effects.smoke.push(...spawnSmoke(effectLayer, worldX, worldY));

    // Instorting als >70% kapot
    if (!bld.collapsed && destroyedFraction(bld.mask) > COLLAPSE_THRESHOLD) {
      bld.collapse();
    }
  }

  function updateEffects(dt) {
    // Puindeeltjes
    for (let i = effects.debris.length - 1; i >= 0; i--) {
      const p = effects.debris[i];
      p.age += dt;
      if (p.age >= p.life) {
        p.g.destroy();
        effects.debris.splice(i, 1);
        continue;
      }
      // Vertraag
      p.vx *= 1 - dt * 3;
      p.vy *= 1 - dt * 3;
      p.g.x += p.vx * dt;
      p.g.y += p.vy * dt;
      p.g.alpha = 1 - p.age / p.life;
    }
    // Rookwolken
    for (let i = effects.smoke.length - 1; i >= 0; i--) {
      const s = effects.smoke[i];
      s.age += dt;
      if (s.age >= s.life) {
        s.g.destroy();
        effects.smoke.splice(i, 1);
        continue;
      }
      s.g.y -= 0.3 * dt; // stijgt licht op
      s.g.alpha = 0.5 * (1 - s.age / s.life);
      s.g.scale.set(1 + s.age * 3);
    }
  }

  function reset() { clear(); }

  return { generate, collides, bulletHit, impact, updateEffects, reset, _buildings: buildings };
}

// ----- Hulpfuncties -----

function textureFromCanvas(canvas) {
  // Kopieer pixeldata (putImageData compositeert niet, dus alpha=0 blijft 0)
  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const copy = document.createElement('canvas');
  copy.width = canvas.width; copy.height = canvas.height;
  copy.getContext('2d').putImageData(imgData, 0, 0);
  // Maak een verse CanvasSource (geen Texture.from-cache)
  const source = new CanvasSource({ resource: copy });
  return new Texture({ source });
}

function colorStr(c) {
  return '#' + c.toString(16).padStart(6, '0');
}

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
