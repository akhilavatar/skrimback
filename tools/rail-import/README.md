# Skrim Rail data tools

Run these from the skrimback folder on your computer with `npx tsx`. They are
not part of the app image. None of them scrapes NTES, IRCTC or any Railways
site; they only read files you downloaded from open sources.

## 1. Timetable (round 1): `import.ts`

Sources, best first:

| Source | Licence | Notes |
|---|---|---|
| Your own corrected JSON (`--format own`) | Yours | Use for fixes and anything licensed. |
| data.gov.in "Indian Railways Train Time Table" CSV (`--format gov-csv`) | Government Open Data License - India (commercial use allowed with credit). Confirm on the file's page before use. | No run days in the file, so every train is marked "every day, not checked". |
| datameet/railways `stations.json`, `trains.json`, `schedules.json` (`--format datameet`) | CC0 | About 2016, so old. Good for station places and as a seed. |

Order that works well: datameet first (station places), then the data.gov.in
CSV (newer times), then your own corrections. Each import replaces only the
trains in that file.

```
# check a file first: writes rail-import-report.json next to it
npx tsx tools/rail-import/import.ts --format gov-csv --file ./rail-data/timetable.csv \
  --source-id govin-timetable --source-name "Indian Railways Train Time Table (data.gov.in)" \
  --licence "Government Open Data License - India" \
  --attribution "Timetable: Open Government Data (OGD) Platform India" --version 2026-01 --dry-run

# then write it as an SQL file and load it into the local Docker database
npx tsx tools/rail-import/import.ts ...same flags... --sql-out ./rail-data/timetable.sql
docker compose -f docker-compose.local.yml exec -T postgres psql -U skrimchat -d skrimchat_signaling < ./rail-data/timetable.sql
```

Or, with a database you can reach directly, leave out `--sql-out` and set
`DATABASE_URL` (add `PGSSLMODE=no-verify` for the production database).

The report lists every problem: trains dropped (times going backwards,
impossible speeds, fewer than 2 stops) and warnings (stations without a map
place, unknown run days, fast sections). Fix what you can in your own JSON and
import it last.
