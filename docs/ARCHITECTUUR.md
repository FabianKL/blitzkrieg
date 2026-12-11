# Architectuur

Blitzkrieg is een multiplayertankspel voor 2–4 spelers. De volledige toestand leeft op de server;
de browser rekent dezelfde regels mee voor een vloeiend beeld. Er is geen build-stap: ES-modules,
Node.js + `ws` op de server, vanille JS en PixiJS 8 in de browser.

---

## Overzicht

```
┌──────────────────────────────────────────────────────────┐
│                      Browser (client)                    │
│                                                          │
│  shell.js          verbinding, menu's, stijlwisseling    │
│  world-view.js     PixiJS-weergave (lagen, camera, mist) │
│  view/*            grond-shader, objecten, tanks, weer   │
│  audio.js          Tone.js geluidseffecten               │
│  client-sim.js     berichten verwerken, voorspelling     │
│                                                          │
│  ──── shared/ (deterministisch, draait ook op server) ── │
│  game.js → world.js, terrain.js, movement.js, vision.js │
│            weather.js, mapgen.js, codec.js               │
└───────────────────────┬──────────────────────────────────┘
                        │ WebSocket (berichten ≤ 4 KB)
┌───────────────────────┴──────────────────────────────────┐
│                      Server (Node.js)                    │
│                                                          │
│  server.js         autoritatieve simulatie, 30 ticks/s   │
│  auth.js           cookie-authenticatie (productie)      │
│  hazards.js        gevaren, droppings, meters, toeval    │
│                                                          │
│  ──── shared/ (dezelfde bestanden als de browser) ────── │
└──────────────────────────────────────────────────────────┘
```

## Kernprincipes

### De server is de baas

`server/server.js` draait een autoritatieve simulatie op 30 ticks per seconde. Alle spellogica
(rijden, schieten, graven, weer, gevaren) wordt hier berekend. De uitkomst gaat als compacte
berichten naar elke client.

### Gedeelde code is deterministisch

Alles in `shared/` draait op server **én** client en moet deterministisch zijn: geen
`Math.random()`, geen `Date.now()`, alleen gegevens die beide kanten hebben. Toeval (gevaren,
droppings, kaartseed) zit op de server (`server/hazards.js`) en gaat als gebeurtenis mee.
Effecten in de browser mogen wél `Math.random()` gebruiken (alleen visueel).

### Kaartgrootte is live

`G.W` en `G.H` in `shared/world.js` zijn `let`-exports die `setMapSize()` verandert. De server
doet `useRoom(room)` voordat hij met een kaart werkt. In de browser zet `loadMap` de maat.

---

## Netwerk en synchronisatie

### Instappen

Bij het instappen stuurt de server de volledige kaart als binaire RLE (run-length encoding) met
base64, gecomprimeerd via permessage-deflate (~27 KB na drie minuten spelen met vier tanks).
Daarna rekent elke client zelf mee.

### Per tick

Per tick gaan alleen gewijzigde tankvelden mee (delta's), ongecomprimeerd. Berichten zijn
maximaal 4 KB, maximaal 60 berichten/s per speler.

### Client-side prediction

De eigen tank rijdt meteen als je een toets indrukt, met dezelfde spelregels als de server.
De server bevestigt per tick hoe ver de tank is; afwijkingen worden in ~0,1 s weggewerkt
(`shared/client-sim.js`).

### Interpolatie

Andere tanks en kogels worden ~1 tick achter de geschatte servertijd getekend, zodat ze niet
springen als berichten in groepjes aankomen.

### Robuustheid

Een hartslag elke 5 s ruimt verbindingen van slapende laptops op. Een fout in één verbinding
laat de server niet crashen. Een fout in een tick of bij het verwerken van een bericht wordt
opgevangen en gelogd; de andere potjes en de volgende ticks lopen door.

---

## Berichtenprotocol

De berichten staan gedefinieerd in de tabel `ON` in `shared/client-sim.js`. Belangrijkste typen:

| Richting | Type | Inhoud |
|---|---|---|
| S → C | `join` | Volledige kaart (RLE), wegen (`rd`), bruggen (`br`), speelbare zone |
| S → C | `tick` | Tankposities, kogelposities, kaartdelta's |
| S → C | `event` | Gebeurtenissen: dood, dropping, gevaar, weer, ronde |
| C → S | `input` | Toetsinvoer (richting, schieten) |
| C → S | `cmd` | Host-commando's (storm, nacht, snelheid) |
| beide | `ping`/`pong` | Hartslag en latentiemeting |

---

## Kaartmaker (`shared/mapgen.js`)

De kaartmaker genereert een kaart in deze volgorde:

1. **Bases plaatsen** — volgens de regels per map (afstand, uitrijstrook, niet op water)
2. **Vaste kenmerken** — dorpen, rivieren, wegen, bruggen, parken, depots (uit het kaartbestand)
3. **Terrein vullen** — cellen toekennen tot de percentages uit het kaartbestand kloppen
4. **Controle** — percentages en regels nalopen; mislukt het, dan opnieuw met een andere seed

Bij krappe kaarten (bijv. Market Garden klein) worden de regels stap voor stap versoepeld: eerst
de vensterregel, dan de afstand tot de rivier, dan de uitrijstrook.

Elke kaart (veldslag) staat in een eigen bestand in `shared/maps/` met het terrein in procenten,
vaste kenmerken, weer, gevaar, schaars middel, kleuren en tankuiterlijk. De velden staan
uitgelegd bovenaan `shared/maps/index.js`.

---

## Weergave (PixiJS)

### Lagen

De weergave tekent in lagen (`L` in `startWorld` van `public/world-view.js`):

1. **Grond** (`view/ground-gpu.js`) — één mesh met een eigen shader; terreinklassen als texturen
   van 1 pixel per cel op de videokaart. Bij graven worden alleen de veranderde cellen geüpload.
2. **Markeringen** — badges boven laadplekken (B/M)
3. **Schaduwen** — van bomen, gebouwen en tanks
4. **Objecten** (`view/objects-view.js`) — bomen, struiken, rotsen, kraters als sprites uit de
   atlas van de stijl, per tegel van 32×32 cellen; alleen tegels in beeld worden getekend
5. **Bruggen** (`view/bridges-view.js`) — sprites (begin, midden, eind) in de wegrichting
6. **Tanks** (`view/tanks-view.js`) — romp + twee rupsen (TilingSprite) die meeschuiven
7. **Kruinen** — boomtoppen boven de tanks
8. **Effecten** (`view/effects-view.js`) — flipbook-animaties (explosie, rook, mondingsvuur)
9. **Weer** (`view/weather-view.js`) — sneeuw, zand, regen, bliksem als deeltjes
10. **Mist/zicht** — zichtcirkel met masker, donkere schaduw, vignet
11. **UI** — labels, hints, zoommelding

### Stijlen

Drie stijlen (`public/styles/`): `zomer.js`, `winter.js`, `woestijn.js`. Een stijl levert:
- `surface` — details van de grond voor de shader
- `drawTank`, `drawBase` — procedureel getekende tanks en bases (als er geen sprites zijn)
- effecten en een kort label in het speelveld

Bij een kaart met een andere stijl ruimt `shell.js` de weergave op (`view.destroy()`: beeldlus,
renderer, WebGL-context) en start de nieuwe op een nieuw canvas.

Het uiterlijk per map wordt ingesteld via `look` in het kaartbestand en `LOOK` in
`shared/config.js`. Zie [docs/uiterlijk.md](uiterlijk.md) voor alle velden.

### Prestatie

- ~4 ms per beeld op 1560×1012
- De grond als shader: scherp op elke zoomstand, instappen kost ~0,2 s
- Dure objecten (kaart, bomen, bases, tanks) worden één keer getekend en daarna alleen verplaatst
- Pakketten (`pixi.js`, `pixi-filters`, `simplex-noise`) komen via `npm install`; de server geeft
  ze op `/vendor/`; een import map in `index.html` koppelt de namen. Geen build-stap.

---

## Zicht en hints (`shared/vision.js`)

- De **zichtcirkel** is de halve hoogte van het beeld; het weer maakt hem kleiner (minimum 2
  tankbreedtes). Binnen de cirkel zie je rondom.
- **Kijkboog** (130° in de rijrichting): je kijkt langs randen van obstakels. Naast en achter je
  niet. Buiten de cirkel zie je alleen in de kijkboog een rijdende tank.
- **Obstakels** (gebouwen, begroeiing, rotsen, rook) verbergen overal wat erachter ligt.
- **Schone kaart**: waar je geen zicht hebt, zie je geen tunnels, sporen of ijsbarsten; daar ligt
  `L.clean` (met masker) over de grond.
- **Richtingshints**: een gloed aan de rand in 8 richtingen bij een geluid binnen 20 T. Een
  tegenstander die je scherp ziet, geeft geen hint.

---

## Weer (`shared/weather.js`)

Weerregels per ronde en op een timer, gedefinieerd per map. Effecten:
- **Zichtstraal** verkleinen
- **Stormen** wissen sporen (stilstaan = onderduiken)
- **Verstuiving** (sneeuw/zand) laat tunnels dichtlopen
- **Mist, regen, nacht** met zoeklichten
- **Terreinverandering**: dooi, modder, inundatie

De instelling Storm in de wachtkamer verandert alleen de pauze tussen stormen; server en browser
rekenen met dezelfde waarde.

---

## Gevaren en meters (`server/hazards.js`)

Gevaren, schaarse middelen en meters worden op de server berekend (toeval). Twee bombardementsmodi:
- **Barrage**: tijdgestuurd gebiedsbombardement (`cfg.levels`)
- **Salvo**: event-getriggerd escalerend gericht vuur (`cfg.salvo`)

Gevaren en weer worden alleen in de browser verborgen (geen anti-cheat nodig).

---

## Geluid (`public/audio.js`)

Tone.js (UMD-script in `index.html`) speelt alle geluidseffecten: synthese voor motor, rupsbanden,
hints en UI; pooling voor kanonschoten en inslagen; ambiënt voor weer (regen, wind, storm, donder).
`shell.js` roept `audio.onEvent(e, game)` aan bij elke gebeurtenis; `world-view.js` roept
`audio.setWeather()` en `audio.update()` aan elk frame. Getallen in `SOUND` (config.js).

---

## Assets (`public/assets/`)

Sprites en texturen staan in `public/assets/` (`manifest.json` is de bron, `LEESMIJ.md` beschrijft
wat er is). `public/assets.js` laadt alleen wat in het manifest staat; ontbreekt iets, dan tekent
de weergave het procedureel. Tanksprites worden gemaakt met `node tools/maak-tanks.mjs` uit de
vellen in `input/tanks/`.

---

## Bestandsoverzicht

### Gedeelde spellogica (`shared/`)

| Bestand | Wat |
|---|---|
| `config.js` | Alle algemene getallen (terrein, zicht, tank, kogels, netwerk, ...). |
| `maps/` | De kaarten: één bestand per veldslag, `index.js` met het mapmenu en uitleg van de velden. |
| `game.js` | De ingang voor de spelregels (`import * as G`): geeft alles door, plus rondes en score. |
| `world.js` | Kaartmaat, celtypes, terreinklassen, de tankvorm en deterministisch toeval. |
| `terrain.js` | Wat de kaart verandert: graven, sporen, vervagen, wegschieten, ijs, dooi, weer en gevaren. |
| `movement.js` | Rijden, kogels en mijnen. |
| `codec.js` | De kaart over de lijn: run-length encoding en base64. |
| `mapgen.js` | Kaartmaker (§6 van de spec): bases, kenmerken, terrein, controle. |
| `weather.js` | Weerregels per ronde en timer. |
| `vision.js` | Zichtregel (kijkboog, zichtlijn, scherp of contour), richtingshints, zoeklichten. |
| `client-sim.js` | Clientkant: berichtentabel `ON`, voorspelling, posities. Browser én tests. |

### Server (`server/`)

| Bestand | Wat |
|---|---|
| `server.js` | Autoritatieve simulatie op 30 ticks/s, wachtkamer en rondes, statische bestanden. |
| `auth.js` | Toegang en authenticatie (cookie, uitnodigingszin). |
| `hazards.js` | Gevaren, schaarse middelen en meters; serverkant bepaalt de toevalstrekkingen. |

### Browser (`public/`)

| Bestand | Wat |
|---|---|
| `index.html`, `shell.js` | Spelpagina: titel, menu's, speelveld, zijpaneel. `shell.js` laadt en wisselt de stijl. |
| `world-view.js` | Gedeelde wereldweergave (PixiJS): lagen, kaart, zicht, hints, objecten, tanks, weer, `look`. |
| `view/ground-gpu.js` | De grond op de videokaart: mesh met shader (terrein, tunnels, water, ijs, puin). |
| `view/objects-view.js` | Bomen, struiken, rotsen, kraters als sprites per tegel; alleen tegels in beeld. |
| `view/tanks-view.js` | Tanks: romp + rupsen (TilingSprite); schaduw. |
| `view/bridges-view.js` | Bruggen als sprite (begin, midden, eind) met schaduw. |
| `view/side-panel.js` | Zijpaneel: minikaart, legenda, tankkaart. |
| `view/hazards-view.js` | Gevaren en laadplekken in beeld (depots, droppings). |
| `view/weather-view.js` | Sneeuw, zand, regen, bliksem als deeltjes. |
| `view/effects-view.js` | Flipbook-effecten (explosie, rook, mondingsvuur, inslagen) en lichtvlekjes. |
| `view/roads.js` | Wegenveld voor de shader: gladgemaakt (Chaikin), afstandsvelden per cel. |
| `view/base-kit.js` | Basis als bouwpakket: muurstukken, hoekpalen, deurposten, spullen. |
| `view/buildings-view.js` | Gebouwen in drie stadia (heel, half, puin) als sprite. |
| `view/plants-view.js` | Waterplanten langs de oever (decoratie). |
| `assets.js`, `assets/` | Asset-loader en sprites/texturen (`manifest.json`, `LEESMIJ.md`). |
| `audio.js` | Alle geluidseffecten (Tone.js). |
| `pixi-scene.js` | Pixi-hulpjes: vaste texturen, tegelsprites, deeltjes, labels. |
| `render-common.js` | Hulpjes (kleur, ruis, velden), tegelcanvassen, camera, gedeelde tekeningen. |
| `styles/` | Stijlen: `zomer.js`, `winter.js`, `woestijn.js` (tekenen) met thema `.css`; `view.css`. |
| `touch.js`, `touch.css` | Touchbesturing (joystick, vuren, K) en telefoonstand. |
| `net.js` | WebSocket-verbinding en invoer (toetsenbord + touch). |
| `retro.html`, `client.js` | Het originele Tunneler. |

### Tools en infra

| Bestand | Wat |
|---|---|
| `tools/maak-tanks.mjs` | Knipt tanksprites uit `input/tanks/` (romp, rupsstrook, `tank.json`). |
| `tools/deploy-azure.ps1` | Azure-deployment (zie [docs/deployment.md](deployment.md)). |
| `infra/` | Bicep-templates en voorbeeld-invoerbestand. |

### Tests (`tests/`)

| Bestand | Wat |
|---|---|
| `run.mjs` | Testrunner: start testserver, draait alles. |
| `tests.mjs` | Speltests (rijden, schieten, graven, zicht, meters, rondes). |
| `maps.mjs` | Tests per kaart (terreinpercentages, kenmerken, gevaren). |
| `acceptance.mjs` | Acceptatiecriteria uit §12 van de spec. |
| `gen.mjs`, `gen-checks.mjs` | Grote generatietest: elke map met veel seeds. |
| `fingerprint.mjs` | Bewaakt dat dezelfde seed dezelfde kaart geeft. |
| `helpers.mjs` | Testhelpers. |
| `deploy-azure.ps1` | Controleert Bicep-templates zonder cloudresources. |
