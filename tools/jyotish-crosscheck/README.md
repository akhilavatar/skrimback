# Jyotish Mitra cross-check with PyJHora (round 23)

This compares our engine's planet positions and Lagna with PyJHora's for ten
sample births. It runs **only on your own PC**. Nothing here goes into the
server or the app.

> **Licence:** PyJHora is AGPL. We only *run* it on your PC to compare
> numbers. Never copy its code, tables or text into Skrim, and never install it
> in the Skrim server.

## What you need
- Docker Desktop with Skrim running locally (`docker-compose.local.yml`).
- Python 3.10 or newer (python.org; tick "Add Python to PATH" when installing).

## Steps (Git Bash, in the `skrimback` folder)

1. Make our numbers (uses the engine already built inside the backend container):

   ```bash
   docker compose -f docker-compose.local.yml cp tools/jyotish-crosscheck signaling:/tmp/xc
   docker compose -f docker-compose.local.yml exec -T signaling node /tmp/xc/ours.mjs /tmp/xc/births.csv > tools/jyotish-crosscheck/ours.json
   ```

2. Install PyJHora in a separate Python environment (one time):

   ```bash
   cd tools/jyotish-crosscheck
   python -m venv .venv
   source .venv/Scripts/activate
   python -m pip install PyJHora
   ```

3. Compare:

   ```bash
   python crosscheck.py births.csv ours.json
   ```

   It prints how many positions need checking and writes `report.csv`
   (open it in Excel).

## Reading the result
- **ok**: within 1 arc-minute (Moon 2, Lagna and Rahu/Ketu 3).
- **CHECK**: bigger difference. Send me `report.csv`.
- **DIFFERENT SIGN**: the two programs put the point in different signs. This
  matters most.
- Rahu and Ketu: we use the *mean* node. If PyJHora uses the *true* node, they
  can differ by up to about 1.5°. That is a setting, not a mistake.
- The Lagna can differ by a few arc-minutes because of small differences in
  sidereal time; a different *sign* is what matters.

## Add your own births
Add lines to `births.csv` (date `YYYY-MM-DD`, 24-hour time, latitude and
longitude in decimals, north and east positive, an IANA time zone such as
`Asia/Kolkata`), then repeat steps 1 and 3. Please use only births you have
permission to use.

## If PyJHora fails
PyJHora renames functions between versions. If `crosscheck.py` says PyJHora
failed, run `python -m pip show PyJHora` and send me the version number.

## Files
- `births.csv`: the sample births (made up, not real people).
- `ours.mjs`: prints our engine's positions (runs inside the container).
- `crosscheck.py`: runs PyJHora and compares.
- `ours.json`, `report.csv`, `.venv/`: made by the steps above; not committed.
