// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/** India Unbound: a small, fast random number maker. The same seed gives the same numbers on every phone and on the server. */
export function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; s ^= s >>> 13; return (s >>> 0) / 4294967296; };
}
export const hash = (s) => { let h = 2166136261; for (const c of s)
    h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export const pick = (r, xs) => xs[Math.floor(r() * xs.length) % xs.length];
export const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
/** Shuffles a copy of xs. */
export function shuffle(r, xs) {
    const a = xs.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}
/** k different items from xs. */
export const sample = (r, xs, k) => shuffle(r, xs).slice(0, Math.min(k, xs.length));
