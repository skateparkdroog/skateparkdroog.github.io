"""Kijkt of straten op webcams rond het Museumplein nat zijn. Slaat alleen een kans op, nooit beelden."""
import io, os, sys
from datetime import datetime, timedelta, timezone
import requests
from PIL import Image, ImageStat
from supa import schrijf

SLEUTEL = os.environ.get("WINDY_SLEUTEL", "")
STRAAL_KM = 8
OVERSLAAN = {"1508623861"}  # haven aan het IJ: bijna alleen water
NAT = ["a webcam photo of a wet street with shiny reflections after rain", "a webcam photo of wet pavement in the rain"]
DROOG = ["a webcam photo of a dry street", "a webcam photo of dry pavement on a dry day"]
GEEN = ["a webcam photo of only water or sky", "a webcam photo of an indoor room", "a blurry or black image"]


def bruikbaar(cam, nu):
    laatst = datetime.fromisoformat(cam["lastUpdatedOn"].replace("Z", "+00:00"))
    return cam.get("status") == "active" and nu - laatst < timedelta(minutes=45) and cam.get("images", {}).get("current", {}).get("preview")


def kans_nat(scores):
    """Kans op nat, of None als er geen straat te zien is."""
    n, d = len(NAT), len(DROOG)
    nat, droog, geen = sum(scores[:n]), sum(scores[n:n + d]), sum(scores[n + d:])
    return None if geen > 0.5 else round(nat / (nat + droog), 3)


def main():
    if not SLEUTEL:
        sys.exit("WINDY_SLEUTEL ontbreekt; de site werkt zonder webcams.")
    nu = datetime.now(timezone.utc)
    r = requests.get("https://api.windy.com/webcams/api/v3/webcams", timeout=30, headers={"x-windy-api-key": SLEUTEL},
                     params={"nearby": f"52.3573,4.8816,{STRAAL_KM}", "include": "images", "limit": 25})
    r.raise_for_status()
    beelden = []
    for cam in r.json()["webcams"]:
        try:
            if str(cam["webcamId"]) in OVERSLAAN or not bruikbaar(cam, nu):
                continue
            b = requests.get(cam["images"]["current"]["preview"], timeout=30)
            b.raise_for_status()
            beeld = Image.open(io.BytesIO(b.content)).convert("RGB")
            if ImageStat.Stat(beeld.convert("L")).mean[0] > 55:  # te donker zegt niets
                beelden.append((str(cam["webcamId"]), beeld))
        except Exception as e:
            print("overgeslagen:", cam.get("webcamId"), e)
    if not beelden:
        print("geen bruikbare webcams nu")
        return
    import torch
    from transformers import CLIPModel, CLIPProcessor
    naam = "openai/clip-vit-base-patch32"
    model, proc = CLIPModel.from_pretrained(naam), CLIPProcessor.from_pretrained(naam)
    with torch.no_grad():
        uit = model(**proc(text=NAT + DROOG + GEEN, images=[b for _, b in beelden], return_tensors="pt", padding=True))
    rijen = [{"tijd": nu.isoformat(), "cam": c, "kans_nat": k}
             for (c, _), s in zip(beelden, uit.logits_per_image.softmax(1).tolist()) if (k := kans_nat(s)) is not None]
    if rijen:
        schrijf("webcams", rijen)
    print(f"{len(rijen)} van {len(beelden)} webcams tonen een straat:", [x["kans_nat"] for x in rijen])


if __name__ == "__main__":
    main()
