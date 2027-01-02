// -----------------------------------------------------------------------------
// Jyotish Mitra round 14 — Vastu guide.
//
// For each part of a home, the classical directions marked best, fine or
// avoid (eight directions). The app shows these with the astrologer's texts
// (vastu.<room>, vastu.direction.<dir>). A guide only: Vastu changes to a
// building need a qualified consultant and, for structure, an engineer.
// -----------------------------------------------------------------------------
import { registerCatalogEntries } from "./textCatalog.js";

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type Direction = (typeof DIRECTIONS)[number];
type Rating = "best" | "fine" | "avoid";

export const VASTU: Record<string, { label: string; best: Direction[]; fine: Direction[]; avoid: Direction[] }> = {
  entrance: { label: "Main entrance", best: ["N", "NE", "E"], fine: ["W", "NW"], avoid: ["SW", "S"] },
  pooja: { label: "Pooja room", best: ["NE"], fine: ["N", "E"], avoid: ["S", "SW", "SE"] },
  kitchen: { label: "Kitchen", best: ["SE"], fine: ["NW"], avoid: ["NE", "SW", "N"] },
  master_bedroom: { label: "Master bedroom", best: ["SW"], fine: ["S", "W"], avoid: ["NE", "SE"] },
  children_bedroom: { label: "Children's bedroom", best: ["W", "NW"], fine: ["E", "N"], avoid: ["SE", "SW"] },
  guest_room: { label: "Guest room", best: ["NW"], fine: ["W", "N"], avoid: ["SW"] },
  living: { label: "Living room", best: ["N", "E", "NE"], fine: ["NW", "W"], avoid: ["SW"] },
  study: { label: "Study", best: ["NE", "E", "N"], fine: ["W"], avoid: ["SW", "S"] },
  toilet: { label: "Toilet and bathroom", best: ["NW", "W"], fine: ["S"], avoid: ["NE", "SW", "E"] },
  staircase: { label: "Staircase", best: ["S", "SW", "W"], fine: ["NW"], avoid: ["NE", "N"] },
  water_underground: { label: "Underground water tank or borewell", best: ["NE", "N"], fine: ["E"], avoid: ["SW", "SE", "S"] },
  water_overhead: { label: "Overhead water tank", best: ["SW", "W"], fine: ["S"], avoid: ["NE", "SE"] },
  locker: { label: "Locker or safe (opening to the north)", best: ["SW", "S"], fine: ["W"], avoid: ["NE", "SE"] },
  // Home Vastu check (Jan 2027): more parts of a home for the room grid.
  dining: { label: "Dining area", best: ["W"], fine: ["E", "S", "N", "NW"], avoid: ["SW"] },
  store: { label: "Store room", best: ["SW"], fine: ["S", "W", "NW"], avoid: ["NE"] },
  open_space: { label: "Open space or courtyard", best: ["NE", "N", "E"], fine: ["NW", "SE", "W"], avoid: ["SW"] },
  balcony: { label: "Balcony or verandah", best: ["N", "E", "NE"], fine: ["NW", "W"], avoid: ["SW", "S"] },
  utility: { label: "Utility or washing area", best: ["NW"], fine: ["SE", "W"], avoid: ["NE"] },
};

registerCatalogEntries({ id: "vastu", label: "Vastu" }, [
  { key: "vastu.intro", label: "How to use this Vastu guide", hasTone: false },
  ...Object.entries(VASTU).map(([id, v]) => ({ key: `vastu.${id}`, label: `Vastu: ${v.label}`, hasTone: false })),
  ...DIRECTIONS.map((d) => ({ key: `vastu.direction.${d}`, label: `Vastu: the ${d} zone`, hasTone: false })),
]);

export function vastuCheck(room: string, dir: Direction): Rating | null {
  const v = VASTU[room];
  if (!v) return null;
  return v.best.includes(dir) ? "best" : v.avoid.includes(dir) ? "avoid" : "fine";
}
