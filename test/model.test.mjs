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
  const u = M.metMetingen(maak(() => ({ regen: 0.5 })), { radar: [{ t: nu, mm: 0, n: 12 }, { t: nu - 3600, mm: 3, n: 4 }], nowcast: { t: nu, mm: Array(24).fill(0) } }, nu + 60);
  const op = t => u.find(x => x.t === t).regen;
  assert.equal(op(nu), 0); assert.ok(Math.abs(op(nu - 3600) - (3 + 0.5 * 8 / 12)) < 1e-9); // half gemeten uur: gemeten deel plus de rest uit het weermodel
  assert.equal(op(nu + 3600), 0); assert.equal(op(nu + 3 * 3600), 0.5);
});
const schiphol = (t, mm, n = 6) => ({ t, n, mm, T: 8, dauw: 7, rv: 94, wind: 20, straling: 40, wolk: 100 });
test('Schiphol gaat boven het weermodel, ook voor temperatuur en vocht', () => {
  const u = M.metMetingen(maak(), { station: [schiphol(nu, 0.2), schiphol(nu - 3600, 0.4, 2)] }, nu + 60), x = u.find(x => x.t === nu), y = u.find(x => x.t === nu - 3600);
  assert.equal(x.regen, 0.2); assert.equal(x.rv, 94); assert.equal(x.T, 8); assert.ok(Math.abs(x.direct + x.diffuus - 40) < 1e-9);
  assert.equal(y.regen, 0); assert.equal(y.rv, 90); // te weinig metingen in dat uur
});
test('motregen die de radar niet ziet telt mee, een bui die alleen op Schiphol valt niet', () => {
  const op = (s, mm) => M.metMetingen(maak(), { radar: [{ t: nu, mm: 0, n: 12, s, sn: 12 }], station: [schiphol(nu, mm)] }, nu + 60).find(x => x.t === nu).regen;
  assert.equal(op(0, 0.05), 0.05); assert.equal(op(1.4, 1.5), 0); assert.equal(op(0, 2), 0.3);
});
test('bij motregen maakt de radar de komende uren niet ten onrechte droog', () => {
  const m = maak(() => ({ regen: 0.1 })), rest = { nowcast: { t: nu, mm: Array(24).fill(0) } }, op = d => M.metMetingen(m, d, nu + 60).find(x => x.t === nu + 3600).regen;
  assert.equal(op({ ...rest, radar: [{ t: nu + 3600, mm: 0, n: 1, s: 0, sn: 1 }], station: [schiphol(nu + 3600, 0.01, 1)] }), 0.1);
  assert.equal(op({ ...rest, radar: [{ t: nu + 3600, mm: 0, n: 1, s: 0, sn: 1 }], station: [schiphol(nu + 3600, 0, 1)] }), 0);
});
test('zonder radar vult Schiphol het lopende uur aan met het weermodel', () => {
  const u = M.metMetingen(maak(() => ({ regen: 0.6 })), { station: [schiphol(nu + 3600, 0.3, 3)] }, nu + 1800);
  assert.ok(Math.abs(u.find(x => x.t === nu + 3600).regen - 0.6) < 1e-9); assert.equal(u.find(x => x.t === nu + 7200).regen, 0.6);
});
test('22 en 23 december: met de motregen van Schiphol erbij was het om 11 uur nat', () => {
  const motregen = Array.from({ length: 11 }, (_, i) => schiphol(nu - (12 + i) * 3600, 0.06)); // dinsdag 13:00 tot 23:00
  const w = d => M.waterOp(M.metMetingen(maak(), d, nu), nu, M.START);
  console.log('  water om 11:00 zonder', w({}).toFixed(2), 'en met motregen', w({ station: motregen }).toFixed(2));
  assert.equal(M.standVan(w({})), 'droog'); assert.equal(M.standVan(w({ station: motregen })), 'nat');
});
test('weer uit een antwoord met meerdere weermodellen', () => {
  const namen = ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'precipitation', 'wind_speed_10m', 'direct_radiation', 'diffuse_radiation', 'cloud_cover'];
  const h = { time: [1, 2, 3] }; for (const n of namen) { h[n + '_a'] = [1, 2, 3]; h[n + '_b'] = [1, null, 3]; }
  assert.equal(M.uitOpenMeteo({ hourly: h }, 'a').length, 3); assert.equal(M.uitOpenMeteo({ hourly: h }, 'b').length, 2); assert.equal(M.uitOpenMeteo({ hourly: h }, 'c').length, 0);
  assert.equal(M.uitOpenMeteo({ hourly: { time: [1], ...Object.fromEntries(namen.map(n => [n, [5]])) } })[0].rv, 5);
  assert.ok(M.weerUrl(4, 8, ['x', 'y']).endsWith('&models=x,y')); assert.ok(!M.weerUrl(4, 8).includes('models'));
});
test('elk weermodel heeft een stem, droog wint al bij 30%', () => {
  const v = (d, n) => M.voorspelSamen({ reeksen: [...Array(d).fill(droogWeer), ...Array(n).fill(natWeer)], nu });
  assert.equal(v(7, 0).stand, 'droog'); assert.equal(v(3, 4).stand, 'droog'); assert.equal(v(2, 5).stand, 'nat'); assert.equal(v(0, 7).stand, 'nat'); assert.equal(v(0, 1).stand, 'nat');
  const g = M.voorspelSamen({ reeksen: [droogWeer, droogWeer, natWeer], nu, meldingen: [{ t: nu - 60, stand: 'vochtig', wie: 'a' }] });
  assert.equal(g.stand, 'vochtig'); assert.ok(g.gemeld); assert.equal(g.verlopen.length, 3);
});
test('ook de week gaat op stemmen, en per model telt de stand die het langst duurt', () => {
  const laat = maak(h => ({ regen: h > 20 ? 1 : 0, rv: 60, dauw: 0 })), dag = (d, n) => M.week(M.voorspelSamen({ reeksen: [...Array(d).fill(droogWeer), ...Array(n).fill(laat)], nu }).verlopen, nu)[3].delen;
  assert.deepEqual(dag(3, 4), ['droog', 'droog', 'droog']); assert.deepEqual(dag(2, 5), ['nat', 'nat', 'nat']);
  // morgenochtend de eerste twee uur nat, dan droog: gelijkspel telt als de nattere stand
  const t0 = Date.UTC(2026, 11, 24, 7) / 1000, half = Array.from({ length: 14 }, (_, i) => ({ t: t0 + (i + 1) * 3600, stand: i < 2 ? 'nat' : 'droog' }));
  assert.deepEqual(M.week([half], nu)[0].delen, ['nat', 'droog', 'droog']);
  assert.deepEqual(M.week([half.slice(0, 6)], nu)[0].delen, ['nat', null, null]); // twee uur is te weinig om mee te stemmen
});
test('een weermodel dat eerder ophoudt verandert de rest niet', () => {
  const kort = natWeer.filter(u => u.t < nu + 40 * 3600), w = M.week(M.voorspelSamen({ reeksen: [droogWeer, kort, droogWeer], nu }).verlopen, nu);
  assert.equal(w.length, 7); assert.ok(w.slice(1).every(d => d.delen.every(Boolean)));
});
test('week heeft 7 dagen met 3 delen, vanaf vandaag', () => {
  const w = M.week([M.voorspel({ uren: natWeer, nu }).verloop], nu);
  assert.equal(w.length, 7); assert.ok(w.every(d => d.delen.every(Boolean)));
  assert.equal(new Date(w[0].t * 1000).getUTCDate(), 23);
});
test('vandaag: wat voorbij is blijft leeg, en na 22 uur begint de week bij morgen', () => {
  const om = (uur, min = 0) => { const n = Date.UTC(2026, 11, 23, uur - 1, min) / 1000; return M.week([M.voorspel({ uren: natWeer, nu: n }).verloop], n); };
  const dag = w => new Date(w[0].t * 1000).getUTCDate(), vol = w => w[0].delen.map(Boolean);
  for (const [uur, min, d, delen] of [[1, 0, 23, [true, true, true]], [11, 50, 23, [true, true, true]], [12, 5, 23, [false, true, true]], [16, 59, 23, [false, true, true]], [17, 1, 23, [false, false, true]], [21, 59, 23, [false, false, true]], [22, 1, 24, [true, true, true]], [23, 59, 24, [true, true, true]]]) {
    const w = om(uur, min); assert.equal(dag(w), d, uur + ':' + min); assert.deepEqual(vol(w), delen, uur + ':' + min); assert.equal(w.length, 7);
    assert.ok(w.slice(1).every(x => x.delen.every(Boolean)));
  }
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
test('een bui blijft meetellen als het uur net voorbij is maar de laatste radarbeelden nog komen', () => {
  const d = { radar: [{ t: nu, mm: 1.8, n: 9, s: 1, sn: 9 }], station: [schiphol(nu, 0.5, 4)], nowcast: { t: nu - 900, mm: Array(24).fill(0) } };
  for (const min of [-5, 1, 7, 20]) assert.equal(M.metMetingen(maak(), d, nu + min * 60).find(u => u.t === nu).regen, 1.8, min + ' min');
  // ook als het ophalen al langer stilligt gaat gemeten regen niet verloren
  assert.equal(M.metMetingen(maak(), d, nu + 7200).find(u => u.t === nu).regen, 1.8);
});
test('de webcam telt niet mee in het donker', () => {
  const nacht = Date.parse('2026-12-23T19:45+01:00') / 1000, dag = Date.parse('2026-12-23T12:30+01:00') / 1000;
  assert.ok(!M.lichtGenoeg(nacht)); assert.ok(M.lichtGenoeg(dag)); assert.ok(M.lichtGenoeg(Date.parse('2026-06-21T21:00+02:00') / 1000));
  const op = (t, webcam) => M.voorspel({ uren: natWeer, nu: t, meldingen: [], webcam }).w;
  assert.equal(op(nacht, { t: nacht, kans: 0.05 }), op(nacht, null));
});
