"""Haalt de KNMI-regenradar op voor de vierkante kilometer van het skatepark."""
import io, os, re, sys
from datetime import datetime, timedelta, timezone
import h5py, requests
from pyproj import Proj
from supa import schrijf, lees

LAT, LON = 52.3573, 4.8816
API = "https://api.dataplatform.knmi.nl/open-data/v1/datasets/{}/versions/{}/files"
KOP = {"Authorization": os.environ.get("KNMI_SLEUTEL", "")}


def lijst(naam, versie, n):
    r = requests.get(API.format(naam, versie), headers=KOP, timeout=30,
                     params={"maxKeys": n, "orderBy": "created", "sorting": "desc"})
    r.raise_for_status()
    return [f["filename"] for f in r.json()["files"]]


def haal(naam, versie, bestand):
    r = requests.get(API.format(naam, versie) + f"/{bestand}/url", headers=KOP, timeout=30)
    r.raise_for_status()
    r = requests.get(r.json()["temporaryDownloadUrl"], timeout=60)
    r.raise_for_status()
    return h5py.File(io.BytesIO(r.content), "r")


def tekst(v):
    v = v[0] if hasattr(v, "__len__") and not isinstance(v, (bytes, str)) else v
    return v.decode() if isinstance(v, bytes) else str(v)


def getal(v):
    return float(v[0] if hasattr(v, "__len__") else v)


def pixel(h):
    """Rij en kolom van het park, uit de kaartgegevens in het bestand zelf."""
    g = h["geographic"].attrs
    p = re.sub(r"\s(?=y_0)", " +", tekst(h["geographic/map_projection"].attrs["projection_proj4_params"]))
    # KNMI geeft de aardstraal soms in km en soms in m; de kaart zelf is in km.
    km = 1 if float(re.search(r"\+a=([\d.]+)", p)[1]) < 100000 else 1000
    x, y = (v / km for v in Proj(p)(LON, LAT))
    kol = int(x / getal(g["geo_pixel_size_x"]) - getal(g["geo_column_offset"]))
    rij = int(y / getal(g["geo_pixel_size_y"]) - getal(g["geo_row_offset"]))
    if not (0 <= rij < getal(g["geo_number_rows"]) and 0 <= kol < getal(g["geo_number_columns"])):
        raise ValueError(f"park valt buiten de radarkaart: rij {rij}, kolom {kol}")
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


def tijd(bestand):
    return datetime.strptime(re.search(r"(\d{12})", bestand)[1], "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def main():
    if not KOP["Authorization"]:
        sys.exit("KNMI_SLEUTEL ontbreekt; de site werkt zonder radar op het weermodel.")
    # Metingen: vul ook gaten van de afgelopen drie uur op.
    sinds = (datetime.now(timezone.utc) - timedelta(hours=3, minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
    al = {datetime.fromisoformat(r["tijd"]) for r in lees("radar", {"select": "tijd", "tijd": f"gte.{sinds}"})}
    nieuw = []
    for f in lijst("nl_rdr_data_rtcor_5m", "1.0", 36):
        if tijd(f) in al:
            continue
        try:
            with haal("nl_rdr_data_rtcor_5m", "1.0", f) as h:
                mm = regen(h, 1, pixel(h))
            if mm is not None:
                nieuw.append({"tijd": tijd(f).isoformat(), "mm": mm})
        except Exception as e:  # één kapot bestand mag de rest niet tegenhouden
            print("overgeslagen:", f, e)
    if nieuw:
        schrijf("radar", nieuw)
    # Verwachting: 25 beelden, van +0 tot +120 minuten. Beeld 1 is het verleden.
    f = lijst("radar_forecast", "2.0", 1)[0]
    with haal("radar_forecast", "2.0", f) as h:
        plek = pixel(h)
        mm = [regen(h, i, plek) or 0.0 for i in range(2, 26)]
    schrijf("nowcast", [{"id": 1, "gemaakt": tijd(f).isoformat(), "mm": mm}])
    print(f"{len(nieuw)} radarmetingen, verwachting komende 2 uur: {sum(mm):.2f} mm")


if __name__ == "__main__":
    main()
