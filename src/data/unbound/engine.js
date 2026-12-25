let recorder = null;
/** Start (or stop, with null) recording actions. */
export function setRecorder(r) { recorder = r; }
function recorded(code, fn, pick) {
    return ((c, s, ...a) => {
        const out = fn(c, s, ...a);
        const ns = Array.isArray(out) ? out[0] : out;
        if (recorder && ns !== s)
            recorder([code, ...pick(a)]);
        return out;
    });
}
/** Plays one recorded action (the server does the same). Unknown actions change nothing. */
export function replayAct(c, s, a, tools = ALL_TOOLS) {
    const [k, x, y] = a;
    const str = (v) => (typeof v === 'string' && v.length < 40 ? v : '');
    switch (k) {
        case 'v': return visit_(c, s, str(x), tools)[0];
        case 'f': return find_(c, s, str(x), tools)[0];
        case 'r': return readClue_(c, s, str(x), tools)[0];
        case 'a': return ask_(c, s, str(x), str(y), tools)[0];
        case 'q': return askSuspect_(c, s, str(x), str(y), tools)[0];
        case 'c': return calm_(c, s, str(x));
        case 's': return show_(c, s, str(x), str(y))[0];
        case 'z': return accuse_(c, s, str(x), tools)[0];
        case 'F': return fightOver_(c, s, x === 1, y === 1, tools)[0];
        case 'R': return rescueAll_(c, s, tools)[0];
        case 'D': return defuseOne_(c, s, tools)[0];
        case 'C': return chaseOver_(c, s, x === 1, tools, y === 1)[0];
        case 'E': return Array.isArray(x) && x.length <= 20 ? setEvidence_(c, s, x.map(str)) : s;
        case 'A': return answer_(c, s, str(x), str(y));
        default: return s;
    }
}
export const ALL_TOOLS = ['forensic', 'cyber', 'social'];
const LOG_MAX = 80;
/** Adds the events to the case diary (keeps the last 80 lines). */
export function logEvents(s, ev) {
    const add = [];
    for (const e of ev) {
        if (e.t === 'found')
            add.push({ at: s.time, k: 'found', id: e.clue });
        else if (e.t === 'stage')
            add.push({ at: s.time, k: 'stage', n: e.stage });
        else if (e.t === 'cleared' || e.t === 'lie' || e.t === 'wrong' || e.t === 'right')
            add.push({ at: s.time, k: e.t, id: e.suspect });
    }
    if (!add.length)
        return s;
    return { ...s, log: [...(s.log ?? []), ...add].slice(-LOG_MAX) };
}
export function logOne(s, e) {
    return { ...s, log: [...(s.log ?? []), e].slice(-LOG_MAX) };
}
/**
 * A saved case made safe to carry on: it may come from an older version of
 * the game, another phone, or be damaged. Fills anything missing, drops ids
 * the case doesn't have, and keeps numbers in range. Returns null when it
 * isn't this case at all.
 */
export function restore(c, raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const r = raw;
    if (r.n !== c.n)
        return null;
    const base = newCase(c);
    const ids = new Set([...c.places.map((x) => x.id), ...c.clues.map((x) => x.id), ...c.witnesses.map((x) => x.id), ...c.suspects.map((x) => x.id)]);
    const qs = new Set([...c.witnesses.flatMap((w) => w.questions.map((q) => q.id)), ...c.suspects.flatMap((x) => (x.questions ?? []).map((q) => q.id)), ...c.court.map((q) => q.id)]);
    const list = (v, ok) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && ok(x)))] : []);
    const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo);
    const stage = num(r.stage, 1, 5);
    const answers = {};
    if (r.answers && typeof r.answers === 'object')
        for (const [k, v] of Object.entries(r.answers))
            if (qs.has(k) && typeof v === 'string' && ids.has(v))
                answers[k] = v;
    const log = Array.isArray(r.log) ? r.log.filter((e) => e && typeof e === 'object' && typeof e.at === 'number' && typeof e.k === 'string').slice(-LOG_MAX) : [];
    return {
        ...base,
        stage,
        known: [...new Set([...base.known, ...list(r.known, (x) => ids.has(x))])],
        visited: list(r.visited, (x) => ids.has(x)),
        found: list(r.found, (x) => ids.has(x)),
        read: list(r.read, (x) => ids.has(x)),
        asked: list(r.asked, (x) => qs.has(x)),
        shown: list(r.shown, (x) => { const [a, b] = x.split(':'); return ids.has(a) && ids.has(b); }),
        cleared: list(r.cleared, (x) => c.suspects.some((sp) => sp.id === x && !sp.guilty)),
        caughtLie: r.caughtLie === true,
        wrong: num(r.wrong, 0, 99), recheck: r.recheck === true,
        fightsWon: num(r.fightsWon, 0, c.move.fights.length), fightsLost: num(r.fightsLost, 0, 999), skips: num(r.skips, 0, c.move.fights.length),
        chaseDone: !c.move.chase || r.chaseDone === true, chaseLost: num(r.chaseLost, 0, 999), chaseSkipped: r.chaseSkipped === true, rescued: num(r.rescued, 0, c.move.rescue ?? 0), defused: num(r.defused, 0, c.move.defuse ?? 0),
        evidence: Array.isArray(r.evidence) ? list(r.evidence, (x) => c.evidence.includes(x)) : null,
        answers, done: false,
        bystanders: num(r.bystanders, 0, 99), time: num(r.time, 0, 24 * 3600),
        log,
    };
}
export function newCase(c) {
    return {
        n: c.n, stage: 1, known: [...new Set([c.scene, ...c.start])], visited: [], found: [], read: [], asked: [], shown: [], cleared: [],
        caughtLie: false, wrong: 0, recheck: false, fightsWon: 0, fightsLost: 0, skips: 0, chaseDone: !c.move.chase, evidence: null, answers: {}, done: false, bystanders: 0, time: 0,
    };
}
const clone = (s) => ({ ...s, log: s.log ? [...s.log] : undefined, known: [...s.known], visited: [...s.visited], found: [...s.found], read: [...s.read], asked: [...s.asked], shown: [...s.shown], cleared: [...s.cleared], answers: { ...s.answers }, evidence: s.evidence ? [...s.evidence] : null });
/** Every id that some clue or answer opens: those start hidden. */
export function gatedIds(c) {
    const g = new Set();
    for (const cl of c.clues)
        cl.opens?.forEach((x) => g.add(x));
    for (const w of c.witnesses)
        for (const q of w.questions)
            q.opens?.forEach((x) => g.add(x));
    for (const sp of c.suspects)
        for (const q of sp.questions ?? [])
            q.opens?.forEach((x) => g.add(x));
    return g;
}
const gateCache = new WeakMap();
const gates = (c) => { let g = gateCache.get(c); if (!g) {
    g = gatedIds(c);
    gateCache.set(c, g);
} return g; };
export const isKnown = (s, id) => s.known.includes(id);
export const placeOf = (c, id) => c.places.find((p) => p.id === id);
export const clueOf = (c, id) => c.clues.find((x) => x.id === id);
export const suspectOf = (c, id) => c.suspects.find((x) => x.id === id);
export const culprit = (c) => c.suspects.find((x) => x.guilty);
function open(c, s, ids, ev) {
    for (const id of ids ?? [])
        if (!s.known.includes(id)) {
            s.known.push(id);
            ev.push({ t: 'opened', id });
        }
}
/** Moves the stage on when its goal is met (may move more than one stage). */
function advance(c, s, ev, tools) {
    for (;;) {
        if (s.stage === 1) {
            const keys = c.clues.filter((x) => x.stage === 1 && x.key);
            const need = keys.length ? keys : c.clues.filter((x) => x.stage === 1).slice(0, 2);
            if (need.every((x) => counts(s, x, tools))) {
                s.stage = 2;
                ev.push({ t: 'stage', stage: 2 });
                continue;
            }
        }
        else if (s.stage === 2) {
            if (!s.recheck && c.suspects.every((x) => s.known.includes(x.id))) {
                s.stage = 3;
                ev.push({ t: 'stage', stage: 3 });
                continue;
            }
        }
        else if (s.stage === 4) {
            if (s.fightsWon + s.skips >= fightsNeeded(c) && s.chaseDone && (s.rescued ?? 0) >= (c.move.rescue ?? 0) && (s.defused ?? 0) >= (c.move.defuse ?? 0)) {
                s.stage = 5;
                ev.push({ t: 'stage', stage: 5 });
                continue;
            }
        }
        return;
    }
}
export const fightsNeeded = (c) => c.move.fights.length;
/** A found clue counts once a team member has read it (when it needs one and that member is on the team). */
export function counts(s, cl, tools = ALL_TOOLS) {
    if (!s.found.includes(cl.id))
        return false;
    return !cl.tool || !tools.includes(cl.tool) || s.read.includes(cl.id);
}
/** Can this clue be searched for now? */
export function canFind(c, s, cl) {
    return !s.found.includes(cl.id) && s.visited.includes(cl.place) && s.stage >= cl.stage && (!gates(c).has(cl.id) || s.known.includes(cl.id));
}
function visit_(c, s0, place, tools = ALL_TOOLS) {
    const s = clone(s0), ev = [];
    if (!s.known.includes(place))
        return [s0, [{ t: 'nothing' }]];
    if (!s.visited.includes(place))
        s.visited.push(place);
    if (s.recheck && place !== c.scene && s.stage === 2)
        s.recheck = false;
    advance(c, s, ev, tools);
    return [s, ev];
}
function find_(c, s0, clue, tools = ALL_TOOLS) {
    const cl = clueOf(c, clue);
    if (!cl || !canFind(c, s0, cl))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [{ t: 'found', clue }];
    s.found.push(clue);
    if (!s.known.includes(clue))
        s.known.push(clue);
    if (!cl.tool || !tools.includes(cl.tool))
        open(c, s, cl.opens, ev);
    advance(c, s, ev, tools);
    return [s, ev];
}
/** A team member reads a tool clue (forensic test, phone trace, a talk with the social worker). */
function readClue_(c, s0, clue, tools = ALL_TOOLS) {
    const cl = clueOf(c, clue);
    if (!cl || !cl.tool || !s0.found.includes(clue) || s0.read.includes(clue) || !tools.includes(cl.tool))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    s.read.push(clue);
    open(c, s, cl.opens, ev);
    advance(c, s, ev, tools);
    return [s, ev];
}
export function canAsk(c, s, witness, tools = ALL_TOOLS) {
    const w = c.witnesses.find((x) => x.id === witness);
    if (!w || !s.known.includes(w.id) || !s.visited.includes(w.place) || s.stage < 2)
        return false;
    return !w.shy || !tools.includes('social') || s.read.includes(`talk:${w.id}`);
}
function ask_(c, s0, witness, question, tools = ALL_TOOLS) {
    const w = c.witnesses.find((x) => x.id === witness);
    const q = w?.questions.find((x) => x.id === question);
    if (!w || !q || s0.asked.includes(q.id) || !canAsk(c, s0, witness, tools))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    s.asked.push(q.id);
    open(c, s, q.opens, ev);
    advance(c, s, ev, tools);
    return [s, ev];
}
/** Question a suspect (stage 3, at their place). */
export function canAskSuspect(c, s, suspect) {
    const sp = suspectOf(c, suspect);
    return !!sp && s.stage === 3 && s.known.includes(suspect) && s.visited.includes(sp.place);
}
function askSuspect_(c, s0, suspect, question, tools = ALL_TOOLS) {
    const sp = suspectOf(c, suspect);
    const q = sp?.questions?.find((x) => x.id === question);
    if (!sp || !q || s0.asked.includes(q.id) || !canAskSuspect(c, s0, suspect))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    s.asked.push(q.id);
    open(c, s, q.opens, ev);
    advance(c, s, ev, tools);
    return [s, ev];
}
/** The social worker calms a shy witness so they will talk. */
function calm_(c, s0, witness) {
    if (s0.read.includes(`talk:${witness}`))
        return s0;
    const s = clone(s0);
    s.read.push(`talk:${witness}`);
    return s;
}
/** Show a found clue to a suspect: the right proof clears them, or catches the culprit's lie. */
function show_(c, s0, suspect, clue) {
    const sp = suspectOf(c, suspect);
    if (!sp || s0.stage !== 3 || !s0.known.includes(suspect) || !s0.found.includes(clue))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0);
    const key = `${suspect}:${clue}`;
    if (!s.shown.includes(key))
        s.shown.push(key);
    if (clue !== sp.proof)
        return [s, [{ t: 'nothing' }]];
    if (sp.guilty) {
        s.caughtLie = true;
        return [s, [{ t: 'lie', suspect }]];
    }
    if (!s.cleared.includes(suspect))
        s.cleared.push(suspect);
    return [s, [{ t: 'cleared', suspect }]];
}
/** Name the culprit. Right: on to the move. Wrong: back to the leads. */
function accuse_(c, s0, suspect, tools = ALL_TOOLS) {
    const sp = suspectOf(c, suspect);
    if (!sp || s0.stage !== 3 || !s0.known.includes(suspect) || s0.cleared.includes(suspect))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    if (sp.guilty) {
        s.stage = 4;
        ev.push({ t: 'right', suspect }, { t: 'stage', stage: 4 });
        advance(c, s, ev, tools);
        return [s, ev];
    }
    s.wrong++;
    s.cleared.push(suspect);
    s.stage = 2;
    s.recheck = true;
    ev.push({ t: 'wrong', suspect }, { t: 'stage', stage: 2 });
    return [s, ev];
}
/** A fight ended. Three losses in this case let the player skip the next one. */
function fightOver_(c, s0, won, skip = false, tools = ALL_TOOLS) {
    if (s0.stage !== 4 || s0.fightsWon + s0.skips >= fightsNeeded(c))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    if (skip && s.fightsLost >= 3)
        s.skips++;
    else if (won)
        s.fightsWon++;
    else
        s.fightsLost++;
    advance(c, s, ev, tools);
    return [s, ev];
}
export const canSkipFight = (s) => s.fightsLost >= 3;
/** Bring everyone out safely after the raid's fights (rescues). */
function rescueAll_(c, s0, tools = ALL_TOOLS) {
    if (s0.stage !== 4 || !c.move.rescue || s0.fightsWon + s0.skips < fightsNeeded(c))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    s.rescued = c.move.rescue;
    advance(c, s, ev, tools);
    return [s, ev];
}
/** One device made safe (after the move's fights). */
function defuseOne_(c, s0, tools = ALL_TOOLS) {
    if (s0.stage !== 4 || !c.move.defuse || (s0.defused ?? 0) >= c.move.defuse || s0.fightsWon + s0.skips < fightsNeeded(c))
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    s.defused = (s.defused ?? 0) + 1;
    advance(c, s, ev, tools);
    return [s, ev];
}
export const canSkipChase = (s) => (s.chaseLost ?? 0) >= 3;
function chaseOver_(c, s0, caught, tools = ALL_TOOLS, skip = false) {
    if (s0.stage !== 4 || s0.chaseDone)
        return [s0, [{ t: 'nothing' }]];
    const s = clone(s0), ev = [];
    if (!caught && !(skip && (s.chaseLost ?? 0) >= 3)) {
        s.chaseLost = (s.chaseLost ?? 0) + 1;
        return [s, ev];
    }
    if (!caught)
        s.chaseSkipped = true;
    s.chaseDone = true;
    advance(c, s, ev, tools);
    return [s, ev];
}
function setEvidence_(c, s0, order) {
    if (s0.stage !== 5 || s0.done)
        return s0;
    const s = clone(s0);
    s.evidence = order.slice(0, c.evidence.length);
    return finishIfReady(c, s);
}
function answer_(c, s0, q, clue) {
    if (s0.stage !== 5 || s0.done || !c.court.some((x) => x.id === q) || s0.answers[q])
        return s0;
    const s = clone(s0);
    s.answers[q] = clue;
    return finishIfReady(c, s);
}
function finishIfReady(c, s) {
    if (s.evidence && c.court.every((q) => s.answers[q.id]))
        s.done = true;
    return s;
}
export const addTime = (s, sec) => ({ ...s, time: Math.min(24 * 3600, s.time + Math.max(0, sec)) });
export const hurtBystander = (s) => ({ ...s, bystanders: s.bystanders + 1 });
/** Court result, 0 to 1: the evidence order and the answers. */
export function courtScore(c, s) {
    const parts = c.evidence.length + c.court.length;
    if (!parts)
        return 1;
    let ok = 0;
    c.evidence.forEach((e, i) => { if (s.evidence?.[i] === e)
        ok++; });
    for (const q of c.court)
        if (s.answers[q.id] === q.answer)
            ok++;
    return ok / parts;
}
export const keyClues = (c) => c.clues.filter((x) => x.key);
/** 300 a stage done, up to 500 for evidence found, 500 for court, 500 for a clean case (max 3,000). */
export function scoreFor(c, s) {
    const stagesDone = s.done ? 5 : s.stage - 1;
    const all = c.clues.length || 1;
    const evidence = Math.round((s.found.length / all) * 500);
    const court = s.done ? Math.round(courtScore(c, s) * 500) : 0;
    const clean = Math.max(0, 500 - 150 * s.wrong - 100 * s.bystanders - 50 * (s.skips + (s.chaseSkipped ? 1 : 0)));
    return Math.min(3_000, stagesDone * 300 + evidence + court + (s.done ? clean : 0));
}
/** 1 star for closing the case; 2 for the right name first time and a good court day; 3 for a perfect case. */
export function starsFor(c, s) {
    if (!s.done)
        return 0;
    const court = courtScore(c, s);
    if (s.wrong > 0 || court < 0.7)
        return 1;
    const perfect = keyClues(c).every((x) => s.found.includes(x.id)) && s.caughtLie && s.bystanders === 0 && s.skips === 0 && !s.chaseSkipped && court === 1;
    if (perfect && c.limit && s.time > c.limit)
        return 2;
    return perfect ? 3 : 2;
}
export const visit = recorded('v', visit_, (a) => [a[0]]);
export const find = recorded('f', find_, (a) => [a[0]]);
export const readClue = recorded('r', readClue_, (a) => [a[0]]);
export const ask = recorded('a', ask_, (a) => [a[0], a[1]]);
export const askSuspect = recorded('q', askSuspect_, (a) => [a[0], a[1]]);
export const calm = recorded('c', calm_, (a) => [a[0]]);
export const show = recorded('s', show_, (a) => [a[0], a[1]]);
export const accuse = recorded('z', accuse_, (a) => [a[0]]);
export const fightOver = recorded('F', fightOver_, (a) => [a[0] ? 1 : 0, a[1] ? 1 : 0]);
export const rescueAll = recorded('R', rescueAll_, () => []);
export const defuseOne = recorded('D', defuseOne_, () => []);
export const chaseOver = recorded('C', chaseOver_, (a) => [a[0] ? 1 : 0, a[2] ? 1 : 0]);
export const setEvidence = recorded('E', setEvidence_, (a) => [a[0]]);
export const answer = recorded('A', answer_, (a) => [a[0], a[1]]);
