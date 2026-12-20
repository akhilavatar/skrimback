// Jyotish Mitra round 23 — our side of the cross-check.
// Runs INSIDE the backend container (it uses the built engine in /app/dist):
//   docker compose -f docker-compose.local.yml cp tools/jyotish-crosscheck signaling:/tmp/xc
//   docker compose -f docker-compose.local.yml exec -T signaling node /tmp/xc/ours.mjs /tmp/xc/births.csv > ours.json
// Prints JSON: one entry per birth with each planet's sidereal longitude,
// the Lagna, and the Moon's Nakshatra and pada (Lahiri, mean Rahu).
import { readFileSync } from "node:fs";
import { buildChart } from "/app/dist/services/jyotish/chartService.js";

const rows = readFileSync(process.argv[2] ?? "/tmp/xc/births.csv", "utf8").trim().split(/\r?\n/).slice(1);
const out = [];
for (const line of rows) {
  const [label, date, time, lat, lon, timeZone] = line.split(",").map((s) => s.trim());
  const r = buildChart({ date, time, timeAccuracy: "exact", latitude: Number(lat), longitude: Number(lon), timeZone, nodeType: "mean" });
  if (!r.ok) {
    out.push({ label, error: r.error });
    continue;
  }
  const c = r.chart;
  const moon = c.grahas.find((g) => g.id === "moon");
  out.push({
    label,
    ayanamsha: c.settings.ayanamshaDeg,
    lagna: c.lagna?.longitude ?? null,
    planets: Object.fromEntries(c.grahas.map((g) => [g.id, g.longitude])),
    moonNakshatra: moon.nakshatra,
    moonPada: moon.pada,
  });
}
process.stdout.write(JSON.stringify(out, null, 2) + "\n");
