"""
Builds public/datasets/colectivos/recorridos.json from the static GTFS feed of
the GCBA Transporte API (colectivos/feed-gtfs).

Keeps, for every route (line + ramal) and direction, its most frequent shape
(simplified), the ordered list of stops and its headway per time band
("frecuencia", see scripts/franjas.py), restricted to routes that enter CABA.

Headways come from the first-stop departures of every trip on one weekday, one
Saturday and one Sunday of the feed: for each kind of day, the date with the most
active services (so holidays are not picked), nearest the middle of the feed.

Stop names where the GTFS lost a letter to "?" ("ESPA?A AV.") are repaired
against the USIG street index (callejero): each word with "?" is matched treating
"?" as Ñ/Á/É/Í/Ó/Ú/Ü, and replaced when exactly one street word fits; otherwise a
small dictionary of common names decides. A "?" after a digit is an ordinal (°).

Usage:
  curl -o feed.zip "https://apitransporte.buenosaires.gob.ar/colectivos/feed-gtfs?client_id=...&client_secret=..."
  python3 scripts/build-colectivos.py feed.zip
"""

import csv
import datetime
import io
import json
import math
import os
import re
import subprocess
import sys
import zipfile
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from franjas import intervalos, minutos  # noqa: E402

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


CALLEJERO = "https://servicios.usig.buenosaires.gob.ar/callejero?full=1"
LETRAS = "ÑÁÉÍÓÚÜ"
# Fallback when the street index has no single match
COMUNES = {
    "PE?A": "PEÑA", "NU?EZ": "NUÑEZ", "CERVI?O": "CERVIÑO", "MU?IZ": "MUÑIZ", "ACU?A": "ACUÑA",
    "IBA?EZ": "IBAÑEZ", "ESPA?A": "ESPAÑA", "CASTA?ARES": "CASTAÑARES", "PE?ALOZA": "PEÑALOZA",
    "ALBARI?O": "ALBARIÑO", "MU?OZ": "MUÑOZ", "ORDO?EZ": "ORDOÑEZ", "YA?EZ": "YAÑEZ",
    "CA?UELAS": "CAÑUELAS", "CA?ADA": "CAÑADA",
    "PI?ERO": "PIÑERO", "LOGRO?O": "LOGROÑO", "SE?OR": "SEÑOR", "NI?OS": "NIÑOS",
    "MONTA?ESES": "MONTAÑESES", "CA?ITAS": "CAÑITAS", "PABELL?N": "PABELLÓN",
}


def palabras_callejero():
    """Words of every street name in the USIG street index (served as Latin-1)."""
    raw = subprocess.run(["curl", "-fsSL", "-m", "120", CALLEJERO], check=True, capture_output=True).stdout
    calles = json.loads(raw.decode("latin-1"))
    return {w for c in calles for w in re.findall(r"[A-ZÑÁÉÍÓÚÜ]+", c[1].upper())}


class Signos:
    """Repairs words with "?" using the street index, then COMUNES."""

    def __init__(self):
        self.vocab = palabras_callejero()
        self.arreglados, self.pendientes = set(), set()
        self.cache = {}

    def palabra(self, w):
        if w not in self.cache:
            patron = re.compile("^" + re.escape(w).replace(r"\?", f"[{LETRAS}]") + "$")
            hits = {v for v in self.vocab if patron.match(v)}
            self.cache[w] = hits.pop() if len(hits) == 1 else COMUNES.get(w)
        return self.cache[w]

    def __call__(self, nombre):
        if "?" not in nombre:
            return nombre

        def sub(m):
            return self.palabra(m.group()) or m.group()

        # "HUMBERTO 1?" / "1? DE AGOSTO": an ordinal after a digit, as in the street index
        out = re.sub(r"(?<=\d)\?", "°", nombre)
        out = re.sub(r"[A-Z?]*\?[A-Z?]*", sub, out)
        (self.pendientes if "?" in out else self.arreglados).add(nombre)
        return out


def in_caba(p):
    return CABA[0] <= p[0] <= CABA[2] and CABA[1] <= p[1] <= CABA[3]


def dias_tipo(z):
    """{"habil": date, "sabado": date, "domingo": date} -> set of active service_ids."""
    activos = defaultdict(set)
    names = set(z.namelist())
    if "calendar.txt" in names:
        dias = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
        for c in rows(z, "calendar.txt"):
            d = datetime.datetime.strptime(c["start_date"], "%Y%m%d").date()
            end = datetime.datetime.strptime(c["end_date"], "%Y%m%d").date()
            while d <= end:
                if c[dias[d.weekday()]] == "1":
                    activos[d.strftime("%Y%m%d")].add(c["service_id"])
                d += datetime.timedelta(days=1)
    if "calendar_dates.txt" in names:
        for c in rows(z, "calendar_dates.txt"):
            (activos[c["date"]].add if c["exception_type"] == "1" else activos[c["date"]].discard)(c["service_id"])

    def tipo(date):
        wd = datetime.datetime.strptime(date, "%Y%m%d").weekday()
        return "sabado" if wd == 5 else "domingo" if wd == 6 else "habil"

    # Most services; ties go to the date closest to the middle of the feed, away
    # from the holiday season at its edges
    fechas = sorted(activos)
    medio = datetime.datetime.strptime(fechas[len(fechas) // 2], "%Y%m%d")

    def rango(date):
        return (len(activos[date]), -abs((datetime.datetime.strptime(date, "%Y%m%d") - medio).days))

    elegido = {}
    for date in fechas:
        t = tipo(date)
        if t not in elegido or rango(date) > rango(elegido[t]):
            elegido[t] = date
    print("días de referencia:", elegido, file=sys.stderr)
    return {t: activos[date] for t, date in elegido.items()}


def main(feed):
    z = zipfile.ZipFile(feed)

    routes = {r["route_id"]: r for r in rows(z, "routes.txt")}
    servicios = dias_tipo(z)

    # Most frequent shape per (route, direction) and one trip that uses it
    counts = defaultdict(Counter)
    sample_trip = {}
    headsign = {}
    # trip -> (route, direction), kinds of day it runs on
    corre = {}
    for t in rows(z, "trips.txt"):
        key = (t["route_id"], t["direction_id"])
        tipos = [tipo for tipo, sids in servicios.items() if t["service_id"] in sids]
        if tipos:
            corre[t["trip_id"]] = (key, tipos)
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
    salida = {}  # trip -> (first stop_sequence, departure minutes)
    for st in rows(z, "stop_times.txt"):
        tid = st["trip_id"]
        if tid in trip_of:
            seqs[tid].append((int(st["stop_sequence"]), st["stop_id"]))
        if tid in corre:
            seq = int(st["stop_sequence"])
            if tid not in salida or seq < salida[tid][0]:
                salida[tid] = (seq, minutos(st["departure_time"]))

    salidas = defaultdict(lambda: defaultdict(list))  # (route, dir) -> kind of day -> departures
    for tid, (_, t) in salida.items():
        key, tipos = corre[tid]
        for tipo in tipos:
            salidas[key][tipo].append(t)

    stops = {s["stop_id"]: s for s in rows(z, "stops.txt")}
    signos = Signos()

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
            paradas.append([round(p[0], 5), round(p[1], 5), signos(fix_text(s["stop_name"])), idx])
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
            "frecuencia": intervalos(salidas[key]["habil"], salidas[key]["sabado"], salidas[key]["domingo"]),
            "coords": coords,
            "paradas": paradas,
        })

    print(f"nombres con '?': {len(signos.arreglados)} arreglados, {len(signos.pendientes)} pendientes: {sorted(signos.pendientes)}", file=sys.stderr)
    out.sort(key=lambda r: (int(r["linea"]) if r["linea"].isdigit() else 9999, r["id"]))
    with open(OUT, "w") as f:
        json.dump({"recorridos": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} recorridos -> {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1])
