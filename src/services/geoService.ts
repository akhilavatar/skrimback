// -----------------------------------------------------------------------------
// src/services/geoService.ts — automatic location for India.
//
//   reverseGeocode(lat, lon)  phone GPS → { village, district, state, pincode }
//   lookupPincode("524305")   PIN code  → { district, state, villages[] }
//   canonicalState / canonicalDistrict  fix spelling so "Andhrapradesh",
//                             "andhra pradesh" and "AP" all become one name.
//
// Sources:
//   1. Amazon Location Service (Geo Places ReverseGeocode) in
//      LOCATION_REGION (default ap-south-1 — not offered in ap-south-2).
//   2. India Post's All India Pincode Directory, bundled in
//      src/data/indiaPincodesData.ts (19,486 PIN codes, 740 districts,
//      ~150k post-office points). Used for PIN codes, for canonical names,
//      and as the offline fallback (nearest post office) when Amazon
//      Location is off or fails.
//
// PRIVACY: coordinates are used for this one lookup only. They are never
// stored and never logged.
//
// LOCATION_LOOKUP: "aws" (default whenever S3 is configured — production) or
// "offline" (India Post data only — local dev / tests).
// -----------------------------------------------------------------------------
import { gunzipSync } from "node:zlib";
import { INDIA_PINCODES_GZ_B64 } from "../data/indiaPincodesData.js";
import { GeoPlacesClient, ReverseGeocodeCommand } from "@aws-sdk/client-geo-places";
import { config } from "../config.js";
import { logError } from "../logger.js";

export interface Area { village: string; district: string; state: string; pincode: string; source: "aws" | "offline" | "pincode" }

interface PinData {
  states: string[];
  districts: string[];
  pins: Record<string, [number, number]>;
  lat: number[]; // ×1e4
  lon: number[];
  pin: string[];
  office: string[];
}

let data: PinData | null = null;
let grid: Map<string, number[]> | null = null;
let officesByPin: Map<string, string[]> | null = null;
let stateKeys: Map<string, string> | null = null;
let districtKeys: Map<string, { name: string; state: string }[]> | null = null;
let districtsByState: Map<string, string[]> | null = null;

export const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

const STATE_ALIASES: Record<string, string> = {
  ap: "Andhra Pradesh", ts: "Telangana", tn: "Tamil Nadu", ka: "Karnataka", kl: "Kerala", mh: "Maharashtra", up: "Uttar Pradesh", mp: "Madhya Pradesh",
  wb: "West Bengal", hp: "Himachal Pradesh", uk: "Uttarakhand", jk: "Jammu and Kashmir", od: "Odisha", or: "Odisha", rj: "Rajasthan", gj: "Gujarat",
  orissa: "Odisha", pondicherry: "Puducherry", uttaranchal: "Uttarakhand", newdelhi: "Delhi", nctofdelhi: "Delhi", jammukashmir: "Jammu and Kashmir",
  andamannicobar: "Andaman and Nicobar Islands", andaman: "Andaman and Nicobar Islands", dadranagarhaveli: "Dadra and Nagar Haveli and Daman and Diu",
  damandiu: "Dadra and Nagar Haveli and Daman and Diu", chattisgarh: "Chhattisgarh", telengana: "Telangana",
};
const DISTRICT_ALIASES: Record<string, string> = {
  spsrnellore: "Nellore", sripottisriramulunellore: "Nellore", kadapa: "YSR Kadapa", cuddapah: "YSR Kadapa", ysr: "YSR Kadapa",
  vizag: "Visakhapatnam", visakhapatanam: "Visakhapatnam", bangalore: "Bengaluru Urban", bengaluru: "Bengaluru Urban", bangaloreurban: "Bengaluru Urban",
  warangalurban: "Hanumakonda", gurgaon: "Gurugram", calcutta: "Kolkata", bombay: "Mumbai", madras: "Chennai",
};

function load(): PinData {
  if (data) return data;
  const raw = Buffer.from(INDIA_PINCODES_GZ_B64, "base64");
  data = JSON.parse(gunzipSync(raw).toString("utf8")) as PinData;
  grid = new Map();
  officesByPin = new Map();
  for (let i = 0; i < data.lat.length; i++) {
    const g = `${Math.floor(data.lat[i] / 1000)}:${Math.floor(data.lon[i] / 1000)}`; // 0.1° cells (~11 km)
    (grid.get(g) || grid.set(g, []).get(g)!).push(i);
    const list = officesByPin.get(data.pin[i]) || officesByPin.set(data.pin[i], []).get(data.pin[i])!;
    if (data.office[i] && !list.includes(data.office[i])) list.push(data.office[i]);
  }
  stateKeys = new Map(data.states.map((s) => [key(s), s]));
  for (const [k, v] of Object.entries(STATE_ALIASES)) stateKeys.set(k, v);
  districtKeys = new Map();
  districtsByState = new Map();
  for (const [d, s] of Object.values(data.pins)) {
    const name = data.districts[d];
    const state = data.states[s];
    const list = districtKeys.get(key(name)) || districtKeys.set(key(name), []).get(key(name))!;
    if (!list.some((x) => x.state === state)) list.push({ name, state });
    const ds = districtsByState.get(state) || districtsByState.set(state, []).get(state)!;
    if (!ds.includes(name)) ds.push(name);
  }
  for (const ds of districtsByState.values()) ds.sort();
  return data;
}

/**
 * Low SYS-B06: each state / UT also carries its Hindi name and its name in the
 * state's own main language, so a picker can show "उत्तर प्रदेश" or
 * "తెలంగాణ" to people who read those scripts. Keyed by key(englishName).
 */
const STATE_NAMES: Record<string, { hi: string; local: string }> = {
  andhrapradesh: { hi: "आंध्र प्रदेश", local: "ఆంధ్రప్రదేశ్" },
  arunachalpradesh: { hi: "अरुणाचल प्रदेश", local: "अरुणाचल प्रदेश" },
  assam: { hi: "असम", local: "অসম" },
  bihar: { hi: "बिहार", local: "बिहार" },
  chhattisgarh: { hi: "छत्तीसगढ़", local: "छत्तीसगढ़" },
  goa: { hi: "गोवा", local: "गोंय" },
  gujarat: { hi: "गुजरात", local: "ગુજરાત" },
  haryana: { hi: "हरियाणा", local: "हरियाणा" },
  himachalpradesh: { hi: "हिमाचल प्रदेश", local: "हिमाचल प्रदेश" },
  jharkhand: { hi: "झारखंड", local: "झारखंड" },
  karnataka: { hi: "कर्नाटक", local: "ಕರ್ನಾಟಕ" },
  kerala: { hi: "केरल", local: "കേരളം" },
  madhyapradesh: { hi: "मध्य प्रदेश", local: "मध्य प्रदेश" },
  maharashtra: { hi: "महाराष्ट्र", local: "महाराष्ट्र" },
  manipur: { hi: "मणिपुर", local: "মণিপুর" },
  meghalaya: { hi: "मेघालय", local: "मेघालय" },
  mizoram: { hi: "मिज़ोरम", local: "मिज़ोरम" },
  nagaland: { hi: "नागालैंड", local: "नागालैंड" },
  odisha: { hi: "ओडिशा", local: "ଓଡ଼ିଶା" },
  punjab: { hi: "पंजाब", local: "ਪੰਜਾਬ" },
  rajasthan: { hi: "राजस्थान", local: "राजस्थान" },
  sikkim: { hi: "सिक्किम", local: "सिक्किम" },
  tamilnadu: { hi: "तमिलनाडु", local: "தமிழ்நாடு" },
  telangana: { hi: "तेलंगाना", local: "తెలంగాణ" },
  tripura: { hi: "त्रिपुरा", local: "ত্রিপুরা" },
  uttarpradesh: { hi: "उत्तर प्रदेश", local: "उत्तर प्रदेश" },
  uttarakhand: { hi: "उत्तराखंड", local: "उत्तराखंड" },
  westbengal: { hi: "पश्चिम बंगाल", local: "পশ্চিমবঙ্গ" },
  andamanandnicobarislands: { hi: "अंडमान और निकोबार द्वीपसमूह", local: "अंडमान और निकोबार द्वीपसमूह" },
  chandigarh: { hi: "चंडीगढ़", local: "चंडीगढ़" },
  dadraandnagarhavelianddamananddiu: { hi: "दादरा और नगर हवेली और दमन और दीव", local: "दादरा और नगर हवेली और दमन और दीव" },
  delhi: { hi: "दिल्ली", local: "दिल्ली" },
  jammuandkashmir: { hi: "जम्मू और कश्मीर", local: "जम्मू और कश्मीर" },
  ladakh: { hi: "लद्दाख", local: "लद्दाख" },
  lakshadweep: { hi: "लक्षद्वीप", local: "लक्षद्वीप" },
  puducherry: { hi: "पुडुचेरी", local: "புதுச்சேரி" },
};

/** All states / UTs with their districts (India Post spelling), plus Hindi and local names where known. */
export function statesWithDistricts(): { name: string; nameEn: string; nameHi?: string; nameLocal?: string; districts: string[] }[] {
  const d = load();
  return [...d.states].sort().map((name) => {
    const n = STATE_NAMES[key(name)];
    // Round 11 (ADM-I08): nameEn spells out the English name beside nameLocal.
    return { name, nameEn: name, ...(n ? { nameHi: n.hi, nameLocal: n.local } : {}), districts: districtsByState!.get(name) || [] };
  });
}

const titleCase = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase().replace(/(^|[\s-])([a-z])/g, (m) => m.toUpperCase());

/** "andhrapradesh" → "Andhra Pradesh". Unknown input is tidied, never dropped. */
export function canonicalState(input: string | null | undefined): string {
  const s = (input || "").trim();
  if (!s) return "";
  load();
  return stateKeys!.get(key(s)) || titleCase(s);
}

/** "spsr nellore" → "Nellore". Prefers a district in the given state. */
export function canonicalDistrict(input: string | null | undefined, state?: string): string {
  const s = (input || "").trim();
  if (!s) return "";
  load();
  const k = key(s);
  const alias = DISTRICT_ALIASES[k];
  const hits = districtKeys!.get(alias ? key(alias) : k);
  if (hits?.length) {
    const st = state ? canonicalState(state) : "";
    return (hits.find((h) => h.state === st) || hits[0]).name;
  }
  return alias || titleCase(s);
}

export function lookupPincode(pin: string): { pincode: string; district: string; state: string; villages: string[] } | null {
  if (!/^\d{6}$/.test(pin)) return null;
  const d = load();
  const hit = d.pins[pin];
  if (!hit) return null;
  return { pincode: pin, district: d.districts[hit[0]], state: d.states[hit[1]], villages: (officesByPin!.get(pin) || []).slice(0, 30) };
}

/** Nearest India Post office (offline). */
export function nearestOffice(lat: number, lon: number): { pincode: string; village: string; km: number } | null {
  const d = load();
  const la = Math.round(lat * 1e4);
  const lo = Math.round(lon * 1e4);
  const cy = Math.floor(la / 1000);
  const cx = Math.floor(lo / 1000);
  for (let r = 1; r <= 4; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        for (const i of grid!.get(`${y}:${x}`) || []) {
          const dy = d.lat[i] - la;
          const dx = (d.lon[i] - lo) * Math.cos((lat * Math.PI) / 180);
          const dd = dy * dy + dx * dx;
          if (dd < bestD) { bestD = dd; best = i; }
        }
      }
    }
    if (best >= 0) return { pincode: d.pin[best], village: d.office[best], km: Math.round((Math.sqrt(bestD) / 1e4) * 111) };
  }
  return null;
}

/**
 * Round 15 (CON-B32): the k nearest India Post offices within maxKm. A few
 * offices in the India Post data sit at the wrong coordinates (one village
 * in Vidisha is placed in the middle of Mumbai), so one nearest office can
 * be badly wrong; reverseGeocode lets the nearby offices vote instead.
 */
export function nearestOffices(lat: number, lon: number, k: number, maxKm: number): Array<{ pincode: string; village: string; km: number }> {
  const d = load();
  const la = Math.round(lat * 1e4);
  const lo = Math.round(lon * 1e4);
  const cy = Math.floor(la / 1000);
  const cx = Math.floor(lo / 1000);
  // Grid cells are 0.1 degree (about 11 km); look far enough to cover maxKm.
  const r = Math.min(6, Math.max(1, Math.ceil(maxKm / 11)));
  const cos = Math.cos((lat * Math.PI) / 180);
  const found: Array<{ i: number; dd: number }> = [];
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      for (const i of grid!.get(`${y}:${x}`) || []) {
        const dy = d.lat[i] - la;
        const dx = (d.lon[i] - lo) * cos;
        found.push({ i, dd: dy * dy + dx * dx });
      }
    }
  }
  found.sort((a, b) => a.dd - b.dd);
  const out: Array<{ pincode: string; village: string; km: number }> = [];
  for (const { i, dd } of found) {
    const km = (Math.sqrt(dd) / 1e4) * 111;
    if (km > maxKm || out.length >= k) break;
    out.push({ pincode: d.pin[i], village: d.office[i], km: Math.round(km * 10) / 10 });
  }
  return out;
}

/**
 * Round 15 (CON-B32): the place for a location from the offline data, by a
 * vote of the nearest offices. The district (and state) most of them share
 * wins, and the name shown is the nearest office in that district. When the
 * offices don't clearly agree, there is no trusted name and this returns null,
 * so the app shows only the coordinates instead of a wrong place.
 */
export function offlineAreaByVote(lat: number, lon: number): Area | null {
  const offices = nearestOffices(lat, lon, 15, 25);
  if (offices.length === 0) return null;
  const votes = new Map<string, number>();
  const info = offices.map((o) => {
    const p = lookupPincode(o.pincode);
    const key = p ? `${p.state}|${p.district}` : "";
    if (key) votes.set(key, (votes.get(key) || 0) + 1);
    return { ...o, key, district: p?.district || "", state: p?.state || "" };
  });
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const [bestKey, bestVotes] = ranked[0] || ["", 0];
  const runnerUp = ranked[1]?.[1] || 0;
  // With three or more offices nearby, the leading district needs at least 40%
  // of them and a clear lead (mislocated offices come in small clusters). With
  // fewer, the nearest office must be close and agree.
  const enough =
    offices.length >= 3
      ? bestVotes * 5 >= offices.length * 2 && bestVotes >= runnerUp + 2
      : info[0].km <= 10 && info[0].key === bestKey;
  if (!bestKey || !enough) return null;
  const pick = info.find((o) => o.key === bestKey)!;
  return { village: pick.village, district: pick.district, state: pick.state, pincode: pick.pincode, source: "offline" };
}

// ---------------------------------------------------------------- reverse geocoding

let modeOverride: "aws" | "offline" | null = null;
export function __setGeoMode(m: "aws" | "offline" | null) { modeOverride = m; }
export function geoMode(): "aws" | "offline" {
  if (modeOverride) return modeOverride;
  const raw = (process.env.LOCATION_LOOKUP || "").toLowerCase();
  if (raw === "offline" || raw === "aws") return raw;
  return config.s3 ? "aws" : "offline";
}

let client: GeoPlacesClient | null = null;
const geo = () => (client ||= new GeoPlacesClient({ region: process.env.LOCATION_REGION || "ap-south-1" }));

export const inIndia = (lat: number, lon: number) => lat >= 6 && lat <= 37.6 && lon >= 68 && lon <= 97.5;

export async function reverseGeocode(lat: number, lon: number): Promise<Area | null> {
  if (!inIndia(lat, lon)) return null;
  if (geoMode() === "aws") {
    try {
      const r = await geo().send(new ReverseGeocodeCommand({ QueryPosition: [lon, lat], MaxResults: 1, Language: "en" }));
      const a = r.ResultItems?.[0]?.Address;
      if (a && a.Country?.Code2 === "IN") {
        const pin = (a.PostalCode || "").replace(/\D/g, "").slice(0, 6);
        const fromPin = pin ? lookupPincode(pin) : null;
        const state = fromPin?.state || canonicalState(a.Region?.Name);
        const district = fromPin?.district || canonicalDistrict(a.SubRegion?.Name || a.Locality, state);
        if (district || state) return { village: (a.Locality || "").trim(), district, state, pincode: fromPin ? pin : "", source: "aws" };
      }
    } catch (err) {
      // Never log coordinates.
      logError("Location lookup failed, using India Post fallback", { message: err instanceof Error ? err.name : String(err) });
    }
  }
  return offlineAreaByVote(lat, lon);
}

/**
 * Jyotish Mitra round 1: find a birth place in India by village / town /
 * post-office name or by 6-digit PIN code (offline India Post data). Each
 * result carries the post office's coordinates, which is close enough for a
 * birth chart (1 km moves the Lagna by about 4 seconds of time). Names that
 * start with the query come first, then names that contain it.
 */
export function searchIndiaPlaces(query: string, limit: number): Array<{ name: string; district: string; state: string; pincode: string; latitude: number; longitude: number }> {
  const d = load();
  const q = query.trim();
  const out: Array<{ name: string; district: string; state: string; pincode: string; latitude: number; longitude: number }> = [];
  const seen = new Set<string>();
  const push = (i: number) => {
    const hit = d.pins[d.pin[i]];
    if (!hit) return;
    const row = { name: d.office[i], district: d.districts[hit[0]], state: d.states[hit[1]], pincode: d.pin[i], latitude: d.lat[i] / 1e4, longitude: d.lon[i] / 1e4 };
    const id = `${key(row.name)}|${row.district}|${row.state}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(row);
  };
  if (/^\d{6}$/.test(q)) {
    for (let i = 0; i < d.pin.length && out.length < limit; i++) if (d.pin[i] === q) push(i);
    return out;
  }
  const k = key(q);
  if (k.length < 2) return out;
  const contains: number[] = [];
  for (let i = 0; i < d.office.length && out.length < limit; i++) {
    const name = key(d.office[i] || "");
    if (name.startsWith(k)) push(i);
    else if (contains.length < limit && name.includes(k)) contains.push(i);
  }
  for (const i of contains) {
    if (out.length >= limit) break;
    push(i);
  }
  return out;
}
