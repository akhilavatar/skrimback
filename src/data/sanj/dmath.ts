/**
 * Sanjeevani — the same maths on every phone and on the server. Browsers may
 * work out Math.sin, Math.cos and Math.atan2 slightly differently in the last
 * digit, and in a game that runs 60 steps a second those tiny differences can
 * grow until a replay no longer matches. These use only + − × ÷ and square
 * roots, which give exactly the same answer everywhere, so the server can
 * replay a daily outbreak and get the very same result as the phone.
 *
 * THE SAME FILE is kept on the server (skrimback src/data/sanj/dmath.ts).
 */
const PI = 3.141592653589793, TAU = 6.283185307179586, HALF = 1.5707963267948966;

/** sin for |x| <= pi/2 (series to x^15, error below 1e-12) */
function sinCore(x: number): number {
  const x2 = x * x;
  return x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 * (1 / 6227020800 + x2 * (-1 / 1307674368000))))))));
}
export function sin(x: number): number {
  let r = x - TAU * Math.round(x / TAU);
  if (r > HALF) r = PI - r; else if (r < -HALF) r = -PI - r;
  return sinCore(r);
}
export function cos(x: number): number { return sin(x + HALF); }

/** atan for |u| <= tan(pi/8) (series to u^21) */
function atanCore(u: number): number {
  const u2 = u * u;
  let s = 0;
  for (let k = 21; k >= 1; k -= 2) s = 1 / k - u2 * s;
  // s now holds 1 - u2/3 + u2^2/5 - ... ; times u
  return u * s;
}
function atan(t: number): number {
  const neg = t < 0; if (neg) t = -t;
  let r: number;
  if (t > 1) r = HALF - atanPos(1 / t); else r = atanPos(t);
  return neg ? -r : r;
}
function atanPos(t: number): number {
  // t in [0, 1]
  if (t > 0.41421356237309503) return PI / 4 + atanCore((t - 1) / (t + 1));
  return atanCore(t);
}
export function atan2(y: number, x: number): number {
  if (x > 0) return atan(y / x);
  if (x < 0) return y >= 0 ? atan(y / x) + PI : atan(y / x) - PI;
  if (y > 0) return HALF;
  if (y < 0) return -HALF;
  return 0;
}
export function hypot(x: number, y: number): number { return Math.sqrt(x * x + y * y); }
