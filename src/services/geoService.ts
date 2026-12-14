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

/** All states / UTs with their districts (India Post spelling). */
export function statesWithDistricts(): { name: string; districts: string[] }[] {
  const d = load();
  return [...d.states].sort().map((name) => ({ name, districts: districtsByState!.get(name) || [] }));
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
  const near = nearestOffice(lat, lon);
  if (!near || near.km > 60) return null;
  const p = lookupPincode(near.pincode);
  if (!p) return null;
  return { village: near.village, district: p.district, state: p.state, pincode: near.pincode, source: "offline" };
}
