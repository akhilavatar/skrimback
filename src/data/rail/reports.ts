// -----------------------------------------------------------------------------
// src/data/rail/reports.ts — Skrim Rail round 11: turning riders' reports at
// a station into one line each. Pure, so the app can use the same rules.
//
//   platform: the value most riders gave (ties: the newest); shown with how
//             many agreed out of how many reported, so one report reads as
//             "1 rider says" and never as fact.
//   arrived / departed: the middle (median) of the reported times, so one
//             wrong tap can't move it far.
//   crowd:    the most common of the last 45 minutes' reports.
// -----------------------------------------------------------------------------

export type ReportKind = "platform" | "arrived" | "departed" | "crowd";
export type CrowdLevel = "low" | "medium" | "high" | "full";
export const CROWD_LEVELS: readonly CrowdLevel[] = ["low", "medium", "high", "full"];
export const PLATFORM_RE = /^(?:[1-9][0-9]?)[A-D]?$/;
/** How far (minutes) from the expected time an arrived/departed report may be. */
export const REPORT_WINDOW_MIN = 180;
export const CROWD_FRESH_MIN = 45;

export interface ReportRow { stationCode: string; kind: ReportKind; value: string | null; at: number }

export interface StationReports {
  code: string;
  platform: { value: string; agree: number; total: number } | null;
  arrivedMs: number | null;
  arrivedCount: number;
  departedMs: number | null;
  departedCount: number;
  crowd: { value: CrowdLevel; count: number } | null;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

function mostCommon(rows: ReportRow[]): { value: string; count: number } | null {
  const tally = new Map<string, { count: number; newest: number }>();
  for (const r of rows) {
    if (!r.value) continue;
    const t = tally.get(r.value) ?? { count: 0, newest: 0 };
    t.count++;
    t.newest = Math.max(t.newest, r.at);
    tally.set(r.value, t);
  }
  let best: { value: string; count: number; newest: number } | null = null;
  for (const [value, t] of tally) {
    if (!best || t.count > best.count || (t.count === best.count && t.newest > best.newest)) best = { value, ...t };
  }
  return best ? { value: best.value, count: best.count } : null;
}

export function summarizeReports(rows: ReportRow[], nowMs: number): StationReports[] {
  const byStation = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const list = byStation.get(r.stationCode) ?? [];
    list.push(r);
    byStation.set(r.stationCode, list);
  }
  const out: StationReports[] = [];
  for (const [code, list] of byStation) {
    const plat = list.filter((r) => r.kind === "platform");
    const top = mostCommon(plat);
    const arr = list.filter((r) => r.kind === "arrived").map((r) => r.at);
    const dep = list.filter((r) => r.kind === "departed").map((r) => r.at);
    const crowdTop = mostCommon(list.filter((r) => r.kind === "crowd" && nowMs - r.at <= CROWD_FRESH_MIN * 60_000));
    out.push({
      code,
      platform: top ? { value: top.value, agree: top.count, total: plat.filter((r) => r.value).length } : null,
      arrivedMs: median(arr),
      arrivedCount: arr.length,
      departedMs: median(dep),
      departedCount: dep.length,
      crowd: crowdTop ? { value: crowdTop.value as CrowdLevel, count: crowdTop.count } : null,
    });
  }
  return out;
}

/** Is a value right for its kind? Returns the cleaned value, or undefined when it isn't. */
export function cleanReportValue(kind: ReportKind, raw: string | null | undefined): string | null | undefined {
  if (kind === "arrived" || kind === "departed") return null;
  const v = (raw ?? "").trim().toUpperCase();
  if (kind === "platform") return PLATFORM_RE.test(v) ? v : undefined;
  const c = v.toLowerCase();
  return (CROWD_LEVELS as readonly string[]).includes(c) ? c : undefined;
}
