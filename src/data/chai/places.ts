// Copy of skrimfront src/lib/chai (Chai Tapri Tycoon's rules), kept the same so the server can replay the daily rush. Re-copy when the app rules change.
/**
 * Chai Tapri Tycoon — the 10 places your stalls grow into, each with its
 * own street, sky, menu and crowd. The places are made up.
 */
export interface PlaceRule { look: string; sky: string; ground: string; wall: string; menu: number[]; snacks: number[]; stoves: number; rain: number; night: number; bunch: number }
export const PLACES: PlaceRule[] = [
  { look: 'corner', sky: '#bae6fd', ground: '#a8a29e', wall: '#fde68a', menu: [0, 1, 2, 3], snacks: [1, 2, 4], stoves: 2, rain: 0, night: 0, bunch: 0.15 },
  { look: 'college', sky: '#c7d2fe', ground: '#9ca3af', wall: '#fecaca', menu: [0, 1, 2, 5], snacks: [1, 3, 4], stoves: 2, rain: 0, night: 0.1, bunch: 0.35 },
  { look: 'busstand', sky: '#fed7aa', ground: '#a8a29e', wall: '#bbf7d0', menu: [0, 1, 2, 3], snacks: [2, 3, 5], stoves: 2, rain: 0.1, night: 0.2, bunch: 0.5 },
  { look: 'station', sky: '#bfdbfe', ground: '#9ca3af', wall: '#fca5a5', menu: [0, 1, 2, 3, 4], snacks: [1, 2, 3, 4], stoves: 3, rain: 0.1, night: 0.3, bunch: 0.55 },
  { look: 'office', sky: '#e0f2fe', ground: '#d4d4d8', wall: '#e5e7eb', menu: [0, 1, 4, 5, 6], snacks: [1, 4, 6], stoves: 3, rain: 0, night: 0.1, bunch: 0.3 },
  { look: 'hill', sky: '#a5b4fc', ground: '#86efac', wall: '#fbcfe8', menu: [0, 1, 2, 7], snacks: [2, 5], stoves: 2, rain: 0.25, night: 0.2, bunch: 0.2 },
  { look: 'dhaba', sky: '#fde68a', ground: '#d6d3d1', wall: '#fdba74', menu: [0, 1, 2, 3, 6], snacks: [2, 3, 5], stoves: 3, rain: 0, night: 0.4, bunch: 0.4 },
  { look: 'beach', sky: '#7dd3fc', ground: '#fde68a', wall: '#99f6e4', menu: [0, 2, 5, 6], snacks: [2, 5, 3], stoves: 3, rain: 0.1, night: 0.3, bunch: 0.3 },
  { look: 'nightmarket', sky: '#1e1b4b', ground: '#57534e', wall: '#f0abfc', menu: [0, 1, 2, 3, 4, 7], snacks: [1, 2, 3, 5], stoves: 3, rain: 0, night: 1, bunch: 0.45 },
  { look: 'mall', sky: '#e7e5e4', ground: '#f5f5f4', wall: '#c4b5fd', menu: [0, 1, 2, 3, 4, 5, 6, 7], snacks: [1, 2, 3, 4, 5, 6], stoves: 3, rain: 0, night: 0, bunch: 0.5 },
];
export const placeOf = (part: number) => PLACES[(part - 1) % PLACES.length];
export const PLACE_COLOR = ['#f59e0b', '#6366f1', '#ea580c', '#dc2626', '#0ea5e9', '#16a34a', '#b45309', '#06b6d4', '#a21caf', '#7c3aed'];
