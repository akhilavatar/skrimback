// -----------------------------------------------------------------------------
// src/data/rail/cells.ts — Skrim Rail round 14: phone towers.
//
// Reading OpenCellID's cell_towers.csv (columns: radio, mcc, net, area, cell,
// unit, lon, lat, range, samples, changeable, created, updated, averageSignal)
// and how rough a tower place is. Pure: used by the import tool and the server.
// -----------------------------------------------------------------------------

export type Radio = "GSM" | "UMTS" | "LTE" | "NR" | "CDMA";
export const RADIOS: readonly Radio[] = ["GSM", "UMTS", "LTE", "NR", "CDMA"];
/** India's mobile country codes. */
export const INDIA_MCC = [404, 405] as const;
/** A tower place is never treated as better than this, or worse than that. */
export const CELL_MIN_ACCURACY_M = 500;
export const CELL_MAX_ACCURACY_M = 10_000;

export interface CellRow { radio: Radio; mcc: number; mnc: number; lac: number; cid: number; lat: number; lon: number; rangeM: number; samples: number }

/** One CSV line → a tower, or null when it isn't an Indian tower or a value is off. */
export function parseOpenCellIdLine(line: string, mccs: readonly number[] = INDIA_MCC): CellRow | null {
  const c = line.split(",");
  if (c.length < 10) return null;
  const radio = c[0].trim().toUpperCase() as Radio;
  if (!RADIOS.includes(radio)) return null;
  const mcc = Number(c[1]);
  if (!mccs.includes(mcc)) return null;
  const mnc = Number(c[2]);
  const lac = Number(c[3]);
  const cid = Number(c[4]);
  const lon = Number(c[6]);
  const lat = Number(c[7]);
  const rangeM = Math.round(Number(c[8]));
  const samples = Math.round(Number(c[9]));
  if (![mnc, lac, cid, lon, lat].every(Number.isFinite) || mnc < 0 || lac < 0 || cid < 0) return null;
  if (lat < 6 || lat > 37.5 || lon < 68 || lon > 97.5) return null;
  return { radio, mcc, mnc, lac, cid, lat, lon, rangeM: Number.isFinite(rangeM) && rangeM > 0 ? rangeM : 2000, samples: Number.isFinite(samples) ? samples : 0 };
}

/** How rough to treat a tower place, from its listed range. */
export function cellAccuracyM(rangeM: number): number {
  return Math.min(CELL_MAX_ACCURACY_M, Math.max(CELL_MIN_ACCURACY_M, Math.round(rangeM)));
}

export const cellKey = (c: { radio: string; mcc: number; mnc: number; lac: number; cid: number }) => `${c.radio}|${c.mcc}|${c.mnc}|${c.lac}|${c.cid}`;
