// Copy of skrimfront src/lib/road (the shared road engine), kept the same so the server can replay daily rides and shifts. Re-copy when the app changes it.
/**
 * The shared road engine — timing things to meet the rider. A bus coming the
 * other way is placed so that it meets a careful rider at a chosen spot (a
 * blind bend, say), and goats start crossing just as the careful rider gets
 * there, so the level teaches what it means to. Uses the careful rider from
 * sim.ts, so the same level comes out on every phone and on the server.
 */
import { carefulInputs, FPS, initState, step, type Crossing, type Oncoming, type RoadLevel } from './sim.js';

/** The frame at which the careful rider first reaches each whole metre (index = metre). */
export function arrivals(l: RoadLevel): number[] {
  const { inputs } = carefulInputs(l);
  const by = new Map<number, string[]>();
  for (const i of inputs) { const a = by.get(i.f) ?? []; a.push(i.c); by.set(i.f, a); }
  // replay, writing down when each metre is reached
  const out: number[] = [];
  const s = initState(l);
  while (!s.done) {
    step(l, s, by.get(s.f) ?? []);
    for (let m = out.length; m <= s.s; m++) out.push(s.f);
  }
  return out;
}

export interface TimedPlan {
  crossing?: { x: number; wait: number; kind: Crossing['kind'] }[];
  oncoming?: { x: number; v: number; kind: Oncoming['kind'] }[];
}

/** Adds crossings (one at a time, nearest first) and then oncoming vehicles, timed to the careful rider. */
export function timed(l: RoadLevel, plan: TimedPlan): RoadLevel {
  let out: RoadLevel = { ...l, crossing: [...l.crossing], oncoming: [...l.oncoming] };
  for (const c of [...(plan.crossing ?? [])].sort((a, b) => a.x - b.x)) {
    const arr = arrivals(out);
    const at = arr[Math.floor(c.x)];
    if (at === undefined) continue;
    const f0 = at - 2 * FPS < 0 ? 0 : at - 2 * FPS;
    out = { ...out, crossing: [...out.crossing, { x: c.x, f0, f1: at + c.wait * FPS, kind: c.kind }] };
  }
  if (plan.oncoming?.length) {
    const arr = arrivals(out);
    const add: Oncoming[] = [];
    for (const o of plan.oncoming) {
      const at = arr[Math.floor(o.x)];
      if (at === undefined) continue;
      add.push({ p0: o.x + (o.v * at) / FPS, v: o.v, kind: o.kind });
    }
    out = { ...out, oncoming: [...out.oncoming, ...add] };
  }
  return out;
}
