// Het model achter "Is het skatepark droog?". Gebruikt door de site en door het nachtelijke leren.
// w = mm water op het straatgedeelte. Alle tijden zijn seconden sinds 1970 (UTC).

export const PLEK = { lat: 52.3573, lon: 4.8816 };
export const STANDEN = ['droog', 'vochtig', 'nat'];
export const GRENS = { droog: 0.05, nat: 0.20 };
const MIDDEN = { droog: 0.02, vochtig: 0.11, nat: 0.32 };

// De drie dingen die het model leert, met hun startwaarden.
//  droog       = droogsnelheid van dit beton
//  beschutting = hoeveel wind er in de verdiepte bak overblijft (1 = open veld)
//  afvoer      = mm water dat op het straatgedeelte kan blijven liggen
export const START = { droog: 0.8, beschutting: 0.6, afvoer: 0.4 };

// Kans dat webcams natte straten tonen, per stand van het park. Bewust zwak:
// het straatbeeld is niet altijd representatief voor het skatepark. Wordt bijgeleerd.
export const WEBCAM_START = { droog: 0.35, vochtig: 0.55, nat: 0.75 };

export const standVan = w => (w < GRENS.droog ? 'droog' : w < GRENS.nat ? 'vochtig' : 'nat');

export function zonshoogte(t) {
  const r = Math.PI / 180, d = t / 86400 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * r, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = 23.439 * r;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const uurhoek = ((18.697374558 + 24.06570982441908 * d) * 15 + PLEK.lon) * r - ra;
  return Math.asin(Math.sin(PLEK.lat * r) * Math.sin(dec) + Math.cos(PLEK.lat * r) * Math.cos(dec) * Math.cos(uurhoek)) / r;
}

const zonCache = new Map(); // zelfde uur, zelfde zon: scheelt veel rekenwerk bij het leren
export const lichtGenoeg = t => zonshoogte(t) > 3; // in het donker lijkt een natte straat op een webcam al snel droog
function hogeZon(t) {
  if (!zonCache.has(t)) zonCache.set(t, zonshoogte(t - 1800) > 12);
  return zonCache.get(t);
}

// Verdamping in mm per uur (Penman), met minder wind en zon doordat het park verdiept ligt.
function verdamping(u, w, p) {
  const es = 0.6108 * Math.exp(17.27 * u.T / (u.T + 237.3)), helling = 4098 * es / (u.T + 237.3) ** 2, gamma = 0.066;
  const wind = u.wind / 3.6 * 0.75 * p.beschutting;
  const lucht = 2.6 * (1 + 0.54 * wind) * es * Math.max(0, 1 - u.rv / 100) / 24;
  const zon = 0.6 * (0.9 * u.diffuus + (u.direct && hogeZon(u.t) ? u.direct : 0));
  const laatsteBeetje = Math.min(1, 0.35 + 0.65 * w / GRENS.nat); // poriën geven water langzaam af
  return p.droog * laatsteBeetje * (helling * zon / 680 + gamma * lucht) / (helling + gamma);
}

function stap(s, u, p, deel = 1) {
  const nachtkou = u.direct + u.diffuus < 5 ? 2.5 * (1 - u.wolk / 100) : 0; // heldere nacht koelt beton af
  s.beton += (u.T + (u.direct + u.diffuus) * 0.015 - nachtkou - s.beton) * 0.2 * deel;
  const condens = Math.max(0, u.dauw - s.beton) * 0.02;
  // in kwartieren, zodat een bui en het drogen erna netjes in elkaar overlopen
  for (let i = 0; i < 4; i++) {
    s.w += (u.regen + condens - verdamping(u, s.w, p)) * deel / 4;
    s.w = Math.min(p.afvoer, Math.max(0, s.w));
  }
  return s;
}

// Laat de toestand s van tijd a naar tijd b lopen over de uren (u.t = einde van het uur).
function loop(uren, s, a, b, p) {
  s = { ...s };
  for (const u of uren) {
    const deel = (Math.min(b, u.t) - Math.max(a, u.t - 3600)) / 3600;
    if (deel > 0) stap(s, u, p, deel);
  }
  return s;
}
const begin = uren => ({ w: 0.1, beton: uren[0].T });
export const waterOp = (uren, t, p) => loop(uren, begin(uren), uren[0].t - 3600, t, p).w;

// Kans op droog, vochtig en nat bij w mm water.
export function kansen(w, regent = false) {
  const f = g => 1 / (1 + Math.exp(-(Math.log(g + 0.01) - Math.log(w + 0.01)) / 0.3));
  const a = f(GRENS.droog), b = f(GRENS.nat), rest = regent ? 0.01 : 0.08;
  return norm({ droog: a, vochtig: b - a, nat: 1 - b }, rest);
}
function norm(k, rest = 0) {
  const uit = {}; let som = 0;
  for (const s of STANDEN) som += uit[s] = Math.max(rest, k[s]);
  for (const s of STANDEN) uit[s] /= som;
  return uit;
}
const beste = k => STANDEN.reduce((a, b) => (k[b] > k[a] ? b : a));

// Hoe goed past een melding bij wat er echt ligt? Mensen vergissen zich soms.
const MELDING = {
  droog: { droog: 0.91, vochtig: 0.06, nat: 0.03 },
  vochtig: { droog: 0.04, vochtig: 0.92, nat: 0.04 },
  nat: { droog: 0.03, vochtig: 0.06, nat: 0.91 },
};

// ---------- Weer klaarzetten ----------
// Zeven weermodellen naast elkaar: KNMI, Europa (ook het AI-model), Duitsland, Frankrijk, Amerika en Canada. Samen zitten ze er minder vaak naast.
export const MODELLEN = ['knmi_seamless', 'ecmwf_ifs', 'ecmwf_aifs025_single', 'icon_seamless', 'meteofrance_seamless', 'gfs_seamless', 'gem_seamless'];
export const weerUrl = (terug, vooruit, modellen = []) => 'https://api.open-meteo.com/v1/forecast?latitude=' + PLEK.lat + '&longitude=' + PLEK.lon +
  '&hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,wind_speed_10m,direct_radiation,diffuse_radiation,cloud_cover' +
  `&past_days=${terug}&forecast_days=${vooruit}&timezone=GMT&timeformat=unixtime` + (modellen.length ? '&models=' + modellen.join(',') : '');

export function uitOpenMeteo(j, model = '') {
  const h = j.hourly, v = naam => h[model ? naam + '_' + model : naam] ?? h[naam] ?? [];
  const [T, rv, dauw, regen, wind, direct, diffuus, wolk] = ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'precipitation',
    'wind_speed_10m', 'direct_radiation', 'diffuse_radiation', 'cloud_cover'].map(v);
  return h.time.map((t, i) => ({
    t, T: T[i], rv: rv[i], dauw: dauw[i], regen: regen[i], wind: wind[i], direct: direct[i] ?? 0, diffuus: diffuus[i] ?? 0, wolk: wolk[i] ?? 100,
  })).filter(u => u.T != null && u.rv != null && u.wind != null && u.dauw != null && u.regen != null);
}

// Zonnestraling van het weerstation, gesplitst in direct en diffuus licht (Erbs).
function licht(Q, t) {
  const hoogte = zonshoogte(t - 1800);
  if (!(Q > 0) || hoogte <= 0) return { direct: 0, diffuus: Math.max(0, Q || 0) };
  const k = Math.min(1, Q / (1367 * Math.max(0.05, Math.sin(hoogte * Math.PI / 180))));
  const deel = k <= 0.22 ? 1 - 0.09 * k : k <= 0.8 ? 0.9511 - 0.1604 * k + 4.388 * k ** 2 - 16.638 * k ** 3 + 12.336 * k ** 4 : 0.165;
  return { direct: Q * (1 - deel), diffuus: Q * deel };
}

// Metingen gaan boven elk weermodel. Alles per uur, t = einde van dat uur.
//  radar:   { t, mm, n, s, sn }  mm boven het park uit n beelden, s boven Schiphol uit sn beelden (elke vijf minuten één)
//  station: { t, n, mm, T, dauw, rv, wind, straling, wolk }  Schiphol, n metingen van tien minuten
//  nowcast: { t, mm: [...] }  wat de radar de komende twee uur verwacht, per vijf minuten
export function metMetingen(uren, { radar = [], station = [], nowcast = null } = {}, nu = Infinity) {
  const R = new Map(radar.map(x => [x.t, x])), S = new Map(station.map(x => [x.t, x]));
  const vers = nowcast && nu - nowcast.t < 2400;
  // Meet Schiphol regen die de radar daar niet ziet, dan is het motregen. Die valt meestal ook in de stad.
  const motregen = (r, s) => (s && r?.sn && r.s < 0.05 ? Math.min(0.3, s.mm) : 0);
  const laatste = station.at(-1), motregentNu = laatste && laatste.t > nu - 3600 && motregen(R.get(laatste.t), laatste) > 0;
  // Regen in een uur dat nog niet helemaal gemeten is: gemeten door radar, verwacht door radar, en de rest uit het weermodel.
  const aangevuld = (u, r, s) => {
    const van = u.t - 3600; let mm = r ? r.mm + motregen(r, s) : 0, gedekt = r ? r.n : 0;
    nowcast.mm.forEach((x, i) => { const e = nowcast.t + 300 * (i + 1); if (e > van && e <= u.t) { mm += x; gedekt++; } });
    mm += u.regen * Math.max(0, 1 - gedekt / 12);
    return motregentNu && gedekt ? Math.max(mm, u.regen) : mm;
  };
  return uren.map(u => {
    const r = R.get(u.t), s = S.get(u.t);
    if (u.t <= nu) {
      const v = s?.n >= 3 ? { ...u, ...Object.fromEntries(['T', 'dauw', 'rv', 'wind', 'wolk'].filter(k => s[k] != null).map(k => [k, s[k]])), ...(s.straling != null ? licht(s.straling, u.t) : {}) } : u;
      if (r?.n >= 10) return { ...v, regen: r.mm + motregen(r, s) };
      if (vers && u.t > nowcast.t) return { ...v, regen: aangevuld(u, r, s) }; // net voorbij, de laatste metingen komen nog
      if (s?.n >= 5) return { ...v, regen: s.mm };
      return r ? { ...v, regen: r.mm + motregen(r, s) + u.regen * (1 - r.n / 12) } : v;
    }
    if (vers) return { ...u, regen: aangevuld(u, r, s) };
    return s ? { ...u, regen: s.mm + u.regen * Math.max(0, 1 - s.n / 6) } : u;
  });
}

// ---------- Voorspelling ----------
// meldingen: [{t, stand, wie}], webcam: {t, kans} of null
export function voorspel({ uren, nu, params = START, meldingen = [], webcam = null, webcamTabel = WEBCAM_START, regentNu = false }) {
  const p = params, rij = meldingen.filter(m => m.t < nu + 600 && m.t > nu - 12 * 3600 && MELDING[m.stand])
    .map(m => ({ ...m, t: Math.min(m.t, nu) })) // klokken lopen nooit precies gelijk
    .sort((a, b) => a.t - b.t).slice(-40);
  const na = []; // toestand na melding i
  const basis = (j, t) => (j ? loop(uren, na[j - 1], rij[j - 1].t, t, p) : loop(uren, begin(uren), uren[0].t - 3600, t, p));
  const uurRegen = t => uren.find(u => t > u.t - 3600 && t <= u.t)?.regen > 0.1;
  rij.forEach((m, i) => {
    // Meldingen van het afgelopen uur tellen samen; per persoon telt alleen de laatste.
    const j = rij.findIndex(x => x.t > m.t - 3600), s = basis(j, m.t), k = kansen(s.w, nu - m.t < 900 ? regentNu : uurRegen(m.t));
    const laatste = new Map(rij.slice(j, i + 1).map(x => [x.wie, x.stand]));
    for (const stand of laatste.values()) for (const z of STANDEN) k[z] *= MELDING[stand][z];
    const uit = beste(norm(k));
    if (standVan(s.w) !== uit) s.w = Math.min(MIDDEN[uit], p.afvoer);
    na.push(s);
  });
  const s = basis(rij.length, nu), verseMelding = rij.length && nu - rij.at(-1).t < 3600;
  if (regentNu && !verseMelding) s.w = Math.max(s.w, 0.1);
  let stand = standVan(s.w);
  if (webcam && nu - webcam.t < 5400 && !verseMelding && lichtGenoeg(webcam.t)) {
    const k = kansen(s.w, regentNu);
    for (const z of STANDEN) k[z] *= webcam.kans * webcamTabel[z] + (1 - webcam.kans) * (1 - webcamTabel[z]);
    const uit = beste(norm(k));
    if (uit !== stand) { stand = uit; s.w = MIDDEN[uit]; }
  }
  const verloop = []; let z = s, van = nu;
  for (const u of uren) if (u.t > nu) { z = loop(uren, z, van, u.t, p); van = u.t; verloop.push({ t: u.t, w: z.w, stand: standVan(z.w) }); }
  return { stand, w: s.w, verloop, gemeld: !!(verseMelding && rij.at(-1).stand === stand) };
}

// Elk weermodel rekent zijn eigen verloop uit en heeft één stem. Droog wint al met 30% van de stemmen, want weermodellen
// laten het te vaak regenen. Getest tegen de metingen van Schiphol, per dagdeel tot zeven dagen vooruit:
//  december 2025 tot december 2026, waarop deze regel is gekozen: 79% goed, met alleen het KNMI-model 70%
//  heel 2025, dat niet meedeed met kiezen: 79% goed, met alleen het KNMI-model 71%
const stem = k => { const n = k.droog + k.vochtig + k.nat; return k.droog >= 0.3 * n ? 'droog' : k.nat >= 0.5 * n ? 'nat' : 'vochtig'; };
const tel = () => ({ droog: 0, vochtig: 0, nat: 0 });

export function voorspelSamen({ reeksen, ...rest }) {
  const vs = reeksen.map(uren => voorspel({ uren, ...rest })), k = tel();
  for (const v of vs) k[v.stand]++;
  const stand = stem(k);
  return { stand, verlopen: vs.map(v => v.verloop), gemeld: vs.some(v => v.gemeld && v.stand === stand) };
}

// Zeven dagen vanaf vandaag, elk in ochtend, middag en avond. Wat vandaag al voorbij is, is null. Na 22 uur begint de week bij morgen. Per weermodel telt de stand die het langst duurt.
const DEEL = [[8, 12], [12, 17], [17, 22]];
const langst = k => (k.nat >= k.droog && k.nat >= k.vochtig ? 'nat' : k.vochtig >= k.droog ? 'vochtig' : 'droog');
export function week(verlopen, nu) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const lees = t => { const o = Object.fromEntries(f.formatToParts(t * 1000).map(x => [x.type, x.value])); return { dag: `${o.year}-${o.month}-${o.day}`, uur: +o.hour }; };
  const vandaag = lees(nu).dag, dagen = new Map(), klok = new Map();
  for (const verloop of verlopen) {
    const eigen = new Map();
    for (const v of verloop) {
      if (!klok.has(v.t)) klok.set(v.t, lees(v.t - 1800));
      const { dag, uur } = klok.get(v.t), i = DEEL.findIndex(([a, b]) => uur >= a && uur < b);
      if (i < 0) continue;
      if (!dagen.has(dag)) dagen.set(dag, { t: v.t, delen: DEEL.map(tel) });
      if (!eigen.has(dag)) eigen.set(dag, DEEL.map(tel));
      eigen.get(dag)[i][v.stand]++;
    }
    // Twee uur van een dagdeel is te weinig om mee te stemmen. Vandaag mag het wel: daar is het begin al voorbij.
    for (const [dag, delen] of eigen) delen.forEach((k, i) => { if (k.droog + k.vochtig + k.nat > (dag === vandaag ? 0 : 2)) dagen.get(dag).delen[i][langst(k)]++; });
  }
  return [...dagen].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 7).map(([, d]) => ({ t: d.t, delen: d.delen.map(k => (k.droog + k.vochtig + k.nat ? stem(k) : null)) }));
}

// ---------- Leren ----------
// lessen: [{t, stand, uren, gewicht, dag}]
const NAMEN = Object.keys(START), RUIMTE = { droog: [0.2, 3], beschutting: [0.2, 1], afvoer: [0.22, 1] };
const straf = p => NAMEN.reduce((s, n) => s + (Math.log(p[n] / START[n]) / 0.5) ** 2 / 2, 0);
export const fout = (lessen, p) => lessen.reduce((s, l) => s - (l.gewicht ?? 1) * Math.log(kansen(waterOp(l.uren, l.t, p))[l.stand]), 0);

export function pas(lessen) {
  let p = { ...START }, best = fout(lessen, p) + straf(p);
  for (let stapje = 0.35; stapje > 0.02; stapje /= 2) for (let beter = true; beter;) {
    beter = false;
    for (const n of NAMEN) for (const r of [1, -1]) {
      const q = { ...p, [n]: Math.min(RUIMTE[n][1], Math.max(RUIMTE[n][0], p[n] * Math.exp(r * stapje))) };
      const f = fout(lessen, q) + straf(q);
      if (f < best - 1e-6) { p = q; best = f; beter = true; }
    }
  }
  return p;
}

// Leert alleen als het ook dagen beter voorspelt die het bij het oefenen niet heeft gezien.
export function leer(lessen, oud = START) {
  const dagen = [...new Set(lessen.map(l => l.dag))], basis = fout(lessen, START);
  if (lessen.length < 5 || dagen.length < 3) return { params: oud, geleerd: false, reden: 'te weinig meldingen', basis };
  let toets = 0;
  const groep = new Map(dagen.map((d, i) => [d, i % 5])); // vijf rondes, telkens andere dagen achtergehouden
  for (let i = 0; i < Math.min(5, dagen.length); i++) toets += fout(lessen.filter(l => groep.get(l.dag) === i), pas(lessen.filter(l => groep.get(l.dag) !== i)));
  if (toets >= basis) return { params: oud, geleerd: false, reden: 'niet beter op ongeziene dagen', basis, toets };
  const doel = pas(lessen), params = {};
  for (const n of NAMEN) params[n] = +(oud[n] * Math.min(1.25, Math.max(0.8, doel[n] / oud[n]))).toFixed(4); // kleine stapjes
  return { params, geleerd: true, reden: 'beter op ongeziene dagen', basis, toets };
}

// Hoeveel zeggen de webcams echt over het park? paren: [{stand, kans}]
export function leerWebcam(paren) {
  const uit = {};
  for (const s of STANDEN) {
    const x = paren.filter(p => p.stand === s);
    uit[s] = +((WEBCAM_START[s] * 10 + x.reduce((a, p) => a + p.kans, 0)) / (10 + x.length)).toFixed(3);
  }
  return uit;
}
