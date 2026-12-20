// Tank voor de sandbox: Sherman laden, rijden, rupsen, botsing, schieten.
import { Container, Sprite, TilingSprite, Texture, ImageSource, Graphics } from 'pixi.js';

// Tankmaten in cellen (zelfde als de game: 7 lang, 5 breed)
export const TANK_W = 5;
export const TANK_H = 7;

const SPEED = 5;      // cellen per seconde
const TURN_SPEED = 2.5; // radialen per seconde
const FIRE_COOLDOWN = 0.5;
const BULLET_SPEED = 25; // cellen per seconde
const BULLET_MAX_DIST = 30; // cellen
const MUZZLE_OFFSET = 3.8; // cellen voor de neus (halve tanklengte + iets)

function mipmapped(img, repeat) {
  return new Texture({ source: new ImageSource({
    resource: img, autoGenerateMipmaps: true, scaleMode: 'linear',
    mipmapFilter: 'linear', addressMode: repeat ? 'repeat' : 'clamp-to-edge',
  }) });
}

function loadImg(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function createTank({ layer, effectLayer, projectileLayer, px, fieldW, fieldH }) {
  // Sherman-sprites laden
  const [rompImg, rupsImg, jsonData] = await Promise.all([
    loadImg('/assets/tanks/sherman/romp.png'),
    loadImg('/assets/tanks/sherman/rups.png'),
    fetch('/assets/tanks/sherman/tank.json').then((r) => r.json()),
  ]);

  const rompTex = mipmapped(rompImg);
  const rupsTex = mipmapped(rupsImg, true);

  // Container die meedraait
  const body = layer.addChild(new Container());
  body.scale.set(1 / px);

  // Rupsen
  const tracks = [];
  for (const tr of jsonData.tracks) {
    const h = tr.width * px;
    const rups = new TilingSprite({ texture: rupsTex, width: (tr.x1 - tr.x0) * px, height: h });
    rups.position.set(tr.x0 * px, (tr.y - tr.width / 2) * px);
    rups.tileScale.set(1, h / rupsTex.height);
    body.addChild(rups);
    tracks.push({ sprite: rups, y: tr.y, wrap: rupsTex.width / px, offset: 0 });
  }

  // Romp bovenop de rupsen
  const romp = body.addChild(new Sprite(rompTex));
  romp.anchor.set(0.5);

  // Toestand
  let x = 0, y = 0, ang = 0;
  let fireCooldown = 0;

  // Kogels
  const bullets = [];

  function spawn(sx, sy, sa) {
    x = sx; y = sy; ang = sa;
    fireCooldown = 0;
    body.position.set(x, y);
    body.rotation = ang;
    for (const tr of tracks) { tr.offset = 0; tr.sprite.tilePosition.x = 0; }
    // Alle kogels en effecten opruimen
    for (const b of bullets) b.sprite.destroy();
    bullets.length = 0;
  }

  function update(dt, input, buildings) {
    const prevX = x, prevY = y, prevAng = ang;

    // Draaien
    if (input.left) ang -= TURN_SPEED * dt;
    if (input.right) ang += TURN_SPEED * dt;

    // Rijden
    let moved = 0;
    if (input.forward) { x += Math.cos(ang) * SPEED * dt; y += Math.sin(ang) * SPEED * dt; moved = SPEED * dt; }
    if (input.backward) { x -= Math.cos(ang) * SPEED * dt; y -= Math.sin(ang) * SPEED * dt; moved = -SPEED * dt; }

    // Rand
    const hw = TANK_W / 2 + 0.5, hh = TANK_H / 2 + 0.5;
    x = Math.max(hw, Math.min(fieldW - hw, x));
    y = Math.max(hh, Math.min(fieldH - hh, y));

    // Botsing met gebouwen
    if (buildings && buildings.collides(x, y, ang, TANK_W, TANK_H)) {
      x = prevX; y = prevY;
      if (buildings.collides(x, y, ang, TANK_W, TANK_H)) {
        // ook de draaiing terugzetten als die botst
        ang = prevAng;
      }
    }

    // Rupsen schuiven
    const dx = x - prevX, dy = y - prevY;
    const d = dx * Math.cos(ang) + dy * Math.sin(ang);
    const turn = Math.atan2(Math.sin(ang - prevAng), Math.cos(ang - prevAng));
    for (const tr of tracks) {
      tr.offset = (tr.offset + d - tr.y * turn) % tr.wrap;
      tr.sprite.tilePosition.x = tr.offset * px;
    }

    body.position.set(x, y);
    body.rotation = ang;

    // Schieten
    fireCooldown = Math.max(0, fireCooldown - dt);
    if (input.fire && fireCooldown <= 0) {
      fireCooldown = FIRE_COOLDOWN;
      const bx = x + Math.cos(ang) * MUZZLE_OFFSET;
      const by = y + Math.sin(ang) * MUZZLE_OFFSET;
      const g = new Graphics();
      g.rect(-3, -1.5, 6, 3).fill({ color: 0xffcc44 });
      g.scale.set(1 / px);
      g.position.set(bx, by);
      g.rotation = ang;
      projectileLayer.addChild(g);
      bullets.push({ sprite: g, x: bx, y: by, vx: Math.cos(ang) * BULLET_SPEED, vy: Math.sin(ang) * BULLET_SPEED, dist: 0 });

      // Mondingsvuur
      spawnMuzzleFlash(bx, by);
    }
  }

  function spawnMuzzleFlash(fx, fy) {
    const g = new Graphics();
    g.circle(0, 0, 0.6).fill({ color: 0xffee88, alpha: 0.9 });
    g.position.set(fx, fy);
    effectLayer.addChild(g);
    let life = 0.12;
    const tick = () => {
      life -= 1 / 60;
      if (life <= 0) { g.destroy(); return; }
      g.alpha = life / 0.12;
      g.scale.set(1 + (0.12 - life) * 8);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function updateProjectiles(dt, buildings) {
    const impacts = [];
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.dist += BULLET_SPEED * dt;
      b.sprite.position.set(b.x, b.y);

      // Buiten het veld of max afstand
      let hit = b.dist >= BULLET_MAX_DIST || b.x < 0 || b.x > fieldW || b.y < 0 || b.y > fieldH;

      // Gebouw geraakt
      if (!hit && buildings) {
        const bld = buildings.bulletHit(b.x, b.y);
        if (bld) {
          hit = true;
          impacts.push({ x: b.x, y: b.y, building: bld });
          buildings.impact(bld, b.x, b.y);
          spawnImpactFlash(b.x, b.y);
        }
      }

      if (hit) {
        b.sprite.destroy();
        bullets.splice(i, 1);
      }
    }
    return impacts;
  }

  function spawnImpactFlash(fx, fy) {
    const g = new Graphics();
    g.circle(0, 0, 0.8).fill({ color: 0xff8833, alpha: 0.8 });
    g.position.set(fx, fy);
    effectLayer.addChild(g);
    let life = 0.15;
    const tick = () => {
      life -= 1 / 60;
      if (life <= 0) { g.destroy(); return; }
      g.alpha = (life / 0.15) * 0.8;
      g.scale.set(1 + (0.15 - life) * 6);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  return { spawn, update, updateProjectiles };
}
