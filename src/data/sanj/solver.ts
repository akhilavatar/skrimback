/**
 * Sanjeevani — the level checker's bot. It plays a mission the way a good
 * player would, with only the lathi: it rolls away from a Khokhla about to
 * strike, fights the ones that come close, walks the streets to each waiting
 * person or crate, and leads everyone home to the safe zone. A mission passes
 * when the bot finishes it with 2 hearts or more to spare (every survivor in
 * the team) and time in hand. The bot leads; team-mates help on their own.
 */
import { DT, KHOKHLE, SPECIALS, inBox, leader, newState, seen, step, upright, weaponOf, type Input, type Khokhla, type LevelDef, type Spot, type State } from './engine.js';
import { distances, gridOf, waypoint, type Grid } from './mapgen.js';

const angDiff = (a: number, b: number) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

/** Remembers the map's grid and the distance fields it has worked out. */
export class Bot {
  private g: Grid;
  private fields = new Map<string, Int16Array>();
  constructor(private l: LevelDef) { this.g = gridOf(l.map); }
  private walk(from: Spot, to: Spot): Spot {
    const key = `${Math.floor(to.x)},${Math.floor(to.z)}`;
    let f = this.fields.get(key);
    if (!f) { f = distances(this.g, to); this.fields.set(key, f); }
    return waypoint(this.g, from, to, f);
  }
  input(s: State): Input {
    const l = this.l, h = leader(s), W = weaponOf(l), m = l.map;
    const inp: Input = { mx: 0, mz: 0, attack: false, dodge: false, special: false };
    const move = (p: Spot): Input => { const a = Math.atan2(p.z - h.z, p.x - h.x); return { ...inp, mx: Math.cos(a), mz: Math.sin(a) }; };
    const go = (to: Spot): Input => move(this.walk(h, to));
    // it sees only what a player would: a crawler in the grass stays hidden until close
    const foes = s.khokhle.filter((k) => upright(k) && seen(s, k));
    const dist = (k: Khokhla) => Math.hypot(k.x - h.x, k.z - h.z);
    // danger: a Khokhla winding up close, about to strike
    const danger = foes.find((k) => { const d = KHOKHLE[k.kind]; return k.state === 'windup' && k.t > d.windup - 0.3 && dist(k) < d.reach + 0.9; });
    if (danger) {
      const away = Math.atan2(h.z - danger.z, h.x - danger.x);
      if (h.dodgeCd === 0 && h.dodge === 0) return { ...inp, mx: Math.cos(away), mz: Math.sin(away), dodge: !s.prev.dodge };
      return { ...inp, mx: Math.cos(away), mz: Math.sin(away) };
    }
    const sp = SPECIALS[h.role];
    if (h.special >= sp.charge) {
      const close = foes.filter((k) => dist(k) <= sp.r).length;
      const hurt = s.team.some((o) => (o.hp <= 3) && Math.hypot(o.x - h.x, o.z - h.z) <= sp.r);
      if ((sp.kind === 'heal' && hurt) || (sp.kind === 'spin' && close >= 3) || (sp.kind === 'flare' && close >= 2)) return { ...inp, special: !s.prev.special };
    }
    // fight what is close, or coming
    const near = foes.filter((k) => dist(k) < (k.state === 'wander' ? 2.2 : 3.6));
    // also anything chasing a person who follows us
    const followers = s.people.filter((p) => p.state === 'following');
    const threat = foes.find((k) => k.state !== 'wander' && followers.some((p) => Math.hypot(p.x - k.x, p.z - k.z) < 2.5));
    const target = near.length ? near.reduce((a, b) => (dist(b) < dist(a) ? b : a)) : threat;
    if (target) {
      const d = dist(target), reach = W.reach + KHOKHLE[target.kind].r - 0.25;
      // a helmeted one shrugs off light hits: keep the combo going so every third swing lands
      if (d > reach) return d < 2.2 ? move(target) : go(target);
      const toT = Math.atan2(target.z - h.z, target.x - h.x);
      if (Math.abs(angDiff(toT, h.face)) > 1.2 && h.swing < 0) return { ...inp, mx: Math.cos(toT) * 0.2, mz: Math.sin(toT) * 0.2, attack: !s.prev.attack && h.cd === 0 };
      return { ...inp, attack: !s.prev.attack && h.cd === 0 };
    }
    const home = { x: (m.safe.x0 + m.safe.x1) / 2, z: (m.safe.z0 + m.safe.z1) / 2 };
    switch (l.goal) {
      case 'rescue': {
        const waiting = s.people.filter((p) => p.state === 'waiting' && p.scared === 0);
        // bring a group home before going far for the next person
        const lead = followers.length >= 2 || !waiting.length;
        if (!lead) return go(waiting.reduce((a, b) => (Math.hypot(b.x - h.x, b.z - h.z) < Math.hypot(a.x - h.x, a.z - h.z) ? b : a)));
        if (followers.length) return go({ x: m.safe.x0 + 0.8, z: home.z });
        return inp;
      }
      case 'supply': {
        const left = s.crates.filter((c) => !c.taken);
        if (left.length) return go(left.reduce((a, b) => (Math.hypot(b.x - h.x, b.z - h.z) < Math.hypot(a.x - h.x, a.z - h.z) ? b : a)));
        return inBox(m.safe, h.x, h.z) ? inp : go(home);
      }
      case 'clear': {
        if (foes.length) return go(foes.reduce((a, b) => (dist(b) < dist(a) ? b : a)));
        return inp;
      }
      case 'survive':
        return Math.hypot(home.x + 2 - h.x, home.z - h.z) > 1 ? go({ x: home.x + 2, z: home.z }) : inp;
    }
  }
}

export interface BotRun { won: boolean; hearts: number; time: number; stars: number; inputs: Input[] }
/** Plays the whole mission with the bot. */
export function runBot(l: LevelDef, keepInputs = false): BotRun {
  const s = newState(l);
  const bot = new Bot(l);
  const inputs: Input[] = [];
  const max = Math.ceil(l.time / DT) + 5;
  for (let i = 0; i < max && s.status === 'playing'; i++) {
    const inp = bot.input(s);
    if (keepInputs) inputs.push(inp);
    step(s, l, inp);
    s.events.length = 0;
  }
  const hearts = s.team.reduce((a, v) => Math.min(a, v.hp), 99);
  const fast = l.goal === 'survive' ? s.hurt === 0 : s.t <= l.time * 0.6;
  const stars = s.status === 'won' ? 1 + (s.hurt <= l.team.length ? 1 : 0) + (fast ? 1 : 0) : 0;
  return { won: s.status === 'won', hearts, time: s.t, stars, inputs };
}

/** A mission passes when the bot wins with at least 2 hearts left (so a person has room for mistakes) and, except on survive missions, time in hand. */
export function check(l: LevelDef): { ok: boolean; reason?: string; run: BotRun } {
  const run = runBot(l);
  if (!run.won) return { ok: false, reason: 'bot lost', run };
  if (run.hearts < 2) return { ok: false, reason: `only ${run.hearts} heart(s) left`, run };
  if (l.goal !== 'survive' && run.time > l.time * 0.85) return { ok: false, reason: 'too close to the time limit', run };
  return { ok: true, run };
}
