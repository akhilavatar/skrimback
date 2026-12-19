// -----------------------------------------------------------------------------
// Jyotish Mitra round 15 — the 100-year forecast.
//
// One row per year of life, from birth for 100 years: age, the Vimshottari
// Mahadasha and Antardashas running in that year, where Jupiter and Saturn
// are from the birth Moon at mid-year, and whether Sade Sati or Dhaiya is
// on. A simple lean (supportive, mixed, challenging) adds these up. The
// words are the astrologer's texts for each piece (dasha_lord, antardasha,
// gochar.jupiter/saturn); no AI writes any of it.
// -----------------------------------------------------------------------------
import { norm360, siderealBodyLongitude, type GrahaId } from "./astro.js";
import type { BirthChart } from "./chartService.js";
import { vimshottari } from "./dasha.js";
import { GOCHAR_GOOD, saturnSpells } from "./gochar.js";
import { registerCatalogEntries } from "./textCatalog.js";

registerCatalogEntries({ id: "forecast", label: "100-year forecast" }, [
  { key: "forecast.intro", label: "How the 100-year forecast is made", hasTone: false },
]);

const YEAR = 365.25 * 86_400_000;
const rashiOf = (lon: number) => Math.floor(norm360(lon) / 30) + 1;
const houseFrom = (sign: number, from: number) => ((sign - from + 12) % 12) + 1;
const DUSTHANA = new Set([6, 8, 12]);
const GOOD_HOUSE = new Set([1, 4, 5, 7, 9, 10, 11]);

export interface ForecastYear {
  age: number;
  from: string;
  to: string;
  mahadasha: GrahaId;
  antardashas: GrahaId[];
  jupiterHouse: number;
  saturnHouse: number;
  sadeSati: boolean;
  dhaiya: boolean;
  lean: "supportive" | "mixed" | "challenging";
  keys: string[];
}

export function forecast100(chart: BirthChart, years = 100): ForecastYear[] {
  const birth = Date.parse(chart.birth.utc);
  const moonSign = chart.summary.moonRashi;
  const moonLon = chart.grahas.find((g) => g.id === "moon")!.longitude;
  const houseOf = Object.fromEntries(chart.grahas.map((g) => [g.id, g.house])) as Record<GrahaId, number>;
  const vim = vimshottari(moonLon, new Date(chart.birth.utc));
  const spells = saturnSpells(chart, years + 1);
  const out: ForecastYear[] = [];
  for (let age = 0; age < years; age++) {
    const a = birth + age * YEAR;
    const b = a + YEAR;
    const mid = new Date((a + b) / 2);
    const md = vim.mahadashas.find((m) => Date.parse(m.start) <= mid.getTime() && Date.parse(m.end) > mid.getTime()) ?? vim.mahadashas[vim.mahadashas.length - 1];
    const ads = vim.mahadashas
      .flatMap((m) => (m.antardashas ?? []).map((ad) => ({ md: m.lord, ...ad })))
      .filter((ad) => Date.parse(ad.start) < b && Date.parse(ad.end) > a);
    const jup = houseFrom(rashiOf(siderealBodyLongitude("jupiter", mid)), moonSign);
    const sat = houseFrom(rashiOf(siderealBodyLongitude("saturn", mid)), moonSign);
    const on = (k: string) => spells.some((s) => s.kind.startsWith(k) && Date.parse(s.start) < b && Date.parse(s.end) > a);
    const sadeSati = on("sade_sati");
    const dhaiya = on("dhaiya");
    let points = 0;
    const lordHouse = houseOf[md.lord];
    if (GOOD_HOUSE.has(lordHouse)) points += 1;
    if (DUSTHANA.has(lordHouse)) points -= 1;
    if (GOCHAR_GOOD.jupiter.includes(jup)) points += 1;
    if (GOCHAR_GOOD.saturn.includes(sat)) points += 1;
    if (sadeSati) points -= 1;
    if (dhaiya) points -= 1;
    out.push({
      age,
      from: new Date(a).toISOString(),
      to: new Date(b).toISOString(),
      mahadasha: md.lord,
      antardashas: [...new Set(ads.map((x) => x.lord))],
      jupiterHouse: jup,
      saturnHouse: sat,
      sadeSati,
      dhaiya,
      lean: points >= 2 ? "supportive" : points <= -1 ? "challenging" : "mixed",
      keys: [`dasha_lord.${md.lord}`, ...ads.map((x) => `antardasha.${x.md}.${x.lord}`), `gochar.jupiter.${jup}`, `gochar.saturn.${sat}`],
    });
  }
  return out;
}
