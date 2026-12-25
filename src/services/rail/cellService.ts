// -----------------------------------------------------------------------------
// src/services/rail/cellService.ts — Skrim Rail round 14: phone towers.
//
// writeCells: the import tool's writer (batches of 1,000, newer data wins).
// resolveCellPoints: a batch of places from the phone where some are towers
// (kind "cell" with mcc/mnc/lac/cid and no lat/lon) → every tower the
// database knows becomes a place with a rough accuracy; unknown towers are
// dropped. The tower ids are not stored, only the place worked out.
// -----------------------------------------------------------------------------
import { pool } from "../../db/pool.js";
import { cellAccuracyM, cellKey, type CellRow } from "../../data/rail/cells.js";
import { upsertSource, type ConnectsLikeAPool, type DataSourceInput } from "./importService.js";

export async function writeCells(db: ConnectsLikeAPool, cells: CellRow[], source: DataSourceInput | null): Promise<number> {
  const client = await db.connect();
  try {
    if (source) await upsertSource(client, source);
    for (let i = 0; i < cells.length; i += 1000) {
      const b = cells.slice(i, i + 1000);
      await client.query(
        `INSERT INTO rail_cells (radio, mcc, mnc, lac, cid, lat, lon, range_m, samples, updated_at)
         SELECT r, mc, mn, la, ci, lt, ln, rg, sm, now()
           FROM unnest($1::text[], $2::int[], $3::int[], $4::int[], $5::bigint[], $6::double precision[], $7::double precision[], $8::int[], $9::int[])
             AS u(r, mc, mn, la, ci, lt, ln, rg, sm)
         ON CONFLICT (mcc, mnc, lac, cid, radio) DO UPDATE SET lat = EXCLUDED.lat, lon = EXCLUDED.lon, range_m = EXCLUDED.range_m,
           samples = EXCLUDED.samples, updated_at = now()`,
        [b.map((c) => c.radio), b.map((c) => c.mcc), b.map((c) => c.mnc), b.map((c) => c.lac), b.map((c) => c.cid), b.map((c) => c.lat), b.map((c) => c.lon), b.map((c) => c.rangeM), b.map((c) => c.samples)],
      );
    }
    return cells.length;
  } finally {
    client.release();
  }
}

export interface CellIds { radio: string; mcc: number; mnc: number; lac: number; cid: number }
export interface MaybeCellPoint {
  lat?: number | null;
  lon?: number | null;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  at: number;
  kind: "gps" | "cell";
  cell?: CellIds | null;
}
export interface ResolvedPoint { lat: number; lon: number; accuracy: number | null; speed: number | null; heading: number | null; at: number; kind: "gps" | "cell" }

export async function resolveCellPoints(points: MaybeCellPoint[]): Promise<{ points: ResolvedPoint[]; unknownCells: number }> {
  const wanted = points.filter((p) => p.kind === "cell" && p.cell && (p.lat == null || p.lon == null)).map((p) => p.cell!);
  const found = new Map<string, { lat: number; lon: number; rangeM: number }>();
  if (wanted.length) {
    const r = await pool.query(
      `SELECT c.radio, c.mcc, c.mnc, c.lac, c.cid, c.lat, c.lon, c.range_m
         FROM rail_cells c
         JOIN unnest($1::text[], $2::int[], $3::int[], $4::int[], $5::bigint[]) AS w(r, mc, mn, la, ci)
           ON c.radio = w.r AND c.mcc = w.mc AND c.mnc = w.mn AND c.lac = w.la AND c.cid = w.ci`,
      [wanted.map((c) => c.radio.toUpperCase()), wanted.map((c) => c.mcc), wanted.map((c) => c.mnc), wanted.map((c) => c.lac), wanted.map((c) => c.cid)],
    );
    for (const x of r.rows as any[]) found.set(cellKey({ radio: x.radio, mcc: x.mcc, mnc: x.mnc, lac: x.lac, cid: Number(x.cid) }), { lat: x.lat, lon: x.lon, rangeM: x.range_m });
  }
  const out: ResolvedPoint[] = [];
  let unknownCells = 0;
  for (const p of points) {
    if (p.lat != null && p.lon != null) {
      out.push({ lat: p.lat, lon: p.lon, accuracy: p.accuracy ?? null, speed: p.speed ?? null, heading: p.heading ?? null, at: p.at, kind: p.kind });
      continue;
    }
    const hit = p.cell ? found.get(cellKey({ ...p.cell, radio: p.cell.radio.toUpperCase() })) : undefined;
    if (!hit) { unknownCells++; continue; }
    out.push({ lat: hit.lat, lon: hit.lon, accuracy: cellAccuracyM(hit.rangeM), speed: null, heading: null, at: p.at, kind: "cell" });
  }
  return { points: out, unknownCells };
}
