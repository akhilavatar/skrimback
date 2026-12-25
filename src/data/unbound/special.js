import { DISTRICT_COUNT, DISTRICT_SIZE } from "./districts.js";
import { hash } from "./rng.js";
import { makeCase } from "./maker.js";
import { SEEDS } from "./seeds.js";
import { estimateSeconds } from "./time.js";
import { newCase, replayAct, scoreFor, starsFor } from "./engine.js";
const IST_MS = 5.5 * 3_600_000, SIX_MS = 6 * 3_600_000;
/** The case day (YYYY-MM-DD): it changes at 6 AM India time. */
export function caseDay(nowMs) { return new Date(nowMs + IST_MS - SIX_MS).toISOString().slice(0, 10); }
/** The challenge week: the case day of the Monday it started. */
export function caseWeek(nowMs) {
    const d = new Date(nowMs + IST_MS - SIX_MS);
    const back = (d.getUTCDay() + 6) % 7;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}
const STORY_LOCAL = new Set([111, 222, 333, 444, 555, 666, 777, 888, 1000]);
export function dailyCaseNo(day) {
    const h = hash(`unbound-daily:${day}`);
    const district = 1 + (h % DISTRICT_COUNT);
    let local = 21 + (Math.floor(h / DISTRICT_COUNT) % 979);
    while (local % 10 === 0 || STORY_LOCAL.has(local))
        local++;
    return (district - 1) * DISTRICT_SIZE + local;
}
export function weeklyCaseNo(week) {
    const h = hash(`unbound-weekly:${week}`);
    const district = 1 + (h % DISTRICT_COUNT);
    const local = 100 * (1 + (Math.floor(h / DISTRICT_COUNT) % 9));
    return (district - 1) * DISTRICT_SIZE + local;
}
const cache = new Map();
export function caseFor(n) {
    let c = cache.get(n);
    if (!c) {
        c = makeCase(n, { bump: SEEDS[n] ?? 0 });
        if (cache.size > 50)
            cache.clear();
        cache.set(n, c);
    }
    return c;
}
/** Reads the app's recorded actions (a JSON list of short lists). Null if it can't be read. */
export function decodeActs(raw) {
    let v;
    try {
        v = JSON.parse(raw);
    }
    catch {
        return null;
    }
    if (!Array.isArray(v) || v.length > 3_000)
        return null;
    const out = [];
    for (const a of v) {
        if (!Array.isArray(a) || a.length < 1 || a.length > 3 || typeof a[0] !== "string" || a[0].length !== 1)
            return null;
        out.push(a);
    }
    return out;
}
/**
 * Replays the actions and scores the case with the server's own clock. The
 * board score is 80% of the case score plus up to 600 for speed: full speed
 * points at half the expected time or less, none at twice the expected time.
 */
export function replayRun(def, acts, seconds) {
    let s = newCase(def);
    for (const a of acts) {
        s = replayAct(def, s, a);
        if (s.done)
            break;
    }
    s = { ...s, time: Math.max(0, Math.round(seconds)) };
    if (!s.done)
        return { done: false, state: s, score: 0, stars: 0, seconds: s.time };
    const est = estimateSeconds(def);
    const speed = Math.round(600 * Math.min(1, Math.max(0, (2 * est - s.time) / (1.5 * est))));
    return { done: true, state: s, score: Math.min(3_000, Math.round(scoreFor(def, s) * 0.8) + speed), stars: starsFor(def, s), seconds: s.time };
}
/** A case closed faster than this can't have been played: a quarter of the expected time, at least 4 minutes. */
export const fastest = (def) => Math.max(240, Math.round(estimateSeconds(def) / 4));
