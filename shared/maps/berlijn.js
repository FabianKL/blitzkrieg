// 1945 · Val van Berlijn — Berlijn. Velden: zie maps/index.js.

export default { // §10.10
  name: 'Berlijn 1945', style: 'zomer', hidden: true, header: 'VAL VAN BERLIJN — BERLIJN · APRIL 1945', tracksOnly: true,
  tanks: { A: 't34', B: 'panther' },
  desc: {
    setting: 'April 1945. De val van Berlijn: het Rode Leger vecht zich straat voor straat door de brandende hoofdstad van het Derde Rijk.',
    terrain: 'Verwoeste straten en pleinen, de Spree en het Landwehrkanaal, puinhopen, betonnen bunkers en de Tiergarten als groene oase.',
    weather: 'Dichte rook hangt boven de stad en wordt elke ronde dikker, tot het zicht bijna verdwijnt. In ronde 3 regent het, met onweersbuien.',
    special: 'Instortende gevels: gebouwen storten in na herhaalde treffers en begraven alles eronder. Pantser wordt niet hersteld tijdens een ronde.',
  },
  // Vaste kaart: gebouwd door tools/build-berlijn.mjs, data in berlijn-data.json
  fixedMap: true,
  fixedSize: { w: 300, h: 240 },
  maxPlayers: 4, // altijd 2 bases: 1v1 of teams
  classes: {
    paved: { label: 'Straten en pleinen', color: '#7a7670' },
    soft: { label: 'Puin', color: '#9a8f80', later: true },
    normal: { label: 'Parken', color: '#4a5a3a' },
    hard: { label: 'Spoordijk en bosgrond', color: '#5a4a3a' },
  },
  buildings: { color: '#8c8a86' },
  water: { label: 'Spree en Landwehrkanaal', color: '#2a3a44' },
  vegetation: { type: 'tree', label: 'Parkbomen', color: '#3a4a2a', groundAfter: 'normal' },
  hazard: { type: 'facades', chancePerSecond: 0.05, armorLoss: 10, rammingLoss: 25, collapseAfterHits: 3, collapseSeconds: 3, collapseLoss: 25, dustSeconds: 10 },
  refill: { armor: false },
  look: { grade: { saturation: -0.3, contrast: 1.05, tint: '#e8e0d8', tintStrength: 0.1 }, weather: 'dust', amount: 5, vignette: 0.32, road: { curb: 0.22 }, bridge: { kind: 'stad' }, objects: { rocks: 0.35, rockGround: false } },
  tunnelColor: '#2a2420',
  weather: [
    { label: 'Rook boven de stad', untilRound: 1, effect: { visibility: 12 } },
    { label: 'Dichtere rook', from: { round: 2 }, untilRound: 2, effect: { visibility: 8 } },
    { label: 'Dikke rook en regen', from: { round: 3 }, effect: { visibility: 6, rain: { min: 0.3, max: 0.7, period: 20 } } },
    { label: 'Onweer', from: { round: 3 }, randomEvery: { min: 30, max: 90 }, duration: 20, effect: { rain: { min: 1, max: 1 }, lightning: { every: 7 } } }, // geen metro (op verzoek)
  ],
};
