# Ontwikkelen

Alles wat je nodig hebt om lokaal te werken aan Blitzkrieg: draaien, debuggen, testen en
uitbreiden. Zie [ARCHITECTUUR.md](ARCHITECTUUR.md) voor hoe het in elkaar zit.

---

## Lokaal draaien

### Met devcontainer (aanbevolen)

Geen Node.js-installatie nodig — alles draait in een container.

1. Installeer [Docker Desktop](https://www.docker.com/products/docker-desktop/) (WSL2-backend) en
   de **Dev Containers**-extensie in VS Code.
2. Open de repo in VS Code → commandopalet → **Dev Containers: Reopen in Container**.
3. De container installeert automatisch de dependencies (`npm install`).
4. `npm start` in de VS Code-terminal → spel op `http://localhost:3000`.

**LAN-toegang** (andere apparaten in je netwerk): open de **Ports**-tab in VS Code, klik op het
adres van poort 3000 en kies **0.0.0.0** als lokaal adres. Andere apparaten openen dan
`http://<ip-van-je-pc>:3000`. Of zet de VS Code-instelling `remote.localPortHost` op `"0.0.0.0"`
om dit standaard voor alle poorten te doen.

### Zonder devcontainer

Installeer [Node.js 24](https://nodejs.org/) en draai:

```
npm install
npm start
```

Open `http://localhost:3000`. Andere laptops in hetzelfde netwerk openen het adres dat de server
toont (bijv. `http://192.168.1.82:3000`). Sta Node.js toe in de Windows-firewall als daarom
gevraagd wordt. Is poort 3000 bezet, start dan op een andere: `PORT=3001 npm start` (PowerShell:
`$env:PORT=3001; npm start`).

Herstart de server na wijzigingen aan `server/` of `shared/`. Voor wijzigingen aan alleen
`public/` is herladen in de browser genoeg.

### Omgevingsvariabelen

| Variabele | Wat |
|---|---|
| `PORT` | Poort (standaard 3000). |
| `TUNNELER_SEED` | Vaste seed voor de kaartmaker (voor reproduceerbaar testen). |
| `TUNNELER_ROUNDS_TO_WIN` | Aantal rondes om te winnen (standaard 3). |
| `TUNNELER_WEATHER_SCALE` | Weertijdschaal (< 1 = sneller weer). |

---

## Debuggen in de browser

Alleen op localhost, in de adresbalk:

| Parameter | Wat |
|---|---|
| `?debug=alles` | Toont alle tanks en zet het zicht uit. |
| `?zoom=3` | Camera dichter op je tank (standaard 2.0×). |
| `?fps=1` | Toont linksboven de beelden per seconde en rekentijd per beeld. |
| `?kijk=0.5,0.45` | Camera op die plek van de kaart (fractie van breedte en hoogte) in plaats van op je tank. |

### Console-commando's

| Commando | Wat |
|---|---|
| `blitzView.setZoom(3)` | Zoom direct aanpassen tijdens het spel. |
| `blitzView.lookAt(0.5, 0.45)` | Camera verplaatsen; `lookAt()` terug naar je tank. |
| `blitzView.bench()` | 120 beelden direct na elkaar tekenen en de tijd per beeld meten. |
| `blitzView.assets()` | Welke texturen en sprites uit `public/assets/` komen. |
| `blitzView.play('explosie', x, y, { size: 14 })` | Een effect afspelen om het te bekijken. |

---

## Testen

```
npm test                             # alle tests (~1,5 minuut)
npm test -- ijs                      # alleen tests met 'ijs' in de naam
npm run test:auth                    # alleen toegangspoort en aangemelde multiplayer
npm run test:gen                     # grote generatietest: elke map 100×, 4 groottes
npm run test:gen -- ardennen 10      # één map, 10 kaarten per geval
```

De testrunner (`tests/run.mjs`) start een eigen testserver met een vaste seed en een snelle
weerklok. Tests zonder server (puur `shared/`) lopen tegelijk in worker-threads. Elk
acceptatiecriterium uit §12 van de spec heeft tests (zie `tests/acceptance.mjs`).

### Na een wijziging aan de kaartmaker

Draai minstens `npm run test:gen -- "" 10` (alle maps, 10 seeds). De test "kaart-vingerafdruk"
(`tests/fingerprint.mjs`) bewaakt dat dezelfde seed dezelfde kaart geeft. Verander je de kaarten
bewust, werk dan de verwachting bij:

```
node tests/fingerprint.mjs --write
```

### Deployment-tests

Zie [docs/deployment.md](deployment.md#deployment-testen) voor de Azure- en containertests.

---

## Getallen en configuratie

**Alle getallen horen in `shared/config.js`**, niet als losse waarden in de code. Zie de uitleg
bovenaan elk blok. Getallen die bij één kaart horen (gevaar, schaars middel, meter, weer) staan in
het bestand van die kaart in `shared/maps/`.

---

## Een nieuwe map toevoegen

1. Maak een bestand in `shared/maps/`, bijv. `mijn-map.js`. Kopieer de structuur van een
   bestaande kaart.
2. Vul het terrein in procenten, de vaste kenmerken, het weer, het gevaar en de kleuren in. De
   velden staan uitgelegd bovenaan `shared/maps/index.js`.
3. Voeg de map toe aan de lijst in `shared/maps/index.js`.
4. Kies de stijl met `style` (`zomer`, `winter` of `woestijn`).
5. Geef het uiterlijk met kleuren (`classes`, `rocks`, `water`, `vegetation`, `tunnelColor`) en
   een `look`-blok. Zie [docs/uiterlijk.md](uiterlijk.md) voor alle `look`-velden.
6. Herstart de server en bekijk de map met `?zoom=2` en `?fps=1`.
7. Draai `npm run test:gen -- mijn-map 10` om de kaartmaker te controleren.

## Een nieuwe stijl toevoegen

Een stijl bepaalt de vormen (bomen, bases, tanks, grondtextuur) en de opmaak van het zijpaneel.

1. Maak een tekenmodule `public/styles/<naam>.js` met exports: `surface` (voor de grondshader),
   `drawTank`, `drawBase`, en eventueel getekende objecten als er geen atlas is. Zie de uitleg
   bovenaan `public/world-view.js`.
2. Maak een map `public/assets/<naam>/` met texturen en sprites (zie `public/assets/LEESMIJ.md`).
3. Maak een thema `public/styles/<naam>.css` (kleuren en randen van speelveld en zijpaneel, op
   `[data-style="<naam>"]`).
4. Voeg een `<link>` naar het thema toe in `public/index.html`.

## Tanksprites bijwerken

De tanksprites worden gemaakt uit de vellen in `input/tanks/`:

```
node tools/maak-tanks.mjs
```

Dit knipt romp, rupsstrook en `tank.json` (maten) uit de vellen en zet ze in
`public/assets/tanks/<naam>/`.

---

## Toegestane pakketten

Browser: `pixi.js` (8), `pixi-filters`, `simplex-noise`, `tone` (15, geluid). De server geeft ze
op `/vendor/` (vaste lijst in `server/server.js`) en `index.html` heeft een import map. `tone`
wordt als UMD-script geladen (niet via de import map). Geen andere frameworks of pakketten zonder
overleg.
