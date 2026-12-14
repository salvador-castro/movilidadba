"""
Headway per time band, shared by build-colectivos.py and build-trenes.py.

Bands (Buenos Aires local time; src/lib/frecuencias.ts picks the current one):
  pico   weekdays 7-10 h and 17-20 h
  valle  weekdays 6-7 h, 10-17 h and 20-22 h
  noche  every day 22-6 h (computed from the weekday timetable)
  finde  Saturdays and Sundays 6-22 h

Input: departure times from the first stop, in minutes since the service day's
midnight (GTFS allows >= 1440 for after-midnight trips). The interval of a band
is the median gap between consecutive departures whose later departure falls in
that band. Gaps longer than MAX_GAP are breaks in service, not a headway.
"""

from collections import defaultdict
from statistics import median

FRANJAS = ("pico", "valle", "noche", "finde")
MAX_GAP = 120


def minutos(hhmmss):
    h, m, *_ = hhmmss.split(":")
    return int(h) * 60 + int(m)


def _gaps(deps):
    xs = sorted(set(deps))
    return [(b, b - a) for a, b in zip(xs, xs[1:]) if 0 < b - a <= MAX_GAP]


def _franja_habil(t):
    t %= 1440
    if t >= 22 * 60 or t < 6 * 60:
        return "noche"
    if 7 * 60 <= t < 10 * 60 or 17 * 60 <= t < 20 * 60:
        return "pico"
    return "valle"


def intervalos(habil, sabado=(), domingo=()):
    """{"pico": 8, "valle": 12, ...} in whole minutes; bands without service are left out."""
    buckets = defaultdict(list)
    for t, gap in _gaps(habil):
        buckets[_franja_habil(t)].append(gap)
    for deps in (sabado, domingo):
        for t, gap in _gaps(deps):
            if 6 * 60 <= t % 1440 < 22 * 60:
                buckets["finde"].append(gap)
    return {f: max(1, round(median(buckets[f]))) for f in FRANJAS if buckets.get(f)}
