// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the hand-to-hand fight, as plain rules (no drawing here).
 *
 * The officer never fires a gun. Fights are read-and-react: every foe shows a
 * tell (a wind-up) before an attack. Block or dodge it, then strike while
 * they recover. Push breaks a wind-up early. When a foe's fight is gone,
 * take them down, then handcuff them. Foes go down and are cuffed; nobody is
 * killed, and there is no state for it.
 *
 * Foes: goon (plain), bruiser (blocks are weaker against him), runner (tries
 * to break away when hurt; push stops him), knife (a block lets some through,
 * dodge instead; a takedown disarms), armed (districts 8 to 10: aims from a
 * distance; dodge the aim and close in, then a takedown disarms), boss (more
 * fight, quicker after half).
 */
import { rng } from './rng.js';
export const FOES = {
    goon: { fight: 6, tell: 0.85, dmg: 10, speed: 2.6, reach: 1.5, recover: 0.75 },
    bruiser: { fight: 11, tell: 1.15, dmg: 18, speed: 2.0, reach: 1.7, recover: 0.9 },
    runner: { fight: 4, tell: 0.7, dmg: 8, speed: 3.6, reach: 1.4, recover: 0.7 },
    knife: { fight: 5, tell: 0.75, dmg: 16, speed: 2.8, reach: 1.6, recover: 0.75 },
    armed: { fight: 5, tell: 1.5, dmg: 24, speed: 2.2, reach: 14, recover: 1.1 },
    boss: { fight: 20, tell: 0.95, dmg: 15, speed: 2.6, reach: 1.7, recover: 0.8 },
};
const STRIKE = 0.32, DODGE = 0.45, COUNTER = 0.7, PUSH = 0.35, TAKEDOWN = 0.6, CUFF = 1.0, HURT = 0.35, PUSH_CD = 1.6;
const CIRCLE = 3.2;
export function newFight(foes, seed, easy = false, moves = {}) {
    const r = rng(seed);
    return {
        off: { hp: 100, st: 'idle', t: 0, counter: 0, pushCd: 0, x: 0, cuffing: -1 },
        foes: foes.map((k, i) => ({ id: i, kind: k, x: (k === 'armed' ? 12 : 5) + i * 1.5, fight: FOES[k].fight, st: 'close', t: 0, armed: k === 'knife' || k === 'armed', tellLen: 0, tells: 0 })),
        target: 0, time: 0, easy, seed, r, over: null, token: -1, moves: { lathi: !!moves.lathi, partner: !!moves.partner }, partnerUsed: false,
    };
}
const active = (f) => f.st !== 'down' && f.st !== 'cuffed' && f.st !== 'flee';
const dist = (f, foe) => Math.abs(foe.x - f.off.x);
export const tellOf = (f, foe) => FOES[foe.kind].tell * (f.easy ? 1.6 : 1) * (foe.kind === 'boss' && foe.fight <= FOES.boss.fight / 2 ? 0.8 : 1);
/** Can the officer take this foe down now? (fight gone, or knocked off balance) */
export const canTakedown = (f, foe) => active(foe) && dist(f, foe) < 2.2 && (foe.fight <= 1 || foe.st === 'stagger');
export const canCuff = (f, foe) => foe.st === 'down' && dist(f, foe) < 2.2;
/** The foe the officer is facing: the nearest one still standing, else one to cuff. */
function pickTarget(f) {
    let best = -1, bd = 1e9;
    for (const foe of f.foes)
        if (active(foe) && dist(f, foe) < bd) {
            bd = dist(f, foe);
            best = foe.id;
        }
    if (best < 0)
        for (const foe of f.foes)
            if (foe.st === 'down') {
                best = foe.id;
                break;
            }
    f.target = best;
}
export function input(f, i) {
    const o = f.off, ev = [];
    if (f.over)
        return ev;
    const busy = o.st === 'dodge' || o.st === 'strike' || o.st === 'push' || o.st === 'takedown' || o.st === 'cuff' || o.st === 'hurt';
    if (i === 'unblock') {
        if (o.st === 'block') {
            o.st = 'idle';
            o.t = 0;
        }
        return ev;
    }
    if (busy)
        return ev;
    const tg = f.foes[f.target];
    if (i === 'block') {
        o.st = 'block';
        o.t = 0;
        return ev;
    }
    if (i === 'dodge') {
        o.st = 'dodge';
        o.t = DODGE;
        return ev;
    }
    if (i === 'strike') {
        o.st = 'strike';
        o.t = STRIKE;
        if (tg && active(tg) && dist(f, tg) < 2.2) {
            const open = tg.st === 'recover' || tg.st === 'stagger' || o.counter > 0;
            const shield = !open && (tg.st === 'circle' || tg.st === 'close');
            if (shield) {
                tg.fight = Math.max(0, tg.fight - 0.25);
                ev.push({ t: 'shielded', foe: tg.id });
            }
            else {
                const big = o.counter > 0;
                tg.fight = Math.max(0, tg.fight - (big ? 2 : 1));
                if (tg.st === 'windup') {
                    tg.st = 'stagger';
                    tg.t = 0.5;
                    f.token = -1;
                }
                ev.push({ t: 'struck', foe: tg.id, big });
                if (tg.kind === 'runner' && tg.fight > 0 && tg.fight <= 1) {
                    tg.st = 'flee';
                    tg.t = 0;
                    ev.push({ t: 'fled', foe: tg.id });
                }
            }
            o.counter = 0;
        }
        return ev;
    }
    if (i === 'lathi') {
        // the lathi: slower, but it lands through a guard
        if (!f.moves.lathi)
            return ev;
        o.st = 'strike';
        o.t = 0.55;
        if (tg && active(tg) && dist(f, tg) < 2.6) {
            const open = tg.st === 'recover' || tg.st === 'stagger' || o.counter > 0;
            tg.fight = Math.max(0, tg.fight - (open ? 2 : 1));
            if (tg.st === 'windup') {
                tg.st = 'stagger';
                tg.t = 0.6;
                f.token = -1;
            }
            ev.push({ t: 'struck', foe: tg.id, big: open });
            o.counter = 0;
        }
        return ev;
    }
    if (i === 'partner') {
        // once a fight, a partner steps in: the foe is knocked off balance
        if (!f.moves.partner || f.partnerUsed || !tg || !active(tg))
            return ev;
        f.partnerUsed = true;
        if (f.token === tg.id)
            f.token = -1;
        tg.fight = Math.max(0, tg.fight - 2);
        tg.st = 'stagger';
        tg.t = 1.0;
        ev.push({ t: 'partner', foe: tg.id });
        return ev;
    }
    if (i === 'push') {
        if (o.pushCd > 0)
            return ev;
        o.st = 'push';
        o.t = PUSH;
        o.pushCd = PUSH_CD;
        for (const foe of f.foes)
            if ((active(foe) || foe.st === 'flee') && dist(f, foe) < 2.4) {
                const early = foe.st === 'windup' && foe.t > foe.tellLen * 0.4;
                const broke = early || foe.st === 'flee';
                if (broke || foe.st !== 'windup') {
                    if (foe.st === 'windup' || foe.st === 'attack')
                        f.token = -1;
                    foe.st = 'stagger';
                    foe.t = broke ? 0.8 : 0.4;
                    foe.x = f.off.x + (foe.x >= f.off.x ? 1 : -1) * (dist(f, foe) + 1.2);
                }
                ev.push({ t: 'pushed', foe: foe.id, broke });
            }
        return ev;
    }
    if (i === 'takedown') {
        if (!tg || !canTakedown(f, tg))
            return ev;
        o.st = 'takedown';
        o.t = TAKEDOWN;
        if (f.token === tg.id)
            f.token = -1;
        tg.st = 'down';
        tg.fight = 0;
        tg.t = 0;
        ev.push({ t: 'down', foe: tg.id });
        if (tg.armed) {
            tg.armed = false;
            ev.push({ t: 'disarmed', foe: tg.id });
        }
        return ev;
    }
    if (i === 'cuff') {
        const d = f.foes.find((x) => canCuff(f, x));
        if (!d)
            return ev;
        o.st = 'cuff';
        o.t = CUFF;
        o.cuffing = d.id;
    }
    return ev;
}
/** Moves the fight on by dt seconds. */
export function step(f, dt) {
    const ev = [];
    if (f.over)
        return ev;
    f.time += dt;
    const o = f.off;
    o.pushCd = Math.max(0, o.pushCd - dt);
    o.counter = Math.max(0, o.counter - dt);
    if (o.st !== 'idle' && o.st !== 'block') {
        o.t -= dt;
        if (o.t <= 0) {
            if (o.st === 'cuff') {
                const d = f.foes[o.cuffing];
                if (d && d.st === 'down') {
                    d.st = 'cuffed';
                    ev.push({ t: 'cuffed', foe: d.id });
                }
                o.cuffing = -1;
            }
            o.st = 'idle';
            o.t = 0;
        }
    }
    pickTarget(f);
    // the officer closes in on the foe he faces (not while blocking or cuffing)
    const tg = f.foes[f.target];
    if (tg && (o.st === 'idle' || o.st === 'strike')) {
        const want = tg.kind === 'armed' && active(tg) ? 1.4 : 1.3;
        const d = tg.x - o.x;
        if (Math.abs(d) > want)
            o.x += Math.sign(d) * Math.min(Math.abs(d) - want, (tg.kind === 'armed' && tg.st !== 'recover' && tg.st !== 'stagger' ? 1.6 : 3.2) * dt);
    }
    for (const foe of f.foes) {
        const sp = FOES[foe.kind];
        const side = foe.x >= o.x ? 1 : -1;
        const d = dist(f, foe);
        switch (foe.st) {
            case 'close': {
                const want = f.token === foe.id || f.token < 0 ? sp.reach * 0.9 : CIRCLE;
                if (d > want)
                    foe.x -= side * Math.min(d - want, sp.speed * dt);
                if (d <= want + 0.05) {
                    foe.st = 'circle';
                    foe.t = 0.3 + f.r() * 0.9;
                }
                break;
            }
            case 'circle':
                foe.t -= dt;
                if (foe.t <= 0) {
                    if (f.token < 0 && d <= sp.reach + 0.1) {
                        f.token = foe.id;
                        foe.st = 'windup';
                        foe.tellLen = tellOf(f, foe);
                        foe.t = foe.tellLen;
                        foe.tells++;
                        ev.push({ t: 'tell', foe: foe.id });
                    }
                    else {
                        foe.st = 'close';
                    }
                }
                break;
            case 'windup':
                foe.t -= dt;
                if (foe.t <= 0) {
                    foe.st = 'attack';
                    foe.t = 0.15;
                    const dmg = sp.dmg * (f.easy ? 0.5 : 1);
                    if (d > sp.reach + 0.4) { /* swung at the air */ }
                    else if (o.st === 'dodge') {
                        o.counter = COUNTER;
                        ev.push({ t: 'dodged', foe: foe.id });
                    }
                    else if (o.st === 'block') {
                        const through = foe.kind === 'armed' ? 1 : foe.armed ? 0.6 : foe.kind === 'bruiser' ? 0.35 : 0;
                        const got = Math.round(dmg * through);
                        if (got > 0) {
                            o.hp = Math.max(0, o.hp - got);
                            ev.push({ t: 'hit', foe: foe.id, dmg: got, blocked: true });
                        }
                        else
                            ev.push({ t: 'blocked', foe: foe.id });
                        if (through === 0)
                            o.counter = 0;
                    }
                    else {
                        o.hp = Math.max(0, o.hp - Math.round(dmg));
                        o.st = 'hurt';
                        o.t = HURT;
                        o.cuffing = -1;
                        ev.push({ t: 'hit', foe: foe.id, dmg: Math.round(dmg), blocked: false });
                    }
                }
                break;
            case 'attack':
                foe.t -= dt;
                if (foe.t <= 0) {
                    foe.st = 'recover';
                    foe.t = sp.recover * (f.easy ? 1.4 : 1);
                    if (!f.easy && f.token === foe.id)
                        f.token = -1;
                } // in a group, the next one can start
                break;
            case 'recover':
            case 'stagger':
                foe.t -= dt;
                if (foe.t <= 0) {
                    if (f.token === foe.id)
                        f.token = -1;
                    foe.st = 'close';
                }
                break;
            case 'flee':
                foe.x += side * sp.speed * 0.8 * dt;
                if (d > 9) {
                    foe.st = 'close';
                    foe.fight = Math.max(foe.fight, 1);
                } // came back round
                break;
        }
    }
    if (o.hp <= 0) {
        f.over = 'lost';
        ev.push({ t: 'lost' });
    }
    else if (f.foes.every((x) => x.st === 'cuffed')) {
        f.over = 'won';
        ev.push({ t: 'won' });
    }
    return ev;
}
/**
 * A good player, for the checker and tests: reads every tell, dodges
 * knives and guns, blocks the rest, strikes in the openings, takes down and
 * cuffs. `skill` 0..1 adds slowness and mistakes.
 */
export function bot(f, skill = 1, mind = new Map()) {
    const o = f.off;
    for (const foe of f.foes)
        if (foe.st === 'windup' && foe.t < 0.3) {
            // a real player reads a tell or misses it, once per attack
            const key = `${foe.id}:${foe.tells}`;
            if (!mind.has(key))
                mind.set(key, skill >= 1 || f.r() < skill);
            if (!mind.get(key))
                return null;
            return foe.armed || foe.kind === 'bruiser' ? 'dodge' : o.st === 'block' ? null : 'block';
        }
    if (skill < 1 && f.r() < (1 - skill) * 0.25)
        return null; // a little slow to strike
    if (o.st === 'block')
        return 'unblock';
    const tg = f.foes[f.target];
    if (!tg)
        return null;
    if (canCuff(f, tg) || (tg.st !== 'down' && f.foes.some((x) => canCuff(f, x)) && !f.foes.some((x) => x.st === 'windup')))
        return 'cuff';
    if (canTakedown(f, tg))
        return 'takedown';
    if (tg.st === 'flee' && dist(f, tg) < 2.4)
        return 'push';
    if ((tg.st === 'recover' || tg.st === 'stagger' || o.counter > 0) && dist(f, tg) < 2.2)
        return 'strike';
    return null;
}
/** Plays a fight with the bot to the end; for checks. */
export function simulate(foes, seed, opts = {}) {
    const f = newFight(foes, seed, opts.easy);
    const dt = 1 / 30, limit = opts.limit ?? 600;
    const all = [], mind = new Map();
    while (!f.over && f.time < limit) {
        const i = opts.idle ? null : bot(f, opts.skill ?? 1, mind);
        if (i)
            all.push(...input(f, i));
        all.push(...step(f, dt));
    }
    return { f, events: all };
}
