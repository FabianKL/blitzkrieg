// Spoordijk als getegelde strooksprite langs een pad (alleen weergave). De cellen zelf zijn
// hard terrein (fixedClass), hier komt alleen het plaatje overheen. Het pad is een polyline met
// genoeg punten voor de ronde hoeken; de strip wordt in stukjes getegeld en bij elke stap
// gedraaid naar de tangent. Spoorbruggen zijn gewone bruggen met kind 'spoorbrug'.
import { Container, Sprite, Texture, ImageSource, Rectangle } from 'pixi.js';
import { loadManifest, loadImage, has, report } from '/assets.js';

const PX = 32; // pixels per cel

// Getekende vervanger: grindbed met twee rails
function drawnStrip(width) {
  const h = width * PX, w = 8 * PX;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#8a8478'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#6a6258';
  const rail = PX * 0.14, gap = h * 0.28;
  g.fillRect(0, gap, w, rail);
  g.fillRect(0, h - gap - rail, w, rail);
  for (let x = 0; x < w; x += PX * 0.6) { g.fillStyle = '#5a4e42'; g.fillRect(x, gap * 0.6, PX * 0.12, h - gap * 1.2); }
  return c;
}

// layer: de laag waar de spoordijk in komt (onder de tanks, boven de grond)
export function createSpoorView({ layer, shadowLayer, game, shadowColor }) {
  let built = [], look = null;
  const texCache = new Map();

  async function loadStrip(style) {
    const key = `${style}|spoordijk`;
    if (texCache.has(key)) return texCache.get(key);
    const m = await loadManifest();
    const path = `${style}/spoor/spoordijk.png`;
    const img = has(m, path) ? await loadImage(m, path) : null;
    const src = img || drawnStrip(game.spoor?.width || 4);
    const tex = new Texture({ source: new ImageSource({ resource: src, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' }) });
    report.spoor = img ? path : 'getekend';
    texCache.set(key, tex);
    return tex;
  }

  // Stukjes sprite langs het pad leggen
  function tilePath(container, shadowContainer, tex, pts, width) {
    const cellsPerPx = width / tex.height; // zo breed is een cel in de sprite
    const segLen = width; // elk stukje is zo lang als de strook breed is
    const segPx = Math.round(segLen / cellsPerPx); // pixels per stukje

    // lengte langs het pad
    const cumLen = [0];
    for (let k = 1; k < pts.length; k++) cumLen.push(cumLen[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const totalLen = cumLen[cumLen.length - 1];
    if (totalLen < 1) return;

    // positie en richting bij lengte s
    const atLen = (s) => {
      s = Math.max(0, Math.min(totalLen, s));
      let lo = 0, hi = cumLen.length - 1;
      while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cumLen[mid] <= s) lo = mid; else hi = mid; }
      const seg = lo, t = cumLen[seg + 1] > cumLen[seg] ? (s - cumLen[seg]) / (cumLen[seg + 1] - cumLen[seg]) : 0;
      const x = pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * t;
      const y = pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * t;
      const dx = pts[seg + 1][0] - pts[seg][0], dy = pts[seg + 1][1] - pts[seg][1];
      return { x, y, angle: Math.atan2(dy, dx) };
    };

    // de strip is naadloos: tegel het textuur-x langs het pad
    const nSegs = Math.max(1, Math.round(totalLen / segLen));
    const step = totalLen / nSegs;
    let texX = 0;
    for (let k = 0; k < nSegs; k++) {
      const s = k * step + step / 2;
      const { x, y, angle } = atLen(s);
      // frame uit de naadloze strip
      const fw = Math.min(segPx, tex.width - texX);
      if (fw < 1) { texX = 0; continue; }
      const frame = new Rectangle(texX, 0, fw, tex.height);
      const seg = new Texture({ source: tex.source, frame });
      const place = (c, isShadow) => {
        const sp = c.addChild(new Sprite(seg));
        sp.anchor.set(0.5, 0.5);
        sp.position.set(x, y);
        sp.rotation = angle;
        sp.width = step; sp.height = width;
        if (isShadow) { sp.tint = shadowColor; }
      };
      place(container, false);
      if (shadowContainer) place(shadowContainer, true);
      texX = (texX + fw) % tex.width;
    }
  }

  async function load(lookNow) {
    look = lookNow;
    clear();
    const spoor = game.spoor;
    if (!spoor?.paths?.length) return;
    const style = game.rules?.style || 'zomer';
    const tex = await loadStrip(style);
    if (game.spoor !== spoor) return;
    const width = spoor.width || 4;
    for (const pts of spoor.paths) {
      if (pts.length < 2) continue;
      const c = new Container(), sc = new Container();
      tilePath(c, sc, tex, pts, width);
      layer.addChild(c);
      if (shadowLayer) {
        sc.position.set(look.light.dx * 0.6, look.light.dy * 0.6);
        sc.alpha = look.light.alpha * 0.5;
        shadowLayer.addChild(sc);
      }
      built.push({ body: c, shadow: sc });
    }
  }

  function clear() {
    for (const b of built) { b.body.destroy({ children: true }); b.shadow?.destroy({ children: true }); }
    built = [];
  }

  return {
    load,
    setLook(l) {
      look = l;
      for (const b of built) {
        if (!b.shadow || !look) continue;
        b.shadow.position.set(look.light.dx * 0.6, look.light.dy * 0.6);
        b.shadow.alpha = look.light.alpha * 0.5;
      }
    },
    destroy: clear,
    get active() { return built.length > 0; },
  };
}
