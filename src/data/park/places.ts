// Copy of skrimfront src/lib/park (Gaadi Park Karo's rules), kept the same so the server can replay the daily spot. Re-copy when the app rules change.
/**
 * Gaadi Park Karo — the 10 places (1,000 spots each), all made up: how they
 * look and what kind of spots and things they have.
 */
import type { ObKind } from './sim.js';
import type { SpotKind } from './spots.js';

export interface PlaceRule { look: string; ground: string; sky: string; kinds: SpotKind[]; extras: ObKind[]; slope: number; wet: boolean; night: number }
export const PLACES: PlaceRule[] = [
  { look: 'street', ground: '#9ca3af', sky: '#bae6fd', kinds: ['bay', 'parallel', 'nose'], extras: ['scooter', 'plant'], slope: 0, wet: false, night: 0 },
  { look: 'market', ground: '#a8a29e', sky: '#fed7aa', kinds: ['parallel', 'bay', 'angled'], extras: ['scooter', 'cart', 'person', 'cow'], slope: 0, wet: false, night: 0.1 },
  { look: 'basement', ground: '#6b7280', sky: '#1f2937', kinds: ['bay', 'nose', 'angled'], extras: ['pillar', 'scooter'], slope: 0, wet: false, night: 1 },
  { look: 'hill', ground: '#a8a29e', sky: '#c7d2fe', kinds: ['parallel', 'bay'], extras: ['scooter', 'plant', 'cow'], slope: 0.9, wet: false, night: 0 },
  { look: 'lawn', ground: '#4d7c0f', sky: '#fde68a', kinds: ['angled', 'bay', 'nose'], extras: ['plant', 'person', 'scooter'], slope: 0, wet: false, night: 0.4 },
  { look: 'station', ground: '#9ca3af', sky: '#bfdbfe', kinds: ['parallel', 'angled'], extras: ['person', 'cart', 'scooter'], slope: 0, wet: false, night: 0.2 },
  { look: 'mall', ground: '#71717a', sky: '#27272a', kinds: ['bay', 'nose', 'angled'], extras: ['pillar', 'plant'], slope: 0, wet: false, night: 1 },
  { look: 'gali', ground: '#a8a29e', sky: '#fde68a', kinds: ['parallel', 'bay'], extras: ['scooter', 'cow', 'cart', 'person'], slope: 0, wet: false, night: 0.2 },
  { look: 'monsoon', ground: '#78716c', sky: '#94a3b8', kinds: ['parallel', 'bay', 'nose'], extras: ['puddle', 'scooter', 'plant'], slope: 0, wet: true, night: 0.2 },
  { look: 'metro', ground: '#6b7280', sky: '#c4b5fd', kinds: ['parallel', 'bay', 'nose', 'angled'], extras: ['pillar', 'scooter', 'person', 'cart'], slope: 0.5, wet: false, night: 0.3 },
];
export const placeOf = (n: number) => PLACES[Math.max(1, Math.min(10, n)) - 1];
export const PLACE_COLOR = ['#60a5fa', '#f97316', '#6b7280', '#a78bfa', '#65a30d', '#0ea5e9', '#a1a1aa', '#eab308', '#64748b', '#c084fc'];
