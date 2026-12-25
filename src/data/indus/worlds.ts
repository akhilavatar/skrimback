// Copy of skrimfront src/lib/indus (Indus Seal Decoder's rules), kept the same so the server can replay the daily puzzle. Re-copy when the app rules change.
/**
 * Indus Seal Decoder — the 10 worlds, each a made-up city inspired by a real
 * Indus site, with its colours and the seal pictures it uses. The cities in
 * the game are made up; the real sites' history notes wait for an expert's
 * check before they show (round 4).
 */
export interface WorldRule { look: string; sky: string; ground: string; seals: number[]; sizes: [number, number]; gt: number; routes: number }
export const WORLDS: WorldRule[] = [
  { look: 'market', sky: '#fde68a', ground: '#d6a06a', seals: [0, 1, 2, 3, 4, 5], sizes: [4, 5], gt: 0.4, routes: 0.2 },
  { look: 'granary', sky: '#fed7aa', ground: '#c08a52', seals: [2, 6, 0, 7, 9, 5], sizes: [4, 5], gt: 0.5, routes: 0.3 },
  { look: 'dock', sky: '#bae6fd', ground: '#b98a5a', seals: [8, 1, 3, 2, 10, 0], sizes: [4, 6], gt: 0.6, routes: 0.4 },
  { look: 'tanks', sky: '#cffafe', ground: '#c9a27a', seals: [3, 11, 2, 4, 9, 1], sizes: [5, 6], gt: 0.5, routes: 0.6 },
  { look: 'fields', sky: '#fef9c3', ground: '#a3a35a', seals: [7, 4, 0, 5, 6, 3], sizes: [5, 6], gt: 0.7, routes: 0.4 },
  { look: 'homes', sky: '#ffedd5', ground: '#d6a06a', seals: [11, 2, 9, 6, 0, 10], sizes: [5, 6], gt: 0.6, routes: 0.6 },
  { look: 'beads', sky: '#fce7f3', ground: '#c08a52', seals: [9, 10, 5, 1, 4, 2], sizes: [5, 6], gt: 0.8, routes: 0.5 },
  { look: 'streets', sky: '#e7e5e4', ground: '#b98a5a', seals: [6, 11, 7, 8, 3, 0], sizes: [6, 6], gt: 0.7, routes: 0.7 },
  { look: 'fort', sky: '#e0e7ff', ground: '#a8835a', seals: [10, 0, 8, 11, 7, 9], sizes: [6, 6], gt: 0.8, routes: 0.8 },
  { look: 'festival', sky: '#fef3c7', ground: '#d6a06a', seals: [5, 1, 0, 4, 9, 10], sizes: [6, 6], gt: 0.9, routes: 0.9 },
];
export const worldOf = (part: number) => WORLDS[(part - 1) % WORLDS.length];
export const WORLD_COLOR = ['#b45309', '#c2410c', '#0e7490', '#0891b2', '#65a30d', '#ea580c', '#db2777', '#57534e', '#4f46e5', '#ca8a04'];
