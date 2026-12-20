"""
Jyotish Mitra round 23 — compare our engine with PyJHora, on YOUR PC only.

PyJHora is under the AGPL licence. This script only *uses* it on your own
computer to compare numbers. Never copy PyJHora's code, tables or text into
Skrim, and never add it to the server or the app.

Usage (see README.md):
    python crosscheck.py births.csv ours.json
Writes report.csv and prints a short summary.
"""
import csv
import json
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

try:
    from jhora import utils
    from jhora.panchanga import drik
except ImportError:
    sys.exit("PyJHora isn't installed here. Run:  python -m pip install PyJHora")

PLANETS = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"]
# How far apart (in arc-minutes) still counts as the same.
TOLERANCE = {"default": 1.0, "moon": 2.0, "rahu": 3.0, "ketu": 3.0, "lagna": 3.0}


def their_positions(date, time, lat, lon, zone):
    y, m, d = (int(x) for x in date.split("-"))
    hh, mm = (int(x) for x in time.split(":"))
    offset = datetime(y, m, d, hh, mm, tzinfo=ZoneInfo(zone)).utcoffset().total_seconds() / 3600
    drik.set_ayanamsa_mode("LAHIRI")
    jd = utils.julian_day_number((y, m, d), (hh, mm, 0))
    place = drik.Place("birth", lat, lon, offset)
    # Each entry: [planet number 0..8, (sign 0..11, degrees in sign)]
    positions = drik.dhasavarga(jd, place, divisional_chart_factor=1)
    planets = {}
    for p, (sign, deg) in positions:
        if isinstance(p, int) and 0 <= p <= 8:
            planets[PLANETS[p]] = sign * 30 + deg
    asc = drik.ascendant(jd, place)
    lagna = asc[0] * 30 + asc[1]
    return planets, lagna


def arcmin(a, b):
    d = (a - b + 540) % 360 - 180
    return abs(d) * 60


def main():
    if len(sys.argv) < 3:
        sys.exit("Usage: python crosscheck.py births.csv ours.json")
    births = list(csv.DictReader(open(sys.argv[1], encoding="utf-8")))
    ours = {o["label"]: o for o in json.load(open(sys.argv[2], encoding="utf-8"))}
    rows = []
    bad = 0
    for b in births:
        o = ours.get(b["label"])
        if not o or o.get("error"):
            print(f"{b['label']}: our engine gave no chart ({o and o.get('error')})")
            continue
        try:
            planets, lagna = their_positions(b["date"], b["time"], float(b["latitude"]), float(b["longitude"]), b["timeZone"])
        except Exception as e:  # PyJHora versions name things differently
            print(f"{b['label']}: PyJHora failed ({e}). See README, 'If PyJHora fails'.")
            continue
        for name in PLANETS + ["lagna"]:
            ours_v = o["lagna"] if name == "lagna" else o["planets"].get(name)
            theirs_v = lagna if name == "lagna" else planets.get(name)
            if ours_v is None or theirs_v is None:
                continue
            diff = arcmin(ours_v, theirs_v)
            ok = diff <= TOLERANCE.get(name, TOLERANCE["default"])
            same_sign = int(ours_v // 30) == int(theirs_v // 30)
            bad += 0 if ok else 1
            rows.append([b["label"], name, f"{ours_v:.4f}", f"{theirs_v:.4f}", f"{diff:.2f}", "ok" if ok else "CHECK", "same" if same_sign else "DIFFERENT SIGN"])
    with open("report.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["birth", "point", "ours (deg)", "pyjhora (deg)", "difference (arc-min)", "result", "sign"])
        w.writerows(rows)
    print(f"Compared {len(rows)} positions; {bad} need checking. Details in report.csv")


if __name__ == "__main__":
    main()
