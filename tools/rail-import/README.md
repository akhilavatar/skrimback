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

Add `--places stations.json` (datameet) for station places and `--types trains.json`
(datameet) for train types. A data source whose `--version` (YYYY-MM) is more than
RAIL_OLD_DATA_MONTHS old is shown in the app as "old, please check".

## 2. Track lines (round 2): `routes.ts`

Builds one route line per train along OpenStreetMap's railway lines, so the
map and the "where is the train" maths follow the real tracks. Where tracks
are missing, that part is a straight line between stations and the route is
marked "mixed" or "straight".

```
# 1. railway lines for India (needs osmium-tool and GDAL; about 1.5 GB download)
#    https://download.geofabrik.de/asia/india.html -> india-latest.osm.pbf
osmium tags-filter india-latest.osm.pbf w/railway=rail -o india-rail.osm.pbf
ogr2ogr -f GeoJSON india-rail.geojson india-rail.osm.pbf lines

# 2. build and load (same timetable flags as the import; --trains to try a few first)
node --max-old-space-size=8192 node_modules/.bin/tsx tools/rail-import/routes.ts \
  --format gov-csv --file ./rail-data/timetable.csv --places ./rail-data/stations.json \
  --lines ./rail-data/india-rail.geojson --version 2026-12-25 --sql-out ./rail-data/routes.sql
docker compose -f docker-compose.local.yml exec -T postgres psql -U skrimchat -d skrimchat_signaling < ./rail-data/routes.sql
```

OpenStreetMap data is under the ODbL: the app shows "© OpenStreetMap
contributors". Share-alike only applies if we hand out a changed copy of the
map database itself, never to SkrimChat's code.

## 3. Base map (round 4)

The map under the route is a Protomaps PMTiles file of India, built from
OpenStreetMap, served from our own storage. No map company is paid and the
app never calls openstreetmap.org's tile servers.

```
# the pmtiles command line tool: https://github.com/protomaps/go-pmtiles/releases
# cut India out of a recent Protomaps daily build (see https://maps.protomaps.com/builds/)
pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles india.pmtiles --bbox=68,6,97.5,37.5 --maxzoom=14
```

Upload `india.pmtiles` to S3 behind CloudFront (or any HTTPS host that
answers range requests and sends CORS headers for the app's origin), then set
`RAIL_MAP_PMTILES_URL`. For place names, also host the Protomaps fonts
(github.com/protomaps/basemaps-assets, `fonts/`) and set `RAIL_MAP_GLYPHS_URL`
to `https://<host>/fonts/{fontstack}/{range}.pbf`. Credits shown in the app:
"© OpenStreetMap contributors" and "Protomaps".

## 4. Phone towers (round 14, optional)

Android phones in the SkrimChat app can send the phone tower they're on
when GPS isn't available (in a tunnel, inside a closed coach). The server
turns it into a rough place, shown as "rough place from phone towers".

1. Make a free account at opencellid.org and download `cell_towers.csv.gz`
   (the whole world; the tool keeps only Indian towers, MCC 404 and 405).
2. Load it:

```
npx tsx tools/rail-import/cells.ts --file ./rail-data/cell_towers.csv.gz --version 2026-12 --dry-run
npx tsx tools/rail-import/cells.ts --file ./rail-data/cell_towers.csv.gz --version 2026-12 --sql-out ./rail-data/cells.sql
docker compose -f docker-compose.local.yml exec -T postgres psql -U skrimchat -d skrimchat_signaling < ./rail-data/cells.sql
```

The licence is CC BY-SA 4.0: the About data page credits it automatically.
If you ever publish the tower table itself, it has to be shared under the
same licence; using it inside the app to place riders is fine.
Without this step, tower places are simply dropped and only GPS is used.

## 5. Hills and ghats under the 3D map (3D round R5, optional)

The 3D map can show real ground height, so routes like the Western Ghats
climb. It needs one more file on our own storage: a ground-height
("raster-dem") PMTiles file of India. Leave `RAIL_MAP_TERRAIN_URL` empty and
the 3D map simply has flat ground.

One way to build it, from the free Copernicus GLO-30 height data (30 m):

```
# 1. Download the GLO-30 tiles that cover India (68–97.5°E, 6–37.5°N), e.g. from
#    the AWS open data bucket s3://copernicus-dem-30m/ (no account needed:
#    aws s3 sync --no-sign-request ...). Then join them and turn them to web mercator:
gdalbuildvrt india-dem.vrt Copernicus_DSM_COG_10_*/*.tif
gdalwarp -t_srs EPSG:3857 -r bilinear -co COMPRESS=DEFLATE -co BIGTIFF=YES india-dem.vrt india-dem-3857.tif

# 2. Pack heights into colour tiles (Mapbox height encoding) with rio-rgbify
#    (pip install rio-rgbify). Zoom 12 is plenty for hills on a phone.
rio rgbify -b -10000 -i 0.1 --min-z 4 --max-z 12 --format webp -j 8 india-dem-3857.tif india-terrain.mbtiles

# 3. Turn it into one PMTiles file
pmtiles convert india-terrain.mbtiles india-terrain.pmtiles
```

Upload `india-terrain.pmtiles` next to the base map (same CORS and range
request rules) and set:

- `RAIL_MAP_TERRAIN_URL` = its https address
- `RAIL_MAP_TERRAIN_ENCODING=mapbox` (use `terrarium` only for a file in that encoding)
- `RAIL_MAP_TERRAIN_EXAGGERATION=1.5` (1 = true height; up to 3)
- `RAIL_MAP_TERRAIN_ATTRIBUTION` = the data's credit line, shown on the map.
  Copy the exact wording the data's licence asks for from the dataset's own
  page before launch (for Copernicus DEM it names the European Union, ESA and
  the data's makers).

Size and cost: measure the finished file before uploading. Phones only fetch
the hill tiles for the part of the map on screen, and only in 3D.
