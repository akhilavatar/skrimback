// Copy of skrimfront src/lib/city (Bharat 2047 City Builder's rules), kept the same so the server can replay the daily city. Re-copy when the app rules change.
/**
 * Bharat 2047 City Builder — the 10 regions' looks. Every city is made up;
 * none is a real place, and nothing here names a party, a leader or a real
 * government scheme.
 */
export interface RegionRule { look: string; ground: string; water: string; sky: string }
export const REGIONS: RegionRule[] = [
  { look: 'town', ground: '#a3c77a', water: '#38bdf8', sky: '#bae6fd' },
  { look: 'river', ground: '#9cc97a', water: '#0ea5e9', sky: '#bae6fd' },
  { look: 'coast', ground: '#d6c79a', water: '#0284c7', sky: '#a5f3fc' },
  { look: 'desert', ground: '#e7c98f', water: '#38bdf8', sky: '#fde68a' },
  { look: 'hills', ground: '#86b86a', water: '#38bdf8', sky: '#c7d2fe' },
  { look: 'old', ground: '#c8b48a', water: '#38bdf8', sky: '#fed7aa' },
  { look: 'industry', ground: '#9aa58a', water: '#64748b', sky: '#cbd5e1' },
  { look: 'island', ground: '#c9d98f', water: '#06b6d4', sky: '#a5f3fc' },
  { look: 'metro', ground: '#a8b5a0', water: '#38bdf8', sky: '#bfdbfe' },
  { look: 'capital', ground: '#b5d49a', water: '#0ea5e9', sky: '#bae6fd' },
];
export const regionOf = (part: number) => REGIONS[(part - 1) % REGIONS.length];
export const REGION_COLOR = ['#16a34a', '#0284c7', '#0891b2', '#d97706', '#65a30d', '#c2410c', '#475569', '#06b6d4', '#4f46e5', '#f97316'];
