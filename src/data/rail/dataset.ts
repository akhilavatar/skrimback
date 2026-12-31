// Copy of skrimfront src/lib/rail (Skrim Rail shared rules), kept the same in both repos. Re-copy when one changes.
/**
 * Skrim Rail — reading and checking timetable files.
 *
 * Three file shapes are read:
 *  1. our own JSON (the shape below, for corrected or licensed data);
 *  2. the government open data timetable CSV (data.gov.in, "Indian Railways
 *     Train Time Table": Train No, Train Name, SEQ, Station Code, Station
 *     Name, Arrival time, Departure Time, Distance, …). It has no run days,
 *     so every train is marked "runs daily, not checked" until corrected;
 *  3. the datameet railways files (stations.json, trains.json, schedules.json,
 *     CC0), which are old (about 2016) and only good as a seed.
 * Nothing here talks to the database; importService.ts writes the result.
 */
import { ALL_DAYS, DAY_MIN, parseClock, parseRunDays } from './time.js';

export interface RailStation {
  code: string;
  name: string;
  lat: number | null;
  lon: number | null;
  state?: string | null;
  zone?: string | null;
  altNames?: string[];
}

export interface RailStop {
  seq: number;
  code: string;
  /** Minutes after 00:00 India time on the run date; null at the first stop. */
  arr: number | null;
  /** Null at the last stop. */
  dep: number | null;
  /** Kilometres from the first station; null when the file doesn't say. */
  km: number | null;
}

export interface RailTrain {
  number: string;
  name: string;
  type: string | null;
  runDays: number;
  /** False when the file had no run days and "every day" was assumed. */
  runDaysChecked: boolean;
  stops: RailStop[];
}

export interface RailDataset {
  stations: RailStation[];
  trains: RailTrain[];
}

export interface DatasetIssue {
  level: 'error' | 'warn';
  code: string;
  message: string;
  train?: string;
  station?: string;
}

export const MAX_AVG_KMPH_WARN = 160;
export const MAX_AVG_KMPH_ERROR = 250;
const TRAIN_NO = /^[0-9A-Z]{3,6}$/;
const STATION_CODE = /^[A-Z0-9]{1,6}$/;

const cleanCode = (s: unknown) => String(s ?? '').trim().toUpperCase();
const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const num = (s: unknown): number | null => {
  if (s === null || s === undefined || s === '') return null;
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ----------------------------------------------------------------- CSV

/** A small CSV reader: commas, double-quoted fields with "" escapes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** Find a column by any of its usual names (case and spaces ignored). */
function col(header: string[], ...names: string[]): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = names.map(norm);
  return header.findIndex((h) => want.includes(norm(h)));
}

/**
 * The open data timetable CSV. Times without a day are rolled over: when a
 * stop's time is earlier than the one before, it is the next day.
 */
export function readGovCsv(text: string): { dataset: RailDataset; issues: DatasetIssue[] } {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const issues: DatasetIssue[] = [];
  if (rows.length < 2) return { dataset: { stations: [], trains: [] }, issues: [{ level: 'error', code: 'empty', message: 'The CSV has no rows.' }] };
  const h = rows[0];
  const c = {
    no: col(h, 'Train No', 'Train Number', 'train_no'),
    name: col(h, 'Train Name', 'train_name'),
    seq: col(h, 'SEQ', 'Sequence', 'islno'),
    code: col(h, 'Station Code', 'station_code'),
    sname: col(h, 'Station Name', 'station_name'),
    arr: col(h, 'Arrival time', 'Arrival Time', 'arrival'),
    dep: col(h, 'Departure Time', 'departure'),
    km: col(h, 'Distance', 'distance'),
    days: col(h, 'Days', 'Run Days', 'Running Days'),
  };
  for (const [k, v] of Object.entries({ no: c.no, code: c.code, arr: c.arr, dep: c.dep })) {
    if (v < 0) issues.push({ level: 'error', code: 'missing_column', message: `The CSV has no "${k}" column. Check its header row.` });
  }
  if (issues.length) return { dataset: { stations: [], trains: [] }, issues };

  const stations = new Map<string, RailStation>();
  const byTrain = new Map<string, { name: string; days: string | null; rows: Array<{ seq: number; code: string; arr: number | null; dep: number | null; km: number | null }> }>();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const no = cleanCode(row[c.no]).replace(/^'/, '');
    const code = cleanCode(row[c.code]);
    if (!no || !code) continue;
    if (!stations.has(code)) stations.set(code, { code, name: cleanName(c.sname >= 0 ? row[c.sname] : code) || code, lat: null, lon: null });
    let t = byTrain.get(no);
    if (!t) { t = { name: cleanName(c.name >= 0 ? row[c.name] : no), days: c.days >= 0 ? row[c.days] ?? null : null, rows: [] }; byTrain.set(no, t); }
    t.rows.push({
      seq: c.seq >= 0 ? num(row[c.seq]) ?? t.rows.length + 1 : t.rows.length + 1,
      code,
      arr: parseClock(row[c.arr]),
      dep: parseClock(row[c.dep]),
      km: c.km >= 0 ? num(row[c.km]) : null,
    });
  }

  const trains: RailTrain[] = [];
  for (const [no, t] of byTrain) {
    t.rows.sort((a, b) => a.seq - b.seq);
    const stops = rollOver(t.rows.map((x) => ({ code: x.code, arr: x.arr, dep: x.dep, km: x.km })));
    const parsedDays = parseRunDays(t.days);
    trains.push({ number: no, name: t.name || no, type: null, runDays: parsedDays ?? ALL_DAYS, runDaysChecked: parsedDays !== null, stops });
  }
  return { dataset: { stations: [...stations.values()], trains }, issues };
}

/** Clock times (0–1439) in stop order, first arrival and last departure dropped, to running minutes with day roll-over. */
/** datameet's short train types in plain words. */
const TYPE_WORDS: Record<string, string> = {
  Pass: 'Passenger', Exp: 'Express', SF: 'Superfast', MEMU: 'MEMU', DEMU: 'DEMU', Mail: 'Mail', Raj: 'Rajdhani', Shtb: 'Shatabdi',
  JShtb: 'Jan Shatabdi', Drnt: 'Duronto', SKr: 'Sampark Kranti', GR: 'Garib Rath', Toy: 'Toy train', Hyd: 'Local', Del: 'Local', Klkt: 'Local',
};

/** Fills the type of trains that have none, from a datameet trains.json (matched on the number without leading zeros). */
export function fillTypes(ds: RailDataset, trains: { features?: Array<{ properties?: Record<string, unknown> | null }> }): number {
  const bare = (n: string) => n.replace(/^0+/, '');
  const byNo = new Map<string, string>();
  for (const f of trains.features ?? []) {
    const type = TYPE_WORDS[String(f.properties?.type ?? '')];
    if (type) byNo.set(bare(String(f.properties?.number ?? '')), type);
  }
  let filled = 0;
  for (const t of ds.trains) {
    const type = byNo.get(bare(t.number));
    if (!t.type && type) { t.type = type; filled++; }
  }
  return filled;
}

export function rollOver(rows: Array<{ code: string; arr: number | null; dep: number | null; km: number | null }>): RailStop[] {
  let offset = 0;
  let last = -1;
  const out: RailStop[] = [];
  rows.forEach((x, i) => {
    const first = i === 0;
    const lastStop = i === rows.length - 1;
    const fix = (m: number | null): number | null => {
      if (m === null) return null;
      let v = m + offset;
      if (last >= 0 && v < last) { offset += DAY_MIN; v += DAY_MIN; }
      last = v;
      return v;
    };
    const arr = first ? null : fix(x.arr ?? x.dep);
    const dep = lastStop ? null : fix(x.dep ?? x.arr);
    out.push({ seq: i + 1, code: x.code, arr, dep, km: x.km });
  });
  return out;
}

// ----------------------------------------------------------------- datameet

interface GeoFeature { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } | null }

export function readDatameet(stationsJson: unknown, trainsJson: unknown, schedulesJson: unknown): { dataset: RailDataset; issues: DatasetIssue[] } {
  const issues: DatasetIssue[] = [];
  const stations = new Map<string, RailStation>();
  const feats = ((stationsJson as { features?: GeoFeature[] })?.features ?? []) as GeoFeature[];
  for (const f of feats) {
    const p = f.properties ?? {};
    const code = cleanCode(p.code);
    if (!code) continue;
    const coords = f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates) ? (f.geometry.coordinates as number[]) : null;
    stations.set(code, {
      code,
      name: cleanName(p.name) || code,
      lat: coords ? num(coords[1]) : null,
      lon: coords ? num(coords[0]) : null,
      state: p.state ? cleanName(p.state) : null,
      zone: p.zone ? cleanName(p.zone) : null,
    });
  }
  const trainMeta = new Map<string, { name: string; type: string | null; days: unknown }>();
  for (const f of ((trainsJson as { features?: GeoFeature[] })?.features ?? []) as GeoFeature[]) {
    const p = f.properties ?? {};
    const no = cleanCode(p.number);
    if (no) trainMeta.set(no, { name: cleanName(p.name) || no, type: p.type ? cleanName(p.type) : null, days: p.days ?? p.run_days ?? null });
  }
  const groups = new Map<string, Array<{ code: string; name: string; day: number; arr: number | null; dep: number | null; id: number }>>();
  for (const s of (Array.isArray(schedulesJson) ? schedulesJson : []) as Array<Record<string, unknown>>) {
    const no = cleanCode(s.train_number);
    const code = cleanCode(s.station_code);
    if (!no || !code) continue;
    const list = groups.get(no) ?? [];
    list.push({ code, name: cleanName(s.station_name), day: num(s.day) ?? 1, arr: parseClock(s.arrival as string), dep: parseClock(s.departure as string), id: num(s.id) ?? list.length });
    groups.set(no, list);
    if (!stations.has(code)) stations.set(code, { code, name: cleanName(s.station_name) || code, lat: null, lon: null });
  }
  const trains: RailTrain[] = [];
  for (const [no, list] of groups) {
    list.sort((a, b) => a.id - b.id);
    const stops: RailStop[] = list.map((x, i) => {
      const base = (Math.max(1, x.day) - 1) * DAY_MIN;
      return { seq: i + 1, code: x.code, arr: i === 0 || x.arr === null ? null : base + x.arr, dep: i === list.length - 1 || x.dep === null ? null : base + x.dep, km: null };
    });
    // A departure earlier than its own arrival crossed midnight at the stop.
    for (const s of stops) if (s.arr !== null && s.dep !== null && s.dep < s.arr) s.dep += DAY_MIN;
    const meta = trainMeta.get(no);
    const parsedDays = parseRunDays(meta?.days as string | undefined);
    trains.push({ number: no, name: meta?.name ?? no, type: meta?.type ?? null, runDays: parsedDays ?? ALL_DAYS, runDaysChecked: parsedDays !== null, stops });
  }
  return { dataset: { stations: [...stations.values()], trains }, issues };
}

// ----------------------------------------------------------------- own JSON

/** Our own JSON: { stations: [{code,name,lat,lon}], trains: [{number,name,type,runDays,stops:[{code,arr:"HH:MM",dep,day,km}]}] }. */
export function readOwnJson(json: unknown): { dataset: RailDataset; issues: DatasetIssue[] } {
  const issues: DatasetIssue[] = [];
  const j = (json ?? {}) as { stations?: Array<Record<string, unknown>>; trains?: Array<Record<string, unknown>> };
  const stations: RailStation[] = (j.stations ?? []).map((s) => ({
    code: cleanCode(s.code),
    name: cleanName(s.name) || cleanCode(s.code),
    lat: num(s.lat),
    lon: num(s.lon),
    state: s.state ? cleanName(s.state) : null,
    zone: s.zone ? cleanName(s.zone) : null,
    altNames: Array.isArray(s.altNames) ? (s.altNames as unknown[]).map(cleanName).filter(Boolean) : [],
  }));
  const trains: RailTrain[] = (j.trains ?? []).map((t) => {
    const stopsRaw = (Array.isArray(t.stops) ? t.stops : []) as Array<Record<string, unknown>>;
    const stops: RailStop[] = stopsRaw.map((s, i) => {
      const base = ((num(s.day) ?? 1) - 1) * DAY_MIN;
      const a = parseClock(s.arr as string);
      const d = parseClock(s.dep as string);
      return { seq: i + 1, code: cleanCode(s.code), arr: i === 0 || a === null ? null : base + a, dep: i === stopsRaw.length - 1 || d === null ? null : base + d, km: num(s.km) };
    });
    for (const s of stops) if (s.arr !== null && s.dep !== null && s.dep < s.arr) s.dep += DAY_MIN;
    const parsedDays = parseRunDays(t.runDays as string);
    return { number: cleanCode(t.number), name: cleanName(t.name) || cleanCode(t.number), type: t.type ? cleanName(t.type) : null, runDays: parsedDays ?? ALL_DAYS, runDaysChecked: parsedDays !== null, stops };
  });
  return { dataset: { stations, trains }, issues };
}

// ----------------------------------------------------------------- checks

/**
 * Checks a dataset before it is written. Errors drop the train (or station);
 * warnings keep it and are listed for a person to fix later.
 */
export function checkDataset(ds: RailDataset): { dataset: RailDataset; issues: DatasetIssue[]; dropped: { trains: number; stations: number } } {
  const issues: DatasetIssue[] = [];
  const stations = new Map<string, RailStation>();
  let droppedStations = 0;
  for (const s of ds.stations) {
    if (!STATION_CODE.test(s.code)) { issues.push({ level: 'error', code: 'bad_station_code', message: `Station code "${s.code}" isn't valid.`, station: s.code }); droppedStations++; continue; }
    if (stations.has(s.code)) { issues.push({ level: 'warn', code: 'duplicate_station', message: `Station ${s.code} is listed twice; the first is kept.`, station: s.code }); continue; }
    let { lat, lon } = s;
    if (lat !== null && lon !== null && !(lat >= 6 && lat <= 37.5 && lon >= 68 && lon <= 97.5)) {
      issues.push({ level: 'warn', code: 'station_outside_india', message: `Station ${s.code} has a place outside India; it is left off the map.`, station: s.code });
      lat = null; lon = null;
    }
    if (lat === null || lon === null) issues.push({ level: 'warn', code: 'station_no_place', message: `Station ${s.code} has no map place.`, station: s.code });
    stations.set(s.code, { ...s, lat, lon });
  }

  const trains: RailTrain[] = [];
  const seen = new Set<string>();
  let droppedTrains = 0;
  for (const t of ds.trains) {
    const bad = (code: string, message: string) => { issues.push({ level: 'error', code, message, train: t.number }); droppedTrains++; };
    if (!TRAIN_NO.test(t.number)) { bad('bad_train_number', `Train number "${t.number}" isn't valid.`); continue; }
    if (seen.has(t.number)) { issues.push({ level: 'warn', code: 'duplicate_train', message: `Train ${t.number} is listed twice; the first is kept.`, train: t.number }); continue; }
    if (t.stops.length < 2) { bad('too_few_stops', `Train ${t.number} has fewer than 2 stops.`); continue; }
    let ok = true;
    let prev: number | null = null;
    const codes = new Set<string>();
    for (const s of t.stops) {
      if (!stations.has(s.code)) {
        issues.push({ level: 'warn', code: 'unknown_station', message: `Train ${t.number} stops at ${s.code}, which isn't in the station list; it was added without a map place.`, train: t.number, station: s.code });
        stations.set(s.code, { code: s.code, name: s.code, lat: null, lon: null });
      }
      if (codes.has(s.code)) issues.push({ level: 'warn', code: 'repeat_stop', message: `Train ${t.number} stops at ${s.code} twice.`, train: t.number, station: s.code });
      codes.add(s.code);
      for (const v of [s.arr, s.dep]) {
        if (v === null) continue;
        if (prev !== null && v < prev) { ok = false; break; }
        prev = v;
      }
      if (!ok) break;
    }
    if (!ok) { bad('time_goes_back', `Train ${t.number} has a stop time earlier than the stop before it.`); continue; }
    if (t.stops[0].dep === null || t.stops[t.stops.length - 1].arr === null) { bad('no_end_times', `Train ${t.number} has no departure from its first station or no arrival at its last.`); continue; }
    // distances: must not go down; speed checks between stops with both a distance and times
    let tooFast = false;
    for (let i = 1; i < t.stops.length; i++) {
      const a = t.stops[i - 1];
      const b = t.stops[i];
      if (a.km !== null && b.km !== null && b.km < a.km) {
        issues.push({ level: 'warn', code: 'distance_goes_back', message: `Train ${t.number}: distance at ${b.code} is less than at ${a.code}; distances for this train were cleared.`, train: t.number });
        for (const s of t.stops) s.km = null;
        break;
      }
      const from = a.dep ?? a.arr;
      const to = b.arr ?? b.dep;
      if (a.km !== null && b.km !== null && from !== null && to !== null && to > from) {
        const kmph = ((b.km - a.km) / (to - from)) * 60;
        if (kmph > MAX_AVG_KMPH_ERROR) tooFast = true;
        else if (kmph > MAX_AVG_KMPH_WARN) issues.push({ level: 'warn', code: 'fast_section', message: `Train ${t.number}: ${a.code} to ${b.code} needs ${Math.round(kmph)} km/h.`, train: t.number });
      }
    }
    if (tooFast) { bad('impossible_speed', `Train ${t.number} would need over ${MAX_AVG_KMPH_ERROR} km/h between two stops; check its times or distances.`); continue; }
    if (!t.runDaysChecked) issues.push({ level: 'warn', code: 'run_days_unknown', message: `Train ${t.number}: the file has no run days, so "every day" was assumed.`, train: t.number });
    seen.add(t.number);
    trains.push(t);
  }
  return { dataset: { stations: [...stations.values()], trains }, issues, dropped: { trains: droppedTrains, stations: droppedStations } };
}
