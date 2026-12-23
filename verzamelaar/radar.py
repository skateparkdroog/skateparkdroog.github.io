"""Haalt de metingen op waar de site op rekent: de KNMI-regenradar boven het park en weerstation Schiphol."""
import io, math, os, re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import h5py, requests
from pyproj import Proj
from supa import schrijf, lees

PARK, SCHIPHOL = (52.3573, 4.8816), (52.3156, 4.7903)
KAART = "+proj=stere +lat_0=90 +lon_0=0 +lat_ts=60 +a=6378140 +b=6356750 +x_0=0 +y_0=0"
API = "https://api.dataplatform.knmi.nl/open-data/v1/datasets/{}/versions/{}/files"
RADAR, STRAKS = ("nl_rdr_data_rtcor_5m", "1.0"), ("radar_forecast", "2.0")
STATION, STATIONSNAAM = ("10-minute-in-situ-meteorological-observations", "1.0"), "KMDS__OPER_P___10M_OBS_L2_{:%Y%m%d%H%M}.nc"
KOP = {"Authorization": os.environ.get("KNMI_SLEUTEL", "")}
PER_KEER = 150  # KNMI staat 1000 vragen per uur toe; een achterstand halen we in een paar keer in


def lijst(set_, n):
    r = requests.get(API.format(*set_), headers=KOP, timeout=30, params={"maxKeys": n, "orderBy": "created", "sorting": "desc"})
    r.raise_for_status()
    return [f["filename"] for f in r.json()["files"]]


def haal(set_, bestand):
    r = requests.get(API.format(*set_) + f"/{bestand}/url", headers=KOP, timeout=30)
    r.raise_for_status()
    r = requests.get(r.json()["temporaryDownloadUrl"], timeout=60)
    r.raise_for_status()
    return h5py.File(io.BytesIO(r.content), "r")


def tekst(v):
    v = v[0] if hasattr(v, "__len__") and not isinstance(v, (bytes, str)) else v
    return v.decode() if isinstance(v, bytes) else str(v)


def getal(v):
    return float(v[0] if hasattr(v, "__len__") else v)


def tijd(bestand):
    return datetime.strptime(re.search(r"(\d{12})", bestand)[1], "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def bekend(tabel, sinds):
    vraag = {"select": "tijd", "tijd": f"gte.{sinds:%Y-%m-%dT%H:%M:%SZ}", "order": "tijd.desc", "limit": "1000"}
    return {datetime.fromisoformat(r["tijd"]) for r in lees(tabel, vraag)}


# ---------- Radar ----------
def pixel(h, plek):
    """Rij en kolom van een plek, uit de kaartgegevens in het bestand zelf."""
    g = h["geographic"].attrs
    # Vaste KNMI-projectie in km. De tekst in de bestanden zelf verschilt in eenheden.
    x, y = (v / 1000 for v in Proj(KAART)(plek[1], plek[0]))
    kol = int(x / getal(g["geo_pixel_size_x"]) - getal(g["geo_column_offset"]))
    rij = int(y / getal(g["geo_pixel_size_y"]) - getal(g["geo_row_offset"]))
    if not (0 <= rij < getal(g["geo_number_rows"]) and 0 <= kol < getal(g["geo_number_columns"])):
        raise ValueError(f"plek valt buiten de radarkaart: rij {rij}, kolom {kol}")
    return rij, kol


def regen(h, i, plek):
    """mm in vijf minuten, of None als de radar daar niets zag."""
    b = h[f"image{i}"]
    c = b["calibration"].attrs
    pv = int(b["image_data"][plek])
    if pv in {int(getal(c[k])) for k in ("calibration_missing_data", "calibration_out_of_image") if k in c and getal(c[k]) != 0}:
        return None
    m = re.search(r"([\d.eE+-]+)\s*\*\s*PV\s*([+-]\s*[\d.eE+-]+)?", tekst(c["calibration_formulas"]))
    mm = float(m[1]) * pv + float((m[2] or "0").replace(" ", "").replace("+-", "-"))
    return round(max(0.0, mm), 3) if mm < 50 else None


def radar(nu):
    # Vul ook gaten van de afgelopen drie uur op. Boven Schiphol kijken we mee om te weten wat de radar mist.
    al, nieuw = bekend("radar", nu - timedelta(hours=3, minutes=10)), []
    for f in lijst(RADAR, 36):
        if tijd(f) in al:
            continue
        try:
            with haal(RADAR, f) as h:
                mm, ook = regen(h, 1, pixel(h, PARK)), regen(h, 1, pixel(h, SCHIPHOL))
            if mm is not None:
                nieuw.append({"tijd": tijd(f).isoformat(), "mm": mm, "schiphol": ook})
        except Exception as e:  # één kapot bestand mag de rest niet tegenhouden
            print("overgeslagen:", f, e)
    if nieuw:
        schrijf("radar", nieuw)
    # Verwachting: 25 beelden, van +0 tot +120 minuten. Beeld 1 is het verleden.
    f = lijst(STRAKS, 1)[0]
    with haal(STRAKS, f) as h:
        plek = pixel(h, PARK)
        mm = [regen(h, i, plek) or 0.0 for i in range(2, 26)]
    schrijf("nowcast", [{"id": 1, "gemaakt": tijd(f).isoformat(), "mm": mm}])
    print(f"radar: {len(nieuw)} nieuwe metingen, verwachting komende 2 uur {sum(mm):.2f} mm")


# ---------- Weerstation ----------
def meting(h, wanneer):
    """Eén regel met het weer van tien minuten op Schiphol, of None als de regenmeting ontbreekt."""
    rij = next(i for i, s in enumerate(h["station"][:]) if tekst(s).split("-")[-1].endswith("240"))

    def v(naam):
        if naam not in h:
            return None
        x = float(h[naam][rij].ravel()[0]) if h[naam].ndim > 1 else float(h[naam][rij])
        return x if math.isfinite(x) and x > -900 else None

    meter, oog = v("rg"), v("pg")  # mm per uur: regenmeter en weersensor
    if meter is None and oog is None:
        return None
    # Motregen valt vaak onder de regenmeter door. De weersensor ziet die wel, maar schat zware regen minder goed.
    sterkte = meter if meter is not None and meter >= 0.3 else max(meter or 0, min(oog or 0, 0.3))
    seconden = max(v("dr") or 0, v("pr") or 0)
    if sterkte <= 0 and seconden >= 60:
        sterkte = 0.05 * min(1, seconden / 600)
    wolk, wind = v("n"), v("ff")
    return {"tijd": wanneer.isoformat(), "mm": round(max(0.0, sterkte) / 6, 4), "duur": round(min(600, seconden) / 60, 1),
            "t": v("ta"), "dauw": v("td"), "rv": v("rh"), "wind": None if wind is None else round(wind * 3.6, 1),
            "straling": v("qg"), "wolk": None if wolk is None else min(100.0, wolk * 12.5)}


def station(nu):
    laatste = nu.replace(minute=nu.minute // 10 * 10, second=0, microsecond=0)
    alle = [laatste - timedelta(minutes=10 * i) for i in range(4 * 144)]
    al, mis = bekend("station", alle[-1]), []

    def een(t):
        try:
            with haal(STATION, STATIONSNAAM.format(t)) as h:
                return meting(h, t)
        except Exception as e:
            if getattr(getattr(e, "response", None), "status_code", 0) != 404:  # 404: nog niet binnen
                mis.append(f"{t:%d-%m %H:%M} {e!r}"[:200])

    with ThreadPoolExecutor(6) as pool:
        nieuw = [r for r in pool.map(een, [t for t in alle if t not in al][:PER_KEER]) if r]
    if nieuw:
        schrijf("station", nieuw)
    if mis:
        print(f"{len(mis)} overgeslagen, bijvoorbeeld:", mis[0])
        if not nieuw:
            raise RuntimeError("geen enkele stationsmeting gelukt")
    print(f"schiphol: {len(nieuw)} nieuwe metingen, {sum(r['mm'] for r in nieuw):.2f} mm", max(nieuw, key=lambda r: r["tijd"]) if nieuw else "")


def main():
    if not KOP["Authorization"]:
        print("KNMI_SLEUTEL ontbreekt; de site werkt zonder metingen op de weermodellen.")
        return
    nu, fouten = datetime.now(timezone.utc), []
    for deel in (radar, station):  # valt de een uit, dan gaat de ander gewoon door
        try:
            deel(nu)
        except Exception as e:
            print(deel.__name__, "lukte niet:", repr(e))
            fouten.append(e)
    if fouten:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
