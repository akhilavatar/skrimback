// Copy of skrimfront src/lib/auto (Auto Wala's rules), kept the same so the server can replay the daily shift. Re-copy when the app rules change.
/**
 * Auto Wala — the 10 cities (1,000 shifts each), all made up with areas that
 * feel Indian, not a copy of any real city's map: their colours and what you
 * meet on their streets.
 */
export interface CityRule {
  sky: string; ground: string;
  /** km/h */
  top: number;
  wet: boolean; night: number;
  signals: number; zebras: number; carts: number; cows: number; potholes: number; buses: number;
}
export const CITIES: CityRule[] = [
  { sky: '#bae6fd', ground: '#a8a29e', top: 45, wet: false, night: 0, signals: 0.3, zebras: 0.3, carts: 0.3, cows: 0.3, potholes: 0.3, buses: 0.2 },
  { sky: '#fde68a', ground: '#d6d3d1', top: 40, wet: false, night: 0.1, signals: 0.2, zebras: 0.6, carts: 0.4, cows: 0.5, potholes: 0.3, buses: 0.1 },
  { sky: '#c7d2fe', ground: '#a8a29e', top: 45, wet: false, night: 0.1, signals: 0.5, zebras: 0.6, carts: 0.2, cows: 0.2, potholes: 0.3, buses: 0.3 },
  { sky: '#fed7aa', ground: '#a8a29e', top: 35, wet: false, night: 0.1, signals: 0.2, zebras: 0.7, carts: 0.6, cows: 0.5, potholes: 0.5, buses: 0.1 },
  { sky: '#a5f3fc', ground: '#9ca3af', top: 50, wet: false, night: 0.1, signals: 0.5, zebras: 0.3, carts: 0.3, cows: 0.2, potholes: 0.4, buses: 0.5 },
  { sky: '#94a3b8', ground: '#78716c', top: 40, wet: true, night: 0.1, signals: 0.5, zebras: 0.4, carts: 0.3, cows: 0.3, potholes: 0.7, buses: 0.4 },
  { sky: '#dbeafe', ground: '#a8a29e', top: 35, wet: false, night: 0.1, signals: 0.2, zebras: 0.4, carts: 0.3, cows: 0.4, potholes: 0.4, buses: 0.4 },
  { sky: '#e0e7ff', ground: '#9ca3af', top: 50, wet: false, night: 0.2, signals: 0.8, zebras: 0.5, carts: 0.2, cows: 0.1, potholes: 0.3, buses: 0.6 },
  { sky: '#1e1b4b', ground: '#57534e', top: 45, wet: false, night: 1, signals: 0.6, zebras: 0.4, carts: 0.2, cows: 0.2, potholes: 0.4, buses: 0.4 },
  { sky: '#c4b5fd', ground: '#9ca3af', top: 50, wet: false, night: 0.3, signals: 0.8, zebras: 0.6, carts: 0.4, cows: 0.3, potholes: 0.5, buses: 0.6 },
];
export const cityOf = (n: number): CityRule => CITIES[Math.max(1, Math.min(10, n)) - 1];
export const CITY_COLOR = ['#facc15', '#f97316', '#6366f1', '#ea580c', '#0ea5e9', '#64748b', '#22c55e', '#8b5cf6', '#312e81', '#d946ef'];
