import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../model.js';
const nu = Date.UTC(2026, 11, 23, 10) / 1000; // 11:00 in Amsterdam
const maak = (f = () => ({}), vooruit = 190) => Array.from({ length: 96 + vooruit }, (_, i) => {
  const t = nu + (i - 95) * 3600, h = (t - nu) / 3600, z = M.zonshoogte(t);
  return { t, T: 7.1, rv: 90, dauw: 5.5, regen: 0, wind: 18, direct: 0, diffuus: z > 0 ? z * 4 : 0, wolk: 100, ...f(h) };
});
test('zonshoogte klopt voor Amsterdam', () => {
  assert.ok(Math.abs(M.zonshoogte(Date.UTC(2026, 11, 21, 11, 40) / 1000) - 14.2) < 0.5);
  assert.ok(Math.abs(M.zonshoogte(Date.UTC(2026, 5, 21, 11, 42) / 1000) - 61.1) < 0.5);
});
test('23 december 11:00 is nat of op de grens, zoals gemeten', () => {
  for (const van of [-14, -18, -22]) {
    const w = M.waterOp(maak(h => ({ regen: h > van - 4 && h <= van ? 0.15 : 0 })), nu, M.START);
    console.log('  regen', -van, 'uur geleden ->', w.toFixed(3), M.standVan(w)); assert.ok(van < -20 ? w > 0.1 : M.standVan(w) === 'nat');
  }
});
test('zomerbui droogt snel, winterbui niet', () => {
  const zomer = maak(h => ({ T: 22, rv: 50, dauw: 11, direct: 400, diffuus: 150, wolk: 20, regen: h === -1 ? 2 : 0 }));
  assert.equal(M.standVan(M.waterOp(zomer, nu + 2 * 3600, M.START)), 'droog');
  assert.equal(M.standVan(M.waterOp(maak(h => ({ regen: h === -1 ? 2 : 0 })), nu + 2 * 3600, M.START)), 'nat');
});
const droogWeer = maak(() => ({ rv: 60, dauw: 0 })), natWeer = maak(h => ({ regen: h >= -5 && h <= -3 ? 0.5 : 0 }));
test('één melding past de stand aan, en het verdere verloop', () => {
  assert.equal(M.voorspel({ uren: droogWeer, nu }).stand, 'droog'); assert.equal(M.voorspel({ uren: natWeer, nu }).stand, 'nat');
  const a = M.voorspel({ uren: droogWeer, nu, meldingen: [{ t: nu - 60, stand: 'nat', wie: 'a' }] });
  assert.equal(a.stand, 'nat'); assert.ok(a.gemeld); assert.ok(a.verloop[0].w > 0.2);
  assert.equal(M.voorspel({ uren: natWeer, nu, meldingen: [{ t: nu - 60, stand: 'droog', wie: 'a' }] }).stand, 'droog');
});
test('regent het, dan zijn er twee mensen nodig voor droog', () => {
  const uren = maak(h => ({ regen: h >= -2 && h <= 2 ? 0.8 : 0 })), m = [{ t: nu - 60, stand: 'droog', wie: 'a' }];
  const v = x => M.voorspel({ uren, nu, regentNu: true, meldingen: x }).stand;
  assert.equal(v(m), 'nat'); assert.equal(v([...m, { ...m[0], t: nu - 30 }]), 'nat'); assert.equal(v([...m, { ...m[0], wie: 'b' }]), 'droog');
});
test('meerderheid wint bij tegenspraak', () => {
  const m = (wie, stand, s) => ({ wie, stand, t: nu - s });
  assert.equal(M.voorspel({ uren: natWeer, nu, meldingen: [m('a', 'droog', 300), m('b', 'nat', 200), m('c', 'droog', 100), m('d', 'droog', 50)] }).stand, 'droog');
});
test('na een droog-melding maakt nieuwe regen het weer nat', () => {
  const uren = maak(h => ({ regen: h >= 1 && h <= 3 ? 0.8 : 0 }));
  const v = M.voorspel({ uren, nu, meldingen: [{ t: nu - 60, stand: 'droog', wie: 'a' }] });
  assert.equal(v.stand, 'droog'); assert.equal(v.verloop[2].stand, 'nat');
});
test('webcams beslissen alleen bij twijfel', () => {
  const v = (uren, kans) => M.voorspel({ uren, nu, webcam: { t: nu - 600, kans } }).stand;
  assert.equal(v(natWeer, 0.05), 'nat'); assert.equal(v(droogWeer, 0.95), 'droog');
  let omslag = 0;
  for (let r = 0.02; r < 0.4; r += 0.01) { const u = maak(h => ({ regen: h === -2 ? r : 0, rv: 75, dauw: 3 })); if (v(u, 0.95) !== v(u, 0.05)) omslag++; }
  console.log('  webcams geven de doorslag in', omslag, 'van 38 regengevallen'); assert.ok(omslag > 0 && omslag < 20);
});
test('radar gaat boven modelregen', () => {
  const u = M.metRadar(maak(() => ({ regen: 0.5 })), [{ t: nu, mm: 0, n: 12 }, { t: nu - 3600, mm: 3, n: 4 }], { t: nu, mm: Array(24).fill(0) }, nu + 60);
  const op = t => u.find(x => x.t === t).regen;
  assert.equal(op(nu), 0); assert.equal(op(nu - 3600), 0.5); assert.equal(op(nu + 3600), 0); assert.equal(op(nu + 3 * 3600), 0.5);
});
test('week heeft 7 dagen met 3 delen, vanaf morgen', () => {
  const w = M.week(M.voorspel({ uren: natWeer, nu }).verloop, nu);
  assert.equal(w.length, 7); assert.ok(w.every(d => d.delen.every(Boolean)));
  assert.equal(new Date(w[0].t * 1000).getUTCDate(), 24);
});
// Een verzonnen "echt" park met andere eigenschappen: vindt het model die terug?
let zaad = 7; const rnd = () => (zaad = (zaad * 16807) % 2147483647) / 2147483647;
const les = (echt, ruis = 0.1) => {
  const T = 3 + rnd() * 18, rv = 50 + rnd() * 45, wind = 5 + rnd() * 30, van = Math.floor(rnd() * 14), mm = rnd() * 1.2, z = rnd();
  const uren = maak(h => ({ T, rv, dauw: T - (100 - rv) / 5, wind, regen: h > -van - 2 && h <= -van ? mm : 0, direct: h > -4 ? z * 300 : 0 }), 1);
  const s = M.standVan(M.waterOp(uren, nu, echt)); return { t: nu, uren, stand: rnd() < ruis ? M.STANDEN[Math.floor(rnd() * 3)] : s, echt: s };
};
test('leert een ander park kennen en voorspelt nieuwe dagen beter', () => {
  const echt = { droog: 1.9, beschutting: 0.9, afvoer: 0.6 }, toets = Array.from({ length: 300 }, () => les(echt, 0));
  const goed = p => toets.filter(l => M.standVan(M.waterOp(l.uren, l.t, p)) === l.echt).length / 3;
  const uit = [goed(M.START)];
  for (const n of [15, 30, 60]) {
    const lessen = Array.from({ length: n }, (_, i) => ({ ...les(echt), dag: 'd' + (i >> 1), gewicht: 1 })); let p = M.START;
    for (let nacht = 0; nacht < 6; nacht++) p = M.leer(lessen, p).params;
    uit.push(goed(p));
  }
  console.log('  goed op 300 nieuwe dagen: start', uit[0].toFixed(0) + '%, na 15/30/60 meldingen', uit.slice(1).map(x => x.toFixed(0) + '%').join(' / '));
  assert.ok(uit[3] > uit[0]);
});
test('leert niet van te weinig of van een al kloppend model', () => {
  assert.equal(M.leer([{ ...les(M.START), dag: 'a' }]).geleerd, false);
  const l = Array.from({ length: 30 }, (_, i) => ({ ...les(M.START), dag: 'd' + i })), p = M.leer(l).params;
  for (const n in p) assert.ok(Math.abs(Math.log(p[n] / M.START[n])) < 0.3, n + p[n]);
});
test('webcamwaarde leert mee', () => { const w = M.leerWebcam(Array(20).fill({ stand: 'droog', kans: 0.9 })); assert.ok(w.droog > 0.65); assert.equal(w.nat, 0.75); });
test('een melding met een iets voorlopende klok telt gewoon mee', () => {
  assert.equal(M.voorspel({ uren: droogWeer, nu, meldingen: [{ t: nu + 2, stand: 'nat', wie: 'a' }] }).stand, 'nat');
});
test('leren van 400 meldingen blijft snel', () => {
  const l = Array.from({ length: 400 }, (_, i) => ({ ...les({ droog: 1.9, beschutting: 0.9, afvoer: 0.6 }), dag: 'd' + (i >> 2) })), s = Date.now(); M.leer(l); console.log('  400 meldingen:', Date.now() - s, 'ms'); assert.ok(Date.now() - s < 60000);
});
test('zonder regen wint één verse melding altijd, wat het model ook dacht', () => {
  for (let r = 0; r <= 2; r += 0.05) for (const stand of M.STANDEN) {
    const v = M.voorspel({ uren: maak(h => ({ regen: h === -2 ? r : 0 })), nu, meldingen: [{ t: nu - 5, stand, wie: 'a' }] });
    assert.equal(v.stand, stand, `${stand} bij ${r}`); assert.ok(v.gemeld);
  }
});
