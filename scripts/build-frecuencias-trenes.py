"""
Builds data/frecuencias-trenes.json: headway per line, ramal and time band
(scripts/franjas.py) from the operators' official timetables (PDF).

The table overrides the 2020 BA Data GTFS in scripts/build-trenes.py; the GTFS
only fills ramales or bands the table does not cover.

Each ramal is measured at its terminal in the city (first column of the
timetable going out, last column coming back), which is where most trips of
the app start or end.

Needs curl and pdftotext (poppler). Usage:
  python3 scripts/build-frecuencias-trenes.py
"""

import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from franjas import FRANJAS, intervalos, minutos  # noqa: E402

OUT = "data/frecuencias-trenes.json"
TA = "https://www.argentina.gob.ar/sites/default/files/"

# ramal: (OSM ramal name, text after "Trenes a" / "TRENES HACIA" in the section
# header, column: "first" | "last" | index)
FUENTES = [
    {
        "linea": "Mitre",
        "operador": "Trenes Argentinos",
        "url": TA + "retiro_-_tigre_2026-03-12_-_web.pdf",
        "vigencia": "2026-03-12",
        "ramales": [("Retiro → Tigre", "Tigre", "first"), ("Tigre → Retiro", "Retiro", "last")],
    },
    {
        "linea": "Sarmiento",
        "operador": "Trenes Argentinos",
        "url": TA + "once_-_moreno_-_horarios_2026-03-09_-_web.pdf",
        "vigencia": "2026-03-09",
        "ramales": [("Once → Moreno", "Moreno", "first"), ("Moreno → Once", "Once", "last")],
    },
    {
        "linea": "Roca",
        "operador": "Trenes Argentinos",
        "url": TA + "nweb_frec_horario_plaza_constitucion_-_la_plata_12_12_2026_h_6_vs_0.pdf",
        "vigencia": "2026-12-12",
        # Trains marked BQ end at Bosques: they do not serve the La Plata ramal
        "excluir": "BQ",
        "ramales": [
            ("Constitución → La Plata", "La Plata", "first"),
            ("La Plata → Constitución", "Pza. Constitución", "last"),
        ],
    },
    {
        "linea": "San Martín",
        "operador": "Trenes Argentinos",
        "url": TA + "retiro_-_dr_cabred_-_horarios_2026-12-09_v2_web.pdf",
        "vigencia": "2026-12-09",
        "ramales": [("Retiro → Doctor Cabred", "José C. Paz", "first"), ("Doctor Cabred → Retiro", "Retiro", "last")],
    },
    {
        "linea": "Belgrano Sur",
        "operador": "Trenes Argentinos",
        "url": TA + "dr_saenz_-_g_catan_-_tapiales_-_marinos_-_horarios_2026-05-25_-_web.pdf",
        "vigencia": "2026-05-25",
        # Every cell holds a time, "----" or ">>>": count tokens instead of
        # character offsets, which drift in this PDF's single-spaced layout
        "por_indice": True,
        # Special timetable for works, in force since 2026-05-25: the M. C. G.
        # Belgrano ramal runs only from Tapiales (as the OSM ramal already does).
        # Review when the works end.
        "revisar": "Diagrama especial por obras vigente desde el 25/05/2026: "
        "el ramal M. C. G. Belgrano sale desde Tapiales. Revisar cuando termine la obra.",
        "ramales": [
            ("Doctor Antonio Sáenz → González Catán", "G. Catán", "first"),
            ("González Catán → Doctor Antonio Sáenz", "Tapiales / Dr. A. Sáenz", "last"),
            # Columns 13.. are the M. C. G. Belgrano branch (Aldo Bonzi → Marinos)
            ("Tapiales → Marinos del Crucero General Belgrano", "G. Catán", 13),  # Aldo Bonzi
            ("Marinos del Crucero General Belgrano → Tapiales", "Tapiales / Dr. A. Sáenz", "first"),
        ],
    },
    {
        "linea": "Tren de la Costa",
        "operador": "Trenes Argentinos",
        "url": TA + "tren_de_la_costa_-_horarios_2026-01-02_-_web.pdf",
        "vigencia": "2026-01-02",
        "ramales": [("Avenida Maipú → Delta", "Delta", "first"), ("Delta → Avenida Maipú", "Av. Maipú", "last")],
    },
    {
        "linea": "Belgrano Norte",
        "operador": "Ferrovías",
        "url": "https://ferrovias.com.ar/wp-content/uploads/2026/06/Mural-H21-web-completo.pdf",
        "vigencia": "2026-05-19",
        "ramales": [("Retiro → Villa Rosa", "VILLA ROSA", "first"), ("Villa Rosa → Retiro", "RETIRO", "last")],
    },
    {
        "linea": "Urquiza",
        "operador": "Metrovías",
        "url": "https://metrovias.com.ar/wp-content/uploads/2026/04/Horarios-Urquiza-invierno-2026-WEB-2.pdf",
        "vigencia": "2026-03-02",
        "formato": "urquiza",
        "ramales": [("Lacroze → General Lemos", "Gral. Lemos", "first"), ("General Lemos → Lacroze", "Federico Lacroze", "first")],
    },
]

TOKEN = re.compile(r"\d{1,2}:\d{2}|-{3,}|>{3}|[A-Z]{2}\b")
HEADER = re.compile(
    r"(Lunes a viernes|LUNES A VIERNES|S[áa]bados, domingos y feriados|S[ÁáAa]BADOS|S[áa]bados"
    r"|Domingos y feriados|DOMINGOS Y FERIADOS).*?(?:Trenes a|TRENES HACIA)\s+(.+?)\s*$"
)


def dias(label):
    label = label.lower()
    if label.startswith("lunes"):
        return ["habil"]
    if "domingos" in label and label.startswith("s"):
        return ["sabado", "domingo"]
    return ["sabado"] if label.startswith("s") else ["domingo"]


def texto(path):
    return subprocess.run(["pdftotext", "-layout", path, "-"], check=True, capture_output=True, text=True).stdout


def secuencia(ts):
    """Times in row order; after-midnight trains at the end of the day get +24 h."""
    out, top = [], 0
    for t in ts:
        if t < top - 600:
            t += 1440
        top = max(top, t)
        out.append(t)
    return out


def tablas_por_tren(txt, excluir=None):
    """Timetables with one train per row: {(day, direction): [[(offset, token)], ...]} per page block."""
    bloques, actual = [], None
    for line in txt.splitlines():
        m = HEADER.search(line)
        if m:
            actual = {"dias": dias(m.group(1)), "hacia": m.group(2).strip(), "filas": []}
            bloques.append(actual)
            continue
        if actual is None or not re.match(r"^\s*\d{3,5}\s", line):
            continue
        toks = [(mt.start(), mt.group()) for mt in TOKEN.finditer(line, re.match(r"^\s*\d{3,5}", line).end())]
        if excluir and any(t == excluir for _, t in toks):
            continue
        actual["filas"].append(toks)
    return bloques


def columna(bloque, col, por_indice=False):
    """Departures of a block at the chosen column: outermost offset for first/last,
    else the index-th cluster of offsets (within 3 chars)."""
    if por_indice:
        ts = []
        for fila in bloque["filas"]:
            if fila:
                i = 0 if col == "first" else len(fila) - 1 if col == "last" else col
                if i < len(fila) and ":" in fila[i][1]:
                    ts.append(minutos(fila[i][1]))
        return ts
    offs = sorted({o for fila in bloque["filas"] for o, _ in fila})
    if col in ("first", "last") and offs:
        # Anchor on where most rows start (first) or end (last): clustering can
        # chain drifting columns, and a stray row can stick out past the rest
        borde = Counter(fila[0 if col == "first" else -1][0] for fila in bloque["filas"] if fila).most_common(1)[0][0]
        return [minutos(t) for fila in bloque["filas"] for o, t in fila if abs(o - borde) <= 4 and ":" in t]
    cols = []
    for o in offs:
        if cols and o - cols[-1][-1] <= 3:
            cols[-1].append(o)
        else:
            cols.append([o])
    if not cols:
        return []
    idx = 0 if col == "first" else len(cols) - 1 if col == "last" else col
    rango = cols[idx]
    ts = []
    for fila in bloque["filas"]:
        for o, t in fila:
            if rango[0] - 1 <= o <= rango[-1] + 1 and ":" in t:
                ts.append(minutos(t))
    return ts


def tablas_urquiza(txt):
    """Urquiza: one train per column, stations in rows; three pages for weekdays,
    two for Saturdays and one for Sundays. The first row of each table is the
    terminal's departures."""
    paginas = txt.split("\f")
    tipo_pagina = ["habil", "habil", "habil", "sabado", "sabado", "domingo"]
    bloques = []
    for pagina, tipo in zip(paginas, tipo_pagina):
        partes = re.split(r"\n\s*A Federico Lacroze\s*\n", pagina)
        for parte, hacia in zip(partes, ("Gral. Lemos", "Federico Lacroze")):
            fila = next((l for l in parte.splitlines() if re.match(r"^\s*\d{2}:\d{2}", l)), "")
            bloques.append({"dias": [tipo], "hacia": hacia, "ts": [minutos(t) for t in re.findall(r"\d{2}:\d{2}", fila)]})
    return bloques


def main():
    hoy = datetime.date.today().isoformat()
    filas = []
    with tempfile.TemporaryDirectory() as tmp:
        for f in FUENTES:
            pdf = os.path.join(tmp, "horario.pdf")
            # curl uses the system's CA store (some Python installs ship without one)
            subprocess.run(["curl", "-fsSL", "-m", "120", "-A", "Mozilla/5.0", "-o", pdf, f["url"]], check=True)
            txt = texto(pdf)
            for ramal, hacia, col in f["ramales"]:
                deps = {"habil": [], "sabado": [], "domingo": []}
                if f.get("formato") == "urquiza":
                    for b in tablas_urquiza(txt):
                        if b["hacia"].startswith(hacia):
                            for d in b["dias"]:
                                deps[d] += b["ts"]
                else:
                    for b in tablas_por_tren(txt, f.get("excluir")):
                        if b["hacia"].startswith(hacia):
                            ts = columna(b, col, f.get("por_indice", False))
                            for d in b["dias"]:
                                deps[d] += ts
                deps = {d: secuencia(ts) for d, ts in deps.items()}
                iv = intervalos(deps["habil"], deps["sabado"], deps["domingo"])
                print(f"{f['linea']:16} {ramal:50} salidas={[len(v) for v in deps.values()]} {iv}", file=sys.stderr)
                if not iv:
                    sys.exit(f"sin datos para {f['linea']} {ramal}: revisar el PDF")
                for franja in FRANJAS:
                    if franja in iv:
                        fila = {
                            "linea": f["linea"],
                            "ramal": ramal,
                            "franja": franja,
                            "intervalo": iv[franja],
                            "operador": f["operador"],
                            "fuente": f["url"],
                            "vigencia": f["vigencia"],
                            "consultado": hoy,
                        }
                        if f.get("revisar"):
                            fila["revisar"] = f["revisar"]
                        filas.append(fila)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as out:
        json.dump(
            {
                "descripcion": "Intervalo en minutos entre trenes por línea, ramal y franja "
                "(pico, valle, noche, finde: ver scripts/franjas.py), calculado de los horarios "
                "oficiales. Generado por scripts/build-frecuencias-trenes.py.",
                "filas": filas,
            },
            out,
            ensure_ascii=False,
            indent=1,
        )
        out.write("\n")
    print(f"{len(filas)} filas -> {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
