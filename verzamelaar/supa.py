import os, requests

URL, SLEUTEL = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_GEHEIM", "")
KOP = {"apikey": SLEUTEL, "Content-Type": "application/json"}
if SLEUTEL.startswith("eyJ"):  # oude soort sleutel
    KOP["Authorization"] = "Bearer " + SLEUTEL


def schrijf(tabel, rijen):
    r = requests.post(f"{URL}/rest/v1/{tabel}", json=rijen, timeout=30,
                      headers={**KOP, "Prefer": "resolution=merge-duplicates,return=minimal"})
    r.raise_for_status()


def lees(tabel, vraag):
    r = requests.get(f"{URL}/rest/v1/{tabel}", params=vraag, headers=KOP, timeout=30)
    r.raise_for_status()
    return r.json()
