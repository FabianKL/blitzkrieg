# Blitzkrieg: spec map Berlijn 1945

Nov 22, 2026 · @Faab

## Doel en uitgangspunten

Bouw de map Berlijn (april 1945) als één vaste, handgemaakte kaart. Hij wordt niet per potje gegenereerd: elk potje heeft precies dezelfde indeling.

- **Vast kaartbestand.** Leg de map vast in een databestand naast de andere maps, bijvoorbeeld `maps/berlijn.json` of in `config.js`, in dezelfde structuur als de bestaande maps. De code leest het en bouwt de kaart op. Er is geen generator.
- **Vaste varianten.** Waar een sprite varianten heeft (`-01..03`), kies je die met een vaste seed (bijvoorbeeld `seed: 1945`). Zo ziet de map er elke keer hetzelfde uit en wordt hij toch niet eentonig.
- **Spelvorm.** Search and destroy, 1 tegen 1 of team tegen team. Sovjets (T-34) starten in het oosten, Duitsers (Panther) in het westen.
- **Kern van het spel.** Je vindt elkaar via de sporen die tanks achterlaten, met beperkt zicht. Er is geen infanterie en je gaat niet ondergronds.
- **Alles kan kapot, behalve de Flakturm en de spoordijk.**
- **Stijl.** Zomer (`zomer/`), met eigen Berlijnse sprites die beginnen met `berlijn-`. De map gebruikt geen sprites uit de gewone zomerset.
- **Grondmaat.** 32 px per cel, zoals in de stijlgids.

## Afmetingen en indeling

De kaart is **300 × 240 cellen** (9600 × 7680 px). Alle coördinaten hieronder zijn in cellen. (0, 0) is linksboven, x loopt naar rechts (oost) en y naar beneden (zuid). De indeling volgt de schematische plattegrond in het document "Map: Berlijn 1945".

| Zone | Gebied (cellen) | Grondtextuur | Inhoud |
| --- | --- | --- | --- |
| Buitengebied west | buiten de ring, x < 40 | `berlijn-bosgrond` | Bos aan de Havel (dennen), Duitse basis |
| Buitengebied oost | buiten de ring, x > 260 | `akker` | Open akkers, Sovjetbasis |
| Buitengebied noord en zuid | buiten de ring, overige randen | `akker` en `berlijn-gras` | Akkers en gras, een paar losse schuren |
| S-Bahn-ring | rechthoek, x 40–260 en y 25–215, met afgeronde hoeken | — | Spoordijk, 4 cellen dik |
| Binnenstad | binnen de ring | `berlijn-kasseien` | Huizenblokken en straten |
| Tiergarten | x 75–135, y 95–125 | `berlijn-gras` | Parkbomen, Oost-westas |
| Zitadelle | x 128–172, y 78–125 | `berlijn-kasseien` | Reichstag, Brandenburger Tor, regeringsgebouw. Alleen een naam voor het gebied: geen eigen sprite of regel |

De ring is een rechthoek rond de stad, met vier rechte zijden: x 40 tot 260 en y 25 tot 215. Elke zijde is de naadloze spoordijkstrook, horizontaal of verticaal. De vier hoeken zijn bochten met een straal van 15 cellen. Teken de strook daar in plakjes van 1 cel breed, elk plakje gedraaid naar de richting van de bocht op dat punt.

## Vaste elementen

Deze elementen staan altijd op dezelfde plek. Rechthoeken staan als x-van–tot en y-van–tot. Water en wegen zijn lijnen door de genoemde punten, met de genoemde breedte.

### Water

| Element | Punten (x, y) | Breedte | Opmerking |
| --- | --- | --- | --- |
| Spree | (0,70) (60,68) (110,66) (130,72) (142,72) (160,74) (186,80), dan gesplitst rond het Museumsinsel, daarna (210,88) (260,96) (300,100) | 6 | Water en oever tekent de code zelf |
| Spree, noordarm | (186,80) (196,78) (208,82) (210,88) | 4 | Langs de noordkant van het Museumsinsel |
| Spree, zuidarm | (186,80) (190,95) (204,96) (210,88) | 4 | Langs de zuidkant van het Museumsinsel |
| Landwehrkanal | (0,150) (60,150) (110,142) (140,140) (175,142) (205,130) (228,100) (232,92) | 4 | Mondt in het oosten uit in de Spree |

Water is onbegaanbaar. Waar de ring het water kruist, loopt het spoor over een spoorbrug (zie Bruggen).

### Bruggen

Alle bruggen zijn `berlijn` stadsbruggen (begin, midden, eind), haaks op het water.

| Brug | Over | Positie (x) |
| --- | --- | --- |
| Spreebrug west | Spree | 95 |
| Moltkebrücke | Spree, ten noorden van de Reichstag | 143 |
| Spreebrug oost | Spree, oostelijk van het Museumsinsel | 214 |
| Spreebrug buitenwijk | Spree | 245 |
| Kanaalbrug west | Landwehrkanal | 95 |
| Kanaalbrug Potsdamer Platz | Landwehrkanal | 136 |
| Kanaalbrug oost | Landwehrkanal | 190 |

**Spoorbruggen.** Waar de ring het water kruist, ligt een spoorbrug: `spoorbrug-begin`, een of meer keer `-midden` en `-eind`, 4 cellen breed, net als de spoordijk. Spoorbruggen liggen alleen horizontaal of verticaal; door de rechthoekige ring zijn ze alle drie verticaal.

| Spoorbrug | Over | Positie (x, y) | Richting |
| --- | --- | --- | --- |
| West, Spree | Spree | (40, 69) | verticaal |
| West, kanaal | Landwehrkanal | (40, 150) | verticaal |
| Oost, Spree | Spree | (260, 96) | verticaal |

De brug is zo lang dat hij aan beide kanten minstens 3 cellen op de oever ligt.

### Wegen

| Weg | Ligging | Breedte | Grond |
| --- | --- | --- | --- |
| Oost-westas | y 106–110, van x 42 tot de Brandenburger Tor (x 140) | 4, met in het midden 1 cel middenberm | `berlijn-asfalt`, middenberm `berlijn-gras` |
| Unter den Linden | y 106–110, van x 144 tot x 188 | 4, met middenberm | idem |
| Straten in de binnenstad | tussen de huizenblokken, zie Binnenstad | 3 | `berlijn-kasseien` |

### Gebouwen en pleinen

| Element | Sprite | Positie (cellen) | Grondvlak | Opmerking |
| --- | --- | --- | --- | --- |
| Reichstag | `reichstag` | x 136–150, y 80–90 | 14 × 10 | Normaal obstakel, geen speciale rol |
| Brandenburger Tor | `brandenburger-tor` | x 140–143, y 103–113 | 10 × 3, 90° gedraaid | Dwars over de as; de as loopt er links en rechts tegenaan |
| Regeringsgebouw | `regering` | x 150–166, y 114–120 | 16 × 6 |  |
| Potsdamer Platz | geen gebouw | x 130–142, y 126–136 | — | Open plein van kasseien, knooppunt naar het zuiden |
| Flakturm | `flakturm` | x 66–74, y 120–128 | 8 × 8 | Onverwoestbaar, zuidwesthoek van de Tiergarten |
| Museumsinsel | `museumsinsel` | x 192–204, y 82–92 | 12 × 10 | Tussen de twee Spree-armen |
| Alexanderplatz | geen gebouw | x 218–232, y 60–74 | — | Open plein van kasseien |
| Kantoorblok noord | `kantoorblok` | x 218–230, y 53–58 | 12 × 5 | Noordkant van het Alexanderplatz |
| Kantoorblok oost | `kantoorblok` | x 234–239, y 60–72 | 12 × 5, 90° gedraaid | Oostkant van het Alexanderplatz |

### Ring en spoorlijnen

**Spoorlijnen naar de rand.** Vanaf de ring lopen twee rechte spoorlijnen naar de rand van de kaart: één naar het noorden en één naar het zuiden. Ze gebruiken dezelfde spoordijkstrook, zijn 4 cellen dik, onverwoestbaar en berijdbaar, net als de ring.

| Lijn | Van | Naar |
| --- | --- | --- |
| Noord | de ring bij (150, 25) | de kaartrand bij (150, 0) |
| Zuid | de ring bij (150, 215) | de kaartrand bij (150, 240) |

Waar een lijn de ring raakt, sluit hij haaks aan als een T-splitsing: de strook van de lijn ligt over de strook van de ring heen.

### Bases

| Element | Positie (midden, cellen) | Opmerking |
| --- | --- | --- |
| Duitse basis | (20, 120) | Gebouwd uit de `berlijn-`basisdelen, zoals de bestaande bases |
| Sovjetbasis | (280, 120) | Idem; de ploegkleur komt uit de code |

### Schuren

Er komen maar vier losse schuren in het buitengebied, geen dorpen. Sprite `berlijn-schuur`, grondvlak 7 × 9.

| Schuur | Positie (midden, cellen) | Draaiing |
| --- | --- | --- |
| Noord | (110, 12) | 0° |
| Zuid | (190, 228) | 90° |
| Noordoost | (285, 55) | 0° |
| Zuidoost | (285, 185) | 90° |

## Binnenstad

De binnenstad bestaat uit huizenblokken in een raster, met straten van kasseien ertussen. Blokken staan nooit direct tegen elkaar: tussen twee blokken ligt altijd een straat.

**Eenmalig uitrekenen, daarna vast.** Schrijf een los script (bijvoorbeeld `tools/build-berlijn.js`) dat de blokken één keer plaatst volgens de regels hieronder, met de vaste seed. Het script schrijft het resultaat naar het kaartbestand. Dat bestand gaat mee in de repo en het spel laadt alleen dat bestand. Draai het script alleen opnieuw als deze spec verandert.

### Raster

- Rastermaat 15 cellen: een huizenblok van 12 × 12 plus een straat van 3 cellen.
- Het raster begint bij (40, 25), de linkerbovenhoek van de ring.
- Een blok komt alleen op een rasterplek als het hele blok van 12 × 12 vrij is.

### Vrij te houden ruimte

Geen huizenblok of rij op of binnen deze afstand van:

| Wat | Afstand (cellen) |
| --- | --- |
| Water (Spree, armen, Landwehrkanal) | 2, als kade van kasseien |
| Spoordijk (binnenkant van de ring) | 3, als straat langs de dijk |
| Oost-westas en Unter den Linden | 3 aan elke kant |
| Tiergarten, Potsdamer Platz, Alexanderplatz | 0, maar niet erin |
| Vaste gebouwen (Reichstag, Tor, regering, Museumsinsel, kantoorblokken) | 3 |
| Brughoofden | 4 aan beide kanten van een brug, zodat de weg naar de brug vrij is |

### Varianten

- Kies per blok een van `berlijn-huizenblok-01..03` met de vaste seed.
- Draai elk blok willekeurig 0°, 90°, 180° of 270°. Het blok heeft aan alle kanten een straatkant, dus elke draaiing klopt.

### Huizenrijen

Waar een volledig blok van 12 × 12 niet past, maar wel een strook langs een straat, komt een huizenrij uit losse delen: `berlijn-rij-<versie>-begin`, een of meer keer `-midden` en `-eind`.

- De straatkant van een rij wijst altijd naar de straat; de binnenplaatskant naar achteren.
- Liggen twee rijen rug aan rug (de ene 180° gedraaid), dan vormen ze samen één gesloten blok. Gebruik dat voor lange blokken langs Unter den Linden en langs de kades.
- De lengte van een rij is vrij: het middenstuk wordt zo vaak herhaald als nodig. Elk deel is 6 × 6 cellen; twee rijen rug aan rug zijn samen 12 cellen diep, net als een huizenblok. Kies per deel een van de drie versies (berlijn-rij-01..03) met de vaste seed. De maten per deel staan in `manifest.json`.

## Vernietiging

Alles op de map kan kapot, behalve de Flakturm, de spoordijk en het water.

| Wat | Treffers | Stadia | Na vernietiging |
| --- | --- | --- | --- |
| Gebouwen (huizenblok, vaste gebouwen, schuur) | 4 | 4–3 `heel`, 2–1 `half`, 0 `puin` | Puin is berijdbaar, maar langzaam |
| Deel van een huizenrij | 4 per deel | als gebouwen | Puin, met breukranden naar staande buren (hieronder) |
| Flakturm | — | één stadium | Onverwoestbaar; houdt kogels en zicht tegen |
| Brug | 4 | heel, wrak | Wrak is onbegaanbaar: de route over die brug is dicht |
| Spoordijk | — | één stadium | Onverwoestbaar, maar overal berijdbaar |
| Bomen | 1 | heel, kapot | Het kapotte stuk (stronk) is berijdbaar en houdt geen zicht meer tegen |
| Bases | zoals de bestaande bases |  |  |
| Spoorbrug | 4 | heel, wrak | Wrak is onbegaanbaar: daar kun je niet meer over het water |

### Breukranden tussen delen van een huizenrij

De code bekijkt elke naad tussen twee buurdelen apart:

| Links van de naad | Rechts van de naad | Wat er komt |
| --- | --- | --- |
| staat (heel of half) | staat | niets |
| puin | puin | niets |
| staat | puin | `berlijn-rij-<versie>-breukrand-rechts` (dak links, puin rechts) |
| puin | staat | `berlijn-rij-<versie>-breukrand-links` (puin links, dak rechts) |

- De breukrand ligt op het ingestorte deel, met zijn rechte kant precies tegen de naad. Het restje dak sluit aan op het dak van de staande buur; onder de rest van de rand ligt het gewone puin van het deel. Een breukrand is 3 × 6 cellen, half zo breed als een deel.
- Neem de breukranden van dezelfde rijversie (01, 02 of 03) als het staande buurdeel, zodat de kleuren aansluiten. Kies daarbinnen per naad een van de drie randen met de vaste seed plus de positie van de naad. Zo krijgt dezelfde naad altijd dezelfde rand.
- Niet spiegelen: gebruik de aparte linker- en rechterversie, zodat het licht van linksboven blijft komen.
- Verander de stand van een buurdeel, dan berekent de code de randen aan beide kanten van dat deel opnieuw.
- Botsing: het restje dak van de rand telt als obstakel, het puin van de rand als puin.

## Rijden, sporen, zicht en spawns

De getallen hieronder zijn startwaarden. Stem ze af na het testen.

| Ondergrond | Snelheid | Sporen zichtbaar |
| --- | --- | --- |
| `berlijn-kasseien`, `berlijn-asfalt` | 100% | kort (10 s), vervagen snel |
| `berlijn-gras`, `akker`, `berlijn-bosgrond` | 85% | lang (60 s) |
| Puin (gebouw, rij) | 50% | lang (60 s) |
| Water, staande gebouwen, bomen, Flakturm | onbegaanbaar | — |
| Spoordijk (ring en spoorlijnen) | 70% | middel (30 s), in het grind |

Zo kan een speler die onopgemerkt wil blijven door de straten rijden, terwijl een jager zoekt in het park, de akkers en het puin.

**Zicht.** Staande gebouwen, bomen en de Flakturm houden zicht tegen. De spoordijk niet. Puin, kapotte bomen, water, pleinen en wegen niet. Verder geldt het beperkte zicht zoals op de andere maps.

**Spawns.**

| Spelvorm | Duitsers (Panther) | Sovjets (T-34) |
| --- | --- | --- |
| 1 tegen 1 | (20, 120) | (280, 120) |
| Team tegen team | (20, 110) en (20, 130) | (280, 110) en (280, 130) |

Tanks starten met de neus naar het midden van de kaart. Search and destroy werkt zoals op de andere maps.

**Kleurfilter.** Een licht grauw-stoffig filter (rook en puinstof boven de stad), via de bestaande filter per map. De sprites zelf zijn in gewone zomerkleuren.

## Assets

**Bron.** Alle bronplaatjes uit ChatGPT staan in `C:\code\blitzkrieg\input\berlijn\`. Een plaatje bevat vaak meerdere delen (drie stadia, een raster van varianten of begin-midden-eind). De bestandsnamen in de inputmap liggen niet vast. Bepaal per plaatje wat erop staat door ernaar te kijken, en vraag het na als het niet duidelijk is.

**Verwerken.** Volg de werkwijze uit de stijlgids: uitsnijden langs de lege ruimte, op eindmaat zetten (32 px per cel), grondtexturen en stroken naadloos maken, kleine objecten in de atlas zetten, en `manifest.json` en `LEESMIJ.md` bijwerken. Sprites worden PNG, grondtexturen JPG.

**Doel.** Alles komt in `public/assets/`:

| Soort | Uitvoerbestanden | Doelmap |
| --- | --- | --- |
| Huizenblok | `berlijn-huizenblok-01..03` met `-heel`, `-half`, `-puin` | `public/assets/zomer/buildings/` |
| Huizenrij | `berlijn-rij-01..03-begin`, `-midden`, `-eind`, elk met `-heel`, `-half`, `-puin` | `public/assets/zomer/buildings/` |
| Breukranden | `berlijn-rij-01..03-breukrand-links-01..03`, `berlijn-rij-01..03-breukrand-rechts-01..03` | `public/assets/zomer/buildings/` |
| Vaste gebouwen | `reichstag`, `brandenburger-tor`, `regering`, `museumsinsel`, `kantoorblok`, elk met `-heel`, `-half`, `-puin` | `public/assets/zomer/buildings/` |
| Flakturm | `flakturm` (één stadium) | `public/assets/zomer/buildings/` |
| Bomen | `berlijn-loof-01..09`, `berlijn-loof-kapot-01..03`, `berlijn-den-01..09`, `berlijn-den-kapot-01..03` | `public/assets/zomer/objects/` |
| Spoordijk | `spoordijk` | `public/assets/zomer/spoor/` (nieuwe map) |
| Stadsbrug | `stad-begin`, `stad-midden`, `stad-eind`, `stad-wrak` | `public/assets/zomer/bridges/` |
| Basis | `berlijn-muur`, `berlijn-hoek`, `berlijn-deurpost`, `berlijn-spul-01..06` | `public/assets/zomer/bases/` |
| Grond | `berlijn-kasseien`, `berlijn-asfalt`, `berlijn-gras`, `berlijn-bosgrond`, `akker`, `puin-stad` | `public/assets/zomer/terrain/` |
| Schuur | berlijn-schuur met -heel, -half, -puin | public/assets/zomer/buildings/ |
| Spoorbrug | spoorbrug-begin, spoorbrug-midden, spoorbrug-eind, spoorbrug-wrak | public/assets/zomer/spoor/ |

**Tanks.** Gebruik de bestaande sprites van de T-34 en de Panther. Die staan al in `public/assets/tanks/t34/` en `public/assets/tanks/panther/`; voor deze map komt daar niets bij.

`puin-stad` komt als grond op het Potsdamer Platz en het Alexanderplatz, gemengd met kasseien.

**Overschrijf niets.** Bestaande bestanden van andere maps blijven ongewijzigd. Bestaat een doelnaam al, stop dan en meld het.

**Nieuw voor de code.** Voeg deze dingen toe aan de code, met verwijzing naar `manifest.json` en de stijlgids:

- De nieuwe gebouwen met hun grondvlak.
- De spoordijk als nieuw soort strook, met de hoeken in plakjes getekend, en de spoorbrug.
- De huizenrij uit losse delen, met breukranden.
- Een gebouw met maar één stadium (de Flakturm).
- Voor deze map de `berlijn-` grond, bomen en bases in plaats van de gewone zomerset.

## Acceptatiecriteria

De map is klaar als alles hieronder klopt. Test in het spel met `?zoom=3` en op de map Berlijn zelf, met het kleurfilter aan.

- [ ] Twee keer starten geeft precies dezelfde kaart: dezelfde blokken, varianten, draaiingen en randen.
- [ ] Het spel leest de kaart uit het vaste kaartbestand; er draait geen generator bij het starten.
- [ ] Alle vaste elementen staan op de posities en in de maten uit deze spec.
- [ ] Tussen twee huizenblokken ligt altijd een straat; geen voorgevels tegen elkaar.
- [ ] Tanks rijden overal over de spoordijk de binnenstad in, en bereiken de Zitadelle via de bruggen.
- [ ] Elk gebouw gaat in 4 treffers van heel via half naar puin, en puin is berijdbaar met 50% snelheid.
- [ ] Een ingestort deel van een huizenrij toont aan elke staande buurkant een breukrand, links of rechts, en geen rechte lijn. Stort de buur ook in, dan verdwijnt de rand.
- [ ] De Flakturm raakt niet beschadigd en houdt kogels en zicht tegen.
- [ ] Een opgeblazen brug is onbegaanbaar; de spoordijk raakt niet beschadigd en is overal berijdbaar; een opgeblazen spoorbrug is onbegaanbaar.
- [ ] Sporen op kasseien en asfalt vervagen duidelijk sneller dan op gras, akker, bosgrond en puin.
- [ ] De map gebruikt alleen `berlijn-` sprites en de nieuwe Berlijnse sprites, en geen enkel bestand uit de gewone zomerset. De tanks zijn de uitzondering: die gebruiken de bestaande T-34 en Panther.
- [ ] Geen bestaand bestand van een andere map is overschreven, en `manifest.json` en `LEESMIJ.md` zijn bijgewerkt.
- [ ] Panther (west) en T-34 (oost) starten op hun spawns, met de neus naar het midden.

**Open punt.** Blijken de maten van de gebouwen of de positie van een element in het spel niet goed uit te komen, pas dan eerst deze spec aan en draai daarna het script opnieuw.
