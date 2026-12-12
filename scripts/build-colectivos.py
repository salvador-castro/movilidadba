"""
Builds public/datasets/colectivos/recorridos.json from the static GTFS feed of
the GCBA Transporte API (colectivos/feed-gtfs).

Keeps, for every route (line + ramal) and direction, its most frequent shape
(simplified) and the ordered list of stops, restricted to routes that enter CABA.

Usage:
  curl -o feed.zip "https://apitransporte.buenosaires.gob.ar/colectivos/feed-gtfs?client_id=...&client_secret=..."
  python3 scripts/build-colectivos.py feed.zip
"""

import csv
import io
import json
import math
import re
import sys
import zipfile
from collections import Counter, defaultdict

OUT = "public/datasets/colectivos/recorridos.json"
# CABA bounding box (lng/lat)
CABA = (-58.535, -34.706, -58.334, -34.527)
SIMPLIFY_M = 8


def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))


def meters(a, b):
    # Equirectangular approximation, fine at city scale
    x = (b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2)) * 111320
    y = (b[1] - a[1]) * 110540
    return math.hypot(x, y)


def seg_dist(p, a, b):
    if a == b:
        return meters(p, a)
    kx = math.cos(math.radians(p[1])) * 111320
    ky = 110540
    ax, ay, bx, by, px, py = a[0] * kx, a[1] * ky, b[0] * kx, b[1] * ky, p[0] * kx, p[1] * ky
    t = max(0, min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)))


def simplify(pts, tol):
    # Iterative Douglas-Peucker
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, idx = 0, -1
        for k in range(i + 1, j):
            d = seg_dist(pts[k], pts[i], pts[j])
            if d > best:
                best, idx = d, k
        if best > tol:
            keep[idx] = True
            stack += [(i, idx), (idx, j)]
    return [p for p, k in zip(pts, keep) if k]


def fix_text(s):
    # Some GTFS fields are UTF-8 that was decoded as Latin-1 ("EstaciÃ³n")
    s = s.strip()
    for enc in ("latin-1", "cp1252"):
        try:
            return s.encode(enc).decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    return s


def in_caba(p):
    return CABA[0] <= p[0] <= CABA[2] and CABA[1] <= p[1] <= CABA[3]


def main(feed):
    z = zipfile.ZipFile(feed)

    routes = {r["route_id"]: r for r in rows(z, "routes.txt")}

    # Most frequent shape per (route, direction) and one trip that uses it
    counts = defaultdict(Counter)
    sample_trip = {}
    headsign = {}
    for t in rows(z, "trips.txt"):
        key = (t["route_id"], t["direction_id"])
        counts[key][t["shape_id"]] += 1
        sample_trip.setdefault((key, t["shape_id"]), t["trip_id"])
        headsign.setdefault((key, t["shape_id"]), t["trip_headsign"])
    chosen = {key: c.most_common(1)[0][0] for key, c in counts.items()}
    wanted_shapes = set(chosen.values())

    shapes = defaultdict(list)
    for s in rows(z, "shapes.txt"):
        if s["shape_id"] in wanted_shapes:
            shapes[s["shape_id"]].append(
                (int(s["shape_pt_sequence"]), float(s["shape_pt_lon"]), float(s["shape_pt_lat"]))
            )

    keys = {}
    for key, shape_id in chosen.items():
        pts = [(lng, lat) for _, lng, lat in sorted(shapes[shape_id])]
        if len(pts) >= 2 and any(in_caba(p) for p in pts):
            keys[key] = (shape_id, pts)
    trip_of = {sample_trip[(key, sid)]: key for key, (sid, _) in keys.items()}

    print(f"{len(keys)} recorridos en CABA; leyendo stop_times…", file=sys.stderr)
    seqs = defaultdict(list)
    for st in rows(z, "stop_times.txt"):
        if st["trip_id"] in trip_of:
            seqs[st["trip_id"]].append((int(st["stop_sequence"]), st["stop_id"]))

    stops = {s["stop_id"]: s for s in rows(z, "stops.txt")}

    out = []
    for trip_id, key in trip_of.items():
        shape_id, pts = keys[key]
        coords = [(round(x, 5), round(y, 5)) for x, y in simplify(pts, SIMPLIFY_M)]
        # Stops in order, each tied to the nearest shape vertex moving forward only
        paradas = []
        cursor = 0
        for _, sid in sorted(seqs.get(trip_id, [])):
            s = stops.get(sid)
            if not s:
                continue
            p = (float(s["stop_lon"]), float(s["stop_lat"]))
            window = range(cursor, len(coords))
            # First close vertex ahead; a global minimum could jump to the
            # return leg of a loop route
            near = next((i for i in window if meters(p, coords[i]) <= 60), None)
            if near is not None:
                # Settle on the local minimum around that first hit
                while near + 1 < len(coords) and meters(p, coords[near + 1]) < meters(p, coords[near]):
                    near += 1
                idx = near
            else:
                idx = min(window, key=lambda i: meters(p, coords[i]))
            cursor = idx
            paradas.append([round(p[0], 5), round(p[1], 5), fix_text(s["stop_name"]), idx])
        if len(paradas) < 2:
            continue
        r = routes[key[0]]
        short = r["route_short_name"]
        m = re.match(r"\d+", short)
        linea = str(int(m.group())) if m else short
        out.append({
            "id": f"{key[0]}-{key[1]}",
            "linea": linea,
            "ramal": fix_text(r["route_desc"]),
            "sentido": int(key[1]),
            "destino": fix_text(headsign[(key, shape_id)]),
            "coords": coords,
            "paradas": paradas,
        })

    out.sort(key=lambda r: (int(r["linea"]) if r["linea"].isdigit() else 9999, r["id"]))
    with open(OUT, "w") as f:
        json.dump({"recorridos": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} recorridos -> {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1])
