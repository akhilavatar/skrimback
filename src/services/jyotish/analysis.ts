// -----------------------------------------------------------------------------
// Jyotish Mitra round 4 — the deeper look at a chart:
//   - all 16 divisional charts (sign of the Lagna and each graha)
//   - dignity of each planet in the birth chart
//   - Bhava (house) analysis: lord, where the lord sits and how it is placed,
//     planets in the house, planets aspecting it, Sarvashtakavarga points
//   - Ashtakavarga and Shadbala
// Numbers only. What they mean is told by the astrologer's approved texts.
// -----------------------------------------------------------------------------
import { ashtakavarga, type Ashtakavarga } from "./ashtakavarga.js";
import { aspectHouses, dignityOf, PLANETS7, SIGN_LORD, type Dignity, type Planet7 } from "./dignity.js";
import { shadbala, type Shadbala } from "./shadbala.js";
import { VARGAS, vargaSign, type Varga } from "./vargas.js";
import { siderealMidheaven, type GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { registerCatalogEntries } from "./textCatalog.js";
import { findYogas, type YogaFound } from "./yogas.js";
import { kpChart, type KpChart } from "./kp.js";

registerCatalogEntries({ id: "dignity", label: "How well a planet is placed" }, [
  { key: "dignity.exalted", label: "Exalted", hasTone: false },
  { key: "dignity.moolatrikona", label: "Moolatrikona", hasTone: false },
  { key: "dignity.own", label: "In its own sign", hasTone: false },
  { key: "dignity.great_friend", label: "In a great friend's sign", hasTone: false },
  { key: "dignity.friend", label: "In a friend's sign", hasTone: false },
  { key: "dignity.neutral", label: "In a neutral sign", hasTone: false },
  { key: "dignity.enemy", label: "In an enemy's sign", hasTone: false },
  { key: "dignity.great_enemy", label: "In a great enemy's sign", hasTone: false },
  { key: "dignity.debilitated", label: "Debilitated", hasTone: false },
  { key: "strength.strong", label: "Shadbala: strong planet", hasTone: false },
  { key: "strength.weak", label: "Shadbala: weak planet", hasTone: false },
]);

export interface VargaChart {
  varga: Varga;
  /** null when the birth time is unknown. */
  lagnaSign: number | null;
  signs: Record<GrahaId, number>;
}

export interface BhavaRow {
  house: number;
  sign: number;
  lord: Planet7;
  lordHouse: number;
  lordDignity: Dignity;
  occupants: GrahaId[];
  aspectedBy: GrahaId[];
  sarvaPoints: number;
}

export interface ChartAnalysis {
  vargas: VargaChart[];
  dignities: Record<Planet7, Dignity>;
  bhavas: BhavaRow[];
  ashtakavarga: Ashtakavarga;
  shadbala: Shadbala | null;
  /** Houses are counted from the Moon when the birth time is unknown. */
  basis: "lagna" | "moon";
  /** Round 5. */
  yogas: YogaFound[];
  kp: KpChart | null;
}

export function analyseChart(chart: BirthChart): ChartAnalysis {
  const grahaSign = Object.fromEntries(chart.grahas.map((g) => [g.id, g.rashi])) as Record<GrahaId, number>;
  const grahaHouse = Object.fromEntries(chart.grahas.map((g) => [g.id, g.house])) as Record<GrahaId, number>;
  const signs7 = Object.fromEntries(PLANETS7.map((p) => [p, grahaSign[p]])) as Record<Planet7, number>;

  const vargas: VargaChart[] = VARGAS.map((v) => ({
    varga: v,
    lagnaSign: chart.lagna ? vargaSign(v, chart.lagna.longitude) : null,
    signs: Object.fromEntries(chart.grahas.map((g) => [g.id, vargaSign(v, g.longitude)])) as Record<GrahaId, number>,
  }));

  const dignities = Object.fromEntries(
    PLANETS7.map((p) => {
      const g = chart.grahas.find((x) => x.id === p)!;
      return [p, dignityOf(p, g.rashi, g.degreeInRashi, signs7)];
    }),
  ) as Record<Planet7, Dignity>;

  const firstSign = chart.houses[0].rashi;
  const av = ashtakavarga({ ...signs7, lagna: firstSign });

  const bhavas: BhavaRow[] = chart.houses.map((h) => {
    const lord = SIGN_LORD[h.rashi];
    const aspectedBy = chart.grahas
      .filter((g) => aspectHouses(g.id).some((n) => ((g.rashi - 1 + n - 1) % 12) + 1 === h.rashi))
      .map((g) => g.id);
    return {
      house: h.house,
      sign: h.rashi,
      lord,
      lordHouse: grahaHouse[lord],
      lordDignity: dignities[lord],
      occupants: h.grahas,
      aspectedBy,
      sarvaPoints: av.sarva[h.rashi - 1],
    };
  });

  const mc = chart.lagna ? siderealMidheaven(new Date(chart.birth.utc), chart.birth.longitude) : 0;
  return {
    vargas,
    dignities,
    bhavas,
    ashtakavarga: av,
    shadbala: chart.lagna ? shadbala(chart, mc) : null,
    basis: chart.lagna ? "lagna" : "moon",
    yogas: findYogas(chart),
    kp: kpChart(chart),
  };
}
