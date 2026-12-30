// Copy of skrimfront src/lib/ghat/dash/maker.ts (Ghat Road Rider road dash), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider (road dash) — the ride maker. Every ride comes from its
 * number and a seed, so the same ride is the same on every phone and on the
 * server. The place (state and district) sets the kind of road: city roads
 * have 3 or 4 lanes full of autos and cars, hill and forest roads have 2
 * lanes with buses coming the other way, the desert has long fast roads with
 * camel carts and trucks, and so on. Rides get longer and busier through a
 * region; every 10th is a challenge, every 100th a boss (festival traffic)
 * and ride 1,000 the region's finale. The careful rider must be able to
 * finish every ride, or the maker tries the next seed (and, at the end,
 * thins the traffic).
 */
import { rng, int, pick, type Rand } from '../arcade/rng.js';
import { placeOf, type Land } from './places.js';
import { carefulInputs, FPS, type DashLevel, type Goal, type Hazard, type Vehicle, type VehicleKind, type Chai } from './sim.js';

export const REGION_SIZE = 1_000;

interface LandRule { lanes: [number, number]; top: number; traffic: VehicleKind[]; oncoming: VehicleKind[]; cows: number; potholes: number; breakers: number; barricades: number }
const LAND: Record<Land, LandRule> = {
  city: { lanes: [3, 4], top: 17, traffic: ['auto', 'auto', 'car', 'car', 'bike', 'bike', 'bus', 'cart'], oncoming: [], cows: 0.25, potholes: 0.6, breakers: 0.5, barricades: 0.5 },
  plains: { lanes: [2, 3], top: 20, traffic: ['truck', 'tractor', 'auto', 'car', 'bike', 'bus'], oncoming: ['bus', 'truck', 'car'], cows: 0.5, potholes: 0.6, breakers: 0.4, barricades: 0.2 },
  coast: { lanes: [2, 3], top: 19, traffic: ['auto', 'bike', 'car', 'bus', 'cart'], oncoming: ['bus', 'car'], cows: 0.3, potholes: 0.5, breakers: 0.4, barricades: 0.2 },
  desert: { lanes: [2, 2], top: 22, traffic: ['truck', 'truck', 'car', 'cart', 'tractor'], oncoming: ['truck', 'bus'], cows: 0.4, potholes: 0.3, breakers: 0.2, barricades: 0.1 },
  hills: { lanes: [2, 2], top: 16, traffic: ['bus', 'truck', 'car', 'bike'], oncoming: ['bus', 'truck', 'car'], cows: 0.4, potholes: 0.5, breakers: 0.2, barricades: 0.2 },
  forest: { lanes: [2, 2], top: 17, traffic: ['bike', 'car', 'truck', 'cart'], oncoming: ['bus', 'truck'], cows: 0.5, potholes: 0.6, breakers: 0.2, barricades: 0.1 },
  snow: { lanes: [2, 2], top: 14, traffic: ['truck', 'car', 'bus'], oncoming: ['truck', 'bus'], cows: 0.3, potholes: 0.7, breakers: 0.1, barricades: 0.2 },
  tea: { lanes: [2, 2], top: 16, traffic: ['bike', 'car', 'tractor', 'bus'], oncoming: ['bus', 'car'], cows: 0.4, potholes: 0.5, breakers: 0.3, barricades: 0.1 },
  river: { lanes: [2, 3], top: 18, traffic: ['auto', 'tractor', 'bike', 'car', 'bus'], oncoming: ['bus', 'truck'], cows: 0.5, potholes: 0.5, breakers: 0.3, barricades: 0.2 },
};
/** usual speed of each vehicle going your way (m/s) */
const SPEED: Record<VehicleKind, [number, number]> = { auto: [6, 9], car: [8, 12], bike: [7, 11], bus: [7, 10], truck: [6, 9], tractor: [3, 5], cart: [2, 4] };

export function kindOfLocal(local: number): DashLevel['kind'] {
  return local === REGION_SIZE ? 'finale' : local % 100 === 0 ? 'boss' : local % 10 === 0 ? 'challenge' : 'normal';
}

/** What turns up as you ride through a region (by ride number in the region): something new every so often. */
export type Thing = 'traffic' | 'breaker' | 'oncoming' | 'cow' | 'pothole' | 'barricade' | 'night' | 'rain' | 'rush';
export const THINGS: [number, Thing][] = [[1, 'traffic'], [3, 'breaker'], [5, 'oncoming'], [7, 'cow'], [10, 'pothole'], [20, 'barricade'], [30, 'night'], [40, 'rain'], [60, 'rush']];
export function thingsAt(local: number): Thing[] { return THINGS.filter(([n]) => local >= n).map(([, t]) => t); }

const WET_STATES = ['Kerala', 'Goa', 'Assam', 'Meghalaya', 'Mizoram', 'Tripura', 'Sikkim', 'West Bengal', 'Andaman and Nicobar Islands'];

export function makeDash(region: number, local: number, seedOff = 0, thin = 1): DashLevel {
  const seed = region * 100_003 + local * 7_919 + seedOff * 104_729;
  const r: Rand = rng(seed);
  const place = placeOf(region, local);
  const rule = LAND[place.land];
  const kind = kindOfLocal(local);
  const things = thingsAt(local);
  // how hard: 0 at the start of a region, 1 near its end; later regions start a little harder
  const k = Math.min(1, local / 400 + (region - 1) * 0.04);
  const busy = (kind === 'boss' || kind === 'finale' ? 1.5 : kind === 'challenge' ? 1.2 : 1) * thin;
  const lanes = local < 5 ? 2 : int(r, rule.lanes[0], rule.lanes[1]);
  const oncomingLane = lanes === 2 && rule.oncoming.length && things.includes('oncoming') ? 1 : -1;
  const length = Math.round(450 + k * 1100 + (kind === 'boss' ? 300 : kind === 'finale' ? 600 : 0) + int(r, 0, 150));
  const top = Math.round((rule.top + k * 3) * 10) / 10;
  const cruise = Math.round(top * 0.62 * 10) / 10;
  const night = things.includes('night') && r() < 0.18;
  const wet = things.includes('rain') && WET_STATES.includes(place.state.name) && r() < 0.35;
  const myLanes = Array.from({ length: lanes }, (_, i) => i).filter((i) => i !== oncomingLane);

  const vehicles: Vehicle[] = [];
  if (things.includes('traffic')) {
    const n = Math.round((3 + k * 18) * busy * (length / 1000) * (lanes / 2));
    for (let i = 0; i < n; i++) {
      const kd = pick(r, things.includes('rush') ? rule.traffic : rule.traffic.slice(0, Math.max(2, Math.ceil(rule.traffic.length * (0.4 + k)))));
      const [lo, hi] = SPEED[kd];
      vehicles.push({ lane: pick(r, myLanes), d0: Math.round(40 + r() * (length - 60)), v: Math.round((lo + r() * (hi - lo)) * 10) / 10, kind: kd });
    }
  }
  if (oncomingLane >= 0) {
    const n = Math.round((2 + k * 8) * busy * (length / 1000));
    for (let i = 0; i < n; i++) {
      const kd = pick(r, rule.oncoming);
      const [lo, hi] = SPEED[kd];
      vehicles.push({ lane: oncomingLane, d0: Math.round(120 + r() * (length + 400)), v: -Math.round((lo + r() * (hi - lo)) * 10) / 10, kind: kd });
    }
  }
  const hazards: Hazard[] = [];
  const spot = () => Math.round(60 + r() * (length - 90));
  if (things.includes('breaker')) for (let i = 0, n = Math.round(rule.breakers * (1 + k * 3)); i < n; i++) hazards.push({ lane: 0, d: spot(), kind: 'breaker' });
  if (things.includes('pothole')) for (let i = 0, n = Math.round(rule.potholes * (2 + k * 6)); i < n; i++) hazards.push({ lane: int(r, 0, lanes - 1), d: spot(), kind: 'pothole' });
  if (things.includes('cow')) for (let i = 0, n = Math.round(rule.cows * (1 + k * 4) * busy); i < n; i++) hazards.push({ lane: pick(r, myLanes), d: spot(), kind: 'cow' });
  if (things.includes('barricade')) for (let i = 0, n = Math.round(rule.barricades * (1 + k * 3)); i < n; i++) hazards.push({ lane: pick(r, myLanes), d: spot(), kind: 'barricade' });
  hazards.sort((a, b) => a.d - b.d);
  // chai cups in short rows along a lane
  const chai: Chai[] = [];
  for (let i = 0, rows = 2 + Math.round(k * 4); i < rows; i++) {
    const lane = pick(r, myLanes), d = Math.round(50 + r() * (length - 90));
    for (let j = 0; j < 4; j++) chai.push({ lane, d: d + j * 6 });
  }
  const goals: Goal[] = [{ kind: 'finish' }, { kind: 'chai', n: Math.max(4, Math.ceil(chai.length * 0.5)) }, { kind: 'near', n: 2 + Math.round(k * 4) }, { kind: 'clean' }, { kind: 'time' }];
  const goal: Goal = local <= 2 ? { kind: 'finish' } : goals[local % goals.length];
  const par = Math.round(length / (top * 0.82) + 4);
  return { id: (region - 1) * REGION_SIZE + local, part: region, seed, state: place.state.name, district: place.district, land: place.land, lanes, oncomingLane, length, top, cruise, vehicles, hazards, chai, night, wet, goal, par, kind };
}

/** The careful rider can finish it (and in time). */
export function checked(l: DashLevel): boolean {
  const run = carefulInputs(l);
  return run.state.outcome === 'won' && run.state.f / FPS <= l.par * 2.2;
}

/** A ride the careful rider can finish: the first good seed, then thinner traffic if needed. */
export function dashAt(region: number, local: number, seedBase = 0): DashLevel {
  for (const thin of [1, 0.75, 0.5, 0.3]) {
    for (let s = 0; s < 5; s++) {
      const l = makeDash(region, local, seedBase + s, thin);
      if (checked(l)) return l;
    }
  }
  // last resort: no traffic at all (always finishable)
  const l = makeDash(region, local, seedBase, 0);
  return { ...l, vehicles: [], hazards: l.hazards.filter((h) => h.kind !== 'cow' && h.kind !== 'barricade') };
}
