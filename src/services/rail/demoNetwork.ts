// -----------------------------------------------------------------------------
// src/services/rail/demoNetwork.ts — Skrim Rail live-map round 1: the demo
// network, for building and testing with no real timetable data at all.
//
//  - Nellore <-> Hyderabad: 12 stations and 12 made-up trains (SKR01 … SKR12,
//    odd numbers run north, even ones south), one leaving each end every four
//    hours, so there is always one on the way.
//  - 20 more made-up trains (SKD01 … SKD20) between large Indian cities, so
//    the live map isn't empty.
//
// What is real: the towns' names and their rough places (two decimals, typed
// in by hand). What is made up: train numbers, names, times, and the lines,
// which are smooth curves drawn through the towns, NOT surveyed tracks (so
// every route is marked "mixed"). Nothing here is copied from Indian
// Railways, OpenStreetMap or another app.
//
// Station codes start with SK so that a real timetable import can never be
// overwritten by the demo, or mixed up with it.
// Loaded with DEMO1 (demoData.ts): RAIL_DEMO_DATA=true, never in production.
// -----------------------------------------------------------------------------
import { checkDataset, type RailDataset, type RailStation, type RailStop, type RailTrain } from "../../data/rail/dataset.js";
import { cumulativeKm, haversineKm, type LonLat } from "../../data/rail/geo.js";
import { addDays, istDate } from "../../data/rail/time.js";
import { writeDataset, writeRoutes, type ConnectsLikeAPool, type DataSourceInput } from "./importService.js";

/** The demo train and station the app offers first. */
export const RAIL_DEMO_MAIN_TRAIN = "SKR01";
export const RAIL_DEMO_MAIN_STATION = "SKNLR";

export const RAIL_DEMO_NETWORK_SOURCE: DataSourceInput = {
  id: "skrim-demo-network",
  name: "Skrim Rail demo network (made up, local testing only)",
  licence: "Made up for testing",
  attribution: "Demo trains, times and lines: made up by SkrimChat for testing",
  version: "1",
  notes: "Loaded only when RAIL_DEMO_DATA=true outside production.",
};

interface Town { code: string; name: string; state: string; lat: number; lon: number; te?: string; hi?: string }

const TOWNS: Town[] = [
  // Nellore to Hyderabad
  { code: "SKNLR", name: "Nellore", state: "Andhra Pradesh", lat: 14.45, lon: 79.99, te: "నెల్లూరు", hi: "नेल्लोर" },
  { code: "SKKVZ", name: "Kavali", state: "Andhra Pradesh", lat: 14.92, lon: 79.99, te: "కావలి", hi: "कावलि" },
  { code: "SKOGL", name: "Ongole", state: "Andhra Pradesh", lat: 15.5, lon: 80.05, te: "ఒంగోలు", hi: "ओंगोल" },
  { code: "SKCLX", name: "Chirala", state: "Andhra Pradesh", lat: 15.82, lon: 80.35, te: "చీరాల", hi: "चीराला" },
  { code: "SKBPP", name: "Bapatla", state: "Andhra Pradesh", lat: 15.9, lon: 80.47, te: "బాపట్ల", hi: "बापट्ला" },
  { code: "SKTEL", name: "Tenali", state: "Andhra Pradesh", lat: 16.24, lon: 80.64, te: "తెనాలి", hi: "तेनाली" },
  { code: "SKBZA", name: "Vijayawada", state: "Andhra Pradesh", lat: 16.52, lon: 80.62, te: "విజయవాడ", hi: "विजयवाड़ा" },
  { code: "SKKMT", name: "Khammam", state: "Telangana", lat: 17.25, lon: 80.14, te: "ఖమ్మం", hi: "खम्मम" },
  { code: "SKWL", name: "Warangal", state: "Telangana", lat: 17.97, lon: 79.6, te: "వరంగల్", hi: "वारंगल" },
  { code: "SKKZJ", name: "Kazipet", state: "Telangana", lat: 17.98, lon: 79.51, te: "కాజీపేట", hi: "काज़ीपेट" },
  { code: "SKSC", name: "Secunderabad", state: "Telangana", lat: 17.43, lon: 78.5, te: "సికింద్రాబాద్", hi: "सिकंदराबाद" },
  { code: "SKHYB", name: "Hyderabad", state: "Telangana", lat: 17.39, lon: 78.47, te: "హైదరాబాద్", hi: "हैदराबाद" },
  // the rest of the map
  { code: "SKDEL", name: "Delhi", state: "Delhi", lat: 28.64, lon: 77.22, hi: "दिल्ली" },
  { code: "SKAGR", name: "Agra", state: "Uttar Pradesh", lat: 27.16, lon: 77.99, hi: "आगरा" },
  { code: "SKGWL", name: "Gwalior", state: "Madhya Pradesh", lat: 26.22, lon: 78.18, hi: "ग्वालियर" },
  { code: "SKJHS", name: "Jhansi", state: "Uttar Pradesh", lat: 25.44, lon: 78.55, hi: "झाँसी" },
  { code: "SKBPL", name: "Bhopal", state: "Madhya Pradesh", lat: 23.27, lon: 77.41, hi: "भोपाल" },
  { code: "SKNGP", name: "Nagpur", state: "Maharashtra", lat: 21.15, lon: 79.09, hi: "नागपुर" },
  { code: "SKMUM", name: "Mumbai", state: "Maharashtra", lat: 18.97, lon: 72.82, hi: "मुंबई" },
  { code: "SKSUR", name: "Surat", state: "Gujarat", lat: 21.2, lon: 72.84, hi: "सूरत" },
  { code: "SKAMD", name: "Ahmedabad", state: "Gujarat", lat: 23.03, lon: 72.6, hi: "अहमदाबाद" },
  { code: "SKJPR", name: "Jaipur", state: "Rajasthan", lat: 26.92, lon: 75.79, hi: "जयपुर" },
  { code: "SKJDP", name: "Jodhpur", state: "Rajasthan", lat: 26.28, lon: 73.02, hi: "जोधपुर" },
  { code: "SKKOT", name: "Kota", state: "Rajasthan", lat: 25.21, lon: 75.88, hi: "कोटा" },
  { code: "SKLKO", name: "Lucknow", state: "Uttar Pradesh", lat: 26.83, lon: 80.92, hi: "लखनऊ" },
  { code: "SKKNP", name: "Kanpur", state: "Uttar Pradesh", lat: 26.45, lon: 80.35, hi: "कानपुर" },
  { code: "SKVNS", name: "Varanasi", state: "Uttar Pradesh", lat: 25.33, lon: 82.99, hi: "वाराणसी" },
  { code: "SKPAT", name: "Patna", state: "Bihar", lat: 25.6, lon: 85.14, hi: "पटना" },
  { code: "SKKOL", name: "Kolkata", state: "West Bengal", lat: 22.58, lon: 88.34, hi: "कोलकाता" },
  { code: "SKBBS", name: "Bhubaneswar", state: "Odisha", lat: 20.27, lon: 85.84, hi: "भुवनेश्वर" },
  { code: "SKVSK", name: "Visakhapatnam", state: "Andhra Pradesh", lat: 17.72, lon: 83.29, te: "విశాఖపట్నం", hi: "विशाखापत्तनम" },
  { code: "SKRJY", name: "Rajahmundry", state: "Andhra Pradesh", lat: 17.0, lon: 81.78, te: "రాజమండ్రి", hi: "राजमंड्री" },
  { code: "SKMAS", name: "Chennai", state: "Tamil Nadu", lat: 13.08, lon: 80.27, te: "చెన్నై", hi: "चेन्नई" },
  { code: "SKTPT", name: "Tirupati", state: "Andhra Pradesh", lat: 13.63, lon: 79.42, te: "తిరుపతి", hi: "तिरुपति" },
  { code: "SKBLR", name: "Bengaluru", state: "Karnataka", lat: 12.98, lon: 77.57, te: "బెంగళూరు", hi: "बेंगलुरु" },
  { code: "SKMYS", name: "Mysuru", state: "Karnataka", lat: 12.32, lon: 76.65, hi: "मैसूरु" },
  { code: "SKCBE", name: "Coimbatore", state: "Tamil Nadu", lat: 11.0, lon: 76.97, hi: "कोयंबटूर" },
  { code: "SKERS", name: "Kochi", state: "Kerala", lat: 9.97, lon: 76.29, hi: "कोच्चि" },
  { code: "SKTVC", name: "Thiruvananthapuram", state: "Kerala", lat: 8.49, lon: 76.95, hi: "तिरुवनंतपुरम" },
  { code: "SKMDU", name: "Madurai", state: "Tamil Nadu", lat: 9.92, lon: 78.11, hi: "मदुरै" },
  { code: "SKTRY", name: "Tiruchirappalli", state: "Tamil Nadu", lat: 10.79, lon: 78.69, hi: "तिरुचिरापल्ली" },
  { code: "SKPUN", name: "Pune", state: "Maharashtra", lat: 18.53, lon: 73.87, hi: "पुणे" },
  { code: "SKSLP", name: "Solapur", state: "Maharashtra", lat: 17.66, lon: 75.9, hi: "सोलापुर" },
  { code: "SKGOA", name: "Madgaon", state: "Goa", lat: 15.27, lon: 73.97, hi: "मडगांव" },
  { code: "SKMNG", name: "Mangaluru", state: "Karnataka", lat: 12.87, lon: 74.84, hi: "मंगलुरु" },
  { code: "SKRPR", name: "Raipur", state: "Chhattisgarh", lat: 21.26, lon: 81.63, hi: "रायपुर" },
  { code: "SKRNC", name: "Ranchi", state: "Jharkhand", lat: 23.35, lon: 85.33, hi: "राँची" },
  { code: "SKGHY", name: "Guwahati", state: "Assam", lat: 26.18, lon: 91.75, hi: "गुवाहाटी" },
  { code: "SKNJP", name: "Siliguri", state: "West Bengal", lat: 26.69, lon: 88.44, hi: "सिलीगुड़ी" },
  { code: "SKASR", name: "Amritsar", state: "Punjab", lat: 31.63, lon: 74.87, hi: "अमृतसर" },
  { code: "SKCDG", name: "Chandigarh", state: "Chandigarh", lat: 30.7, lon: 76.82, hi: "चंडीगढ़" },
];

/** Points a line bends through between two towns, so it doesn't run dead straight. */
const BENDS: Record<string, LonLat[]> = {
  "SKBZA>SKKMT": [[80.55, 16.72], [80.36, 16.95]],
  "SKKMT>SKWL": [[80.02, 17.6]],
  "SKKZJ>SKSC": [[79.18, 17.73], [78.89, 17.52]],
};

const CORRIDOR = ["SKNLR", "SKKVZ", "SKOGL", "SKCLX", "SKBPP", "SKTEL", "SKBZA", "SKKMT", "SKWL", "SKKZJ", "SKSC", "SKHYB"];
/** Minutes a corridor train waits at each stop (larger stations longer). */
const LONG_HALT = new Set(["SKBZA", "SKSC", "SKWL"]);

type Kind = "Superfast" | "Express" | "Night" | "Passenger";
const KMPH: Record<Kind, number> = { Superfast: 78, Express: 62, Night: 58, Passenger: 42 };

interface Plan { number: string; name: string; type: Kind; dep: number; path: string[]; bufferMin?: number }

const PAIRS: Array<[string, Kind]> = [["Simhapuri", "Superfast"], ["Penna", "Express"], ["Krishna", "Superfast"], ["Kolleru", "Passenger"], ["Orugallu", "Express"], ["Musi", "Night"]];
const corridorPlans: Plan[] = PAIRS.flatMap(([name, type], i) => [
  { number: `SKR${String(i * 2 + 1).padStart(2, "0")}`, name: `Skrim ${name} Demo`, type, dep: 30 + i * 240, path: CORRIDOR },
  { number: `SKR${String(i * 2 + 2).padStart(2, "0")}`, name: `Skrim ${name} Demo (return)`, type, dep: 150 + i * 240, path: [...CORRIDOR].reverse() },
]);

const OTHER: Array<[string, Kind, string[]]> = [
  ["Yamuna", "Superfast", ["SKDEL", "SKAGR", "SKGWL", "SKJHS", "SKBPL", "SKNGP"]],
  ["Vindhya", "Night", ["SKNGP", "SKBPL", "SKJHS", "SKGWL", "SKAGR", "SKDEL"]],
  ["Sabarmati Bay", "Superfast", ["SKMUM", "SKSUR", "SKAMD"]],
  ["Thar", "Express", ["SKAMD", "SKJDP", "SKJPR", "SKDEL"]],
  ["Hadoti", "Express", ["SKJPR", "SKKOT", "SKBPL"]],
  ["Gomti Bend", "Superfast", ["SKDEL", "SKKNP", "SKLKO"]],
  ["Ghats", "Night", ["SKLKO", "SKVNS", "SKPAT", "SKKOL"]],
  ["Hooghly", "Superfast", ["SKKOL", "SKPAT", "SKVNS", "SKKNP", "SKDEL"]],
  ["East Coast", "Express", ["SKKOL", "SKBBS", "SKVSK", "SKRJY", "SKBZA"]],
  ["Coromandel Sands", "Night", ["SKMAS", "SKNLR", "SKBZA", "SKRJY", "SKVSK", "SKBBS"]],
  ["Seven Hills", "Express", ["SKMAS", "SKTPT", "SKBLR"]],
  ["Kaveri Bend", "Superfast", ["SKMYS", "SKBLR", "SKMAS"]],
  ["Backwater", "Express", ["SKTVC", "SKERS", "SKCBE", "SKBLR"]],
  ["Temple Bell", "Passenger", ["SKMDU", "SKTRY", "SKMAS"]],
  ["Sahyadri Mist", "Express", ["SKMUM", "SKPUN", "SKSLP", "SKHYB"]],
  ["Konkan Rain", "Superfast", ["SKMUM", "SKGOA", "SKMNG", "SKERS"]],
  ["Chhattis Fort", "Night", ["SKNGP", "SKRPR", "SKRNC", "SKKOL"]],
  ["Teesta", "Express", ["SKKOL", "SKNJP", "SKGHY"]],
  ["Five Rivers", "Superfast", ["SKASR", "SKCDG", "SKDEL"]],
  ["Deccan Star", "Night", ["SKHYB", "SKSLP", "SKPUN", "SKMUM"]],
];
const otherPlans: Plan[] = OTHER.map(([name, type, path], i) => ({ number: `SKD${String(i + 1).padStart(2, "0")}`, name: `Skrim ${name} Demo`, type, dep: (i * 437 + 90) % 1440, path }));

const byCode = new Map(TOWNS.map((t) => [t.code, t]));
const place = (code: string): LonLat => { const t = byCode.get(code)!; return [t.lon, t.lat]; };
const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

function bends(a: string, b: string): LonLat[] {
  const there = BENDS[`${a}>${b}`];
  if (there) return there;
  const back = BENDS[`${b}>${a}`];
  if (back) return [...back].reverse();
  // A gentle bow, the same way round in both directions, so the line looks like a railway and not a ruler.
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const p = place(lo);
  const q = place(hi);
  const d = haversineKm(p, q);
  if (d < 40) return [];
  let h = 0;
  for (const c of lo + hi) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const amp = (((h % 200) - 100) / 100) * 0.05;
  const at = (f: number, s: number): LonLat => [p[0] + (q[0] - p[0]) * f - (q[1] - p[1]) * amp * s, p[1] + (q[1] - p[1]) * f + (q[0] - p[0]) * amp * s];
  const mid = [at(0.33, 1), at(0.67, -0.6)];
  return a === lo ? mid : mid.reverse();
}

/** A smooth line (Catmull-Rom, with short tangents) through the towns, a point every ~2 km, with each town's point index. */
export function demoLineThrough(path: string[]): { points: LonLat[]; stopIdx: number[] } {
  const ctrl: LonLat[] = [];
  const townAt: number[] = [];
  path.forEach((c, i) => {
    if (i) ctrl.push(...bends(path[i - 1], c));
    townAt.push(ctrl.length);
    ctrl.push(place(c));
  });
  const points: LonLat[] = [[round5(ctrl[0][0]), round5(ctrl[0][1])]];
  const idxOfCtrl = [0];
  for (let i = 0; i + 1 < ctrl.length; i++) {
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p0 = ctrl[i - 1] ?? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = ctrl[i + 2] ?? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const len = haversineKm(p1, p2);
    // Tangents are cut to this piece's own length, so a short piece next to a long one doesn't loop.
    const tan = (a: LonLat, b: LonLat): LonLat => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      const want = Math.min(l / 2, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
      return [(dx / l) * want, (dy / l) * want];
    };
    const m1 = tan(p0, p2);
    const m2 = tan(p1, p3);
    const n = Math.max(2, Math.round(len / 2));
    for (let k = 1; k <= n; k++) {
      const u = k / n;
      const u2 = u * u;
      const u3 = u2 * u;
      const h = (j: 0 | 1) => (2 * u3 - 3 * u2 + 1) * p1[j] + (u3 - 2 * u2 + u) * m1[j] + (-2 * u3 + 3 * u2) * p2[j] + (u3 - u2) * m2[j];
      points.push([round5(h(0)), round5(h(1))]);
    }
    idxOfCtrl.push(points.length - 1);
  }
  return { points, stopIdx: townAt.map((i) => idxOfCtrl[i]) };
}

export interface DemoRoute { trainNumber: string; points: LonLat[]; stopKm: number[]; lengthKm: number }

function build(plan: Plan): { train: RailTrain; route: DemoRoute } {
  const { points, stopIdx } = demoLineThrough(plan.path);
  const cum = cumulativeKm(points);
  const stopKm = stopIdx.map((i) => Math.round(cum[i] * 10) / 10);
  let clock = plan.dep;
  const last = plan.path.length - 1;
  const stops: RailStop[] = plan.path.map((code, i) => {
    if (i === 0) return { seq: 1, code, arr: null, dep: plan.dep, km: 0 };
    clock += Math.max(3, Math.round(((stopKm[i] - stopKm[i - 1]) / KMPH[plan.type]) * 60));
    const arr = clock;
    if (i === last) return { seq: i + 1, code, arr, dep: null, km: stopKm[i] };
    clock += LONG_HALT.has(code) ? 10 : plan.number.startsWith("SKR") ? 2 : 5;
    return { seq: i + 1, code, arr, dep: clock, km: stopKm[i] };
  });
  return {
    train: { number: plan.number, name: plan.name, type: plan.type, runDays: 127, runDaysChecked: true, stops },
    route: { trainNumber: plan.number, points, stopKm, lengthKm: stopKm[last] },
  };
}

export function railDemoNetwork(): { dataset: RailDataset; routes: DemoRoute[] } {
  const built = [...corridorPlans, ...otherPlans].map(build);
  const stations: RailStation[] = TOWNS.map((t) => ({ code: t.code, name: t.name, lat: t.lat, lon: t.lon, state: t.state, zone: null, altNames: [t.te, t.hi].filter((x): x is string => !!x) }));
  return { dataset: { stations, trains: built.map((b) => b.train) }, routes: built.map((b) => b.route) };
}

/** Days of made-up delay history given to each demo train. */
const DEMO_DELAY_DAYS = 14;

/** A made-up delay that builds up along the way and is the same every time it's worked out. */
export function demoDelay(train: string, runDate: string, stop: number): number {
  let h = 2166136261;
  for (const c of `${train}|${runDate}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  const lateness = (h % 100) / 100; // how bad this run is, 0 to 1
  const wobble = ((h >>> (stop % 24)) & 7) - 3;
  return Math.max(-3, Math.round(lateness * lateness * 4 * stop) + wobble);
}

async function writeDemoDelays(db: ConnectsLikeAPool, trains: RailTrain[], nowMs: number): Promise<void> {
  const rows: Array<[string, string, string, number]> = [];
  for (const t of trains) {
    for (let d = 2; d < DEMO_DELAY_DAYS + 2; d++) {
      const date = addDays(istDate(nowMs), -d);
      t.stops.forEach((s, i) => { if (i) rows.push([t.number, date, s.code, demoDelay(t.number, date, i)]); });
    }
  }
  const client = await db.connect();
  try {
    await client.query(
      `INSERT INTO rail_delay_log (train_number, run_date, station_code, delay_min, source)
       SELECT *, 'demo' FROM unnest($1::text[], $2::date[], $3::text[], $4::int[]) ON CONFLICT DO NOTHING`,
      [rows.map((r) => r[0]), rows.map((r) => r[1]), rows.map((r) => r[2]), rows.map((r) => r[3])],
    );
  } finally {
    client.release();
  }
}

/** Writes the demo network. Safe to run on every start: it replaces only its own trains. */
export async function seedRailDemoNetwork(db: ConnectsLikeAPool): Promise<{ trains: number; stops: number; stations: number }> {
  const { dataset, routes } = railDemoNetwork();
  const checked = checkDataset(dataset);
  if (checked.dropped.trains || checked.dropped.stations) throw new Error("The Skrim Rail demo network failed its own checks");
  const counts = await writeDataset(db, checked.dataset, RAIL_DEMO_NETWORK_SOURCE);
  await writeRoutes(db, routes.map((r) => ({ trainNumber: r.trainNumber, route: { points: r.points, stopKm: r.stopKm, lengthKm: r.lengthKm, kind: "mixed" as const } })), RAIL_DEMO_NETWORK_SOURCE);
  await writeDemoDelays(db, checked.dataset.trains, Date.now());
  return counts;
}
