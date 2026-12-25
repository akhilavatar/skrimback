// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the case maker. Builds a whole 5-stage case for any case
 * number from the parts list, the same on every phone:
 *
 *   scene ─ 3 or 4 clues (two needed) ─┬─ opens suspect A
 *                                      ├─ opens lead 1 and its witness
 *                                      └─ opens lead 2
 *   victim's answers ─ open suspect B and the other lead
 *   lead 1 ─ the key clue that names the culprit (opens them and their place),
 *            CCTV of what they wore
 *   lead 2 ─ phone records (opens suspect D), a witness who names suspect C
 *   each innocent ─ an alibi where they live or work (clears them in stage 3)
 *   culprit ─ the proof, found at their place once you're questioning them
 *   the move ─ stake-out, raid, rescue or chase, with 1 to 3 fights
 *   court ─ the evidence chain in order, three defence questions
 *
 * Every 10th case is a challenge (a time limit for 3 stars, or a suspect who
 * spots you at the stake-out); every 100th a big case with a gang boss.
 * Cases are sized to take a careful player 15 to 30 minutes (see time.ts).
 */
import { hash, int, pick, rng, shuffle } from './rng.js';
import { DISTRICT_SIZE } from './districts.js';
import { teamFor } from './team.js';
import { ALIBIS, CRIMES, DEFENCE, LIES, ROLES, SQ, TWISTS } from './parts.js';
import { FIRST, LAST, placeName } from './names.js';
import { estimateSeconds } from './time.js';
const COLOURS = ['blue', 'red', 'green', 'yellow', 'white', 'black', 'grey', 'orange'];
const EASY_CRIMES = ['theft', 'chain', 'breakin', 'hafta', 'biketheft', 'fakegoods', 'notes', 'hitrun'];
/** Crimes allowed at this case: simple ones first; the darker ones later in district 1. */
function crimesFor(n, district) {
    const local = ((n - 1) % DISTRICT_SIZE) + 1;
    return CRIMES.filter((c) => {
        if (district === 1 && local < 60 && !EASY_CRIMES.includes(c.id))
            return false;
        if (district === 1 && local < 150 && (c.id === 'murder' || c.id === 'missingchild' || c.id === 'cargo' || c.id === 'sand'))
            return false;
        if ((c.id === 'missing' || c.id === 'missingchild') && !teamFor(n).includes('social'))
            return false;
        return true;
    });
}
function foeTier(district, local, r) {
    const pool = ['goon', 'goon', 'runner'];
    if (district >= 2 || local > 30)
        pool.push('bruiser');
    if (district >= 4 || local > 300)
        pool.push('knife');
    if (district >= 8)
        pool.push('armed');
    return pick(r, pool);
}
export function makeCase(n, opts = {}) {
    const bump = opts.bump ?? 0;
    const district = Math.min(10, Math.max(1, Math.ceil(n / DISTRICT_SIZE)));
    const local = ((n - 1) % DISTRICT_SIZE) + 1;
    const seed = (hash(`unbound:${n}`) ^ Math.imul(bump + 1, 0x9e3779b1)) >>> 0;
    const r = rng(seed);
    const team = teamFor(n);
    // the crime: this district's own kinds come up three times as often
    const allowed = crimesFor(n, district);
    const weighted = allowed.flatMap((c) => (c.home.includes(district) ? [c, c, c] : [c]));
    const crime = pick(r, weighted);
    // people: unique names for everyone in the case
    const used = new Set();
    const person = () => { for (;;) {
        const nm = `${pick(r, FIRST)} ${pick(r, LAST)}`;
        const first = nm.split(' ')[0];
        if (!used.has(first)) {
            used.add(first);
            return nm;
        }
    } };
    const victimName = crime.id === 'missingchild' ? `little ${pick(r, ['Chotu', 'Munni', 'Pinky', 'Raju', 'Guddu', 'Bablu', 'Sonu', 'Tinku'])}` : person();
    const nInnocent = r() < 0.2 ? 4 : int(r, 2, 3);
    const culpritName = person();
    const innocentNames = Array.from({ length: nInnocent }, person);
    const witnessNames = [person(), person()];
    const colour = pick(r, COLOURS);
    const item = pick(r, crime.items);
    const time = pick(r, ['1:40 AM', '2:15 AM', '3:05 AM', '11:50 PM', '4:20 AM', '10:30 PM', '9:45 PM', '5:10 AM']);
    const num = int(r, 10, 99);
    // places
    const places = [];
    const addPlace = (kind, name) => { const id = `p${places.length}`; places.push({ id, name: name ?? placeName(kind, r), kind }); return id; };
    addPlace('hq', 'Crime Branch office');
    const scene = addPlace(crime.scene);
    const leadKinds = shuffle(r, crime.leads);
    const lead1 = addPlace(leadKinds[0]);
    const lead2 = addPlace(leadKinds[1 % leadKinds.length]);
    const roles = shuffle(r, ROLES);
    const culpritRole = roles[0];
    const culpritPlace = addPlace(culpritRole[1]);
    const innocentRoles = roles.slice(1, 1 + nInnocent);
    const innocentPlaces = innocentRoles.map((ro, i) => (i === 1 ? lead2 : addPlace(ro[1]))); // one innocent lives or works at lead 2
    const pn = (id) => places.find((p) => p.id === id).name;
    const fill = (txt, extra = {}) => txt
        .replace(/\{victim\}/g, victimName).replace(/\{item\}/g, item).replace(/\{scene\}/g, pn(scene)).replace(/\{culprit\}/g, culpritName)
        .replace(/\{cplace\}/g, pn(culpritPlace)).replace(/\{lead\}/g, extra.lead ?? pn(lead1)).replace(/\{time\}/g, time).replace(/\{colour\}/g, colour)
        .replace(/\{n\}/g, String(num)).replace(/\{other\}/g, extra.other ?? innocentNames[0]).replace(/\{name\}/g, extra.name ?? '');
    const sIds = { culprit: 's_x', inn: innocentNames.map((_, i) => `s_${i}`) };
    const clues = [];
    const clue = (c) => { const id = c.id ?? `c${clues.length}`; clues.push({ ...c, id }); return id; };
    const toolOk = (t) => t; // members who haven't joined yet: the clue simply counts
    // stage 1: the scene
    const sc = shuffle(r, crime.sceneClues);
    const c1 = clue({ kind: sc[0].kind, text: fill(sc[0].text), place: scene, stage: 1, key: true, tool: toolOk(sc[0].tool), blood: sc[0].blood, opens: [sIds.inn[0], innocentPlaces[0]] });
    clue({ kind: sc[1].kind, text: fill(sc[1].text), place: scene, stage: 1, key: true, tool: toolOk(sc[1].tool), blood: sc[1].blood });
    clue({ kind: sc[2 % sc.length].kind, text: fill(sc[2 % sc.length].text, { lead: pn(lead1) }), place: scene, stage: 1, opens: [lead1, 'w_1'] });
    if (sc.length > 3)
        clue({ kind: sc[3].kind, text: fill(sc[3].text), place: scene, stage: 1, opens: [lead2] });
    // stage 2: the leads
    const lc = shuffle(r, crime.leadClues);
    const cOpen = clue({ kind: lc[0].kind, text: fill(lc[0].text, { lead: pn(lead1) }), place: lead1, stage: 2, key: true, tool: toolOk(lc[0].tool), blood: lc[0].blood, opens: [sIds.culprit, culpritPlace] });
    const carry = pick(r, ['box', 'bag', 'none']);
    const cCctv = clue({ kind: 'cctv', text: `A street camera near ${pn(lead1)} shows someone in a ${colour} shirt${carry === 'none' ? '' : ` carrying a ${carry}`} at ${time}.`, place: lead1, stage: 2, key: true, look: { top: colour, carry, time } });
    if (lc[1])
        clue({ kind: lc[1].kind, text: fill(lc[1].text, { lead: pn(lead2) }), place: lead2, stage: 2, tool: toolOk(lc[1].tool), blood: lc[1].blood });
    const last3 = String(int(r, 100, 999));
    const callT = pick(r, ['11:42 PM', '12:15 AM', '1:05 AM', '10:58 PM', '2:30 AM']);
    if (sIds.inn[3])
        clue({ kind: 'calls', text: `Phone records: a call at ${callT} to a number ending in ${last3}, ${innocentNames[3]}’s number.`, place: lead2, stage: 2, tool: team.includes('cyber') ? 'cyber' : undefined, call: { time: callT, last: last3 }, opens: [sIds.inn[3], innocentPlaces[3]] });
    // alibis for the innocent, where they live or work
    const alibiIds = innocentNames.map((nm, i) => {
        const a = ALIBIS[(int(r, 0, ALIBIS.length - 1) + i) % ALIBIS.length];
        return clue({ kind: a.kind, text: fill(a.text, { name: nm.split(' ')[0] }), place: innocentPlaces[i], stage: 2 });
    });
    // stage 3: the proof at the culprit's place
    const cProof = clue({ kind: 'proof', text: fill(pick(r, crime.proof)), place: culpritPlace, stage: 3, key: true });
    // witnesses
    const witnesses = [
        { id: 'w_v', name: crime.id === 'missingchild' ? `${pick(r, ['Sunita', 'Rekha', 'Shabana', 'Mary', 'Kamala'])} (the mother)` : crime.id === 'murder' ? `${person()} (who found him)` : crime.id === 'missing' ? `${person()} (family)` : victimName, role: crime.victim, place: scene, questions: [
                { id: 'qv1', text: 'Is there anyone who might want to do this?', answer: `${innocentNames[1].split(' ')[0]}, the ${innocentRoles[1][0]}. There was trouble between us.`, opens: [sIds.inn[1], innocentPlaces[1]] },
                { id: 'qv2', text: 'Where should we start looking?', answer: `Try ${pn(lead2)}. People there see everything.`, opens: [lead2, 'w_2'] },
                { id: 'qv3', text: 'When did you last see everything as it should be?', answer: `Last night. Everything was fine at about ${pick(r, ['9', '10', '11'])}.` },
            ] },
        { id: 'w_1', name: witnessNames[0], role: pick(r, ['shopkeeper next door', 'night watchman', 'tea seller', 'auto driver', 'flower seller']), place: lead1, questions: [
                { id: 'q11', text: 'Did you see anything unusual?', answer: `Someone in a ${colour} shirt, in a hurry. I didn’t see the face.` },
                { id: 'q12', text: 'Is there a camera around here?', answer: 'The one on the pole. It works, mostly.' },
            ] },
        { id: 'w_2', name: witnessNames[1], role: pick(r, ['local resident', 'sweeper', 'shop helper', 'security guard']), place: lead2, shy: team.includes('social') && r() < 0.5, questions: [
                { id: 'q21', text: 'Do you know anyone involved?', answer: innocentNames[2] ? `${innocentNames[2].split(' ')[0]} was asking questions about ${pn(scene)} last week.` : 'Not really. I keep to myself.', opens: innocentNames[2] ? [sIds.inn[2], innocentPlaces[2]] : undefined },
                { id: 'q22', text: 'Have you seen this person before?', answer: `Maybe. Around ${pn(lead1)}, late at night.` },
            ] },
    ];
    // suspects
    const styles = Object.keys(LIES);
    const sq = (other) => SQ.map(([q, a], i) => ({ q: fill(q, { other }), a: fill(a, { other }), i }));
    const motive = pick(r, crime.motives);
    const suspects = [
        ...innocentNames.map((nm, i) => {
            const st = pick(r, styles), other = innocentNames[(i + 1) % innocentNames.length].split(' ')[0];
            const qs = sq(other).slice(0, 2 + (i % 2));
            return {
                id: sIds.inn[i], name: nm, role: innocentRoles[i][0], place: innocentPlaces[i], guilty: false, proof: alibiIds[i], manner: LIES[st].manner,
                story: fill(pick(r, LIES[st].story), { other }), caught: 'See? I told you. I had nothing to do with it.',
                questions: qs.map((x) => ({ id: `qs${i}_${x.i}`, text: x.q, answer: x.a })),
            };
        }),
        (() => {
            const st = pick(r, styles), other = innocentNames[0].split(' ')[0];
            return {
                id: sIds.culprit, name: culpritName, role: culpritRole[0], place: culpritPlace, guilty: true, proof: cProof, motive, manner: LIES[st].manner,
                story: fill(pick(r, LIES[st].story), { other }), caught: crime.confess,
                questions: [
                    ...sq(other).slice(0, 2).map((x) => ({ id: `qsx_${x.i}`, text: x.q, answer: x.a })),
                    { id: 'qsx_p', text: `What’s kept at ${pn(culpritPlace)}?`, answer: 'Nothing. Just my things. Don’t go poking around.' },
                ],
            };
        })(),
    ];
    // twists (about 1 case in 3)
    let twist;
    let extraFoe = false;
    if (r() < 0.35) {
        const tw = pick(r, TWISTS);
        twist = fill(tw.line, { other: innocentNames[0].split(' ')[0] });
        if (tw.kind === 'herring')
            clue({ kind: 'planted', text: fill('Something with {other}’s name on it, lying right where anyone would see it.', { other: innocentNames[0].split(' ')[0] }), place: scene, stage: 1 });
        else if (tw.kind === 'accomplice')
            extraFoe = true;
        else if (tw.kind === 'changed')
            witnesses[1].questions.push({ id: 'q13', text: 'Is there anything you didn’t tell us before?', answer: `I was scared. The one in the ${colour} shirt… I think I’ve seen them at ${pn(culpritPlace)}.` });
        else
            clue({ kind: 'fake alibi', text: `A note in ${culpritName.split(' ')[0]}’s handwriting: “Tell them I was at home all night.”`, place: culpritPlace, stage: 2 });
    }
    // the move
    const boss = local % 100 === 0;
    const challenge = local % 10 === 0 && !boss;
    const kind = pick(r, crime.move);
    const water = district === 6 || district === 8;
    const chaseKind = crime.chase.includes('boat') && water ? 'boat' : pick(r, crime.chase);
    const fights = [];
    const nFights = 1 + (challenge && r() < 0.5 ? 1 : 0) + (extraFoe ? 1 : 0);
    for (let i = 0; i < nFights; i++) {
        const foes = [foeTier(district, local, r)];
        if (local > 40 && r() < 0.4)
            foes.push(foeTier(district, local, r));
        fights.push({ foes, place: culpritPlace });
    }
    if (boss)
        fights.push({ foes: ['boss', foeTier(district, local, r), foeTier(district, local, r)], place: culpritPlace });
    const hasChase = kind === 'chase' || (kind === 'stakeout') || (kind === 'raid' && r() < 0.4);
    const moveText = {
        raid: `Time to raid ${pn(culpritPlace)}. ${culpritName.split(' ')[0]} won’t come quietly.`,
        chase: `${culpritName.split(' ')[0]} sees you coming and runs.`,
        stakeout: `Watch ${pn(culpritPlace)} and wait for ${culpritName.split(' ')[0]} to come out.`,
        rescue: `${crime.id === 'missingchild' ? 'The child is' : `${victimName.split(' ')[0]} is`} inside ${pn(culpritPlace)}. Get past the guards and bring everyone out safely.`,
    }[kind];
    const move = { kind, place: culpritPlace, text: moveText, fights, chase: kind === 'rescue' ? undefined : hasChase ? chaseKind : undefined, rescue: kind === 'rescue' ? int(r, 1, 3) : undefined };
    // the whole city (district 10): each boss case also hides a device to make safe
    if (district === 10 && boss) {
        move.defuse = 1;
        move.text += ' The gang has hidden a device nearby: make it safe too.';
    }
    if (move.chase === 'boat' && !water)
        move.chase = 'foot';
    // court: the evidence chain, then three defence questions
    const evidence = [c1, cOpen, cCctv, cProof];
    const court = [
        { id: 'k1', text: pick(r, DEFENCE[0]), answer: c1 },
        { id: 'k2', text: pick(r, DEFENCE[1]), answer: cOpen },
        { id: 'k3', text: pick(r, DEFENCE[3]), answer: cProof },
    ];
    const title = fill(pick(r, crime.titles));
    const def = {
        n, district, kind: crime.id, seed, title: title.charAt(0).toUpperCase() + title.slice(1), brief: fill(crime.brief),
        challenge: challenge || undefined, boss: boss || undefined,
        // the culprit can be anywhere in the list (a separate shuffle, so the rest of the case stays the same)
        scene, places, clues, witnesses, suspects: shuffle(rng(seed ^ 0x51a5e), suspects), move, evidence, court,
        helpline: crime.helpline, twist, start: [scene, 'w_v'],
    };
    // the case clock also counts the time each look and task takes, so the limit is generous
    if (challenge)
        def.limit = Math.round((estimateSeconds(def) * 2) / 60) * 60;
    return def;
}
/** The made case sized for time: tries the next seeds until a case lands in 15 to 30 minutes (see seeds.ts). */
export function caseTime(def) { return estimateSeconds(def); }
