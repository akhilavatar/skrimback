// Copy of skrimfront src/lib/ghat (Ghat Road Rider's rules), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider — the 10 routes (1,000 rides each), all made-up roads
 * inspired by Indian hill and mountain roads, not copies of real ones: their
 * colours, weather and what you meet on them.
 */
export interface RouteRule {
  sky: string; ground: string; hill: string; tree: string;
  /** km/h */
  top: number;
  grip: number;
  /** tightest bend radius in metres, and the chance of a hairpin (where allowed) */
  rMin: number; hair: number;
  /** chance a tight bend is blind */
  blind: number;
  wet: boolean; mist: boolean; night: number; snow: boolean;
  climb: number;
  standing: ('cow' | 'buffalo' | 'yak')[];
  crossing: ('goats' | 'monkeys' | 'sheep' | 'elephant')[];
  bump: 'pothole' | 'puddle' | 'ice';
  ahead: ('tractor' | 'truck' | 'cart')[];
  oncoming: ('bus' | 'truck' | 'car' | 'jeep')[];
  scenery: 'hills' | 'tea' | 'ghat' | 'forest' | 'river' | 'monsoon' | 'desert' | 'ford' | 'snow' | 'pass';
}

export const ROUTES: RouteRule[] = [
  { sky: '#bae6fd', ground: '#65a30d', hill: '#4d7c0f', tree: '#166534', top: 65, grip: 6, rMin: 35, hair: 0, blind: 0.3, wet: false, mist: false, night: 0, snow: false, climb: 0.35, standing: ['cow'], crossing: ['goats'], bump: 'pothole', ahead: ['tractor'], oncoming: ['bus', 'car'], scenery: 'hills' },
  { sky: '#c7f9cc', ground: '#4ade80', hill: '#15803d', tree: '#14532d', top: 60, grip: 6, rMin: 28, hair: 0.05, blind: 0.4, wet: false, mist: false, night: 0, snow: false, climb: 0.5, standing: ['cow'], crossing: ['goats', 'sheep'], bump: 'pothole', ahead: ['tractor', 'cart'], oncoming: ['bus', 'jeep'], scenery: 'tea' },
  { sky: '#a5f3fc', ground: '#84cc16', hill: '#57534e', tree: '#166534', top: 60, grip: 6, rMin: 15, hair: 0.25, blind: 0.6, wet: false, mist: false, night: 0, snow: false, climb: 0.6, standing: ['cow'], crossing: ['monkeys', 'goats'], bump: 'pothole', ahead: ['truck'], oncoming: ['bus', 'truck'], scenery: 'ghat' },
  { sky: '#bbf7d0', ground: '#166534', hill: '#14532d', tree: '#052e16', top: 55, grip: 5.6, rMin: 25, hair: 0.05, blind: 0.6, wet: false, mist: false, night: 0.3, snow: false, climb: 0.3, standing: ['buffalo'], crossing: ['monkeys', 'elephant'], bump: 'pothole', ahead: ['cart'], oncoming: ['jeep', 'bus'], scenery: 'forest' },
  { sky: '#bfdbfe', ground: '#a3e635', hill: '#65a30d', tree: '#15803d', top: 70, grip: 6, rMin: 30, hair: 0, blind: 0.35, wet: false, mist: false, night: 0.1, snow: false, climb: 0.2, standing: ['buffalo', 'cow'], crossing: ['goats'], bump: 'puddle', ahead: ['cart', 'tractor'], oncoming: ['bus', 'car'], scenery: 'river' },
  { sky: '#94a3b8', ground: '#22c55e', hill: '#166534', tree: '#14532d', top: 55, grip: 4.2, rMin: 22, hair: 0.15, blind: 0.6, wet: true, mist: true, night: 0.1, snow: false, climb: 0.5, standing: ['cow', 'buffalo'], crossing: ['monkeys', 'goats'], bump: 'puddle', ahead: ['truck', 'tractor'], oncoming: ['bus', 'jeep'], scenery: 'monsoon' },
  { sky: '#fde68a', ground: '#d6a65c', hill: '#a16207', tree: '#65a30d', top: 75, grip: 5.2, rMin: 30, hair: 0.1, blind: 0.4, wet: false, mist: false, night: 0.2, snow: false, climb: 0.4, standing: ['cow'], crossing: ['sheep', 'goats'], bump: 'pothole', ahead: ['truck', 'cart'], oncoming: ['truck', 'jeep'], scenery: 'desert' },
  { sky: '#bae6fd', ground: '#4d7c0f', hill: '#44403c', tree: '#166534', top: 60, grip: 4.8, rMin: 25, hair: 0.1, blind: 0.5, wet: true, mist: false, night: 0.15, snow: false, climb: 0.45, standing: ['buffalo'], crossing: ['goats', 'sheep'], bump: 'puddle', ahead: ['tractor', 'truck'], oncoming: ['jeep', 'truck'], scenery: 'ford' },
  { sky: '#e0f2fe', ground: '#f1f5f9', hill: '#cbd5e1', tree: '#1e3a2f', top: 50, grip: 3.2, rMin: 20, hair: 0.2, blind: 0.6, wet: false, mist: true, night: 0.1, snow: true, climb: 0.6, standing: ['yak'], crossing: ['sheep'], bump: 'ice', ahead: ['truck'], oncoming: ['truck', 'jeep'], scenery: 'snow' },
  { sky: '#c7d2fe', ground: '#e2e8f0', hill: '#78716c', tree: '#1e3a2f', top: 55, grip: 3.6, rMin: 15, hair: 0.3, blind: 0.7, wet: false, mist: true, night: 0.2, snow: true, climb: 0.7, standing: ['yak', 'cow'], crossing: ['sheep', 'goats'], bump: 'ice', ahead: ['truck'], oncoming: ['truck', 'bus', 'jeep'], scenery: 'pass' },
];
export const routeOf = (n: number): RouteRule => ROUTES[Math.max(1, Math.min(10, n)) - 1];
export const ROUTE_COLOR = ['#65a30d', '#16a34a', '#84cc16', '#15803d', '#0ea5e9', '#64748b', '#d97706', '#0891b2', '#e2e8f0', '#a78bfa'];
