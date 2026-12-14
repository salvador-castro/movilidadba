"""
Builds data/feriados.json: national holidays and non-working "puente" days of
Argentina, which src/lib/frecuencias.ts treats as Sundays when picking the
time band.

Source: ArgentinaDatos (https://argentinadatos.com), which republishes the
official calendar (argentina.gob.ar/interior/feriados-nacionales). The list is
versioned instead of queried at runtime so the band never depends on a network
call; rerun this script when the government publishes next year's calendar or
moves a holiday.

Usage:
  python3 scripts/build-feriados.py 2026 2027
"""

import datetime
import json
import subprocess
import sys

API = "https://api.argentinadatos.com/v1/feriados/{}"
OUT = "data/feriados.json"


def main(anios):
    feriados = []
    for anio in anios:
        raw = subprocess.run(["curl", "-fsSL", "-m", "30", API.format(anio)], check=True, capture_output=True).stdout
        for f in json.loads(raw):
            feriados.append({"fecha": f["fecha"], "tipo": f["tipo"], "nombre": f["nombre"]})
    feriados.sort(key=lambda f: f["fecha"])
    with open(OUT, "w") as out:
        json.dump(
            {
                "fuente": "https://api.argentinadatos.com/v1/feriados/{año} (calendario oficial de argentina.gob.ar)",
                "consultado": datetime.date.today().isoformat(),
                "anios": [int(a) for a in anios],
                "feriados": feriados,
            },
            out,
            ensure_ascii=False,
            indent=1,
        )
        out.write("\n")
    print(f"{len(feriados)} feriados -> {OUT}")


if __name__ == "__main__":
    main(sys.argv[1:] or [str(datetime.date.today().year), str(datetime.date.today().year + 1)])
