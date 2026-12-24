// Destructiemasker, gaten, schroeiranden, puin en rook voor de sandbox.
import { Graphics } from 'pixi.js';

// ----- Destructiemasker (Canvas2D, wit = intact, transparant = kapot) -----

export function createMask(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  return { canvas: c, ctx };
}

/** Gom een onregelmatig gat uit het masker rond (px, py). */
export function punchHole(mask, px, py) {
  const { ctx } = mask;
  ctx.globalCompositeOperation = 'destination-out';

  // Basiscirkel 20–35 px
  const r = 10 + Math.random() * 12;
  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.fill();

  // 6–10 uitsteeksels voor een onregelmatige rand
  const n = 6 + Math.floor(Math.random() * 5);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = r * (0.5 + Math.random() * 0.6);
    const sr = 4 + Math.random() * 6;
    ctx.beginPath();
    ctx.arc(px + Math.cos(a) * d, py + Math.sin(a) * d, sr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Teken schroeiranden op een sprite-canvas; source-atop voorkomt
 *  dat transparante achtergrondpixels worden vervuild. */
export function scorchMark(targetCtx, px, py) {
  targetCtx.save();
  targetCtx.globalCompositeOperation = 'source-atop';
  const r = 14 + Math.random() * 10;
  targetCtx.fillStyle = `rgba(30, 20, 10, ${0.25 + Math.random() * 0.2})`;
  targetCtx.beginPath();
  targetCtx.arc(px, py, r, 0, Math.PI * 2);
  targetCtx.fill();
  targetCtx.restore();
}

// ----- Botsingsmasker (1 bit per cel, afgeleid uit het destructiemasker) -----

export function buildCollisionGrid(mask, cellPx) {
  const cols = Math.ceil(mask.canvas.width / cellPx);
  const rows = Math.ceil(mask.canvas.height / cellPx);
  const data = mask.ctx.getImageData(0, 0, mask.canvas.width, mask.canvas.height).data;
  const grid = new Uint8Array(cols * rows);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let solid = 0, total = 0;
      const x0 = gx * cellPx, y0 = gy * cellPx;
      const x1 = Math.min(x0 + cellPx, mask.canvas.width);
      const y1 = Math.min(y0 + cellPx, mask.canvas.height);
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          total++;
          if (data[(yy * mask.canvas.width + xx) * 4 + 3] > 128) solid++;
        }
      }
      // Cel is dicht als >50% van de pixels nog intact is
      grid[gy * cols + gx] = solid > total * 0.5 ? 1 : 0;
    }
  }
  return { grid, cols, rows };
}

/** Bereken hoeveel procent van het masker gewist is (0–1).
 *  Met originalOpaque: alleen de oorspronkelijk ondoorzichtige pixels tellen mee. */
export function destroyedFraction(mask, originalOpaque) {
  const data = mask.ctx.getImageData(0, 0, mask.canvas.width, mask.canvas.height).data;
  let currentOpaque = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 128) currentOpaque++;
  }
  const total = originalOpaque || (mask.canvas.width * mask.canvas.height);
  return 1 - currentOpaque / total;
}

/** Tel het aantal ondoorzichtige pixels in een masker. */
export function countOpaque(mask) {
  const data = mask.ctx.getImageData(0, 0, mask.canvas.width, mask.canvas.height).data;
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 128) n++;
  return n;
}

/** Maak een masker uit het alfa-kanaal van een afbeelding: wit waar de afbeelding
 *  ondoorzichtig is, transparant waar de achtergrond is. */
export function createMaskFromImage(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < imgData.data.length; i += 4) {
    imgData.data[i] = imgData.data[i + 1] = imgData.data[i + 2] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return { canvas: c, ctx };
}

// ----- Puindeeltjes (PixiJS Graphics die wegvliegen en uitrollen) -----

export function spawnDebris(layer, cx, cy, color) {
  const count = 5 + Math.floor(Math.random() * 6);
  const particles = [];
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const speed = 1.5 + Math.random() * 3;
    const size = 0.1 + Math.random() * 0.12;
    const g = new Graphics();
    const c = tintColor(color, -30 + Math.random() * 60);
    g.rect(-size / 2, -size / 2, size, size).fill({ color: c });
    g.position.set(cx, cy);
    g.rotation = Math.random() * Math.PI * 2;
    layer.addChild(g);
    particles.push({ g, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: 0.6 + Math.random() * 0.4, age: 0 });
  }
  return particles;
}

export function spawnSmoke(layer, cx, cy) {
  const clouds = [];
  const n = 1 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const g = new Graphics();
    g.circle(0, 0, 0.3 + Math.random() * 0.2).fill({ color: 0x888888, alpha: 0.5 });
    g.position.set(cx + (Math.random() - 0.5) * 0.4, cy + (Math.random() - 0.5) * 0.4);
    layer.addChild(g);
    clouds.push({ g, life: 0.8 + Math.random() * 0.4, age: 0 });
  }
  return clouds;
}

function tintColor(base, shift) {
  const r = Math.max(0, Math.min(255, ((base >> 16) & 0xff) + shift));
  const g = Math.max(0, Math.min(255, ((base >> 8) & 0xff) + shift));
  const b = Math.max(0, Math.min(255, (base & 0xff) + shift));
  return (r << 16) | (g << 8) | b;
}
