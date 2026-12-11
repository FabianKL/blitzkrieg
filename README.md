# BLITZKRIEG – Tunneler in de Tweede Wereldoorlog

Multiplayertankspel voor 2–4 spelers in het lokale netwerk of via internet. Gebaseerd op het
klassieke [Tunneler](https://en.wikipedia.org/wiki/Tunneler_(video_game)): je graaft je met een
tank door de grond en zoekt je tegenstander. Tien maps uit de Tweede Wereldoorlog, elk met eigen
terrein, gevaar, schaars middel en weer.

**Geen build-stap** — ES-modules, Node.js en PixiJS. Start de server en open de browser.

## Snel starten

```
npm install
npm start
```

Open `http://localhost:3000`. Andere laptops in hetzelfde netwerk openen het adres dat de server
toont (bijv. `http://192.168.1.82:3000`). Sta Node.js toe in de Windows-firewall als daarom
gevraagd wordt. Is poort 3000 bezet: `PORT=3001 npm start` (PowerShell: `$env:PORT=3001;
npm start`).

Via internet met vrienden? Zie [docs/deployment.md](docs/deployment.md) (Azure Container Apps).

## Besturing

Pijltjes of WASD = rijden, spatie = schieten, K = zelfvernietiging, 9/0 = in-/uitzoomen.
Terug in je eigen basis: tank repareren en herladen.

Op een tablet of telefoon speel je liggend met je duimen: zwevende joystick links, vuren rechts.

**Host-commando's:** O = geforceerde storm, N = dag/nacht, [ ] = zon/maan roteren,
M = mist aan/uit, B = extra bombardement (Ardennen, Oder-front). Backspace toont de toetsen.
, en . = tanksnelheid omlaag/omhoog (50–200%).

## Een spel

- Wie als eerste binnenkomt is de **host**. De host kiest in de wachtkamer de **map**, de
  **kaartgrootte** (klein = 2 spelers, middel, groot, extra groot) en drukt op **START**.
- **STOP** (naast volledig scherm): de host stuurt iedereen terug naar de wachtkamer;
  een gast verlaat het spel (de rest speelt door).
- Een **ronde** eindigt zodra er een tank dood is. Bij 2 spelers en teams: wie eerst 3 rondes
  wint. Bij meer spelers: wie eerst 3 kills heeft.
- De kaart blijft het hele spel dezelfde; tunnels en sporen blijven tussen rondes liggen.

## Wat er in het spel zit

- **Terrein**: verhard, hard, normaal, zacht, moeras, doorwaadbaar, ijs. Hoe zachter, hoe trager
  en hoe duidelijker je tunnel. Rots en water zijn onbegaanbaar.
- **Begroeiing en gebouwen** zijn weg te schieten. Een omvallende plant ruimt alles binnen 4
  cellen op.
- **Zicht**: binnen je zichtcirkel zie je rondom. In je kijkboog (130°) kijk je langs randen van
  obstakels. Waar je niets ziet: donkerder beeld, geen tunnels of sporen.
- **Richtingshints**: een gloed aan de rand bij geluiden van een tegenstander binnen 20 T.
- **Weer** per map: stormen, mist, regen, nacht, verstuiving, terreinverandering.
- **Gevaren en schaarse middelen** per map: zie de tabel hieronder.

## De 10 maps

| Map | Gevaar | Schaars middel | Weer |
|---|---|---|---|
| 1940 Grebbeberg | – | munitie alleen bij het depot | inundatie, regen, rook |
| 1941 Russische vlakte | – | dubbel brandstof in de modder | zomer → modder |
| 1942 El Alamein | zandmeter, mijnen | – | hitte, luchtspiegelingen, zandstorm |
| 1942 Leningrad | breekbaar ijs | motorwarmte | sneeuwval, broos ijs, dooi |
| 1943 Koersk | – | motortemperatuur | zomer, rook, onweer |
| 1944 Carentan | – | – | ochtendmist, regenbuien met onweer |
| 1944 Arnhem | brug kan ontploffen | brandstof/munitie via droppings | helder → mist en regen |
| 1944 Ardennen | bombardement | brandstof alleen bij depots | mist, sneeuwval, sneeuwstorm |
| 1945 Oder-front | gericht salvo + barrage | – | nacht met zoeklichten, dageraad |
| 1945 Berlijn | instortende gevels | pantser wordt niet hersteld | rook, regen, onweer |

## Testen

```
npm test                             # alle tests (~1,5 minuut)
npm test -- ijs                      # alleen tests met 'ijs' in de naam
npm run test:gen -- ardennen 10      # generatietest: één map, 10 seeds
```

Zie [docs/ontwikkelen.md](docs/ontwikkelen.md) voor debug-parameters, console-commando's en meer.

## Afwijkingen van de spec (bewust)

De spelspecificatie staat in [docs/SPEC-blitzkrieg.md](docs/SPEC-blitzkrieg.md). De belangrijkste
afwijkingen:

- **Zicht** (§9): de zichtcirkel is de halve hoogte van het beeld in plaats van een vaste straal
  van 12 T. Buiten de cirkel zie je in de kijkboog de tank zelf (geen vage contour). Tunnels en
  sporen zie je alleen waar je zicht hebt.
- **Brug bij Arnhem**: 10% kans per oversteek (+5% per eerdere), in plaats van altijd na de eerste.
- **Krappe kaarten**: regels worden stap voor stap versoepeld (vensterregel → rivierafstand →
  uitrijstrook).
- **Maten van gebouwen**: vaste grondvlakken (~1,7× de tekening), groter dan een tank.
- **Rand van de kaart**: onbegaanbare strook van 2 tankbreedtes met doorlopend terrein
  (Tunneler-kaarten: rots).

Volledige lijst: [docs/SPEC-blitzkrieg.md](docs/SPEC-blitzkrieg.md) en de sectie "Afwijkingen"
verderop in dit bestand zijn verplaatst — de code is leidend.

## Documentatie

| Document | Wat |
|---|---|
| [docs/ARCHITECTUUR.md](docs/ARCHITECTUUR.md) | Technische architectuur, bestandsoverzicht, dataflow |
| [docs/ontwikkelen.md](docs/ontwikkelen.md) | Lokaal draaien, debuggen, testen, map/stijl toevoegen |
| [docs/deployment.md](docs/deployment.md) | Azure Container Apps: bouwen, deployen, kosten |
| [docs/uiterlijk.md](docs/uiterlijk.md) | Het look-systeem: alle velden voor het uiterlijk per map |
| [docs/SPEC-blitzkrieg.md](docs/SPEC-blitzkrieg.md) | De spelspecificatie (§1–§13) |
| [docs/open-punten.md](docs/open-punten.md) | Openstaande beslissingen en bugs |
| [docs/sounds.md](docs/sounds.md) | Geluidsontwerp (Tone.js) |
| [CLAUDE.md](CLAUDE.md) | Werkafspraken voor Claude (AI-assistent) |

## Configuratie

**Alle getallen staan in `shared/config.js`**: terreinklassen, maten (T = 5 cellen), zicht, tank,
kogels, mijnen, gebouwen, rondes, hints, netwerk, rook en kaartgroottes. Elke kaart staat in een
eigen bestand in `shared/maps/`; de velden staan uitgelegd bovenaan `shared/maps/index.js`.

Interne namen die zijn blijven staan: de map-id's, de omgevingsvariabelen `TUNNELER_*` en de
potnaam van retro.
