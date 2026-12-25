// Copy of skrimfront src/lib/dock (Gaganyaan Docking's rules), kept the same so the server can replay the daily docking. Re-copy when the app rules change.
/** Gaganyaan Docking — the 10 missions' looks (the stations are made up). */
export interface MissionRule { look: string; sky: string; earth: string; station: string }
export const MISSIONS: MissionRule[] = [
  { look: 'training', sky: '#020617', earth: '#1d4ed8', station: '#e5e7eb' },
  { look: 'first', sky: '#020617', earth: '#1e40af', station: '#f8fafc' },
  { look: 'drift', sky: '#030712', earth: '#1d4ed8', station: '#e5e7eb' },
  { look: 'turning', sky: '#020617', earth: '#2563eb', station: '#f1f5f9' },
  { look: 'night', sky: '#000000', earth: '#0b1020', station: '#cbd5e1' },
  { look: 'crowded', sky: '#020617', earth: '#1e3a8a', station: '#f8fafc' },
  { look: 'lowfuel', sky: '#030712', earth: '#1d4ed8', station: '#e2e8f0' },
  { look: 'broken', sky: '#020617', earth: '#1e40af', station: '#e5e7eb' },
  { look: 'big', sky: '#020617', earth: '#1d4ed8', station: '#f8fafc' },
  { look: 'deep', sky: '#000000', earth: '#7c2d12', station: '#e5e7eb' },
];
export const missionOf = (part: number) => MISSIONS[(part - 1) % MISSIONS.length];
export const MISSION_COLOR = ['#f97316', '#0ea5e9', '#6366f1', '#14b8a6', '#334155', '#eab308', '#ef4444', '#a855f7', '#22c55e', '#be123c'];
