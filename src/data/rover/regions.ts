// Copy of skrimfront src/lib/rover (Chandrayaan Rover Run's rules), kept the same so the server can replay the daily drive. Re-copy when the app rules change.
/**
 * Chandrayaan Rover Run — the 10 regions' looks. Every crater, ridge and
 * place name here is made up for the game; none is a real named place on
 * the Moon.
 */
export interface RegionRule { look: string; ground: string; sky: string; sun: number }
export const REGIONS: RegionRule[] = [
  { look: 'plain', ground: '#9ca3af', sky: '#000000', sun: 1 },
  { look: 'craters', ground: '#a1a1aa', sky: '#000000', sun: 1 },
  { look: 'boulders', ground: '#8b8b92', sky: '#000000', sun: 0.95 },
  { look: 'slopes', ground: '#a3a3a3', sky: '#000000', sun: 0.9 },
  { look: 'shadow', ground: '#71717a', sky: '#000000', sun: 0.7 },
  { look: 'ice', ground: '#7c8a99', sky: '#000000', sun: 0.65 },
  { look: 'dusk', ground: '#8b7f78', sky: '#05030a', sun: 0.55 },
  { look: 'dust', ground: '#b4aa9c', sky: '#000000', sun: 0.9 },
  { look: 'ridges', ground: '#94949c', sky: '#000000', sun: 0.8 },
  { look: 'pole', ground: '#5f6670', sky: '#000000', sun: 0.5 },
];
export const regionOf = (part: number) => REGIONS[(part - 1) % REGIONS.length];
export const REGION_COLOR = ['#f97316', '#64748b', '#78716c', '#0ea5e9', '#4f46e5', '#06b6d4', '#be123c', '#d97706', '#7c3aed', '#0f172a'];
