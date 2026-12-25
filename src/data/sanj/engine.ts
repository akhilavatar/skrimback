/**
 * Sanjeevani: Bharat Reborn — the mission rules (pure TypeScript: no drawing,
 * no sound). The same rules run the game, the level checker's bot and the
 * server's replay of the daily outbreak, so a mission the checker can win
 * can be won by a player.
 *
 * A mission happens on one district map seen from above at an angle: x runs
 * across (0 … w), z runs down the screen (0 … h). Buildings, carts and walls
 * are boxes that block the way. The settlement's safe zone (a chai stall
 * with a gate) is a box too: people brought there are safe.
 *
 * The infected are Khokhle (the hollow ones). They shuffle about until they
 * see someone, then follow. A Khokhla that is beaten crumbles to dust. No
 * blood anywhere, and the game never counts how many were beaten: it counts
 * people rescued.
 *
 * Controls go in as one `Input` per fixed step of 1/60 s:
 * - mx, mz: where to move, each -1 … 1 (a joystick or the arrow keys)
 * - attack: each press swings the weapon. Three quick swings make a combo;
 *   the third is a big hit that knocks Khokhle back.
 * - dodge: a press rolls quickly in the moving direction (safe while rolling)
 * - special: a press uses the survivor's special move when it is charged
 *   (the doctor's first aid, the farmer's spin, the engineer's flare)
 * - swap: a press hands control to the next survivor in the team; the
 *   others follow along the leader's path and fight what comes close
 */
import { rng } from './rng.js';
import { atan2, cos, sin, hypot } from './dmath.js';

export const DT = 1 / 60;
export const HEARTS = 5;
export const RUN = 4.4;
export const HERO_R = 0.36;
export const INVULN = 0.9;
export const DODGE_V = 12, DODGE_T = 0.22, DODGE_CD = 0.75;
export const COMBO_WINDOW = 0.8;
/** Swings turn to the nearest Khokhla this close (helps on a phone). */
export const AIM_ASSIST = 2.6;
/** How long a beaten Khokhla takes to crumble to dust. */
export const CRUMBLE_T = 1.1;
/** A waiting person starts to follow when a survivor comes this close. */
export const PICKUP_R = 1.3;
export const PERSON_R = 0.3;

export type Role = 'doctor' | 'farmer' | 'engineer';
export type WeaponId = 'lathi' | 'bat' | 'kadhai' | 'gulel';
export interface WeaponDef {
  reach: number; arc: number; dmg: number; swing: number; hitFrom: number; cd: number;
  /** the third swing of a combo */
  big: { reach: number; arc: number; dmg: number; knock: number };
  /** heavy enough to dent a helmeted Khokhla with any hit */
  heavy?: boolean;
  /** seconds a hit dazes a Khokhla */
  daze?: number;
  /** a weapon that shoots: speed and how far a stone flies */
  ranged?: { speed: number; range: number };
}
/**
 * Weapons (none of them guns). Every mission can be won with the lathi; the
 * others are choices, opened as the game goes on:
 * - lathi: a long bamboo staff, good reach.
 * - cricket bat: a wide swing that sends Khokhle flying.
 * - kadhai (frying pan): short and slow, but heavy: it dents helmets and dazes.
 * - gulel (slingshot): shoots stones from a distance; light hits.
 */
/** A weapon opens once this mission is finished (0: from the start). Round 6 opens them along all 10,000 missions. */
export const WEAPON_OPEN_AFTER: Record<WeaponId, number> = { lathi: 0, bat: 11, kadhai: 13, gulel: 15 };
export const WEAPON_EMOJI: Record<WeaponId, string> = { lathi: '🦯', bat: '🏏', kadhai: '🍳', gulel: '🎯' };
export const weaponsOpen = (highestDone: number): WeaponId[] => (Object.keys(WEAPON_OPEN_AFTER) as WeaponId[]).filter((w) => highestDone >= WEAPON_OPEN_AFTER[w]);
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  lathi: { reach: 1.65, arc: 100, dmg: 1, swing: 0.3, hitFrom: 0.09, cd: 0.36, big: { reach: 2.0, arc: 200, dmg: 2, knock: 6 } },
  bat: { reach: 1.5, arc: 140, dmg: 1, swing: 0.34, hitFrom: 0.1, cd: 0.42, big: { reach: 1.9, arc: 240, dmg: 2, knock: 8 } },
  kadhai: { reach: 1.25, arc: 100, dmg: 2, swing: 0.4, hitFrom: 0.12, cd: 0.55, big: { reach: 1.4, arc: 160, dmg: 3, knock: 7 }, heavy: true, daze: 0.8 },
  gulel: { reach: 0, arc: 0, dmg: 1, swing: 0.25, hitFrom: 0.08, cd: 0.5, big: { reach: 0, arc: 0, dmg: 1, knock: 3 }, ranged: { speed: 13, range: 8 } },
};

/**
 * Each survivor's special move, charged over time:
 * - doctor: first aid. Every team-mate close by gets a heart back, and one
 *   who is down gets up again with 2 hearts.
 * - farmer: spins the lathi all round, pushing Khokhle away and dazing them.
 * - engineer: a bright flare that dazes every Khokhla close by for a while.
 */
export type SpecialKind = 'heal' | 'spin' | 'flare';
export interface SpecialDef { kind: SpecialKind; r: number; dmg: number; stun: number; charge: number }
export const SPECIALS: Record<Role, SpecialDef> = {
  doctor: { kind: 'heal', r: 3.2, dmg: 0, stun: 0, charge: 10 },
  farmer: { kind: 'spin', r: 2.8, dmg: 2, stun: 1.6, charge: 7 },
  engineer: { kind: 'flare', r: 3.8, dmg: 0, stun: 2.6, charge: 9 },
};
/** The role's look on buttons and portraits. */
export const ROLE_EMOJI: Record<Role, string> = { doctor: '🩺', farmer: '🌾', engineer: '🔧' };

/**
 * Khokhle:
 * - walker: shuffles and follows slowly.
 * - runner: quick but weak.
 * - crawler: low in the grass, hard to see until it is close; grabs quickly.
 * - screamer: weak, but when it sees you it screams and wakes every Khokhla nearby.
 * - bloated: slow and tough; when beaten it bursts into a dust cloud that slows you.
 * - helmeted: wears a steel pot; only a heavy hit (the third swing, the
 *   kadhai, a special move or a trap) gets through.
 */
export type KhokhlaKind = 'walker' | 'runner' | 'crawler' | 'screamer' | 'bloated' | 'helmet' | 'raat' | 'jal' | 'bhaari' | 'mahakhokhla';
export interface KhokhlaDef {
  hp: number; speed: number; wander: number; sight: number; reach: number; windup: number; strike: number; recover: number; dmg: number; turn: number; r: number;
  armour?: boolean; hidden?: boolean; screams?: boolean; bursts?: boolean;
  /** too heavy to be pushed far */
  heavy?: boolean;
  /** wades through flood water at full speed */
  swims?: boolean;
}
export const KHOKHLE: Record<KhokhlaKind, KhokhlaDef> = {
  walker: { hp: 3, speed: 1.7, wander: 0.5, sight: 5.5, reach: 1.05, windup: 0.7, strike: 0.12, recover: 0.7, dmg: 1, turn: 4, r: 0.38 },
  runner: { hp: 2, speed: 3.2, wander: 0.9, sight: 6.5, reach: 1.0, windup: 0.55, strike: 0.12, recover: 0.8, dmg: 1, turn: 6, r: 0.34 },
  crawler: { hp: 2, speed: 1.3, wander: 0.25, sight: 2.8, reach: 0.95, windup: 0.42, strike: 0.12, recover: 0.9, dmg: 1, turn: 5, r: 0.36, hidden: true },
  screamer: { hp: 2, speed: 1.5, wander: 0.5, sight: 6.5, reach: 1.0, windup: 0.8, strike: 0.12, recover: 0.8, dmg: 1, turn: 4, r: 0.36, screams: true },
  bloated: { hp: 4, speed: 1.15, wander: 0.35, sight: 5, reach: 1.1, windup: 0.85, strike: 0.12, recover: 0.9, dmg: 1, turn: 3, r: 0.5, bursts: true },
  helmet: { hp: 4, speed: 1.6, wander: 0.45, sight: 5.5, reach: 1.05, windup: 0.75, strike: 0.12, recover: 0.75, dmg: 1, turn: 4, r: 0.4, armour: true },
  // the night ones: out only on night missions, quick, with eyes that glow in the dark
  raat: { hp: 2, speed: 2.9, wander: 0.7, sight: 6, reach: 1.0, windup: 0.5, strike: 0.12, recover: 0.85, dmg: 1, turn: 6, r: 0.34 },
  // the water ones: rise from ponds and floods, hidden until close, and not slowed by flood water
  jal: { hp: 3, speed: 1.6, wander: 0.35, sight: 3.2, reach: 1.05, windup: 0.6, strike: 0.12, recover: 0.8, dmg: 1, turn: 4, r: 0.38, hidden: true, swims: true },
  // Mahakhokhla, "the great hollow one": the last boss, in the Himalaya; it calls others when hurt
  mahakhokhla: { hp: 30, speed: 1.15, wander: 0.3, sight: 9, reach: 1.7, windup: 1.1, strike: 0.15, recover: 1.2, dmg: 2, turn: 2.2, r: 0.9, heavy: true, screams: true },
  // Bhaari, "the heavy one": a district boss, huge and slow, with a long, easy-to-see wind-up
  bhaari: { hp: 14, speed: 1.25, wander: 0.4, sight: 7.5, reach: 1.5, windup: 1.0, strike: 0.15, recover: 1.1, dmg: 2, turn: 2.5, r: 0.75, heavy: true },
};
/** A crawler shows only when this close to a survivor (or once it is after someone). */
export const CRAWLER_SEEN = 2.6;
export const SCREAM_R = 9;
export const CLOUD_R = 1.8, CLOUD_T = 3.5, CLOUD_SLOW = 0.55;
export const MIST_R = 2.6;
export const LURE_R = 7, LURE_T = 3, POP_R = 1.9, POP_STUN = 1.6;
export const TRAP_R = 0.65, TRAP_HOLD = 3;

/** A box that blocks the way: x0,z0 to x1,z1. `kind` is only for the picture. */
export interface Block { x0: number; z0: number; x1: number; z1: number; kind: 'house' | 'shop' | 'cart' | 'crates' | 'wall' | 'tree' | 'auto' | 'water' }
export interface Spot { x: number; z: number }
export type Goal = 'rescue' | 'supply' | 'clear' | 'survive';
export type LevelKind = 'normal' | 'challenge' | 'boss' | 'finale' | 'story';
export interface MapDef {
  w: number; h: number;
  blocks: Block[];
  /** the safe zone (the chai stall and its gate) */
  safe: Block;
  /** where the team starts */
  start: Spot;
}
export interface KhokhlaGroup { kind: KhokhlaKind; count: number }
export type VehicleKind = 'auto' | 'tractor' | 'boat' | 'cart';
export const RIDE_T = 7, RIDE_SPEED = 1.6, RAIN_SLOW = 0.92, PUDDLE_SLOW = 0.6, FOG_SIGHT = 0.75, NIGHT_SIGHT = 1.25, SAND_SIGHT = 0.7, SAND_SLOW = 0.9, SNOW_SLOW = 0.85;
export interface LevelDef {
  id: number;
  region: number;
  seed: number;
  map: MapDef;
  goal: Goal;
  /** people waiting to be rescued */
  people: Spot[];
  /** supply crates to bring back */
  crates: Spot[];
  /** Khokhle on the map at the start */
  khokhle: (KhokhlaGroup & { at: Spot })[];
  /** more Khokhle that come later, one group every `every` seconds, from the map's edges */
  waves?: { groups: KhokhlaGroup[]; every: number };
  /** the team (round 1: one survivor) */
  team: Role[];
  /** the leader's weapon (the checker always plays with the lathi; a player may pick another) */
  weapon: WeaponId;
  /** things to use: firecrackers (anyone throws them) and bamboo traps (the engineer sets them) */
  items?: { crackers?: number; traps?: number; mist?: number };
  /** weather: rain slows the team a little; fog makes Khokhle notice you later */
  weather?: 'rain' | 'fog' | 'sand' | 'snow';
  /** at night Khokhle see farther, and the street is dark around the team's lamp */
  night?: boolean;
  /** shallow flood water (monsoon): everyone wades through it slowly */
  puddles?: Block[];
  /** an auto, tractor, cart or boat to ride: the team rides faster for a few seconds and pushes Khokhle aside */
  vehicles?: { kind: VehicleKind; x: number; z: number }[];
  /** small help from the settlement's buildings (never needed to win) */
  boost?: { specialRate?: Partial<Record<Role, number>>; crawlerSeen?: number };
  /** seconds */
  time: number;
  kind: LevelKind;
  /** a short neutral title key */
  title?: string;
}

export interface Input { mx: number; mz: number; attack: boolean; dodge: boolean; special: boolean; swap?: boolean; cracker?: boolean; trap?: boolean; mist?: boolean }
export const NO_INPUT: Input = { mx: 0, mz: 0, attack: false, dodge: false, special: false, swap: false, cracker: false, trap: false, mist: false };

export type KhokhlaState = 'wander' | 'chase' | 'windup' | 'strike' | 'recover' | 'stun' | 'crumble';
export interface Khokhla { id: number; kind: KhokhlaKind; x: number; z: number; face: number; hp: number; state: KhokhlaState; t: number; vx: number; vz: number; wx: number; wz: number; wt: number; alert: number; screamed: boolean; restored?: boolean }
export interface Survivor {
  role: Role; x: number; z: number; face: number; hp: number; invuln: number;
  swing: number; swingId: number; combo: number; comboT: number; cd: number;
  dodge: number; dodgeCd: number; dx: number; dz: number; special: number; big: boolean;
  weapon: WeaponId;
}
export interface Shot { x: number; z: number; vx: number; vz: number; left: number }
export interface Cloud { x: number; z: number; t: number }
export interface Lure { x: number; z: number; t: number }
export interface Trap { id: number; x: number; z: number }
export interface Person { id: number; x: number; z: number; state: 'waiting' | 'following' | 'safe'; scared: number }
export interface Crate { id: number; x: number; z: number; taken: boolean }
export type EventKind = 'swing' | 'shoot' | 'hit' | 'block' | 'crumble' | 'burst' | 'scream' | 'hurt' | 'smash' | 'dodge' | 'heal' | 'spin' | 'flare' | 'down' | 'up' | 'swap' | 'join' | 'safe' | 'crate' | 'scared' | 'horde' | 'throw' | 'pop' | 'trap' | 'snare' | 'ride' | 'unride' | 'bump' | 'mist' | 'restore' | 'win' | 'lose';
export interface GameEvent { kind: EventKind; x: number; z: number }
export interface State {
  t: number; team: Survivor[]; active: number; khokhle: Khokhla[]; people: Person[]; crates: Crate[];
  status: 'playing' | 'won' | 'lost'; crumbled: number; hurt: number; supplies: number; rescued: number;
  hordeAt: number; hordeIdx: number;
  /** where the leader has walked (newest last): people who follow walk along it, so they don't get stuck behind a cart */
  trail: Spot[];
  shots: Shot[]; clouds: Cloud[]; lures: Lure[]; traps: Trap[];
  /** how far crawlers are seen (the settlement's watchtower) */
  seeCrawlers?: number;
  /** seconds of riding left, and which vehicle (index in the mission's list); used vehicles stay parked */
  ride: number; rideOn: number; usedVehicles: number[];
  specialRate: Partial<Record<Role, number>>;
  items: { crackers: number; traps: number; mist: number };
  /** Khokhle brought back to themselves by the Sanjeevani mist */
  restored: number;
  prev: Input; events: GameEvent[]; nextId: number; rnd: () => number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const angDiff = (a: number, b: number) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
export const weaponOf = (l: LevelDef): WeaponDef => WEAPONS[l.weapon];
export const inBox = (b: Block, x: number, z: number, pad = 0) => x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad;
export const leader = (s: State) => s.team[s.active];
export const upright = (k: Khokhla) => k.state !== 'crumble';

/** Pushes a circle out of every box and keeps it on the map. */
export function collide(m: MapDef, p: { x: number; z: number }, r: number) {
  for (const b of m.blocks) {
    const cx = clamp(p.x, b.x0, b.x1), cz = clamp(p.z, b.z0, b.z1);
    const dx = p.x - cx, dz = p.z - cz, d = hypot(dx, dz);
    if (d < r) {
      if (d > 1e-6) { p.x = cx + (dx / d) * r; p.z = cz + (dz / d) * r; }
      else {
        // inside the box: leave by the nearest side
        const out = [[p.x - b.x0, -1, 0], [b.x1 - p.x, 1, 0], [p.z - b.z0, 0, -1], [b.z1 - p.z, 0, 1]].sort((a, c) => a[0] - c[0])[0];
        if (out[1]) p.x = out[1] < 0 ? b.x0 - r : b.x1 + r; else p.z = out[2] < 0 ? b.z0 - r : b.z1 + r;
      }
    }
  }
  p.x = clamp(p.x, r, m.w - r); p.z = clamp(p.z, r, m.h - r);
}

/** True when someone stands in flood water. */
export const inPuddle = (l: LevelDef, p: { x: number; z: number }) => !!l.puddles && l.puddles.some((b) => inBox(b, p.x, p.z));
/** How much the ground slows a survivor: dust clouds, flood water and rain. */
export function groundSlow(s: State, l: LevelDef, p: { x: number; z: number }): number {
  return (inCloud(s, p) ? CLOUD_SLOW : 1) * (inPuddle(l, p) ? PUDDLE_SLOW : 1) * (l.weather === 'rain' ? RAIN_SLOW : l.weather === 'sand' ? SAND_SLOW : l.weather === 'snow' ? SNOW_SLOW : 1);
}
/** True when a survivor stands in a dust cloud (and moves slower). */
export const inCloud = (s: State, p: { x: number; z: number }) => s.clouds.some((c) => hypot(c.x - p.x, c.z - p.z) < CLOUD_R);
/** A crawler is seen only close up, or once it is after someone. */
export const seen = (s: State, k: Khokhla) => !KHOKHLE[k.kind].hidden || k.state !== 'wander' || s.team.some((v) => v.hp > 0 && hypot(v.x - k.x, v.z - k.z) < (s.seeCrawlers ?? CRAWLER_SEEN));

function spawnKhokhla(s: State, kind: KhokhlaKind, x: number, z: number) {
  const def = KHOKHLE[kind];
  s.khokhle.push({ id: s.nextId++, kind, x, z, face: s.rnd() * Math.PI * 2, hp: def.hp, state: 'wander', t: s.rnd() * 0.5, vx: 0, vz: 0, wx: x, wz: z, wt: 0, alert: 0, screamed: false });
}

/** A point on the map's far edges (away from the safe zone), clear of boxes. */
function edgeSpot(s: State, m: MapDef): Spot {
  for (let tries = 0; tries < 40; tries++) {
    const side = Math.floor(s.rnd() * 3);
    const p = side === 0 ? { x: m.w - 0.8, z: 0.8 + s.rnd() * (m.h - 1.6) } : side === 1 ? { x: m.w * (0.45 + s.rnd() * 0.55), z: 0.8 } : { x: m.w * (0.45 + s.rnd() * 0.55), z: m.h - 0.8 };
    if (!m.blocks.some((b) => inBox(b, p.x, p.z, 0.5)) && !inBox(m.safe, p.x, p.z, 3)) return p;
  }
  return { x: m.w - 1, z: m.h / 2 };
}

export function newState(l: LevelDef): State {
  const m = l.map;
  const s: State = {
    t: 0, team: [], active: 0, khokhle: [], people: [], crates: [], status: 'playing',
    crumbled: 0, hurt: 0, supplies: 0, rescued: 0, hordeAt: l.waves ? l.waves.every : Infinity, hordeIdx: 0, trail: [],
    shots: [], clouds: [], lures: [], traps: [], ride: 0, rideOn: -1, usedVehicles: [], seeCrawlers: l.boost?.crawlerSeen, specialRate: l.boost?.specialRate ?? {}, items: { crackers: l.items?.crackers ?? 0, traps: l.items?.traps ?? 0, mist: l.items?.mist ?? 0 }, restored: 0,
    prev: NO_INPUT, events: [], nextId: 1, rnd: rng(l.seed * 7919 + 101),
  };
  l.team.forEach((role, i) => {
    s.team.push({ role, x: m.start.x - (i % 2) * 0.8, z: m.start.z + (i - (l.team.length - 1) / 2) * 0.9, face: 0, hp: HEARTS, invuln: 0, swing: -1, swingId: 0, combo: 0, comboT: 0, cd: 0, dodge: 0, dodgeCd: 0, dx: 0, dz: 0, special: 0, big: false, weapon: i === 0 ? l.weapon : 'lathi' });
  });
  for (const g of l.khokhle) for (let i = 0; i < g.count; i++) {
    const a = s.rnd() * Math.PI * 2, r = i === 0 ? 0 : 0.7 + s.rnd() * 0.8;
    const p = { x: g.at.x + cos(a) * r, z: g.at.z + sin(a) * r };
    collide(m, p, KHOKHLE[g.kind].r);
    spawnKhokhla(s, g.kind, p.x, p.z);
  }
  l.people.forEach((p) => s.people.push({ id: s.nextId++, x: p.x, z: p.z, state: 'waiting', scared: 0 }));
  l.crates.forEach((c) => s.crates.push({ id: s.nextId++, x: c.x, z: c.z, taken: false }));
  return s;
}

/** Who a Khokhla goes after: the nearest survivor or following person it can see. */
function targetOf(s: State, k: Khokhla, sight: number): { x: number; z: number; person?: Person } | null {
  let best: { x: number; z: number; person?: Person } | null = null, bd = sight;
  for (const v of s.team) { if (v.hp <= 0) continue; const d = hypot(v.x - k.x, v.z - k.z); if (d < bd) { bd = d; best = v; } }
  for (const p of s.people) { if (p.state !== 'following') continue; const d = hypot(p.x - k.x, p.z - k.z); if (d < bd) { bd = d; best = { x: p.x, z: p.z, person: p }; } }
  return best;
}

/** True when the mission's goal is met. */
export function goalMet(s: State, l: LevelDef): boolean {
  const lead = leader(s);
  const home = inBox(l.map.safe, lead.x, lead.z, 0.2);
  switch (l.goal) {
    case 'rescue': return s.people.length > 0 && s.people.every((p) => p.state === 'safe');
    case 'supply': return s.crates.every((c) => c.taken) && home && s.people.every((p) => p.state !== 'following');
    case 'clear': return !s.khokhle.some(upright) && s.hordeIdx >= (l.waves ? l.waves.groups.length : 0);
    case 'survive': return s.t >= l.time;
  }
}

/** One fixed step of the mission. */
export function step(s: State, l: LevelDef, inp: Input): void {
  if (s.status !== 'playing') return;
  const W = weaponOf(l), m = l.map;
  const h = leader(s);
  const pressed = (k: 'attack' | 'dodge' | 'special') => inp[k] && !s.prev[k];
  s.t += DT;

  for (const v of s.team) {
    v.invuln = Math.max(0, v.invuln - DT);
    v.cd = Math.max(0, v.cd - DT);
    v.dodgeCd = Math.max(0, v.dodgeCd - DT);
    v.comboT = Math.max(0, v.comboT - DT);
    if (v.comboT === 0) v.combo = 0;
    v.special = Math.min(SPECIALS[v.role].charge, v.special + DT * (s.specialRate[v.role] ?? 1));
  }

  // handing control to the next survivor who is still standing
  if ((inp.swap && !s.prev.swap) || h.hp <= 0) swapLeader(s);
  const lead = leader(s);
  if (lead !== h) { stepRest(s, l, inp); return; }

  // moving
  const mlen = hypot(inp.mx, inp.mz);
  const mx = mlen > 1 ? inp.mx / mlen : inp.mx, mz = mlen > 1 ? inp.mz / mlen : inp.mz;
  if (pressed('dodge') && h.dodgeCd === 0 && h.dodge === 0) {
    const d = mlen > 0.1 ? [mx / Math.max(1e-6, hypot(mx, mz)), mz / Math.max(1e-6, hypot(mx, mz))] : [-cos(h.face), -sin(h.face)];
    h.dx = d[0]; h.dz = d[1]; h.dodge = DODGE_T; h.dodgeCd = DODGE_CD; h.swing = -1;
    s.events.push({ kind: 'dodge', x: h.x, z: h.z });
  }
  if (h.dodge > 0) {
    h.x += h.dx * DODGE_V * DT; h.z += h.dz * DODGE_V * DT; h.dodge = Math.max(0, h.dodge - DT);
  } else {
    const slow = s.ride > 0 ? RIDE_SPEED : (h.swing >= 0 ? 0.4 : 1) * groundSlow(s, l, h);
    h.x += mx * RUN * slow * DT; h.z += mz * RUN * slow * DT;
    if (mlen > 0.1 && h.swing < 0) h.face = atan2(mz, mx);
  }
  collide(m, h, HERO_R);
  const last = s.trail[s.trail.length - 1];
  if (!last || hypot(last.x - h.x, last.z - h.z) > 0.3) { s.trail.push({ x: h.x, z: h.z }); if (s.trail.length > 240) s.trail.shift(); }

  // vehicles: walk up to one to ride it; while riding, the team can't swing but pushes Khokhle aside
  if (l.vehicles && s.ride === 0) {
    const vi = l.vehicles.findIndex((v, i) => !s.usedVehicles.includes(i) && hypot(v.x - h.x, v.z - h.z) < 0.9);
    if (vi >= 0) { s.ride = RIDE_T; s.rideOn = vi; s.usedVehicles.push(vi); s.events.push({ kind: 'ride', x: h.x, z: h.z }); }
  }
  if (s.ride > 0) {
    s.ride = Math.max(0, s.ride - DT);
    for (const k of s.khokhle) {
      if (!upright(k) || k.state === 'stun') continue;
      const dx = k.x - h.x, dz = k.z - h.z, d = hypot(dx, dz);
      if (d < 0.9 + KHOKHLE[k.kind].r) { const a = atan2(dz, dx), push = KHOKHLE[k.kind].heavy ? 1.5 : 5; k.vx += cos(a) * push; k.vz += sin(a) * push; k.state = 'stun'; k.t = 1; s.events.push({ kind: 'bump', x: k.x, z: k.z }); }
    }
    if (s.ride === 0) s.events.push({ kind: 'unride', x: h.x, z: h.z });
  }
  // swinging: aim at the nearest Khokhla close by, then swing
  if (pressed('attack') && h.cd === 0 && h.dodge === 0 && s.ride === 0) startSwing(s, h, WEAPONS[h.weapon]);
  if (pressed('special') && h.special >= SPECIALS[h.role].charge && h.dodge === 0) useSpecial(s, h);
  if (inp.cracker && !s.prev.cracker && s.items.crackers > 0) {
    // throw a firecracker 4 steps ahead: Khokhle nearby go to the noise, then it pops and dazes them
    s.items.crackers--;
    const p = { x: h.x + cos(h.face) * 4, z: h.z + sin(h.face) * 4 };
    collide(m, p, 0.2);
    s.lures.push({ x: p.x, z: p.z, t: LURE_T });
    s.events.push({ kind: 'throw', x: p.x, z: p.z });
  }
  if (inp.mist && !s.prev.mist && s.items.mist > 0) {
    // the Sanjeevani mist: every Khokhla close by becomes a person again and walks to safety; it only weakens the great ones
    s.items.mist--;
    s.events.push({ kind: 'mist', x: h.x, z: h.z });
    for (const k of s.khokhle) {
      if (!upright(k) || hypot(k.x - h.x, k.z - h.z) > MIST_R) continue;
      if (KHOKHLE[k.kind].heavy) { hitKhokhla(s, k, 6, 0, 0, true); continue; }
      k.state = 'crumble'; k.t = 0; k.restored = true; s.restored++;
      s.events.push({ kind: 'restore', x: k.x, z: k.z });
    }
  }
  if (inp.trap && !s.prev.trap && s.items.traps > 0 && h.role === 'engineer') {
    s.items.traps--;
    s.traps.push({ id: s.nextId++, x: h.x, z: h.z });
    s.events.push({ kind: 'trap', x: h.x, z: h.z });
  }
  stepRest(s, l, inp);
}

/** Everything after the leader has moved: team-mates, swings, people, crates, Khokhle, and the end of the mission. */
function stepRest(s: State, l: LevelDef, inp: Input) {
  const W = weaponOf(l), m = l.map, h = leader(s);
  teamMates(s, l, W);
  for (const v of s.team) {
    if (v.swing < 0) continue;
    const Wv = WEAPONS[v.weapon];
    const t0 = v.swing;
    v.swing += DT;
    if (!Wv.ranged && t0 < Wv.hitFrom && v.swing >= Wv.hitFrom) {
      const b = v.big ? Wv.big : null;
      const reach = b ? b.reach : Wv.reach, arc = ((b ? b.arc : Wv.arc) * Math.PI) / 360, dmg = b ? b.dmg : Wv.dmg;
      if (b) s.events.push({ kind: 'smash', x: v.x, z: v.z });
      for (const k of s.khokhle) {
        if (!upright(k)) continue;
        const dx = k.x - v.x, dz = k.z - v.z, d = hypot(dx, dz);
        if (d > reach + KHOKHLE[k.kind].r) continue;
        if (arc < Math.PI && Math.abs(angDiff(atan2(dz, dx), v.face)) > arc) continue;
        hitKhokhla(s, k, dmg, b ? b.knock : 2.5, atan2(dz, dx), !!b || !!Wv.heavy);
        if (Wv.daze && upright(k)) { k.state = 'stun'; k.t = Math.max(k.t, Wv.daze); }
      }
    }
    if (v.swing >= Wv.swing) { v.swing = -1; v.big = false; }
  }
  // stones from the gulel
  for (const sh of s.shots) {
    const stepLen = hypot(sh.vx, sh.vz) * DT;
    sh.x += sh.vx * DT; sh.z += sh.vz * DT; sh.left -= stepLen;
    if (m.blocks.some((b) => b.kind !== 'water' && inBox(b, sh.x, sh.z))) { sh.left = 0; continue; }
    const k = s.khokhle.find((q) => upright(q) && hypot(q.x - sh.x, q.z - sh.z) < KHOKHLE[q.kind].r + 0.15);
    if (k) { hitKhokhla(s, k, WEAPONS.gulel.dmg, WEAPONS.gulel.big.knock, atan2(sh.vz, sh.vx), false); if (upright(k) && k.state !== 'stun') { k.state = 'stun'; k.t = 0.25; } sh.left = 0; }
  }
  s.shots = s.shots.filter((sh) => sh.left > 0);
  // dust clouds thin out; firecrackers fizz, then pop; traps catch the first Khokhla to step in
  for (const c of s.clouds) c.t -= DT;
  s.clouds = s.clouds.filter((c) => c.t > 0);
  for (const lu of s.lures) {
    lu.t -= DT;
    if (lu.t <= 0) {
      s.events.push({ kind: 'pop', x: lu.x, z: lu.z });
      for (const k of s.khokhle) if (upright(k) && hypot(k.x - lu.x, k.z - lu.z) <= POP_R) { k.state = 'stun'; k.t = POP_STUN; }
    }
  }
  s.lures = s.lures.filter((lu) => lu.t > 0);
  for (const tr of s.traps) {
    const k = s.khokhle.find((q) => upright(q) && hypot(q.x - tr.x, q.z - tr.z) < TRAP_R + KHOKHLE[q.kind].r * 0.5);
    if (!k) continue;
    s.events.push({ kind: 'snare', x: tr.x, z: tr.z });
    hitKhokhla(s, k, 2, 0, 0, true);
    if (upright(k)) { k.state = 'stun'; k.t = TRAP_HOLD; k.x = tr.x; k.z = tr.z; }
    tr.id = -1;
  }
  s.traps = s.traps.filter((tr) => tr.id >= 0);

  // people: a waiting person follows the team once a survivor comes close; a following person walks behind; at the safe zone they are safe
  // people walk behind the team-mates on the leader's trail
  let trail = s.team.filter((v, i) => i !== s.active && v.hp > 0).length;
  for (const p of s.people) {
    if (p.state === 'safe') continue;
    p.scared = Math.max(0, p.scared - DT);
    if (p.state === 'waiting') {
      if (p.scared === 0 && s.team.some((v) => v.hp > 0 && hypot(v.x - p.x, v.z - p.z) < PICKUP_R)) { p.state = 'following'; s.events.push({ kind: 'join', x: p.x, z: p.z }); }
      continue;
    }
    trail++;
    if (s.ride > 0) { p.x = h.x - cos(h.face) * 0.35 * trail; p.z = h.z - sin(h.face) * 0.35 * trail; collide(m, p, PERSON_R); if (inBox(m.safe, p.x, p.z, 0.3)) { p.state = 'safe'; s.rescued++; s.events.push({ kind: 'safe', x: p.x, z: p.z }); } continue; }
    // walk along the leader's trail, two trail points (about 0.6) behind the one in front
    const idx = s.trail.length - 1 - trail * 2;
    // once the leader is home, everyone walks straight into the yard
    const home = inBox(m.safe, h.x, h.z, 0.5) ? { x: (m.safe.x0 + m.safe.x1) / 2, z: (m.safe.z0 + m.safe.z1) / 2 } : null;
    const to = home ?? (idx >= 0 ? s.trail[idx] : s.trail[0] ?? h);
    const dx = to.x - p.x, dz = to.z - p.z, d = hypot(dx, dz);
    if (d > 0.15) { const sp = Math.min(RUN * 1.05, d * 5 + 0.5); p.x += (dx / d) * Math.min(d, sp * DT); p.z += (dz / d) * Math.min(d, sp * DT); }
    collide(m, p, PERSON_R);
    if (inBox(m.safe, p.x, p.z, 0.3)) { p.state = 'safe'; s.rescued++; s.events.push({ kind: 'safe', x: p.x, z: p.z }); }
  }
  // crates: walking over one picks it up
  for (const c of s.crates) {
    if (c.taken) continue;
    if (hypot(h.x - c.x, h.z - c.z) < 0.8) { c.taken = true; s.supplies++; s.events.push({ kind: 'crate', x: c.x, z: c.z }); }
  }

  // more Khokhle arriving
  if (l.waves && s.t >= s.hordeAt && s.hordeIdx < l.waves.groups.length) {
    const g = l.waves.groups[s.hordeIdx++];
    const at = edgeSpot(s, m);
    for (let i = 0; i < g.count; i++) { const p = { x: at.x + (s.rnd() - 0.5) * 1.4, z: at.z + (s.rnd() - 0.5) * 1.4 }; collide(m, p, KHOKHLE[g.kind].r); spawnKhokhla(s, g.kind, p.x, p.z); }
    // they know where the team is
    for (const k of s.khokhle.slice(-g.count)) { k.state = 'chase'; }
    s.hordeAt = s.t + l.waves.every;
    s.events.push({ kind: 'horde', x: at.x, z: at.z });
  }

  // on a clear-the-street mission, the last crawlers left come out of the grass (so nobody hunts for hidden ones)
  if (l.goal === 'clear') {
    const up = s.khokhle.filter(upright);
    if (up.length && up.every((k) => KHOKHLE[k.kind].hidden)) for (const k of up) if (k.state === 'wander') { k.state = 'chase'; k.t = 0; k.alert = 6; }
  }
  // Khokhle
  for (const k of s.khokhle) {
    const def = KHOKHLE[k.kind];
    k.x += k.vx * DT; k.z += k.vz * DT;
    k.vx *= 1 - 8 * DT; k.vz *= 1 - 8 * DT;
    if (k.state === 'crumble') { k.t += DT; continue; }
    k.alert = Math.max(0, k.alert - DT);
    if (k.state === 'stun') { k.t -= DT; if (k.t <= 0) { k.state = 'chase'; k.t = 0; } collide(m, k, def.r); continue; }
    // a fizzing firecracker close by pulls it away from everyone
    const lure = k.state === 'chase' || k.state === 'wander' ? s.lures.find((lu) => hypot(lu.x - k.x, lu.z - k.z) < LURE_R) : undefined;
    if (lure) {
      const a = atan2(lure.z - k.z, lure.x - k.x);
      k.face += clamp(angDiff(a, k.face), -def.turn * 2 * DT, def.turn * 2 * DT);
      if (hypot(lure.x - k.x, lure.z - k.z) > 0.6) { k.x += cos(k.face) * def.speed * DT; k.z += sin(k.face) * def.speed * DT; }
      k.state = 'chase'; collide(m, k, def.r); continue;
    }
    const sight = (k.state === 'wander' ? def.sight : def.sight * 1.8) * (k.alert > 0 ? 3 : 1) * (l.weather === 'fog' ? FOG_SIGHT : l.weather === 'sand' ? SAND_SIGHT : 1) * (l.night ? NIGHT_SIGHT : 1);
    const tg = targetOf(s, k, sight);
    if (k.state === 'wander') {
      if (tg) {
        k.state = 'chase'; k.t = 0;
        if (def.screams && !k.screamed) {
          // the scream wakes every Khokhla nearby, and they know where the team is
          k.screamed = true;
          s.events.push({ kind: 'scream', x: k.x, z: k.z });
          for (const o of s.khokhle) if (o !== k && upright(o) && hypot(o.x - k.x, o.z - k.z) < SCREAM_R) { o.alert = 6; if (o.state === 'wander') { o.state = 'chase'; o.t = 0; } }
        }
      }
      else {
        k.wt -= DT;
        if (k.wt <= 0 || hypot(k.wx - k.x, k.wz - k.z) < 0.3) { k.wx = clamp(k.x + (s.rnd() - 0.5) * 5, 0.5, m.w - 0.5); k.wz = clamp(k.z + (s.rnd() - 0.5) * 5, 0.5, m.h - 0.5); k.wt = 2 + s.rnd() * 3; }
        const a = atan2(k.wz - k.z, k.wx - k.x);
        k.face += clamp(angDiff(a, k.face), -def.turn * DT, def.turn * DT);
        k.x += cos(k.face) * def.wander * DT; k.z += sin(k.face) * def.wander * DT;
      }
    }
    if (k.state !== 'wander') {
      if (!tg && (k.state === 'chase')) { k.state = 'wander'; k.wt = 0; }
      else if (tg) {
        const dx = tg.x - k.x, dz = tg.z - k.z, d = hypot(dx, dz);
        const want = atan2(dz, dx);
        if (k.state === 'chase' || k.state === 'windup') k.face += clamp(angDiff(want, k.face), -def.turn * DT, def.turn * DT);
        if (k.state === 'chase') {
          if (d > def.reach * 0.85) { const sp = def.speed * (inPuddle(l, k) && !def.swims ? PUDDLE_SLOW : 1); k.x += cos(k.face) * sp * DT; k.z += sin(k.face) * sp * DT; }
          k.t += DT;
          if (d <= def.reach + 0.15 && k.t > 0.35) { k.state = 'windup'; k.t = 0; }
        } else if (k.state === 'windup') {
          k.t += DT;
          if (k.t >= def.windup) { k.state = 'strike'; k.t = 0; }
        } else if (k.state === 'strike') {
          if (k.t === 0 && d <= def.reach + 0.35 && Math.abs(angDiff(want, k.face)) < Math.PI / 3) {
            if (tg.person) {
              // a person it catches gets a fright and stops following until a survivor comes back for them
              tg.person.state = 'waiting'; tg.person.scared = 1.2;
              s.events.push({ kind: 'scared', x: tg.person.x, z: tg.person.z });
            } else {
              const v = tg as Survivor;
              if (v.invuln === 0 && v.dodge === 0 && v.hp > 0) {
                v.hp -= def.dmg; s.hurt += def.dmg; v.invuln = INVULN;
                s.events.push({ kind: v.hp <= 0 ? 'down' : 'hurt', x: v.x, z: v.z });
                if (v.hp <= 0) { v.hp = 0; v.swing = -1; }
              }
            }
          }
          k.t += DT;
          if (k.t >= def.strike) { k.state = 'recover'; k.t = 0; }
        } else if (k.state === 'recover') {
          k.t += DT;
          if (k.t >= def.recover) { k.state = 'chase'; k.t = 0; }
        }
      }
    }
    collide(m, k, def.r);
  }
  // Khokhle keep apart
  for (let i = 0; i < s.khokhle.length; i++) {
    const a = s.khokhle[i]; if (!upright(a)) continue;
    for (let j = i + 1; j < s.khokhle.length; j++) {
      const b = s.khokhle[j]; if (!upright(b)) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = hypot(dx, dz) || 1e-6, min = KHOKHLE[a.kind].r + KHOKHLE[b.kind].r;
      if (d < min) { const p = (min - d) / 2; a.x -= (dx / d) * p; a.z -= (dz / d) * p; b.x += (dx / d) * p; b.z += (dz / d) * p; }
    }
  }
  // crumbled Khokhle blow away
  s.khokhle = s.khokhle.filter((k) => !(k.state === 'crumble' && k.t > CRUMBLE_T));

  if (s.team.every((v) => v.hp <= 0)) { s.status = 'lost'; s.events.push({ kind: 'lose', x: h.x, z: h.z }); }
  else if (goalMet(s, l)) { s.status = 'won'; s.events.push({ kind: 'win', x: h.x, z: h.z }); }
  else if (s.t >= l.time) { s.status = 'lost'; s.events.push({ kind: 'lose', x: h.x, z: h.z }); }
  s.prev = inp;
}

/** Hands control to the next survivor who is still standing (the others follow and help). */
export function swapLeader(s: State) {
  for (let i = 1; i <= s.team.length; i++) {
    const n = (s.active + i) % s.team.length;
    if (s.team[n].hp > 0 && n !== s.active) { s.active = n; s.trail = [{ x: s.team[n].x, z: s.team[n].z }]; s.events.push({ kind: 'swap', x: s.team[n].x, z: s.team[n].z }); return; }
  }
}

function startSwing(s: State, v: Survivor, W: WeaponDef) {
  let best: Khokhla | null = null, bd = W.ranged ? W.ranged.range : AIM_ASSIST;
  for (const k of s.khokhle) if (upright(k) && (!KHOKHLE[k.kind].hidden || seen(s, k))) { const d = hypot(k.x - v.x, k.z - v.z); if (d < bd) { bd = d; best = k; } }
  if (best) v.face = atan2(best.z - v.z, best.x - v.x);
  if (W.ranged) {
    // a stone flies the way you face (towards the nearest Khokhla in range)
    s.shots.push({ x: v.x + cos(v.face) * 0.4, z: v.z + sin(v.face) * 0.4, vx: cos(v.face) * W.ranged.speed, vz: sin(v.face) * W.ranged.speed, left: W.ranged.range });
    v.swing = 0; v.swingId++; v.cd = W.cd; v.big = false;
    s.events.push({ kind: 'shoot', x: v.x, z: v.z });
    return;
  }
  v.combo = v.comboT > 0 ? v.combo + 1 : 1;
  v.big = v.combo >= 3;
  if (v.big) v.combo = 0;
  v.comboT = COMBO_WINDOW;
  v.swing = 0; v.swingId++; v.cd = W.cd + (v.big ? 0.15 : 0);
  s.events.push({ kind: 'swing', x: v.x, z: v.z });
}

export function useSpecial(s: State, v: Survivor) {
  const sp = SPECIALS[v.role];
  v.special = 0;
  s.events.push({ kind: sp.kind, x: v.x, z: v.z });
  if (sp.kind === 'heal') {
    for (const o of s.team) {
      if (hypot(o.x - v.x, o.z - v.z) > sp.r) continue;
      if (o.hp <= 0) { o.hp = 2; o.invuln = INVULN * 2; s.events.push({ kind: 'up', x: o.x, z: o.z }); }
      else o.hp = Math.min(HEARTS, o.hp + 1);
    }
    return;
  }
  for (const k of s.khokhle) {
    if (!upright(k)) continue;
    const dx = k.x - v.x, dz = k.z - v.z;
    if (hypot(dx, dz) > sp.r + KHOKHLE[k.kind].r) continue;
    if (sp.dmg > 0) hitKhokhla(s, k, sp.dmg, 5, atan2(dz, dx));
    if (upright(k)) { k.state = 'stun'; k.t = sp.stun; }
  }
}

/**
 * Team-mates who aren't the leader: they walk behind the leader along the
 * trail, and fight any Khokhla close to them, the leader or the people
 * following. They roll away from a grab, and use their special move when it
 * helps (first aid when someone is hurt, the spin or the flare when several
 * Khokhle are close).
 */
function teamMates(s: State, l: LevelDef, W: WeaponDef) {
  const h = leader(s), m = l.map;
  let n = 0;
  s.team.forEach((v, i) => {
    if (i === s.active || v.hp <= 0) return;
    n++;
    // riding: everyone sits on the vehicle with the leader
    if (s.ride > 0) { v.x = h.x - cos(h.face) * 0.35 * n; v.z = h.z - sin(h.face) * 0.35 * n; v.face = h.face; v.invuln = Math.max(v.invuln, DT * 2); return; }
    const sp = SPECIALS[v.role];
    const foes = s.khokhle.filter(upright);
    const dist = (k: Khokhla) => hypot(k.x - v.x, k.z - v.z);
    if (v.special >= sp.charge && v.dodge === 0) {
      const hurt = s.team.some((o) => (o.hp > 0 && o.hp <= 3 || o.hp <= 0) && hypot(o.x - v.x, o.z - v.z) <= sp.r);
      const close = foes.filter((k) => dist(k) <= sp.r).length;
      if ((sp.kind === 'heal' && hurt) || (sp.kind !== 'heal' && close >= 2)) useSpecial(s, v);
    }
    if (v.dodge > 0) {
      v.x += v.dx * DODGE_V * DT; v.z += v.dz * DODGE_V * DT; v.dodge = Math.max(0, v.dodge - DT);
      collide(m, v, HERO_R); return;
    }
    const grab = foes.find((k) => k.state === 'windup' && k.t > KHOKHLE[k.kind].windup - 0.3 && dist(k) < KHOKHLE[k.kind].reach + 0.7);
    if (grab && v.dodgeCd === 0) {
      const a = atan2(v.z - grab.z, v.x - grab.x);
      v.dx = cos(a); v.dz = sin(a); v.dodge = DODGE_T; v.dodgeCd = DODGE_CD * 1.4; v.swing = -1;
      s.events.push({ kind: 'dodge', x: v.x, z: v.z }); return;
    }
    const guard = [v, h, ...s.people.filter((p) => p.state === 'following')];
    const target = foes.filter((k) => k.state !== 'wander' || dist(k) < 1.8).filter((k) => guard.some((g) => hypot(g.x - k.x, g.z - k.z) < 2.8)).sort((a, b) => dist(a) - dist(b))[0];
    let tx: number, tz: number, speed = RUN * 0.92 * groundSlow(s, l, v);
    if (target) {
      const Wv = WEAPONS[v.weapon];
      const d = dist(target), reach = (Wv.ranged ? 5 : Wv.reach) + KHOKHLE[target.kind].r - 0.3;
      if (d <= reach) {
        if (v.cd === 0 && v.swing < 0) startSwing(s, v, Wv);
        return;
      }
      tx = target.x; tz = target.z;
    } else {
      const idx = s.trail.length - 1 - n * 2;
      const to = idx >= 0 ? s.trail[idx] : { x: h.x - 0.8, z: h.z };
      tx = to.x; tz = to.z;
      const d = hypot(tx - v.x, tz - v.z);
      if (d < 0.2) return;
      speed = Math.min(RUN * 1.05, d * 5 + 0.5);
    }
    if (v.swing >= 0) speed *= 0.4;
    const dx = tx - v.x, dz = tz - v.z, d = hypot(dx, dz);
    if (d > 1e-6) { v.face = atan2(dz, dx); v.x += (dx / d) * Math.min(d, speed * DT); v.z += (dz / d) * Math.min(d, speed * DT); }
    collide(m, v, HERO_R);
  });
}

function hitKhokhla(s: State, k: Khokhla, dmg: number, knock: number, dir: number, heavy = true) {
  const def = KHOKHLE[k.kind];
  if (def.armour && !heavy) {
    // the steel pot rings: only a heavy hit gets through
    k.vx += cos(dir) * knock * 0.4; k.vz += sin(dir) * knock * 0.4;
    s.events.push({ kind: 'block', x: k.x, z: k.z });
    if (k.state === 'wander') { k.state = 'chase'; k.t = 0; }
    return;
  }
  k.hp -= dmg;
  const push = def.heavy ? 0.25 : 1;
  k.vx += cos(dir) * knock * push; k.vz += sin(dir) * knock * push;
  s.events.push({ kind: 'hit', x: k.x, z: k.z });
  if (k.hp <= 0) {
    k.state = 'crumble'; k.t = 0; s.crumbled++; s.events.push({ kind: 'crumble', x: k.x, z: k.z });
    if (def.bursts) { s.clouds.push({ x: k.x, z: k.z, t: CLOUD_T }); s.events.push({ kind: 'burst', x: k.x, z: k.z }); }
  }
  else if (k.state === 'windup' && (!def.heavy || heavy)) { k.state = 'stun'; k.t = 0.5; }
  else if (k.state === 'wander') { k.state = 'chase'; k.t = 0; }
}

export const khokhleIn = (l: LevelDef) => l.khokhle.reduce((a, g) => a + g.count, 0) + (l.waves ? l.waves.groups.reduce((a, g) => a + g.count, 0) : 0);
/** Team hearts left, all survivors together. */
export const heartsLeft = (s: State) => s.team.reduce((a, v) => a + Math.max(0, v.hp), 0);

/** Stars: finish the mission; lose at most 1 heart for each survivor in the team; finish within the par time (60% of the time allowed; survive missions: lose no heart). */
export function starsFor(s: State, l: LevelDef): 0 | 1 | 2 | 3 {
  if (s.status !== 'won') return 0;
  const fast = l.goal === 'survive' ? s.hurt === 0 : s.t <= l.time * 0.6;
  return (1 + (s.hurt <= l.team.length ? 1 : 0) + (fast ? 1 : 0)) as 1 | 2 | 3;
}
/**
 * 60 a person rescued, 25 a crate, 40 a team heart left, up to 300 for time
 * left, 200 when nobody got hurt. Never points for Khokhle beaten. At most 3,000.
 */
export function scoreFor(s: State, l: LevelDef): number {
  // people brought home, and Khokhle the mist brought back to themselves, count the same
  const base = (s.rescued + s.restored) * 60 + s.supplies * 25;
  if (s.status !== 'won') return Math.min(3000, base);
  const timeBonus = l.goal === 'survive' ? 150 : Math.round(300 * Math.max(0, (l.time - s.t) / l.time));
  return Math.min(3000, base + heartsLeft(s) * 40 + timeBonus + (s.hurt === 0 ? 200 : 0) + 100);
}
