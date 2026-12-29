#!/usr/bin/env -S NODE_USE_ENV_PROXY=1 node
// Genereert game-assets via de OpenAI image API.
// Gebruik: node tools/ai-images.mjs --stap referentie --stijl winter --prompt "..."
// Zie --help voor alle opties, of .claude/skills/ai-images.md voor de werkwijze.

import { writeFileSync, readFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const AI_DIR = join(ROOT, 'input', 'ai');

// ---------- CLI ----------

const args = process.argv.slice(2);

function arg(name, fallback) {
  const i = args.indexOf('--' + name);
  if (i === -1) return fallback;
  return args[i + 1] || fallback;
}
function flag(name) { return args.includes('--' + name); }

if (flag('help') || flag('h')) {
  console.log(`
  AI-image generator voor Blitzkrieg

  Gebruik:
    node tools/ai-images.mjs --stap <stap> --stijl <naam> --prompt "..." [opties]

  Vereist:
    --stap        referentie | proef | productie
    --stijl       Naam van de stijl (bijv. winter, woestijn, berlijn-ruines)
    --prompt      Het prompt voor de image-generatie

  Optioneel:
    --categorie   Voor proef/productie: terrain | objects | buildings | bridges | bases | effects
    --variant     Voor productie: naam van de specifieke asset (bijv. sneeuw, den-01)
    --model       OpenAI-model (standaard: gpt-image-2.6-flare)
    --size        Beeldmaat (standaard: 1024x1024)
    --quality     Kwaliteit: low | medium | high (standaard: medium)
    --n           Aantal images (standaard: 1, max 4)
    --dry-run     Toon het prompt en het pad zonder te genereren
    --prompt-file Lees het prompt uit een bestand

  Omgevingsvariabelen:
    OPENAI_API_KEY         Je OpenAI API-sleutel (optioneel bij network secret)
    NODE_USE_ENV_PROXY=1   Nodig als de proxy de key injecteert (Claude Code cloud)

  Voorbeelden:
    node tools/ai-images.mjs --stap referentie --stijl winter --prompt "..." --dry-run
    NODE_USE_ENV_PROXY=1 node tools/ai-images.mjs --stap referentie --stijl winter --prompt "..."
    node tools/ai-images.mjs --stap proef --stijl winter --categorie terrain --prompt "..."
    node tools/ai-images.mjs --stap productie --stijl winter --categorie terrain --variant sneeuw --prompt "..."
`);
  process.exit(0);
}

const stap = arg('stap');
const stijl = arg('stijl');
const categorie = arg('categorie');
const variant = arg('variant');
const model = arg('model', 'gpt-image-2.6-flare');
const size = arg('size', '1024x1024');
const quality = arg('quality', 'medium');
const n = parseInt(arg('n', '1'), 10);
const dryRun = flag('dry-run');
const promptFile = arg('prompt-file');

let prompt = arg('prompt');
if (promptFile && !prompt) {
  prompt = readFileSync(promptFile, 'utf8').trim();
}

// ---------- Validatie ----------

if (!stap || !stijl || !prompt) {
  console.error('Fout: --stap, --stijl en --prompt zijn verplicht. Gebruik --help voor hulp.');
  process.exit(1);
}
if (!['referentie', 'proef', 'productie'].includes(stap)) {
  console.error(`Fout: --stap moet referentie, proef of productie zijn (kreeg: ${stap})`);
  process.exit(1);
}
if ((stap === 'proef' || stap === 'productie') && !categorie) {
  console.error('Fout: --categorie is verplicht bij stap proef en productie.');
  process.exit(1);
}
if (stap === 'productie' && !variant) {
  console.error('Fout: --variant is verplicht bij stap productie.');
  process.exit(1);
}
if (n < 1 || n > 4) {
  console.error('Fout: --n moet tussen 1 en 4 zijn.');
  process.exit(1);
}

// ---------- Uitvoermap bepalen ----------

function outputDir() {
  const base = join(AI_DIR, stijl);
  if (stap === 'referentie') return join(base, 'referentie');
  if (stap === 'proef') return join(base, 'proef');
  // productie: per categorie
  return join(base, 'productie', categorie);
}

function nextNumber(dir, prefix) {
  if (!existsSync(dir)) return 1;
  const files = readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.png'));
  let max = 0;
  for (const f of files) {
    const m = f.match(new RegExp(`^${prefix}(\\d+)\\.png$`));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

function outputPaths() {
  const dir = outputDir();
  let prefix;
  if (stap === 'referentie') prefix = '';
  else if (stap === 'proef') prefix = categorie + '-';
  else prefix = variant + '-';

  const start = nextNumber(dir, prefix);
  const paths = [];
  for (let i = 0; i < n; i++) {
    const nr = String(start + i).padStart(3, '0');
    paths.push(join(dir, `${prefix}${nr}.png`));
  }
  return paths;
}

// ---------- Prompt-log ----------

function logEntry(paths, ok) {
  const logFile = join(AI_DIR, stijl, 'prompt-log.jsonl');
  mkdirSync(dirname(logFile), { recursive: true });

  const entry = {
    tijdstip: new Date().toISOString(),
    stap,
    categorie: categorie || undefined,
    variant: variant || undefined,
    model,
    size,
    quality,
    prompt,
    bestanden: paths.map(p => p.replace(ROOT, '')),
    ok // null = nog niet beoordeeld
  };
  const line = JSON.stringify(entry) + '\n';

  // append
  let existing = '';
  if (existsSync(logFile)) existing = readFileSync(logFile, 'utf8');
  writeFileSync(logFile, existing + line);
}

// ---------- Dry run ----------

if (dryRun) {
  const paths = outputPaths();
  console.log('=== DRY RUN ===\n');
  console.log(`Model:      ${model}`);
  console.log(`Maat:       ${size}`);
  console.log(`Kwaliteit:  ${quality}`);
  console.log(`Aantal:     ${n}`);
  console.log(`Stap:       ${stap}`);
  console.log(`Stijl:      ${stijl}`);
  if (categorie) console.log(`Categorie:  ${categorie}`);
  if (variant)   console.log(`Variant:    ${variant}`);
  console.log(`\nPrompt:\n${prompt}\n`);
  console.log(`Uitvoer:`);
  for (const p of paths) console.log(`  ${p}`);
  console.log('\nGeen API-call gemaakt.');
  process.exit(0);
}

// ---------- API-call ----------

// Network secret: de proxy injecteert de echte key; een dummy volstaat.
// Met een eigen key in OPENAI_API_KEY wordt die gebruikt.
const apiKey = process.env.OPENAI_API_KEY || 'sk-placeholder';

async function generate() {
  const body = { model, prompt, n, size };

  // dall-e-3: quality = standard|hd, url-response (geen response_format nodig)
  // gpt-image-1: quality = low|medium|high, output_format = png
  if (model.startsWith('gpt-image')) {
    body.quality = quality;
    body.output_format = 'png';
  } else {
    // dall-e-3: vertaal quality
    body.quality = (quality === 'high' || quality === 'hd') ? 'hd' : 'standard';
  }

  console.log(`Genereren: ${n} image(s) met ${model}...`);
  console.log(`Prompt: ${prompt.slice(0, 120)}${prompt.length > 120 ? '...' : ''}`);

  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const err = await res.text();
    console.error(`API-fout (${res.status}): ${err}`);
    process.exit(1);
  }

  const json = await res.json();
  return json.data;
}

async function main() {
  const paths = outputPaths();
  const dir = outputDir();
  mkdirSync(dir, { recursive: true });

  const data = await generate();

  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    let buf;

    if (item.b64_json) {
      buf = Buffer.from(item.b64_json, 'base64');
    } else if (item.url) {
      // dall-e-3 geeft soms een URL terug
      console.log(`Downloaden: ${item.url.slice(0, 80)}...`);
      const dl = await fetch(item.url);
      buf = Buffer.from(await dl.arrayBuffer());
    } else {
      console.error('Onverwacht antwoord: geen b64_json of url');
      process.exit(1);
    }

    const path = paths[i] || paths[0].replace('.png', `-${i + 1}.png`);
    writeFileSync(path, buf);
    console.log(`Opgeslagen: ${path}`);
  }

  // log met ok=null (nog niet beoordeeld)
  logEntry(paths, null);

  console.log(`\nKlaar. Beoordeel de output en geef aan of het goed is.`);
  console.log(`Log: ${join(AI_DIR, stijl, 'prompt-log.jsonl')}`);
}

main().catch(err => {
  console.error('Fout:', err.message || err);
  process.exit(1);
});
