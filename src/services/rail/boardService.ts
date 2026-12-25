// -----------------------------------------------------------------------------
// src/services/rail/boardService.ts — Skrim Rail round 8: a station's board.
//
// Trains due at a station from 30 minutes ago to `hours` ahead, by their
// expected time: the timetable plus the delay worked out from riders (round 7)
// when there is one, labelled so the app can say which times are live.
// Round 11: the platform riders reported, with how many agreed.
// -----------------------------------------------------------------------------
import { addDays, istDate, runTimeMs, runsOn, DAY_MIN } from "../../data/rail/time.js";
import { delayAt } from "../../data/rail/crowd.js";
import { config } from "../../config.js";
import { getStation, type StationRow } from "./railService.js";
import { trainBundle } from "./liveService.js";
import { crowdPlace } from "./crowdService.js";
import { stationPlatforms } from "./reportService.js";

export interface BoardRow {
  number: string;
  name: string;
  fromCode: string;
  toCode: string;
  runDate: string;
  seq: number;
  schedArrMs: number | null;
  schedDepMs: number | null;
  delayMin: number | null;
  /** "live_riders" / "last_known" when the delay comes from riders, else "timetable". */
  source: "live_riders" | "last_known" | "timetable";
  expArrMs: number | null;
  expDepMs: number | null;
  starts: boolean;
  ends: boolean;
  /** Round 11: the platform riders reported here for this run, or null. */
  platform: { value: string; agree: number; total: number } | null;
}

const MAX_ROWS = 60;

export async function stationBoard(code: string, hours: number, nowMs = Date.now()): Promise<{ station: StationRow; rows: BoardRow[] } | null> {
  const st = await getStation(code, 2000);
  if (!st) return null;
  const from = nowMs - 30 * 60_000;
  const to = nowMs + hours * 3_600_000;
  const today = istDate(nowMs);
  const candidates: Array<Omit<BoardRow, "delayMin" | "source" | "expArrMs" | "expDepMs" | "platform">> = [];
  for (const t of st.trains) {
    const at = t.arr ?? t.dep;
    if (at === null) continue;
    const back = Math.floor(at / DAY_MIN) + 1;
    for (let d = -1; d <= back; d++) {
      const runDate = addDays(today, -d);
      if (!runsOn(t.runDays, runDate)) continue;
      const ms = runTimeMs(runDate, at);
      if (ms < from - 6 * 3_600_000 || ms > to) continue; // allow late trains: checked again after the delay
      candidates.push({
        number: t.number,
        name: t.name,
        fromCode: t.fromCode,
        toCode: t.toCode,
        runDate,
        seq: t.seq,
        schedArrMs: t.arr === null ? null : runTimeMs(runDate, t.arr),
        schedDepMs: t.dep === null ? null : runTimeMs(runDate, t.dep),
        starts: t.arr === null,
        ends: t.dep === null,
      });
    }
  }
  candidates.sort((a, b) => (a.schedArrMs ?? a.schedDepMs!) - (b.schedArrMs ?? b.schedDepMs!));

  const platforms = await stationPlatforms(st.station.code, nowMs);
  const rows: BoardRow[] = [];
  for (const c of candidates) {
    if (rows.length >= MAX_ROWS) break;
    let delay: number | null = null;
    let source: BoardRow["source"] = "timetable";
    const { fresh, last } = await crowdPlace(c.number, c.runDate, nowMs);
    const crowd = fresh ?? (last && nowMs - last.at <= config.rail.lastKnownMin * 60_000 ? last : null);
    if (crowd) {
      const b = await trainBundle(c.number, nowMs);
      if (b) {
        delay = delayAt(b.est, b.stopKm, c.runDate, crowd.km, crowd.at);
        // a train that has already passed this station isn't due here any more
        const here = b.stops.findIndex((s) => s.seq === c.seq);
        const k = here >= 0 ? b.stopKm[here] : null;
        if (k !== null && crowd.km > k + 0.5 && !c.ends) continue;
        if (delay !== null) source = fresh ? "live_riders" : "last_known";
      }
    }
    const shift = (delay ?? 0) * 60_000;
    const expArrMs = c.schedArrMs === null ? null : c.schedArrMs + shift;
    const expDepMs = c.schedDepMs === null ? null : c.schedDepMs + shift;
    const key = expDepMs ?? expArrMs!;
    if (key < from || (expArrMs ?? expDepMs!) > to) continue;
    rows.push({ ...c, delayMin: delay, source, expArrMs, expDepMs, platform: platforms.get(`${c.number}|${c.runDate}`) ?? null });
  }
  rows.sort((a, b) => (a.expArrMs ?? a.expDepMs!) - (b.expArrMs ?? b.expDepMs!));
  return { station: st.station, rows };
}
