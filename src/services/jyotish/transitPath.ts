// -----------------------------------------------------------------------------
// 3D round J5 — planet positions day by day, for the moving transits view.
//
// One sample a day (or every `stepDays`) at 06:30 UTC (noon in India) for up
// to 400 days: each planet's sidereal longitude (3 decimals) and whether it is
// retrograde that day. Same engine and rules as every chart (grahaPositions),
// so the app's moving view never disagrees with the server's numbers.
// -----------------------------------------------------------------------------
import { GRAHA_ORDER, grahaPositions, type GrahaId, type NodeType } from "./astro.js";

export const TRANSIT_PATH_MAX_DAYS = 400;

export interface TransitPath {
  /** First sample, ISO time. */
  from: string;
  stepDays: number;
  count: number;
  grahas: Record<GrahaId, { lon: number[]; retro: number[] }>;
}

export function transitPath(fromDate: string, days: number, stepDays: number, nodeType: NodeType): TransitPath {
  const startMs = Date.parse(`${fromDate}T06:30:00Z`);
  const count = Math.max(1, Math.floor(Math.min(days, TRANSIT_PATH_MAX_DAYS) / stepDays) + 1);
  const grahas = Object.fromEntries(GRAHA_ORDER.map((id) => [id, { lon: [] as number[], retro: [] as number[] }])) as TransitPath["grahas"];
  for (let i = 0; i < count; i++) {
    const at = new Date(startMs + i * stepDays * 86_400_000);
    for (const p of grahaPositions(at, nodeType)) {
      grahas[p.id].lon.push(Math.round(p.longitude * 1000) / 1000);
      // Rahu and Ketu always move backwards; only the others are called retrograde.
      grahas[p.id].retro.push(p.id !== "rahu" && p.id !== "ketu" && p.speed < 0 ? 1 : 0);
    }
  }
  return { from: new Date(startMs).toISOString(), stepDays, count, grahas };
}
