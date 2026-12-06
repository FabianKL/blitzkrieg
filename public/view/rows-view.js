// Breukranden van huizenrijen (alleen weergave): als een rijdeel kapotgaat,
// verschijnt er een breukrand-sprite aan de naad met elk staand buurgebouw.
// Sprites uit public/assets/<stijl>/buildings/berlijn-rij-<versie>-breukrand-<kant>-<variant>.png
// Het speelveld (terrain.js) zet de dakrand-cellen op BUILDING; hier komt alleen het plaatje.
import { Sprite, Texture, ImageSource } from 'pixi.js';
import { BUILDINGS, ROW } from '/shared/config.js';
import { loadManifest, loadImage, has, report } from '/assets.js';

export function createRowsView({ layer, shadows, game, particles, shadowColor }) {
  let edgeList = [], look = null, gen = 0;
  const texCache = new Map();

  async function loadTex(m, path) {
    if (texCache.has(path)) return texCache.get(path);
    const p = has(m, path)
      ? loadImage(m, path).then((img) => img && new Texture({ source: new ImageSource({ resource: img, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' }) }))
      : Promise.resolve(null);
    texCache.set(path, p);
    return p;
  }

  async function load(lookNow) {
    look = lookNow;
    clear();
    const rows = game.rows;
    if (!rows?.length) return;
    const run = ++gen;
    const style = game.rules?.style || 'zomer';
    const m = await loadManifest();
    if (run !== gen) return;

    let loaded = 0;
    for (const row of rows) {
      const ps = row.partSize || ROW.partSize;
      const ew = ROW.edgeWidth;

      for (let k = 0; k < row.parts.length - 1; k++) {
        const [lx, ly] = row.origins[k], [rx, ry] = row.origins[k + 1];
        const horiz = Math.abs(rx - lx) >= Math.abs(ry - ly);
        const leftVer = row.versions[k], rightVer = row.versions[k + 1];
        const variant = row.edgeVariants[k];

        // breukrand-rechts: links staat, rechts puin (versie van het linker deel)
        const texR = await loadTex(m, `${style}/buildings/berlijn-rij-${leftVer}-breukrand-rechts-${variant}.png`);
        // breukrand-links: links puin, rechts staat (versie van het rechter deel)
        const texL = await loadTex(m, `${style}/buildings/berlijn-rij-${rightVer}-breukrand-links-${variant}.png`);
        if (run !== gen) return;
        if (!texR && !texL) continue;

        // positie: breukrand-rechts op de linkerkant van het rechter (dode) deel;
        // breukrand-links op de rechterkant van het linker (dode) deel
        const rPos = horiz
          ? { x: rx, y: ry, w: ew, h: ps }
          : { x: rx, y: ry, w: ps, h: ew };
        const lPos = horiz
          ? { x: lx + ps - ew, y: ly, w: ew, h: ps }
          : { x: lx, y: ly + ps - ew, w: ps, h: ew };

        const makeSprite = (tex, pos) => {
          if (!tex) return null;
          const body = layer.addChild(new Sprite(tex));
          body.anchor.set(0, 0);
          body.position.set(pos.x, pos.y);
          body.width = pos.w; body.height = pos.h;
          body.visible = false;
          const shadow = shadows.addChild(new Sprite(tex));
          shadow.anchor.set(0, 0);
          shadow.width = pos.w; shadow.height = pos.h;
          shadow.tint = shadowColor;
          shadow.visible = false;
          return { body, shadow, pos };
        };

        const edge = {
          leftId: row.parts[k], rightId: row.parts[k + 1],
          rSprite: makeSprite(texR, rPos),
          lSprite: makeSprite(texL, lPos),
        };
        edgeList.push(edge);
        loaded++;
      }
    }
    report.rows = loaded ? `${loaded} breukranden` : 'geen';
    setShadow();
    update(() => false);
  }

  function setShadow() {
    if (!look) return;
    const h = BUILDINGS.height;
    for (const e of edgeList) {
      for (const s of [e.rSprite, e.lSprite]) {
        if (!s) continue;
        s.shadow.position.set(s.pos.x + look.light.dx * h, s.pos.y + look.light.dy * h);
        s.shadow.alpha = look.light.alpha;
      }
    }
  }

  function update(seen) {
    for (const e of edgeList) {
      const leftAlive = (game.world.vegHp[e.leftId] ?? 0) > 0;
      const rightAlive = (game.world.vegHp[e.rightId] ?? 0) > 0;
      if (e.rSprite) {
        const show = leftAlive && !rightAlive;
        e.rSprite.body.visible = show;
        e.rSprite.shadow.visible = show;
      }
      if (e.lSprite) {
        const show = !leftAlive && rightAlive;
        e.lSprite.body.visible = show;
        e.lSprite.shadow.visible = show;
      }
    }
  }

  function clear() {
    for (const e of edgeList) {
      e.rSprite?.body.destroy(); e.rSprite?.shadow.destroy();
      e.lSprite?.body.destroy(); e.lSprite?.shadow.destroy();
    }
    edgeList = [];
  }

  return {
    load, update,
    setLook(l) { look = l; setShadow(); },
    destroy: clear,
    get active() { return edgeList.length > 0; },
  };
}
