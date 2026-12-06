// Verwerkt alle bronplaatjes uit input/Berlijn/ tot game-ready assets in public/assets/zomer/.
// Naar het patroon van maak-bruggen.mjs en maak-tunneler-atlas.mjs: pure Node, geen beeldbibliotheek.
//   node tools/maak-berlijn-assets.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { inflateSync, deflateSync, crc32 } from 'node:zlib';
import { execSync } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const IN = ROOT + 'input/Berlijn/';
const ASSETS = ROOT + 'public/assets/';
const ZOMER = ASSETS + 'zomer/';
const MANIFEST = ASSETS + 'manifest.json';
const PX = 32;
const PAD = 4;

// ==================== PNG lezen/schrijven (kopie uit maak-tanks.mjs) ====================
function readPng(path) {
  const d = readFileSync(path);
  let p = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (p < d.length) {
    const n = d.readUInt32BE(p), t = d.toString('latin1', p + 4, p + 8), c = d.subarray(p + 8, p + 8 + n);
    if (t === 'IHDR') { w = c.readUInt32BE(0); h = c.readUInt32BE(4); type = c[9]; if (c[8] !== 8 || c[12]) throw new Error(`${path}: alleen 8 bit, niet interlaced`); }
    if (t === 'IDAT') idat.push(c);
    p += 12 + n;
  }
  const bpp = { 6: 4, 2: 3 }[type];
  if (!bpp) throw new Error(`${path}: kleurtype ${type} niet ondersteund`);
  const raw = inflateSync(Buffer.concat(idat)), st = w * bpp, px = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(st), i = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[i++], line = Uint8Array.from(raw.subarray(i, i + st));
    i += st;
    for (let x = 0; x < st; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c2 = x >= bpp ? prev[x - bpp] : 0;
      if (f === 1) line[x] += a;
      else if (f === 2) line[x] += b;
      else if (f === 3) line[x] += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c2), pb = Math.abs(a - c2), pc = Math.abs(a + b - 2 * c2); line[x] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c2; }
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) px[(y * w + x) * 4 + k] = k < bpp ? line[x * bpp + k] : 255;
    prev = line;
  }
  return { w, h, px };
}
function writePng(path, { w, h, px }) {
  const chunk = (t, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(t, 'latin1'), data]), crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (w * 4 + 1);
    raw[o] = 1;
    for (let x = 0; x < w * 4; x++) raw[o + 1 + x] = (px[y * w * 4 + x] - (x >= 4 ? px[y * w * 4 + x - 4] : 0)) & 255;
  }
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}

// ==================== Beeld-hulpfuncties ====================
function resample(img, sx0, sy0, sw, sh, dw, dh) {
  const scaleX = dw / sw, scaleY = dh / sh;
  const px = new Uint8Array(dw * dh * 4);
  for (let dy = 0; dy < dh; dy++) {
    for (let dx = 0; dx < dw; dx++) {
      const srcX0 = sx0 + dx / scaleX, srcX1 = sx0 + (dx + 1) / scaleX;
      const srcY0 = sy0 + dy / scaleY, srcY1 = sy0 + (dy + 1) / scaleY;
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = Math.floor(srcY0); sy < Math.ceil(srcY1); sy++) {
        for (let sx = Math.floor(srcX0); sx < Math.ceil(srcX1); sx++) {
          if (sx < 0 || sx >= img.w || sy < 0 || sy >= img.h) continue;
          const fy = Math.min(srcY1, sy + 1) - Math.max(srcY0, sy);
          const fx = Math.min(srcX1, sx + 1) - Math.max(srcX0, sx);
          const f = fx * fy * scaleX * scaleY;
          const i = (sy * img.w + sx) * 4, al = img.px[i + 3] * f;
          r += img.px[i] * al; g += img.px[i + 1] * al; b += img.px[i + 2] * al; a += al;
        }
      }
      const o = (dy * dw + dx) * 4;
      if (a > 0) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); px[o + 3] = Math.min(255, Math.round(a)); }
    }
  }
  return { w: dw, h: dh, px };
}
function blit(dst, dx, dy, src) {
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const si = (y * src.w + x) * 4, di = ((dy + y) * dst.w + dx + x) * 4;
      for (let k = 0; k < 4; k++) dst.px[di + k] = src.px[si + k];
    }
  }
}
function crop(img, x0, y0, x1, y1) {
  const w = x1 - x0 + 1, h = y1 - y0 + 1, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const si = ((y + y0) * img.w + x0) * 4, di = y * w * 4;
    px.set(img.px.subarray(si, si + w * 4), di);
  }
  return { w, h, px };
}
function contentBox(img) {
  let x0 = img.w, y0 = img.h, x1 = 0, y1 = 0;
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      if (img.px[(y * img.w + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}

// Groepen niet-transparante kolommen (uit maak-bruggen.mjs)
function findSegments(img, threshold = 0.02) {
  const colCount = new Uint32Array(img.w);
  for (let x = 0; x < img.w; x++) {
    let n = 0;
    for (let y = 0; y < img.h; y++) if (img.px[(y * img.w + x) * 4 + 3] > 32) n++;
    colCount[x] = n;
  }
  const thr = img.h * threshold;
  const segs = [];
  let start = -1;
  for (let x = 0; x <= img.w; x++) {
    const empty = x === img.w || colCount[x] < thr;
    if (!empty && start < 0) start = x;
    if (empty && start >= 0) { if (x - start > 20) segs.push({ x0: start, x1: x - 1 }); start = -1; }
  }
  for (const s of segs) {
    s.y0 = img.h; s.y1 = 0;
    for (let y = 0; y < img.h; y++)
      for (let x = s.x0; x <= s.x1; x++)
        if (img.px[(y * img.w + x) * 4 + 3] > 32) { s.y0 = Math.min(s.y0, y); s.y1 = Math.max(s.y1, y); break; }
  }
  return segs;
}
// Groepen niet-transparante rijen (verticaal splitsen)
function findBands(img, threshold = 0.02) {
  const rowCount = new Uint32Array(img.h);
  for (let y = 0; y < img.h; y++) {
    let n = 0;
    for (let x = 0; x < img.w; x++) if (img.px[(y * img.w + x) * 4 + 3] > 32) n++;
    rowCount[y] = n;
  }
  const thr = img.w * threshold;
  const bands = [];
  let start = -1;
  for (let y = 0; y <= img.h; y++) {
    const empty = y === img.h || rowCount[y] < thr;
    if (!empty && start < 0) start = y;
    if (empty && start >= 0) { if (y - start > 20) bands.push({ y0: start, y1: y - 1 }); start = -1; }
  }
  for (const b of bands) {
    b.x0 = img.w; b.x1 = 0;
    for (let y = b.y0; y <= b.y1; y++)
      for (let x = 0; x < img.w; x++)
        if (img.px[(y * img.w + x) * 4 + 3] > 32) { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); break; }
    for (let y = b.y0; y <= b.y1; y++)
      for (let x = img.w - 1; x >= 0; x--)
        if (img.px[(y * img.w + x) * 4 + 3] > 32) { b.x1 = Math.max(b.x1, x); break; }
  }
  return bands;
}

// ==================== Achtergrondverwijdering ====================
// Flood fill vanuit de randen — 'dark', 'light' of 'white'
// 'white' is strikter dan 'light': alleen bijna-wit (elk kanaal > 240)
function removeBg(img, mode = 'auto') {
  const { w, h, px } = img;
  if (mode === 'auto') {
    const corners = [0, w - 1, (h - 1) * w, (h - 1) * w + w - 1];
    let br = 0, n = 0;
    for (const i of corners) if (px[i * 4 + 3] > 128) { br += (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3; n++; }
    if (n === 0) return 0;
    mode = br / n < 128 ? 'dark' : 'light';
  }
  const isBg = mode === 'dark'
    ? (i) => px[i * 4 + 3] < 100 || (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 < 110
    : mode === 'white'
    ? (i) => px[i * 4 + 3] < 100 || (px[i * 4] > 232 && px[i * 4 + 1] > 232 && px[i * 4 + 2] > 232)
    : (i) => px[i * 4 + 3] < 100 || (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 > 200;
  const N = w * h;
  const visited = new Uint8Array(N);
  const bg = new Uint8Array(N);
  const stack = new Int32Array(N);
  let sp = 0;
  for (let x = 0; x < w; x++) { stack[sp++] = x; stack[sp++] = (h - 1) * w + x; }
  for (let y = 1; y < h - 1; y++) { stack[sp++] = y * w; stack[sp++] = y * w + w - 1; }
  while (sp > 0) {
    const idx = stack[--sp];
    if (visited[idx]) continue;
    visited[idx] = 1;
    if (!isBg(idx)) continue;
    bg[idx] = 1;
    const x = idx % w, y = (idx / w) | 0;
    if (x > 0 && !visited[idx - 1]) stack[sp++] = idx - 1;
    if (x < w - 1 && !visited[idx + 1]) stack[sp++] = idx + 1;
    if (y > 0 && !visited[idx - w]) stack[sp++] = idx - w;
    if (y < h - 1 && !visited[idx + w]) stack[sp++] = idx + w;
  }
  let removed = 0;
  for (let i = 0; i < N; i++) if (bg[i]) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = px[i * 4 + 3] = 0; removed++; }
  return removed;
}

// Gradient-achtergrond: BFS, vergelijk elke pixel met zijn bg-buur
function removeBgGradient(img, tolerance = 40) {
  const { w, h, px } = img;
  const N = w * h;
  const bg = new Uint8Array(N);
  const queue = [];
  let head = 0;
  for (let x = 0; x < w; x++) { bg[x] = 1; queue.push(x); bg[(h - 1) * w + x] = 1; queue.push((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { bg[y * w] = 1; queue.push(y * w); bg[y * w + w - 1] = 1; queue.push(y * w + w - 1); }
  while (head < queue.length) {
    const idx = queue[head++];
    const x = idx % w, y = (idx / w) | 0;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const ni = ny * w + nx;
      if (bg[ni]) continue;
      if (px[ni * 4 + 3] < 50) { bg[ni] = 1; queue.push(ni); continue; }
      const d = Math.abs(px[ni * 4] - px[idx * 4]) + Math.abs(px[ni * 4 + 1] - px[idx * 4 + 1]) + Math.abs(px[ni * 4 + 2] - px[idx * 4 + 2]);
      if (d < tolerance) { bg[ni] = 1; queue.push(ni); }
    }
  }
  let removed = 0;
  for (let i = 0; i < N; i++) if (bg[i]) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = px[i * 4 + 3] = 0; removed++; }
  return removed;
}

// ==================== JPG-conversie via PowerShell System.Drawing ====================
function toJpg(pngPath, jpgPath, quality = 92) {
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    `$img = [System.Drawing.Image]::FromFile('${pngPath}')`,
    `$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }`,
    '$p = New-Object System.Drawing.Imaging.EncoderParameters(1)',
    `$p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, ${quality}L)`,
    `$img.Save('${jpgPath}', $codec, $p)`,
    '$img.Dispose()',
  ].join('\r\n');
  const tmpPs1 = jpgPath.replace(/\.jpg$/, '.ps1');
  writeFileSync(tmpPs1, script);
  try { execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tmpPs1}"`, { stdio: 'pipe' }); }
  finally { if (existsSync(tmpPs1)) unlinkSync(tmpPs1); }
}

// Snijd uit en resample naar doelmaat
function extractAndSave(img, path, tw, th) {
  const box = contentBox(img);
  if (!box) { console.log(`  LEEG: ${path}`); return; }
  const content = crop(img, box.x0, box.y0, box.x1, box.y1);
  const final = resample(content, 0, 0, content.w, content.h, tw, th);
  writePng(path, final);
}

// ==================== STAP 1: Grondtexturen ====================
console.log('\n=== STAP 1: Grondtexturen ===');
mkdirSync(ZOMER + 'terrain/', { recursive: true });

const TERRAIN = [
  ['berlijn-kasseien.png', 'berlijn-kasseien.jpg'],
  ['berlijn-asfalt.png',   'berlijn-asfalt.jpg'],
  ['berlijn-gras.png',     'berlijn-gras.jpg'],
  ['berlijn-bosgrond.png', 'berlijn-bosgrond.jpg'],
  ['akker.png',            'akker.jpg'],
  ['puin-stad.png',        'puin-stad.jpg'],
];
for (const [src, dst] of TERRAIN) {
  const img = readPng(IN + src);
  const scaled = resample(img, 0, 0, img.w, img.h, 512, 512);
  const tmpPng = ZOMER + 'terrain/' + dst.replace('.jpg', '.tmp.png');
  const jpgPath = ZOMER + 'terrain/' + dst;
  writePng(tmpPng, scaled);
  toJpg(tmpPng, jpgPath);
  unlinkSync(tmpPng);
  console.log(`  ${dst}`);
}

// ==================== STAP 2: Gebouwen (vaste gebouwen + blokken + schuur) ====================
console.log('\n=== STAP 2: Gebouwen ===');
mkdirSync(ZOMER + 'buildings/', { recursive: true });

const STAGES = ['heel', 'half', 'puin'];
const BUILDINGS = [
  // [inputBestand, naam, [cellenBreedte, cellenHoogte], split:'h'|'v', achtergrond]
  ['brandenburger-tor.png', 'brandenburger-tor', [10, 3], 'v', 'white'],
  ['reichstag.png',         'reichstag',         [14, 10], 'h', 'white'],
  ['regering.png',          'regering',          [16, 6], 'v', 'dark'],
  ['museumsinsel.png',      'museumsinsel',      [12, 10], 'h', 'dark'],
  ['kantoorblok.png',       'kantoorblok',       [12, 5], 'v', 'white'],
  ['berlijn-huizenblok-01.png', 'berlijn-huizenblok-01', [12, 12], 'h', 'white'],
  ['berlijn-huizenblok-02.png', 'berlijn-huizenblok-02', [12, 12], 'h', 'white'],
  ['berlijn-huizenblok-03.png', 'berlijn-huizenblok-03', [12, 12], 'h', 'white'],
  ['berlijn-schuur.png',    'berlijn-schuur',    [7, 9], 'h', 'white'],
];

for (const [file, name, cells, split, bg] of BUILDINGS) {
  console.log(`\n  ${name}:`);
  const img = readPng(IN + file);
  // 'white': achtergrond pas per deel verwijderen (na het splitsen)
  if (bg && bg !== 'white') removeBg(img, bg);
  const tw = cells[0] * PX, th = cells[1] * PX;

  let parts = bg === 'white' ? [] : (split === 'h' ? findSegments(img) : findBands(img));
  if (parts.length !== 3) {
    if (parts.length > 0) console.log(`    ${parts.length} delen → gelijke verdeling`);
    if (split === 'h') {
      const cw = Math.floor(img.w / 3);
      parts = [{ x0: 0, x1: cw - 1, y0: 0, y1: img.h - 1 }, { x0: cw, x1: 2 * cw - 1, y0: 0, y1: img.h - 1 }, { x0: 2 * cw, x1: img.w - 1, y0: 0, y1: img.h - 1 }];
    } else {
      const ch = Math.floor(img.h / 3);
      parts = [{ x0: 0, x1: img.w - 1, y0: 0, y1: ch - 1 }, { x0: 0, x1: img.w - 1, y0: ch, y1: 2 * ch - 1 }, { x0: 0, x1: img.w - 1, y0: 2 * ch, y1: img.h - 1 }];
    }
  }
  for (let i = 0; i < 3; i++) {
    const p = parts[i];
    const piece = crop(img, p.x0, p.y0, p.x1, p.y1);
    if (bg === 'white') removeBg(piece, 'white');
    const path = `${ZOMER}buildings/${name}-${STAGES[i]}.png`;
    extractAndSave(piece, path, tw, th);
    console.log(`    ${STAGES[i]}: ${tw}×${th}`);
  }
}

// Flakturm (1 stadium)
{
  console.log('\n  flakturm:');
  const img = readPng(IN + 'flakturm.png');
  removeBg(img, 'white');
  extractAndSave(img, `${ZOMER}buildings/flakturm.png`, 8 * PX, 8 * PX);
  console.log('    256×256');
}

// ==================== STAP 3: Huizenrijen en breukranden ====================
console.log('\n=== STAP 3: Huizenrijen ===');
const COL_NAMES = ['begin', 'midden', 'eind'];

for (let nr = 1; nr <= 3; nr++) {
  const nn = String(nr).padStart(2, '0');

  // Rijdelen: 3×3 raster (kolommen: begin/midden/eind, rijen: heel/half/puin)
  console.log(`\n  rij-${nn}:`);
  const rijImg = readPng(IN + `berlijn-rij-${nn}.png`);
  removeBg(rijImg, 'dark');
  const cw = Math.floor(rijImg.w / 3), ch = Math.floor(rijImg.h / 3);
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      const cell = crop(rijImg, c * cw, r * ch, (c + 1) * cw - 1, (r + 1) * ch - 1);
      const path = `${ZOMER}buildings/berlijn-rij-${nn}-${COL_NAMES[c]}-${STAGES[r]}.png`;
      extractAndSave(cell, path, 192, 192);
      console.log(`    ${COL_NAMES[c]}-${STAGES[r]}`);
    }
  }

  // Breukranden: 3 kolommen × 2 rijen
  console.log(`  rij-${nn} breukranden:`);
  const brImg = readPng(IN + `berlijn-rij-${nn}-breukrand.png`);
  removeBg(brImg, 'white');
  const bcw = Math.floor(brImg.w / 3), brh = Math.floor(brImg.h / 2);
  for (let c = 0; c < 3; c++) {
    for (const [r, side] of [[0, 'rechts'], [1, 'links']]) {
      const cell = crop(brImg, c * bcw, r * brh, (c + 1) * bcw - 1, (r + 1) * brh - 1);
      const path = `${ZOMER}buildings/berlijn-rij-${nn}-breukrand-${side}-${String(c + 1).padStart(2, '0')}.png`;
      extractAndSave(cell, path, 96, 192);
      console.log(`    breukrand-${side}-${String(c + 1).padStart(2, '0')}`);
    }
  }
}

// ==================== STAP 4: Bomen ====================
console.log('\n=== STAP 4: Bomen ===');
mkdirSync(ZOMER + 'objects/', { recursive: true });

const TREES = [
  ['berlijn-loof.png',       'berlijn-loof',       3, 3, null],
  ['berlijn-den.png',        'berlijn-den',        3, 3, null],
  ['berlijn-loof-kapot.png', 'berlijn-loof-kapot', 3, 1, 'dark'],
  ['berlijn-den-kapot.png',  'berlijn-den-kapot',  3, 1, 'light'],
];

for (const [file, prefix, cols, rows, bg] of TREES) {
  console.log(`\n  ${prefix}:`);
  const img = readPng(IN + file);
  if (bg) removeBg(img, bg);
  const cellW = Math.floor(img.w / cols), cellH = Math.floor(img.h / rows);
  let idx = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      idx++;
      const cell = crop(img, c * cellW, r * cellH, (c + 1) * cellW - 1, (r + 1) * cellH - 1);
      const nn = String(idx).padStart(2, '0');
      const path = `${ZOMER}objects/${prefix}-${nn}.png`;
      extractAndSave(cell, path, 192, 192);
      console.log(`    ${prefix}-${nn}`);
    }
  }
}

// ==================== STAP 5: Spoordijk en spoorbruggen ====================
console.log('\n=== STAP 5: Spoordijk en bruggen ===');
mkdirSync(ZOMER + 'spoor/', { recursive: true });

{
  console.log('\n  spoordijk:');
  const img = readPng(IN + 'spoordijk.png');
  removeBg(img, 'dark');
  const box = contentBox(img);
  if (box) {
    const content = crop(img, box.x0, box.y0, box.x1, box.y1);
    const targetH = 4 * PX;
    const targetW = Math.round(content.w * targetH / content.h);
    const final = resample(content, 0, 0, content.w, content.h, targetW, targetH);
    writePng(ZOMER + 'spoor/spoordijk.png', final);
    console.log(`    ${targetW}×${targetH}`);
  }
}

{
  // Telegrafenpalen overbruggen de spleet → gelijke driedeling
  console.log('\n  spoorbrug:');
  const img = readPng(IN + 'spoorbrug.png');
  removeBg(img, 'white');
  const box = contentBox(img);
  const y0 = box ? box.y0 : 0, y1 = box ? box.y1 : img.h - 1;
  const cw = Math.floor(img.w / 3);
  for (let i = 0; i < 3; i++) {
    const piece = crop(img, i * cw, y0, (i + 1) * cw - 1, y1);
    const path = `${ZOMER}spoor/spoorbrug-${COL_NAMES[i]}.png`;
    writePng(path, piece);
    console.log(`    spoorbrug-${COL_NAMES[i]}: ${piece.w}×${piece.h}`);
  }
}

{
  console.log('\n  spoorbrug-wrak:');
  const img = readPng(IN + 'spoorbrug-wrak.png');
  removeBg(img, 'white');
  const box = contentBox(img);
  if (box) {
    const content = crop(img, box.x0, box.y0, box.x1, box.y1);
    writePng(ZOMER + 'spoor/spoorbrug-wrak.png', content);
    console.log(`    spoorbrug-wrak: ${content.w}×${content.h}`);
  }
}

// ==================== STAP 6: Stadsbruggen ====================
console.log('\n=== STAP 6: Stadsbruggen ===');

{
  console.log('\n  stadsbrug:');
  const img = readPng(IN + 'stadsbrug.png');
  removeBg(img, 'white');
  const segs = findSegments(img);
  if (segs.length === 3) {
    for (let i = 0; i < 3; i++) {
      const s = segs[i], piece = crop(img, s.x0, s.y0, s.x1, s.y1);
      writePng(`${ZOMER}bridges/stad-${COL_NAMES[i]}.png`, piece);
      console.log(`    stad-${COL_NAMES[i]}: ${piece.w}×${piece.h}`);
    }
  } else console.log(`    FOUT: ${segs.length} segmenten, 3 verwacht`);
}

{
  console.log('\n  stadsbrug-wrak:');
  const img = readPng(IN + 'stadsbrug-wrak.png');
  removeBg(img, 'white');
  const box = contentBox(img);
  if (box) {
    const content = crop(img, box.x0, box.y0, box.x1, box.y1);
    writePng(ZOMER + 'bridges/stad-wrak.png', content);
    console.log(`    ${content.w}×${content.h}`);
  }
}

// ==================== STAP 7: Basisdelen ====================
console.log('\n=== STAP 7: Basisdelen ===');

{
  console.log('\n  berlijn-muur:');
  const img = readPng(IN + 'berlijn-muur.png');
  removeBg(img, 'dark');
  const box = contentBox(img);
  if (box) {
    const content = crop(img, box.x0, box.y0, box.x1, box.y1);
    const targetH = 64;
    const targetW = Math.round(content.w * targetH / content.h);
    writePng(ZOMER + 'bases/berlijn-muur.png', resample(content, 0, 0, content.w, content.h, targetW, targetH));
    console.log(`    ${targetW}×${targetH}`);
  }
}

{
  // Twee objecten, splitsing op de helft als segmentdetectie faalt
  console.log('\n  berlijn-hoek + deurpost:');
  const img = readPng(IN + 'berlijn-hoek-deurpost.png');
  removeBg(img, 'white');
  let segs = findSegments(img);
  if (segs.length < 2) {
    const mid = Math.floor(img.w / 2);
    segs = [
      { x0: 0, x1: mid - 1, y0: 0, y1: img.h - 1 },
      { x0: mid, x1: img.w - 1, y0: 0, y1: img.h - 1 },
    ];
  }
  const names = ['berlijn-hoek', 'berlijn-deurpost'];
  for (let i = 0; i < 2; i++) {
    const s = segs[i], piece = crop(img, s.x0, s.y0, s.x1, s.y1);
    extractAndSave(piece, `${ZOMER}bases/${names[i]}.png`, 96, 96);
    console.log(`    ${names[i]}: 96×96`);
  }
}

{
  // Per cel gradient-BFS met lage tolerantie zodat alleen het gladde verloop gevolgd wordt
  console.log('\n  berlijn-spul:');
  const img = readPng(IN + 'berlijn-spul.png');
  const cellW = Math.floor(img.w / 3), cellH = Math.floor(img.h / 2);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const idx = r * 3 + c + 1;
      const cell = crop(img, c * cellW, r * cellH, (c + 1) * cellW - 1, (r + 1) * cellH - 1);
      removeBgGradient(cell, 12);
      const nn = String(idx).padStart(2, '0');
      extractAndSave(cell, `${ZOMER}bases/berlijn-spul-${nn}.png`, 96, 96);
      console.log(`    berlijn-spul-${nn}`);
    }
  }
}

// ==================== STAP 8: Atlas herbouwen ====================
console.log('\n=== STAP 8: Atlas herbouwen ===');

const objDir = ZOMER + 'objects/';
const spriteFiles = readdirSync(objDir).filter(f => f.endsWith('.png')).sort();
const sprites = [];
for (const f of spriteFiles) {
  const img = readPng(objDir + f);
  sprites.push({ name: f.replace('.png', ''), img });
}
console.log(`  ${sprites.length} sprites geladen`);

// Sorteer: grote sprites eerst zodat ze mooi op de eerste rij komen
sprites.sort((a, b) => {
  const as = Math.max(a.img.w, a.img.h), bs = Math.max(b.img.w, b.img.h);
  if (as !== bs) return bs - as;
  return a.name.localeCompare(b.name);
});

const atlasW = 2048;
let curX = PAD, curY = PAD, rowH = 0;
const frames = {};
for (const s of sprites) {
  if (curX + s.img.w + PAD > atlasW) { curX = PAD; curY += rowH + PAD; rowH = 0; }
  frames[s.name] = { x: curX, y: curY, w: s.img.w, h: s.img.h };
  curX += s.img.w + PAD;
  rowH = Math.max(rowH, s.img.h);
}
const atlasContentH = curY + rowH + PAD;
const atlasH = Math.pow(2, Math.ceil(Math.log2(atlasContentH)));
console.log(`  Atlas: ${atlasW}×${atlasH} (content: ${atlasContentH}px)`);

const atlas = { w: atlasW, h: atlasH, px: new Uint8Array(atlasW * atlasH * 4) };
for (const s of sprites) { const f = frames[s.name]; blit(atlas, f.x, f.y, s.img); }
writePng(ZOMER + 'objects.png', atlas);

const atlasJson = { frames: {}, meta: { image: 'objects.png', format: 'RGBA8888', size: { w: atlasW, h: atlasH }, scale: '1' } };
for (const [name, f] of Object.entries(frames)) {
  atlasJson.frames[name] = {
    frame: { x: f.x, y: f.y, w: f.w, h: f.h },
    rotated: false, trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: f.w, h: f.h },
    sourceSize: { w: f.w, h: f.h },
    anchor: { x: 0.5, y: 0.5 },
  };
}
writeFileSync(ZOMER + 'objects.json', JSON.stringify(atlasJson, null, 1));
console.log('  objects.json geschreven');

// ==================== STAP 9: manifest.json bijwerken ====================
console.log('\n=== STAP 9: manifest.json ===');
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));

manifest.terrain.perMap.berlijn = { paved: 'berlijn-kasseien', soft: 'puin-stad' };

Object.assign(manifest.buildings.footprintCells, {
  'brandenburger-tor': [10, 3],
  'reichstag':         [14, 10],
  'regering':          [16, 6],
  'museumsinsel':      [12, 10],
  'kantoorblok':       [12, 5],
  'flakturm':          [8, 8],
  'berlijn-huizenblok': [12, 12],
  'berlijn-schuur':    [7, 9],
  'berlijn-rij':       [6, 6],
});

if (!manifest.felled.kapot.includes('berlijn-loof')) manifest.felled.kapot.push('berlijn-loof');
if (!manifest.felled.kapot.includes('berlijn-den'))  manifest.felled.kapot.push('berlijn-den');

// Terrain
for (const [, dst] of TERRAIN) manifest.files[`zomer/terrain/${dst}`] = [512, 512];

// Gebouwen
for (const [, name, cells] of BUILDINGS) {
  const tw = cells[0] * PX, th = cells[1] * PX;
  for (const s of STAGES) manifest.files[`zomer/buildings/${name}-${s}.png`] = [tw, th];
}
manifest.files['zomer/buildings/flakturm.png'] = [256, 256];

// Huizenrijen + breukranden
for (let nr = 1; nr <= 3; nr++) {
  const nn = String(nr).padStart(2, '0');
  for (const col of COL_NAMES) for (const s of STAGES)
    manifest.files[`zomer/buildings/berlijn-rij-${nn}-${col}-${s}.png`] = [192, 192];
  for (const side of ['rechts', 'links']) for (let v = 1; v <= 3; v++)
    manifest.files[`zomer/buildings/berlijn-rij-${nn}-breukrand-${side}-${String(v).padStart(2, '0')}.png`] = [96, 192];
}

// Bomen
for (const [, prefix, cols, rows] of TREES) {
  for (let i = 1; i <= cols * rows; i++)
    manifest.files[`zomer/objects/${prefix}-${String(i).padStart(2, '0')}.png`] = [192, 192];
}

// Spoor, bruggen, bases — lees werkelijke maten van de geschreven bestanden
for (const sub of ['spoor/', 'bridges/stad-', 'bases/berlijn-']) {
  const dir = sub.includes('/') ? ZOMER + sub.split('/')[0] + '/' : ZOMER;
  const prefix = sub.split('/').pop();
  const folder = ZOMER + sub.split('/')[0] + '/';
  if (!existsSync(folder)) continue;
  for (const f of readdirSync(folder)) {
    if (!f.startsWith(prefix) && !sub.endsWith('/')) continue;
    if (sub.endsWith('/') && !f.endsWith('.png')) continue;
    const full = folder + f;
    if (!existsSync(full) || !f.endsWith('.png')) continue;
    const img = readPng(full);
    manifest.files[`zomer/${sub.split('/')[0]}/${f}`] = [img.w, img.h];
  }
}

manifest.files['zomer/objects.png'] = [atlasW, atlasH];

// Sorteer files alfabetisch
const sorted = {};
for (const k of Object.keys(manifest.files).sort()) sorted[k] = manifest.files[k];
manifest.files = sorted;

writeFileSync(MANIFEST, JSON.stringify(manifest, null, 1) + '\n');
console.log('  manifest.json bijgewerkt');

console.log('\n=== Klaar! ===');
