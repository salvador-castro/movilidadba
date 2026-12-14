"""
Builds train and premetro datasets from OpenStreetMap (Overpass API):

  public/datasets/trenes/recorridos.json   ramales (per direction) with ordered stations, for routing
  public/datasets/trenes/red.geojson       one line per ramal, colored by line, for the map
  public/datasets/trenes/estaciones.geojson
  public/datasets/premetro/red.geojson     subte-style network ("Linea P") so it can be combined with the E
  public/datasets/premetro/estaciones.geojson

Each ramal also gets its headway per time band ("frecuencia", see
scripts/franjas.py). The official timetables in data/frecuencias-trenes.json
(scripts/build-frecuencias-trenes.py) come first; the 2020 BA Data trains GTFS
(https://data.buenosaires.gob.ar/dataset/trenes-gtfs) only fills ramales or
bands the table lacks. "frecuenciaOficial" marks ramales taken from the table.
Ramales in neither get no headway, and the API falls back to a fixed wait.

Usage:
  python3 scripts/build-trenes.py              # queries Overpass directly
  python3 scripts/build-trenes.py osm.json     # or a saved Overpass response
                                               # (print the query with --query)
  ... --gtfs trenes-gtfs.zip                   # add headways from the GTFS
  python3 scripts/build-trenes.py --solo-frecuencias trenes-gtfs.zip
                                               # only refresh headways in recorridos.json
"""

import csv
import io
import json
import math
import os
import re
import sys
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from franjas import intervalos, minutos  # noqa: E402

OVERPASS = "https://overpass-api.de/api/interpreter"
BBOX = "-35.2,-59.2,-34.2,-58.0"
SIMPLIFY_M = 8

# Not verified against official branding: distinct colors per line for legibility
LINE_COLORS = {
    "Mitre": "#006eb6",
    "Sarmiento": "#00a651",
    "Roca": "#00aeef",
    "San Martín": "#e85d9a",
    "Belgrano Sur": "#8b6a3e",
    "Belgrano Norte": "#c62828",
    "Urquiza": "#6a1b9a",
    "Tren de la Costa": "#0d9488",
}
PREMETRO_COLOR = "#F38733"  # OSM colour tag of the Premetro E2 routes

RECORRIDOS = "public/datasets/trenes/recorridos.json"
OFICIALES = "data/frecuencias-trenes.json"

# OSM ramal (line, ramal) -> (route_id, direction_id) in the trains GTFS.
# direction_id 0 runs from the first terminal of route_long_name to the second.
GTFS_RAMALES = {
    ("Mitre", "Retiro → Tigre"): ("5", "0"),
    ("Mitre", "Tigre → Retiro"): ("5", "1"),
    ("Mitre", "Retiro → Bartolomé Mitre"): ("7", "0"),
    ("Mitre", "Bartolomé Mitre → Retiro"): ("7", "1"),
    ("Mitre", "Retiro → José León Suárez"): ("9", "0"),
    ("Mitre", "José León Suárez → Retiro"): ("9", "1"),
    ("Mitre", "Victoria → Los Cardales"): ("33", "0"),
    ("Mitre", "Los Cardales → Victoria"): ("33", "1"),
    ("Mitre", "Villa Ballester → Zárate"): ("35", "0"),
    ("Mitre", "Zárate → Villa Ballester"): ("35", "1"),
    ("Roca", "Constitución → La Plata"): ("11", "0"),
    ("Roca", "La Plata → Constitución"): ("11", "1"),
    ("Roca", "Constitución → Alejandro Korn"): ("17", "0"),
    ("Roca", "Alejandro Korn → Constitución"): ("17", "1"),
    ("Roca", "Constitución → Ezeiza"): ("19", "0"),
    ("Roca", "Ezeiza → Constitución"): ("19", "1"),
    ("Roca", "Constitución → Cañuelas"): ("43", "0"),
    ("Roca", "Cañuelas → Constitución"): ("43", "1"),
    ("Roca", "Ezeiza → Cañuelas"): ("37", "0"),
    ("Roca", "Cañuelas → Ezeiza"): ("37", "1"),
    ("Roca", "Cañuelas → Monte"): ("49", "0"),
    ("Roca", "Monte → Cañuelas"): ("49", "1"),
    ("Roca", "Alejandro Korn → Chascomús"): ("57", "0"),
    ("Roca", "Chascomús → Alejandro Korn"): ("57", "1"),
    ("Roca", "Bosques → Gutiérrez"): ("29", "0"),
    ("Roca", "Gutiérrez → Bosques"): ("29", "1"),
    ("Sarmiento", "Once → Moreno"): ("1", "0"),
    ("Sarmiento", "Moreno → Once"): ("1", "1"),
    ("Sarmiento", "Moreno → Mercedes"): ("51", "0"),
    ("Sarmiento", "Mercedes → Moreno"): ("51", "1"),
    ("Sarmiento", "Merlo → Lobos"): ("53", "0"),
    ("Sarmiento", "Lobos → Merlo"): ("53", "1"),
    ("San Martín", "Retiro → Doctor Cabred"): ("65", "0"),
    ("San Martín", "Doctor Cabred → Retiro"): ("65", "1"),
    ("Belgrano Sur", "Doctor Antonio Sáenz → González Catán"): ("25", "0"),
    ("Belgrano Sur", "González Catán → Doctor Antonio Sáenz"): ("25", "1"),
    ("Belgrano Sur", "Tapiales → Marinos del Crucero General Belgrano"): ("21", "0"),
    ("Belgrano Sur", "Marinos del Crucero General Belgrano → Tapiales"): ("21", "1"),
    ("Tren de la Costa", "Avenida Maipú → Delta"): ("41", "0"),
    ("Tren de la Costa", "Delta → Avenida Maipú"): ("41", "1"),
}

QUERY = f"""
[out:json][timeout:180];
rel["route"~"^(train|light_rail|tram)$"]["name"~"^(Línea|Tren de la Costa|Premetro)"]({BBOX});
out geom;
node(r);
out tags;
node["railway"~"^(station|halt|tram_stop)$"]({BBOX});
out tags center;
"""


def fetch():
    body = urllib.parse.urlencode({"data": QUERY}).encode()
    req = urllib.request.Request(OVERPASS, data=body, headers={"User-Agent": "MovilidadBA build script"})
    with urllib.request.urlopen(req, timeout=240) as r:
        return json.load(r)["elements"]


def meters(a, b):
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


def chain(ways):
    """Join a relation's ordered track ways into one line, flipping ways as needed."""
    line = []
    for w in ways:
        if not line:
            line = list(w)
            continue
        end = line[-1]
        if meters(end, w[-1]) < meters(end, w[0]):
            w = w[::-1]
        # The first way may itself be backwards: fix it when the second way attaches to its start
        if len(line) == len(ways[0]) and meters(line[0], w[0]) < meters(end, w[0]) and meters(line[0], w[0]) < 1:
            line.reverse()
        line += w[1:] if meters(line[-1], w[0]) < 1 else w
    return line


def parse_name(name):
    """'Línea Mitre: Retiro → Tigre' -> ('Mitre', 'Retiro → Tigre')"""
    head, _, ramal = name.partition(":")
    head = head.strip()
    if head.startswith("Premetro"):
        linea = "Premetro"
    elif head.startswith("Tren de la Costa"):
        linea = "Tren de la Costa"
    else:
        linea = re.sub(r"^Línea\s+", "", head)
        linea = re.sub(r"\s+-\s+.*$", "", linea)  # "Roca - Rápido" -> "Roca"
    return linea, ramal.strip() or head


def frecuencias_gtfs(path):
    """(route_id, direction_id) -> headways per band.

    Measured at the station most trips of the route and direction call at: short
    services and trips from two origins (Mercedes and Luján) would otherwise
    interleave first-stop departures into a made-up headway."""
    z = zipfile.ZipFile(path)

    def rows(name):
        with z.open(name) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))

    cal = list(rows("calendar.txt"))
    print("GTFS vigente " + ", ".join(sorted({f"{c['start_date']}-{c['end_date']}" for c in cal})), file=sys.stderr)
    tipos = {
        c["service_id"]: [t for t, col in (("habil", "monday"), ("sabado", "saturday"), ("domingo", "sunday")) if c[col] == "1"]
        for c in cal
    }
    trips = {t["trip_id"]: t for t in rows("trips.txt")}
    paso = defaultdict(dict)  # trip -> stop -> departure minutes
    for st in rows("stop_times.txt"):
        paso[st["trip_id"]][st["stop_id"]] = minutos(st["departure_time"] or st["arrival_time"])
    por_ruta = defaultdict(list)
    for tid, tr in trips.items():
        if tid in paso:
            por_ruta[(tr["route_id"], tr["direction_id"])].append(tid)
    deps = defaultdict(lambda: defaultdict(list))
    for key, tids in por_ruta.items():
        cuenta = defaultdict(int)
        for tid in tids:
            for sid in paso[tid]:
                cuenta[sid] += 1
        hub = max(sorted(cuenta), key=cuenta.get)
        for tid in tids:
            if hub in paso[tid]:
                for tipo in tipos.get(trips[tid]["service_id"], []):
                    deps[key][tipo].append(paso[tid][hub])
    return {k: intervalos(v["habil"], v["sabado"], v["domingo"]) for k, v in deps.items()}


def frecuencias_oficiales():
    """(line, ramal) -> headways per band from the official timetables table."""
    out = defaultdict(dict)
    if os.path.exists(OFICIALES):
        with open(OFICIALES) as f:
            for fila in json.load(f)["filas"]:
                out[(fila["linea"], fila["ramal"])][fila["franja"]] = fila["intervalo"]
    return out


def add_frecuencias(recorridos, gtfs_path):
    frec = frecuencias_gtfs(gtfs_path) if gtfs_path else {}
    oficiales = frecuencias_oficiales()
    for it in recorridos:
        it.pop("frecuencia", None)
        it.pop("frecuenciaOficial", None)
        key = (it["linea"], it["ramal"])
        f = {**frec.get(GTFS_RAMALES.get(key), {}), **oficiales.get(key, {})}
        if f:
            it["frecuencia"] = {k: f[k] for k in ("pico", "valle", "noche", "finde") if k in f}
            if key in oficiales:
                it["frecuenciaOficial"] = True
        else:
            print(f"  sin frecuencia: {it['linea']} {it['ramal']}", file=sys.stderr)


def write_recorridos(recorridos):
    with open(RECORRIDOS, "w") as f:
        json.dump({"recorridos": recorridos}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(recorridos)} recorridos de tren", file=sys.stderr)


def main(osm_path=None, gtfs_path=None):
    if osm_path:
        with open(osm_path) as f:
            elements = json.load(f)["elements"]
    else:
        elements = fetch()
    rels = [e for e in elements if e["type"] == "relation"]
    node_tags = {e["id"]: e.get("tags", {}) for e in elements if e["type"] == "node"}
    stations = [
        ((e.get("center") or e).get("lon"), (e.get("center") or e).get("lat"), e["tags"]["name"])
        for e in elements
        if e["type"] == "node"
        and "name" in e.get("tags", {})
        and e["tags"].get("railway") in ("station", "halt", "tram_stop")
        and (e.get("center") or e).get("lat") is not None
    ]

    def station_name(p):
        best = min(stations, key=lambda s: meters(p, (s[0], s[1])), default=None)
        return best[2] if best and meters(p, (best[0], best[1])) < 400 else None

    recorridos, premetro = [], []
    for r in rels:
        name = r["tags"].get("name", "")
        if "Circuito" in name:
            continue  # loop services duplicate other ramales and confuse direction
        linea, ramal = parse_name(name)
        ways = [
            [(p["lon"], p["lat"]) for p in m["geometry"]]
            for m in r["members"]
            if m["type"] == "way" and m["role"] in ("", "forward", "backward") and m.get("geometry")
        ]
        if not ways:
            continue
        coords = [(round(x, 5), round(y, 5)) for x, y in simplify(chain(ways), SIMPLIFY_M)]

        paradas, cursor = [], 0
        for m in r["members"]:
            if m["type"] != "node" or not m["role"].startswith("stop"):
                continue
            p = (m["lon"], m["lat"])
            # Canonical station name first: stop/platform nodes can be named
            # per direction ("Villa Rosa a Retiro")
            tags = node_tags.get(m["ref"], {})
            canonical = tags.get("railway") in ("station", "halt", "tram_stop")
            nombre = (tags.get("name") if canonical else None) or station_name(p) or tags.get("name")
            if nombre and nombre.isupper():
                nombre = nombre.title()  # a few OSM names are all caps ("LACROZE")
            if not nombre or (paradas and paradas[-1][2] == nombre):
                continue
            window = range(cursor, len(coords))
            near = next((i for i in window if meters(p, coords[i]) <= 150), None)
            if near is not None:
                while near + 1 < len(coords) and meters(p, coords[near + 1]) < meters(p, coords[near]):
                    near += 1
                idx = near
            else:
                idx = min(window, key=lambda i: meters(p, coords[i]))
            cursor = idx
            paradas.append([round(p[0], 5), round(p[1], 5), nombre, idx])
        if len(paradas) < 2:
            print(f"  sin paradas: {name}", file=sys.stderr)
            continue

        item = {
            "id": str(r["id"]),
            "linea": linea,
            "ramal": ramal,
            "destino": paradas[-1][2],
            "color": PREMETRO_COLOR if linea == "Premetro" else LINE_COLORS.get(linea, "#2dd4bf"),
            "coords": coords,
            "paradas": paradas,
        }
        (premetro if linea == "Premetro" else recorridos).append(item)

    def one_per_ramal(items):
        # Both directions share the track: draw each ramal once
        seen, out = set(), []
        for it in items:
            key = (it["linea"], frozenset((it["paradas"][0][2], it["paradas"][-1][2])))
            if key not in seen:
                seen.add(key)
                out.append(it)
        return out

    def estaciones(items, props):
        out = {}
        for it in items:
            for lng, lat, nombre, _ in it["paradas"]:
                out.setdefault((it["linea"], nombre), (lng, lat, it))
        return [
            {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lng, lat]}, "properties": props(nombre, it)}
            for (_, nombre), (lng, lat, it) in out.items()
        ]

    def write(path, features):
        with open(path, "w") as f:
            json.dump({"type": "FeatureCollection", "features": features}, f, ensure_ascii=False, separators=(",", ":"))
        print(f"{len(features)} -> {path}", file=sys.stderr)

    recorridos.sort(key=lambda x: (x["linea"], x["ramal"]))
    add_frecuencias(recorridos, gtfs_path)
    write_recorridos(recorridos)

    write("public/datasets/trenes/red.geojson", [
        {"type": "Feature", "geometry": {"type": "LineString", "coordinates": it["coords"]},
         "properties": {"linea": it["linea"], "ramal": it["ramal"], "color": it["color"]}}
        for it in one_per_ramal(recorridos)
    ])
    write("public/datasets/trenes/estaciones.geojson", estaciones(
        recorridos, lambda nombre, it: {"nombre": nombre, "linea": it["linea"], "ramal": it["ramal"], "color": it["color"]},
    ))
    # Premetro in the subte format: "Linea P" network + stations with linea "P"
    write("public/datasets/premetro/red.geojson", [
        {"type": "Feature", "geometry": {"type": "LineString", "coordinates": it["coords"]},
         "properties": {"nombre": "Linea P", "ramal": it["ramal"]}}
        for it in one_per_ramal(premetro)
    ])
    write("public/datasets/premetro/estaciones.geojson", estaciones(
        premetro, lambda nombre, it: {"estacion": nombre, "linea": "P"},
    ))


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--query" in args:
        print(QUERY)
    elif "--solo-frecuencias" in args:
        with open(RECORRIDOS) as f:
            existentes = json.load(f)["recorridos"]
        add_frecuencias(existentes, args[args.index("--solo-frecuencias") + 1])
        write_recorridos(existentes)
    else:
        gtfs = None
        if "--gtfs" in args:
            i = args.index("--gtfs")
            gtfs = args[i + 1]
            del args[i : i + 2]
        main(args[0] if args else None, gtfs)
