# Uiterlijk per map (`look`)

Alle maps gebruiken dezelfde weergave (PixiJS); alleen de instellingen verschillen. Die staan in
`shared/config.js` (`LOOK`, de standaard) en in het bestand van de kaart in `shared/maps/`, dat
met `look: { ... }` velden kan overschrijven. De spelregels kijken er niet naar.

---

## Velden

| Veld | Wat |
|---|---|
| `grade` | Kleurfilter over de wereld: `saturation` (-1 grijs .. 1 feller), `brightness`, `contrast` (1 = gelijk), `tint` (`#rrggbb`) met `tintStrength` (0..1). |
| `noise` | Grondtextuur met simplex-ruis: `scale` (cellen per vlek), `strength`, `octaves`. Werkt vooral op donkere grond. |
| `blend` | Breedte van de zachte overgang tussen terreinklassen, in cellen. |
| `ground` | Grondtexturen: `cells` (zoveel cellen beslaat één textuur van 512 px), `tint` (0 = eigen kleur van de textuur, 1 = klassekleur van de kaart), `contrast` (0 = effen, 1 = zoals getekend), `textures` (`{ klasse: naam }`: een andere textuur dan het manifest zegt). |
| `light` | Eén lichtbron voor alle schaduwen: verschuiving `dx`, `dy` (cellen), `alpha`, `blur` (zachte rand). |
| `weather`, `amount` | Deeltjes in beeld: `'snow'` (ronde vlokken, `SNOW_FX`), `'sand'` (stuifzand en zandwolken, `SAND_FX`), `'dust'` (stofjes) of `null`, en hoeveel per 100×100 cellen. Sneeuw en zand volgen de sterkte van de verstuiving; regen komt uit de weerregel `rain` (`RAIN_FX`). Getekend in `public/view/weather-view.js`. |
| `vignette`, `fogSoft` | Donkere hoeken; hoe zacht de rand van je zichtveld inloopt. |
| `water` | Water in de grondshader: `deep` (donkerte in het diepe), `depthCells` (zo ver van de kant is het diep), `shore` (lichter aan de kant), `shine` (glinstering), golven met `waveCells` (maat), `waveSpeed` en `waves` (sterkte). Ook de glans op moeras en doorwaadbare plekken. Grillige waterlijn (ook ijs, alleen weergave): `edgeNoise` (zoveel cellen schuift de lijn hoogstens), `edgeScale` (maat van de inhammen), `edgeFine` (aandeel rafelige ruis). |
| `ice` | IJs: `depthCells` en `deep` (donker, diep ijs naar het midden), `frost` (witte ijzel), `sheen` (glans), `stress` (donkerder, nat ijs in een vak dat bijna breekt), `crackWidth` en `crackGrow` (barsten dikker per stadium). Met een ijstextuur in het manifest (`ice` per stijl of kaart): `texScale` (maat t.o.v. de grondtextuur) en `texDeep` (donkerder naar het midden). |
| `road` | Wegen (de middellijnen uit de kaartmaker): `verge`, `vergeColor` (`null` = modder in de tunnelkleur), `vergeAmount` en `vergeInside` (berm; hij begint al op de rijbaan, zodat er geen lijn langs de weg komt), `edgeNoise` (rafelige rand), rijsporen met `ruts`, `rutOffset` en `rutWidth`, `smooth` (afronding van binnenhoeken), `junction` (zo ver van een kruising krijgt de weg weer een richting), `curb` en `curbColor` (stoeprand, ook langs het stadsrooster), `line` (middenstreep). De textuur van de klasse van de weg loopt mee met de bocht. |
| `objects` | Bomen en rotsen als sprites: `rocks` (op zo'n deel van de rots staat een rotsblok), `rockGround` (de rotsblokken liggen op de gewone grond, zonder grijze rotsplaat; standaard aan, Berlijn uit voor de betonnen bunkers) en `rockShade` (zoveel donkerder is de grond midden in een rotsveld). Welke soorten een kaart heeft staat bij `vegetation` in het kaartbestand: `sprites` (`{ struik: 0.65, cactus: 0.35 }`, anders de soort bij `type`) en `palmCoast` (tot zo ver van zee wordt begroeiing een palm). Maten en schaduw in `OBJECTS` (config.js): een boomkruin is 7–10 cellen, groter dan een tank; aan de rand van een bos of rotsveld worden ze kleiner, zodat een kruin hoogstens `overhang` cel over open grond hangt (hij staat boven de tanks). |
| `waterPlants` | Waterplanten: `density` (kans per roosterpunt, 0 = uit), `width` (zo ver van de waterlijn een waterlelie of ijsblad), `reach`, `offset` en `clump` (oeverplanten staan in groepjes tegen de getekende waterlijn). |
| `grain` | Korrel over het beeld (0..1); samen met `grade` en `vignette` in één nabewerkingsfilter. |
| `bridge` | Bruggen als sprite: `kind` (`hout` of `staal`: welke tekening uit `public/assets/<stijl>/bridges/`, anders getekend), `land` (zo'n deel van het landhoofd ligt op de oever), `height` (lengte van de schaduw). |
| `iceShine`, `haze`, `shakeOnHit` | Glinstering op ijs, hittewaas (als het weer `heatHaze` heeft), schudden als je geraakt wordt. |

---

## Tanks

Niet in `look`, maar bij `tanks` in het kaartbestand: welke tank elke ploeg rijdt, bijv.
`{ A: 'comet', B: 'panther' }`. De vijf tanks (Landsverk, T-34, Panther, Sherman, Comet) met
naam, land en minikaartkleur staan in `TANKS` in config.js, op elke map met hetzelfde uiterlijk.

Tekening: `public/assets/tanks/<naam>/` (romp, rupsstrook, `tank.json`; zie spec §4); de rupsen
schuiven mee met het rijden. Hoe donker ploeg C/D is: `TANK_ART`. Zonder bestand tekent de stijl
de tank.

---

## Een map een eigen uiterlijk geven

1. Kies in het bestand van de kaart de weergave met `style` (`zomer`, `winter` of `woestijn`). Die
   bepaalt de vormen (bomen, bases, tanks, de textuur over de kaartkleuren) en de opmaak van het
   zijpaneel.
2. Geef de kleuren van het terrein in `classes`, `rocks`, `water`, `vegetation` en `tunnelColor`.
3. Voeg een `look`-blok toe, bijvoorbeeld koud en besneeuwd:
   ```js
   look: { grade: { saturation: -0.15, tint: '#d2e2ff', tintStrength: 0.18 }, weather: 'snow', amount: 30 }
   ```
4. Herstart de server en bekijk de map met `?zoom=2` en `?fps=1`.

---

## Een nieuwe stijl

Een heel ander soort vormen (bijvoorbeeld een stad in de sneeuw) betekent een nieuwe stijl in
`public/styles/`: een tekenmodule `<naam>.js` (`surface` voor de grondshader, `drawTank`,
`drawBase`, getekende objecten als er geen atlas is; zie de uitleg bovenaan
`public/world-view.js`), een map `public/assets/<naam>/` met texturen en sprites (zie
`public/assets/LEESMIJ.md`) en een thema `<naam>.css` (kleuren en randen van het speelveld en het
zijpaneel, op `[data-style="<naam>"]`), plus een `<link>` naar dat thema in `index.html`.
