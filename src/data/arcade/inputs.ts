// Copy of skrimfront src/lib/arcade (the arcade kit), kept the same so the server can replay daily levels. Re-copy when the app changes it.
/**
 * The arcade kit: recorded moves. Every game steps its rules 60 times a
 * second and records each move with its frame, as a short code (a letter,
 * then up to three letters or digits: "g", "b", "s12"). The recording is sent
 * as text ("frame.code,frame.code", frames in base 36) so the server can play
 * the daily level again with the same rules.
 */
export interface Input { f: number; c: string }
const CODE = /^[a-z][0-9a-z]{0,3}$/;

export function encodeInputs(inputs: Input[]): string { return inputs.map((i) => `${i.f.toString(36)}.${i.c}`).join(','); }

/** null when the text can't be read: a bad code, frames going back, or a frame past maxFrames. */
export function decodeInputs(s: string, maxFrames: number, ok: (code: string) => boolean = () => true): Input[] | null {
  if (!s) return [];
  if (s.length > 200_000 || !/^[0-9a-z.,]+$/.test(s)) return null;
  const out: Input[] = [];
  let last = -1;
  for (const part of s.split(',')) {
    const dot = part.indexOf('.');
    if (dot < 1 || dot > 4) return null;
    const f = parseInt(part.slice(0, dot), 36), c = part.slice(dot + 1);
    if (!/^[0-9a-z]+$/.test(part.slice(0, dot)) || !(f >= 0) || f > maxFrames || f < last || !CODE.test(c) || !ok(c)) return null;
    last = f;
    out.push({ f, c });
  }
  return out;
}

/** Groups a recording by frame, for replaying it. */
export function byFrame(inputs: Input[]): Map<number, string[]> {
  const m = new Map<number, string[]>();
  for (const i of inputs) { const a = m.get(i.f) ?? []; a.push(i.c); m.set(i.f, a); }
  return m;
}
