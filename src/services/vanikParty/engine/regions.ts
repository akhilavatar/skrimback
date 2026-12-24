// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the regions. Each region has its own goods, its own pool of
 * fictional town names and its own look. Round 6 has region 1, the Deccan
 * plateau; rounds 11 to 19 add the other nine.
 */
import type { GoodId } from './goods.js';

export interface MapTheme { key: string; emoji: string }

export interface RegionDef {
  id: number;
  /** i18n key of its name */
  name: string;
  emoji: string;
  /** goods its workshops can make (some need a later age) */
  goods: GoodId[];
  /** i18n keys of fictional town names */
  towns: string[];
  /** the 10 maps' themes, in order */
  maps: MapTheme[];
  /** the look of its ground and sky */
  ground: string;
  rim: string;
  sky: string;
  /** about how many river towns a map has */
  rivers: number;
}

export const REGIONS: RegionDef[] = [
  {
    id: 1, name: 'region1', emoji: '🐂', goods: ['kapas', 'jowar', 'handloom', 'oil'],
    towns: ['tKapaspur', 'tJowarwadi', 'tNeelgaon', 'tGhatpalli', 'tPattupeta', 'tBhimnagar', 'tSonapet', 'tKalyaniHaat',
      'tTilwadi', 'tHaldipur', 'tAmbapeta', 'tChandagiri', 'tMallapur', 'tDevgaon', 'tKesarwadi', 'tRajampalli',
      'tGundlapet', 'tNimbgaon', 'tSuryapeta', 'tKodangal', 'tBelwadi', 'tTarapur', 'tHiranagar', 'tMotiHaat'],
    maps: [
      { key: 'map_d1', emoji: '🌾' }, { key: 'map_d2', emoji: '⛵' }, { key: 'map_d3', emoji: '⛰️' }, { key: 'map_d4', emoji: '🛤️' },
      { key: 'map_d5', emoji: '🏭' }, { key: 'map_d6', emoji: '🚂' }, { key: 'map_d7', emoji: '🫙' },
      { key: 'map_d8', emoji: '📦' }, { key: 'map_d9', emoji: '☀️' }, { key: 'map_d10', emoji: '🎪' },
    ],
    ground: '#5b4636', rim: '#a16207', sky: '#fde68a', rivers: 3,
  },
];

export const regionOf = (id: number) => REGIONS.find((r) => r.id === id) ?? REGIONS[0];
/** Regions with scenarios so far. */
export const regionsBuilt = () => REGIONS.length;
