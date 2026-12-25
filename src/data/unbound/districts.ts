// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the 10 districts of Mayanagri 2.0, a made-up city inspired
 * by Mumbai. Each district has 1,000 cases and one story. The stories grow
 * heavier as you go, so the hardest themes come once players know the game.
 * Every name here is made up.
 */
export interface District {
  id: number;
  /** look of the streets (city maker) */
  look: 'market' | 'tech' | 'highway' | 'hospital' | 'mills' | 'creek' | 'film' | 'docks' | 'junction' | 'city';
  emoji: string;
  /** colours: ground, road, roofs (2), accent */
  ground: string; road: string; roofs: [string, string]; accent: string;
  /** the story's id (story.ts) */
  story: string;
}

export const DISTRICT_SIZE = 1_000;
export const DISTRICT_COUNT = 10;

export const DISTRICTS: District[] = [
  { id: 1, look: 'market', emoji: '🧺', ground: '#6b5a45', road: '#3a3a3f', roofs: ['#c2603a', '#e0a050'], accent: '#facc15', story: 'hafta' },
  { id: 2, look: 'tech', emoji: '💻', ground: '#55606b', road: '#2f3338', roofs: ['#5b8fc7', '#9fb7cf'], accent: '#38bdf8', story: 'fraud' },
  { id: 3, look: 'highway', emoji: '🛣️', ground: '#7a6b4e', road: '#34343a', roofs: ['#8a8a8a', '#c9a227'], accent: '#f97316', story: 'gaadi' },
  { id: 4, look: 'hospital', emoji: '🏥', ground: '#6a7a6a', road: '#3a3d40', roofs: ['#e8e4da', '#7fb5a8'], accent: '#34d399', story: 'dawa' },
  { id: 5, look: 'mills', emoji: '🏭', ground: '#6e5a4e', road: '#38343a', roofs: ['#9a4a3a', '#d8b48a'], accent: '#fb7185', story: 'zameen' },
  { id: 6, look: 'creek', emoji: '🛶', ground: '#6f7350', road: '#3b3b36', roofs: ['#4f7a5a', '#b8a77a'], accent: '#a3e635', story: 'ret' },
  { id: 7, look: 'film', emoji: '🎬', ground: '#6a5f70', road: '#35323a', roofs: ['#b04a7a', '#e8c070'], accent: '#e879f9', story: 'parda' },
  { id: 8, look: 'docks', emoji: '⚓', ground: '#4f5a63', road: '#2b2f34', roofs: ['#3f6f8f', '#c0663a'], accent: '#60a5fa', story: 'dhool' },
  { id: 9, look: 'junction', emoji: '🚉', ground: '#5d5a52', road: '#323236', roofs: ['#7a3a3a', '#d0b070'], accent: '#fbbf24', story: 'laapata' },
  { id: 10, look: 'city', emoji: '🌃', ground: '#3f4652', road: '#26292e', roofs: ['#4a5a7a', '#9aa7c0'], accent: '#f43f5e', story: 'teen' },
];

export const districtOf = (caseNo: number) => DISTRICTS[Math.min(DISTRICT_COUNT, Math.max(1, Math.ceil(caseNo / DISTRICT_SIZE))) - 1];
/** The case's number inside its district (1 to 1,000). */
export const localCase = (caseNo: number) => caseNo - (districtOf(caseNo).id - 1) * DISTRICT_SIZE;
