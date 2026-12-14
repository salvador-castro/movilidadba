"""
Builds public/datasets/barrios/barrios.json: limits of the 48 CABA
neighbourhoods (EPOK, the same source "Cómo llego" uses) plus one label point
per neighbourhood. Served as a static file so the first visit does not depend
on EPOK or a cold serverless function.

Usage:
  python3 scripts/build-barrios.py
"""

import json
import os
import re
import subprocess

EPOK = "https://epok.buenosaires.gob.ar/getGeoLayer/?categoria=barrios&formato=geojson&srid=4326"
OUT = "public/datasets/barrios/barrios.json"
MINUSCULAS = {"De", "Del", "La", "Las", "Los", "Y", "E", "El"}


def prolijo(s):
    """'VILLA GRAL. MITRE' -> 'Villa Gral. Mitre' (same rules as prolijo() in src/lib/usig.ts)."""
    if s != s.upper():
        return s
    s = re.sub(r"(^|[\s(./-])(\w)", lambda m: m.group(1) + m.group(2).upper(), s.lower())
    s = re.sub(r"\b\w+\b", lambda m: m.group().lower() if m.group() in MINUSCULAS else m.group(), s)
    return s[:1].upper() + s[1:]


def centroide(g):
    """Area centroid of the largest outer ring (label position)."""
    anillos = [g["coordinates"][0]] if g["type"] == "Polygon" else [p[0] for p in g["coordinates"]]
    mejor = (0, 0, 0)
    for r in anillos:
        a = cx = cy = 0
        for i in range(len(r)):
            (x0, y0), (x1, y1) = r[i - 1][:2], r[i][:2]
            f = x0 * y1 - x1 * y0
            a += f
            cx += (x0 + x1) * f
            cy += (y0 + y1) * f
        if abs(a) > abs(mejor[0]):
            mejor = (a, cx / (3 * a), cy / (3 * a))
    return [round(mejor[1], 6), round(mejor[2], 6)]


def main():
    raw = subprocess.run(["curl", "-fsSL", "-m", "60", "-A", "Mozilla/5.0", EPOK], check=True, capture_output=True).stdout
    txt = raw.decode("utf-8").strip()
    if txt.startswith("(") and txt.endswith(")"):
        txt = txt[1:-1]  # USIG/EPOK sometimes wrap JSON in parentheses
    features = [f for f in json.loads(txt)["features"] if f.get("geometry")]
    if len(features) < 40:
        raise SystemExit(f"EPOK devolvió {len(features)} barrios")
    limites = [
        {"type": "Feature", "geometry": f["geometry"], "properties": {"nombre": prolijo(str(f["properties"].get("Nombre", "")))}}
        for f in features
    ]
    etiquetas = [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": centroide(f["geometry"])}, "properties": f["properties"]}
        for f in limites
    ]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as out:
        json.dump(
            {"limites": {"type": "FeatureCollection", "features": limites}, "etiquetas": {"type": "FeatureCollection", "features": etiquetas}},
            out,
            ensure_ascii=False,
            separators=(",", ":"),
        )
    print(f"{len(limites)} barrios -> {OUT}")


if __name__ == "__main__":
    main()
