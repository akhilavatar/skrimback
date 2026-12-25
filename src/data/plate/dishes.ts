// Copy of skrimfront src/lib/plate (Shaadi Plate Stack rules), kept the same so the server can replay the daily plate. Re-copy when the app rules change.
/**
 * Shaadi Plate Stack — the dishes. Sizes are in centimetres. How each dish
 * behaves on the plate (grip, bounce, roll, spread, slide) is used by the
 * rules in sim.ts; round 2 gives every dish its own feel.
 */
export type DishKind =
  | 'rice' | 'dal' | 'roti' | 'papad' | 'paneer' | 'gulab' | 'jalebi' | 'samosa'
  | 'laddoo' | 'puri' | 'salad' | 'raita' | 'idli' | 'dosa' | 'naan' | 'biryani'
  | 'kebab' | 'momo' | 'dhokla' | 'rasgulla' | 'payasam' | 'fish' | 'chaat' | 'barfi'
  // veg twins for the "veg only" switch: the same size and feel as the dish they replace
  | 'kathal' | 'harakebab'
  // weddings 6 to 10
  | 'sambar' | 'avial' | 'thukpa' | 'bebinca';

export interface Dish {
  kind: DishKind;
  name: string;
  /** vegetarian (the green mark); fish and kebab are not */
  veg: boolean;
  /** width and height when it sits on the plate (cm) */
  w: number;
  h: number;
  /** heavier dishes push the tower more when they land off centre */
  mass: number;
  /** 0 slippery … 1 sticky: sticky food holds what lands on it */
  grip: number;
  /** jumps a little when it lands (idli) */
  bounce: number;
  /** rolls towards the low side (gulab jamun, laddoo) */
  roll: number;
  /** spreads wider when it lands (rice, biryani) */
  spread: number;
  /** makes the dish on top slide (raita, syrup) */
  slide: number;
  /** a sweet, for "one of every sweet" goals */
  sweet: boolean;
  /** colours for the pictures: main and a second */
  c: [string, string];
  /** the shape the pictures draw */
  shape: 'mound' | 'bowl' | 'disc' | 'ball' | 'triangle' | 'long' | 'cube' | 'coil';
}

const d = (kind: DishKind, name: string, w: number, h: number, mass: number, o: Partial<Dish> & Pick<Dish, 'c' | 'shape'>): Dish => ({
  kind, name, veg: true, w, h, mass, grip: 0.4, bounce: 0, roll: 0, spread: 0, slide: 0, sweet: false, ...o,
});

export const DISHES: Record<DishKind, Dish> = {
  rice: d('rice', 'Jeera rice', 13, 4, 1.2, { spread: 0.35, grip: 0.5, c: ['#fefce8', '#a16207'], shape: 'mound' }),
  dal: d('dal', 'Dal makhani', 9, 4.5, 1.1, { slide: 0.15, c: ['#78350f', '#e2e8f0'], shape: 'bowl' }),
  roti: d('roti', 'Roti', 16, 1, 0.4, { grip: 0.55, c: ['#d6a35c', '#7c4a1e'], shape: 'disc' }),
  papad: d('papad', 'Papad', 17, 0.6, 0.15, { grip: 0.25, c: ['#fde68a', '#b45309'], shape: 'disc' }),
  paneer: d('paneer', 'Paneer tikka', 9, 3.5, 0.8, { c: ['#f97316', '#fef3c7'], shape: 'cube' }),
  gulab: d('gulab', 'Gulab jamun', 6, 5, 0.6, { roll: 0.5, slide: 0.3, sweet: true, c: ['#7c2d12', '#f59e0b'], shape: 'ball' }),
  jalebi: d('jalebi', 'Jalebi', 10, 2, 0.4, { grip: 0.95, sweet: true, c: ['#f59e0b', '#ea580c'], shape: 'coil' }),
  samosa: d('samosa', 'Samosa', 10, 6, 0.7, { grip: 0.35, c: ['#ca8a04', '#854d0e'], shape: 'triangle' }),
  laddoo: d('laddoo', 'Motichoor laddoo', 6.5, 6, 0.6, { roll: 0.4, sweet: true, c: ['#f59e0b', '#fbbf24'], shape: 'ball' }),
  puri: d('puri', 'Puri', 12, 2.5, 0.3, { bounce: 0.15, c: ['#eab308', '#a16207'], shape: 'disc' }),
  salad: d('salad', 'Salad', 11, 3, 0.4, { grip: 0.3, c: ['#22c55e', '#ef4444'], shape: 'mound' }),
  raita: d('raita', 'Boondi raita', 8, 4, 0.9, { slide: 0.4, c: ['#f8fafc', '#fbbf24'], shape: 'bowl' }),
  idli: d('idli', 'Idli', 7, 3, 0.4, { bounce: 0.35, c: ['#f8fafc', '#e2e8f0'], shape: 'disc' }),
  dosa: d('dosa', 'Masala dosa', 26, 2.5, 0.5, { grip: 0.45, c: ['#d97706', '#fef3c7'], shape: 'long' }),
  naan: d('naan', 'Butter naan', 18, 1.5, 0.45, { grip: 0.5, c: ['#e7c27d', '#92400e'], shape: 'disc' }),
  biryani: d('biryani', 'Veg biryani', 14, 5, 1.3, { spread: 0.4, grip: 0.5, c: ['#f59e0b', '#fefce8'], shape: 'mound' }),
  kebab: d('kebab', 'Seekh kebab', 12, 2.5, 0.6, { veg: false, roll: 0.45, c: ['#7c2d12', '#b45309'], shape: 'long' }),
  momo: d('momo', 'Veg momo', 5.5, 3.5, 0.3, { grip: 0.4, c: ['#f8fafc', '#cbd5e1'], shape: 'ball' }),
  dhokla: d('dhokla', 'Dhokla', 7, 4, 0.4, { bounce: 0.2, c: ['#fde047', '#16a34a'], shape: 'cube' }),
  rasgulla: d('rasgulla', 'Rasgulla', 6, 5, 0.6, { roll: 0.45, slide: 0.35, sweet: true, c: ['#fffbeb', '#fef3c7'], shape: 'ball' }),
  payasam: d('payasam', 'Payasam', 8, 4, 1, { slide: 0.3, sweet: true, c: ['#fef3c7', '#a16207'], shape: 'bowl' }),
  fish: d('fish', 'Fish fry', 14, 2.5, 0.7, { veg: false, grip: 0.3, c: ['#c2410c', '#fde68a'], shape: 'long' }),
  chaat: d('chaat', 'Aloo tikki chaat', 10, 3.5, 0.7, { slide: 0.2, c: ['#a16207', '#16a34a'], shape: 'mound' }),
  barfi: d('barfi', 'Kaju barfi', 6, 1.5, 0.3, { grip: 0.6, sweet: true, c: ['#f1f5f9', '#cbd5e1'], shape: 'cube' }),
  kathal: d('kathal', 'Kathal fry', 14, 2.5, 0.7, { grip: 0.3, c: ['#ca8a04', '#fde68a'], shape: 'long' }),
  sambar: d('sambar', 'Sambar', 9, 4.5, 1.1, { slide: 0.25, c: ['#c2410c', '#e2e8f0'], shape: 'bowl' }),
  avial: d('avial', 'Avial', 11, 3.5, 0.8, { grip: 0.45, c: ['#fef9c3', '#16a34a'], shape: 'mound' }),
  thukpa: d('thukpa', 'Thukpa', 10, 5, 1.2, { slide: 0.35, c: ['#f59e0b', '#e2e8f0'], shape: 'bowl' }),
  bebinca: d('bebinca', 'Bebinca', 7, 3, 0.5, { grip: 0.5, sweet: true, c: ['#92400e', '#fde68a'], shape: 'cube' }),
  harakebab: d('harakebab', 'Hara bhara kebab', 12, 2.5, 0.6, { roll: 0.45, c: ['#15803d', '#84cc16'], shape: 'long' }),
};

/** "Veg only": each non-veg dish becomes a veg dish of the same size and feel, so every plate plays the same. */
export const VEG_TWIN: Partial<Record<DishKind, DishKind>> = { fish: 'kathal', kebab: 'harakebab' };
export const vegOf = (k: DishKind): DishKind => VEG_TWIN[k] ?? k;
/** The dish the rules count (a veg twin counts as the dish it stands in for, so goals and replays don't change). */
export const ruleKind = (k: DishKind): DishKind => (k === 'kathal' ? 'fish' : k === 'harakebab' ? 'kebab' : k);

export const dishOf = (k: DishKind): Dish => DISHES[k];

export type PlateKind = 'steel' | 'paper' | 'leaf' | 'thali' | 'dessert';
export interface PlateLook {
  kind: PlateKind; name: string; w: number; rim: number; c: string; grip: number;
  /** a paper plate bends: the tower tips sooner */
  flex: number;
  /** a thali's bowls hold runny food: raita, dal and syrup slide half as much */
  bowls: boolean;
  /** extra score for each sweet on it (the dessert plate) */
  sweetBonus: number;
  /** opens after this many plates finished in all */
  opensAt: number;
  /** what it's good and bad at, for the picker */
  note: string;
}
export const PLATES: Record<PlateKind, PlateLook> = {
  steel: { kind: 'steel', name: 'Steel plate', w: 28, rim: 1.2, c: '#cbd5e1', grip: 0.4, flex: 0, bowls: false, sweetBonus: 0, opensAt: 0, note: 'Steady. Every plate can be won with it.' },
  paper: { kind: 'paper', name: 'Paper plate', w: 24, rim: 0.8, c: '#fafaf9', grip: 0.35, flex: 0.9, bowls: false, sweetBonus: 0, opensAt: 40, note: 'Bends under a tall tower. +100 points for a win with it.' },
  leaf: { kind: 'leaf', name: 'Banana leaf', w: 34, rim: 0, c: '#16a34a', grip: 0.3, flex: 0, bowls: false, sweetBonus: 0, opensAt: 120, note: 'Wide, but a little slippery.' },
  thali: { kind: 'thali', name: 'Thali', w: 32, rim: 1.6, c: '#d4d4d8', grip: 0.45, flex: 0, bowls: true, sweetBonus: 0, opensAt: 250, note: 'Little bowls hold dal, raita and syrup.' },
  dessert: { kind: 'dessert', name: 'Dessert plate', w: 18, rim: 0.8, c: '#fde68a', grip: 0.4, flex: 0, bowls: false, sweetBonus: 40, opensAt: 500, note: 'Tiny, but +40 points for every sweet on it.' },
};
