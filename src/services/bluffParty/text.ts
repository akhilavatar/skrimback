// COPY of the phone app's src/lib/bluff/text.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM, quiz bank → ../quizParty). The server runs it for online Bluff Quiz rooms.
/** Answer helpers for Bluff Quiz (kept apart from the question bank so screens can use them without downloading it). */
export const MAX_ANSWER = 24;
/** How answers are compared: lower case, letters/digits only, no leading "the/a/an". */
export function norm(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(the|a|an) /, '').replace(/ /g, '');
}
const num = (s: string) => { const m = s.replace(/,/g, '').match(/^\s*(\d+(?:\.\d+)?)/); return m ? Number(m[1]) : null; };
/** Same answer? (spelling/case/punctuation-blind; "37" = "37 years" for numbers) */
export function sameAnswer(a: string, b: string): boolean {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const x = num(a), y = num(b);
  return x !== null && y !== null && x === y && /^\d/.test(na) && /^\d/.test(nb) && (na.replace(/^\d+/, '') === nb.replace(/^\d+/, '') || !na.replace(/^\d+/, '') || !nb.replace(/^\d+/, ''));
}
/** Tidy a typed bluff: trim, single spaces, max length, first letter capital. */
export function tidy(s: string): string {
  const t = s.replace(/[\u0000-\u001f|`]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER);
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}
/**
 * How believable a bluff looks next to the truth (0–1): same kind (number vs
 * words), similar length and word count, not silly. The game's bots fall for
 * believable bluffs more often.
 */
export function believable(bluff: string, truth: string): number {
  const b = bluff.trim(), t = truth.trim();
  if (b.length < 2 || norm(b).length < 2) return 0.05;
  let p = 0.35;
  const bn = /^\d/.test(norm(b)), tn = /^\d/.test(norm(t));
  if (bn && tn) p += 0.3; else if (bn !== tn) p -= 0.2;
  const bw = b.split(/\s+/).length, tw = t.split(/\s+/).length;
  if (bw === tw) p += 0.12; else if (Math.abs(bw - tw) > 1) p -= 0.08;
  const r = b.length / Math.max(1, t.length);
  if (r >= 0.6 && r <= 1.6) p += 0.13; else if (r < 0.35 || r > 2.5) p -= 0.15;
  if (/(.)\1\1/.test(b.toLowerCase()) || /^[^a-z0-9]+$/i.test(b) || /(lol|haha|idk|xyz|asdf)/i.test(b)) p -= 0.3;
  if (/^[A-Z]/.test(t) && /^[a-z]/.test(b)) p -= 0.03;
  return Math.max(0.05, Math.min(0.92, p));
}
