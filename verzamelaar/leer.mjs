// Draait elke nacht: bewaart het weer bij elke melding en laat het model bijleren.
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { START, WEBCAM_START, weerUrl, uitOpenMeteo, metMetingen, waterOp, standVan, leer, leerWebcam, lichtGenoeg } from '../model.js';

const BASIS = (process.env.SUPABASE_URL ?? '').replace(/\/$/, ''), GEHEIM = process.env.SUPABASE_GEHEIM ?? '';
const kop = { apikey: GEHEIM, 'Content-Type': 'application/json', ...(GEHEIM.startsWith('eyJ') ? { Authorization: 'Bearer ' + GEHEIM } : {}) };
async function db(pad, opties = {}) {
  const vraag = () => fetch(`${BASIS}/rest/v1/${pad}`, { ...opties, headers: { ...kop, Prefer: 'return=minimal' } });
  const lezen = !opties.method, r = await (lezen ? vraag().catch(vraag) : vraag()); // lezen mag veilig opnieuw
  if (!r.ok) throw new Error(`${pad.split('?')[0]}: ${r.status} ${await r.text()}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const sec = s => Date.parse(s) / 1000, iso = t => encodeURIComponent(new Date(t * 1000).toISOString());

// Metingen van vijf of tien minuten bij elkaar per uur, net als stand_nu() in de database dat doet.
export function perUur(rijen, minuten) {
  const per = new Map(), gem = (h, k) => (h[k].length ? Math.round(h[k].reduce((a, b) => a + b) / h[k].length * 100) / 100 : null);
  for (const x of rijen) {
    const t = Math.ceil(sec(x.tijd) / 3600) * 3600; if (!per.has(t)) per.set(t, { t, rijen: [] });
    per.get(t).rijen.push(x);
  }
  return [...per.values()].map(({ t, rijen: r }) => {
    const som = k => r.reduce((a, x) => a + (x[k] ?? 0), 0);
    if (minuten === 5) return { t, mm: som('mm'), n: r.length, s: som('schiphol'), sn: r.filter(x => x.schiphol != null).length };
    const h = Object.fromEntries(['t', 'dauw', 'rv', 'wind', 'straling', 'wolk'].map(k => [k, r.map(x => x[k]).filter(x => x != null)]));
    return { t, mm: som('mm'), n: r.length, T: gem(h, 't'), dauw: gem(h, 'dauw'), rv: gem(h, 'rv'), wind: gem(h, 'wind'), straling: gem(h, 'straling'), wolk: gem(h, 'wolk') };
  });
}

// Een drukke dag mag niet alles bepalen: per twee uur tellen meldingen samen voor hoogstens twee.
export function lessenVan(rijen) {
  const vak = m => Math.floor(sec(m.tijd) / 7200), tel = {};
  for (const m of rijen) tel[vak(m)] = (tel[vak(m)] ?? 0) + 1;
  return rijen.map(m => ({ t: sec(m.tijd), stand: m.stand, uren: m.weer, dag: new Date(m.tijd).toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }), gewicht: Math.min(1, 2 / tel[vak(m)]) }));
}

async function main() {
  if (!BASIS || !GEHEIM) throw new Error('SUPABASE_URL of SUPABASE_GEHEIM ontbreekt');
  const nu = Date.now() / 1000, vorige = (await db('model?select=params,webcam&order=id.desc&limit=1'))[0] ?? { params: START, webcam: WEBCAM_START };

  // 1. Bewaar bij elke melding het weer van de 72 uur ervoor en wat het model zelf dacht. Ook als het klopte.
  const open = await db(`meldingen?select=id,tijd,stand&weer=is.null&tijd=gte.${iso(nu - 85 * 86400)}&tijd=lte.${iso(nu - 3600)}&order=tijd.asc&limit=500`);
  if (open.length) {
    const terug = Math.min(92, Math.ceil((nu - sec(open[0].tijd)) / 86400) + 4);
    const r = await fetch(weerUrl(terug, 1)); if (!r.ok) throw new Error('weer: ' + r.status);
    const weer = uitOpenMeteo(await r.json());
    for (const m of open) {
      const t = sec(m.tijd), tussen = `tijd=gt.${iso(t - 73 * 3600)}&tijd=lte.${iso(t + 3600)}&order=tijd.asc&limit=1000`;
      const radar = perUur(await db(`radar?select=tijd,mm,schiphol&${tussen}`), 5), station = perUur(await db(`station?select=*&${tussen}`), 10);
      // Zonder metingen leert het model van een gok. Wacht dan liever, hooguit tien dagen.
      if (station.length < 60 && nu - t < 10 * 86400) { console.log('nog geen metingen bij melding', m.id); continue; }
      const uren = metMetingen(weer, { radar, station }).filter(u => u.t > t - 72 * 3600 && u.t < t + 3600);
      if (uren.length < 70) { console.log('nog niet genoeg weer voor melding', m.id); continue; }
      await db(`meldingen?id=eq.${m.id}`, { method: 'PATCH', body: JSON.stringify({ weer: uren, voorspeld: standVan(waterOp(uren, t, vorige.params)) }) });
    }
  }

  // 2. Leer van alle meldingen, goed én fout voorspeld.
  const rijen = await db('meldingen?select=tijd,stand,voorspeld,weer&weer=not.is.null&order=tijd.desc&limit=400');
  const uitkomst = leer(lessenVan(rijen), vorige.params);

  // 3. Leer hoeveel de webcams over het park zeggen.
  const cams = await db(`webcams?select=tijd,kans_nat&tijd=gte.${iso(nu - 120 * 86400)}&order=tijd.desc&limit=1000`);
  const paren = rijen.flatMap(m => {
    const x = cams.filter(c => lichtGenoeg(sec(c.tijd)) && Math.abs(sec(c.tijd) - sec(m.tijd)) < 3600).map(c => c.kans_nat).sort((a, b) => a - b);
    return x.length ? [{ stand: m.stand, kans: x[x.length >> 1] }] : [];
  });
  const webcam = leerWebcam(paren), goed = rijen.filter(m => m.voorspeld === m.stand).length;
  await db('model', { method: 'POST', body: JSON.stringify({ params: uitkomst.params, webcam, aantal: rijen.length, uitleg: uitkomst.reden }) });

  // 4. Opruimen en een regel in het logboek, zodat je de groei kunt volgen.
  for (const tabel of ['radar', 'station']) await db(`${tabel}?tijd=lt.${iso(nu - 14 * 86400)}`, { method: 'DELETE' });
  if (!existsSync('logboek.csv')) writeFileSync('logboek.csv', 'datum,meldingen,goed voorspeld,droogsnelheid,beschutting,afvoer,uitleg\n');
  const p = uitkomst.params;
  appendFileSync('logboek.csv', `${new Date().toISOString().slice(0, 10)},${rijen.length},${goed},${p.droog},${p.beschutting},${p.afvoer},${uitkomst.reden}\n`);
  console.log(`${goed} van ${rijen.length} goed voorspeld. ${uitkomst.reden}.`, p, webcam);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
