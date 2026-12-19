// -----------------------------------------------------------------------------
// Jyotish Mitra round 4 — divisional charts (vargas), Parashari rules.
// Each function maps a sidereal longitude to the sign (1..12) it falls in for
// that varga. Rules (BPHS):
//   D2  Hora: odd signs Leo then Cancer; even signs Cancer then Leo (15° each)
//   D3  Drekkana: same sign, 5th, 9th (10° each)
//   D4  Chaturthamsa: same, 4th, 7th, 10th (7°30′ each)
//   D7  Saptamsa: odd from the same sign, even from the 7th (30/7° each)
//   D9  Navamsa: continuous from Mesha (3°20′ each)
//   D10 Dasamsa: odd from the same sign, even from the 9th (3° each)
//   D12 Dwadasamsa: from the same sign (2°30′ each)
//   D16 Shodasamsa: movable from Mesha, fixed from Simha, dual from Dhanu
//   D20 Vimsamsa: movable from Mesha, fixed from Dhanu, dual from Simha
//   D24 Chaturvimsamsa: odd from Simha, even from Karka
//   D27 Bhamsa: continuous from Mesha (1°06′40″ each)
//   D30 Trimsamsa: odd 5/5/8/7/5° → Mesha, Kumbha, Dhanu, Mithuna, Tula;
//                  even 5/7/8/5/5° → Vrishabha, Kanya, Meena, Makara, Vrishchika
//   D40 Khavedamsa: odd from Mesha, even from Tula
//   D45 Akshavedamsa: movable from Mesha, fixed from Simha, dual from Dhanu
//   D60 Shashtiamsa: from the same sign (30′ each)
// -----------------------------------------------------------------------------
import { norm360 } from "./astro.js";

export const VARGAS = ["D1", "D2", "D3", "D4", "D7", "D9", "D10", "D12", "D16", "D20", "D24", "D27", "D30", "D40", "D45", "D60"] as const;
export type Varga = (typeof VARGAS)[number];

const wrap = (n: number) => ((((n - 1) % 12) + 12) % 12) + 1;
type Kind = "movable" | "fixed" | "dual";
const kindOf = (sign: number): Kind => (sign % 3 === 1 ? "movable" : sign % 3 === 2 ? "fixed" : "dual");
const isOdd = (sign: number) => sign % 2 === 1;

/** Part index (0-based) of a degree within a sign divided into n equal parts. */
const partOf = (deg: number, n: number) => Math.min(n - 1, Math.floor((deg * n) / 30));

export function vargaSign(varga: Varga, longitude: number): number {
  const lon = norm360(longitude);
  const sign = Math.min(12, Math.floor(lon / 30) + 1);
  const deg = lon - (sign - 1) * 30;
  switch (varga) {
    case "D1":
      return sign;
    case "D2":
      return isOdd(sign) ? (deg < 15 ? 5 : 4) : deg < 15 ? 4 : 5;
    case "D3":
      return wrap(sign + [0, 4, 8][partOf(deg, 3)]);
    case "D4":
      return wrap(sign + [0, 3, 6, 9][partOf(deg, 4)]);
    case "D7":
      return wrap((isOdd(sign) ? sign : sign + 6) + partOf(deg, 7));
    case "D9":
      return (Math.floor((lon * 9) / 30) % 12) + 1;
    case "D10":
      return wrap((isOdd(sign) ? sign : sign + 8) + partOf(deg, 10));
    case "D12":
      return wrap(sign + partOf(deg, 12));
    case "D16":
      return wrap({ movable: 1, fixed: 5, dual: 9 }[kindOf(sign)] + partOf(deg, 16));
    case "D20":
      return wrap({ movable: 1, fixed: 9, dual: 5 }[kindOf(sign)] + partOf(deg, 20));
    case "D24":
      return wrap((isOdd(sign) ? 5 : 4) + partOf(deg, 24));
    case "D27":
      return (Math.floor((lon * 27) / 30) % 12) + 1;
    case "D30":
      if (isOdd(sign)) return deg < 5 ? 1 : deg < 10 ? 11 : deg < 18 ? 9 : deg < 25 ? 3 : 7;
      return deg < 5 ? 2 : deg < 12 ? 6 : deg < 20 ? 12 : deg < 25 ? 10 : 8;
    case "D40":
      return wrap((isOdd(sign) ? 1 : 7) + partOf(deg, 40));
    case "D45":
      return wrap({ movable: 1, fixed: 5, dual: 9 }[kindOf(sign)] + partOf(deg, 45));
    case "D60":
      return wrap(sign + partOf(deg, 60));
  }
}
