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
  /** goods its workshops can make, in order: a crop, the staple food, a craft, an Age 2 good */
  goods: GoodId[];
  /** the staple food: in a dry season every haat wants more of it */
  staple: GoodId;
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
  /** hill country: landslides close the long cart roads in a heavy monsoon */
  hillRoads?: boolean;
}

export const REGIONS: RegionDef[] = [
  {
    id: 1, name: 'region1', emoji: '🐂', goods: ['kapas', 'jowar', 'handloom', 'oil'], staple: 'jowar',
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
  {
    id: 2, name: 'region2', emoji: '⛵', goods: ['cashew', 'fish', 'salt', 'kokum'], staple: 'fish',
    towns: ['tMachhiwada', 'tKajugaon', 'tKharpeth', 'tKokumwadi', 'tSagarpeth', 'tBandarwadi', 'tKhadipur', 'tLavangi', 'tNaralgaon', 'tVelaspur', 'tKinarpeth', 'tTarangaon', 'tPadavpur', 'tHirwali', 'tMoragaon', 'tShankhwadi', 'tLatagaon', 'tSurangi', 'tKalpeth', 'tAmbewadi', 'tPutalwadi', 'tNaukaHaat', 'tChandrakinara', 'tSonkhadi'],
    maps: [{ key: 'map_k1', emoji: '🥜' }, { key: 'map_k2', emoji: '⛵' }, { key: 'map_k3', emoji: '🧂' }, { key: 'map_k4', emoji: '🐟' }, { key: 'map_k5', emoji: '🏭' }, { key: 'map_k6', emoji: '🚂' }, { key: 'map_k7', emoji: '🍷' }, { key: 'map_k8', emoji: '📦' }, { key: 'map_k9', emoji: '☀️' }, { key: 'map_k10', emoji: '🎪' }],
    ground: '#6b3a2a', rim: '#0e7490', sky: '#bae6fd', rivers: 4,
  },
  {
    id: 3, name: 'region3', emoji: '🛶', goods: ['sugarcane', 'wheat', 'carpet', 'brass'], staple: 'wheat',
    towns: ['tGannapur', 'tGehunganj', 'tPitalnagar', 'tGalichapur', 'tGhatwari', 'tNaukaganj', 'tSarsonpur', 'tMelaganj', 'tKheripur', 'tDhanauli', 'tBelaghat', 'tSonkiya', 'tAmrauli', 'tRetipur', 'tKanhauli', 'tTalganj', 'tJhilmila', 'tDoabpur', 'tChandwara', 'tMahuagarh', 'tBansipur', 'tKesarganj', 'tGudHaat', 'tNeemghat'],
    maps: [{ key: 'map_g1', emoji: '🎋' }, { key: 'map_g2', emoji: '🛶' }, { key: 'map_g3', emoji: '🌾' }, { key: 'map_g4', emoji: '🧶' }, { key: 'map_g5', emoji: '🏭' }, { key: 'map_g6', emoji: '🚂' }, { key: 'map_g7', emoji: '🏺' }, { key: 'map_g8', emoji: '📦' }, { key: 'map_g9', emoji: '☀️' }, { key: 'map_g10', emoji: '🎪' }],
    ground: '#7a6a3a', rim: '#65a30d', sky: '#fef9c3', rivers: 4,
  },
  {
    id: 4, name: 'region4', emoji: '🌶️', goods: ['pepper', 'coconut', 'coir', 'cardamom'], staple: 'coconut',
    towns: ['tKurumulakkad', 'tThengapalli', 'tKayalpuram', 'tElamkunnu', 'tNaruthode', 'tVallamkadavu', 'tMalanchery', 'tPonmala', 'tAzhimukham', 'tThirakkal', 'tPayyamala', 'tChandanakkavu', 'tMeenkara', 'tNeelathode', 'tPachakunnu', 'tAmbalappadi', 'tKadalpuram', 'tMazhavoor', 'tThoniyil', 'tKuyilmala', 'tPoonkavu', 'tChanthapuram', 'tVellaram', 'tMuthukadavu'],
    maps: [{ key: 'map_m1', emoji: '🌶️' }, { key: 'map_m2', emoji: '🛶' }, { key: 'map_m3', emoji: '🥥' }, { key: 'map_m4', emoji: '⚓' }, { key: 'map_m5', emoji: '🏭' }, { key: 'map_m6', emoji: '🚂' }, { key: 'map_m7', emoji: '🫛' }, { key: 'map_m8', emoji: '📦' }, { key: 'map_m9', emoji: '☀️' }, { key: 'map_m10', emoji: '🎪' }],
    ground: '#2f4f2f', rim: '#0f766e', sky: '#ccfbf1', rivers: 5,
  },
  {
    id: 5, name: 'region5', emoji: '🐪', goods: ['wool', 'bajra', 'salt', 'blockprint'], staple: 'bajra',
    towns: ['tOonwala', 'tBajrasar', 'tLoonvas', 'tChhapawas', 'tTibbagaon', 'tKuansar', 'tUntwada', 'tDhorawas', 'tRetal', 'tKhejriya', 'tJharokhgarh', 'tSafedpar', 'tMorchang', 'tPadharpur', 'tChandrasar', 'tKesarwas', 'tBandhniya', 'tSonbhit', 'tTaraniya', 'tGerupur', 'tPhoglasar', 'tMeghwas', 'tRannHaat', 'tDhaniwas'],
    maps: [{ key: 'map_rn1', emoji: '🐑' }, { key: 'map_rn2', emoji: '🧂' }, { key: 'map_rn3', emoji: '🐪' }, { key: 'map_rn4', emoji: '🪣' }, { key: 'map_rn5', emoji: '🏭' }, { key: 'map_rn6', emoji: '🚂' }, { key: 'map_rn7', emoji: '🎨' }, { key: 'map_rn8', emoji: '📦' }, { key: 'map_rn9', emoji: '☀️' }, { key: 'map_rn10', emoji: '🎪' }],
    ground: '#a8885a', rim: '#e7d3a3', sky: '#fde4b0', rivers: 2,
  },
  {
    id: 6, name: 'region6', emoji: '🌊', goods: ['jute', 'rice', 'fish', 'terracotta'], staple: 'rice',
    towns: ['tPatkhali', 'tDhanpukur', 'tMachhghat', 'tMatirhat', 'tNodiganj', 'tCharpara', 'tShaplagram', 'tBelekhali', 'tKashban', 'tJoldanga', 'tNoukapara', 'tSonadighi', 'tIlishpur', 'tKadamghat', 'tBanshpukur', 'tMeghdanga', 'tTalpukur', 'tShitalhat', 'tDheuchar', 'tAmrabagan', 'tPadmachar', 'tKhejurhat', 'tGhatbari', 'tNodirhat'],
    maps: [{ key: 'map_b1', emoji: '🌿' }, { key: 'map_b2', emoji: '🛶' }, { key: 'map_b3', emoji: '🍚' }, { key: 'map_b4', emoji: '🐟' }, { key: 'map_b5', emoji: '🏭' }, { key: 'map_b6', emoji: '🚂' }, { key: 'map_b7', emoji: '🏺' }, { key: 'map_b8', emoji: '📦' }, { key: 'map_b9', emoji: '☀️' }, { key: 'map_b10', emoji: '🎪' }],
    ground: '#3f5f3a', rim: '#1d4ed8', sky: '#dbeafe', rivers: 6,
  },
  {
    id: 7, name: 'region7', emoji: '🍵', goods: ['tea', 'ginger', 'silk', 'bamboo'], staple: 'ginger',
    towns: ['tChaibari', 'tAdagaon', 'tMugapara', 'tBanhpur', 'tMeghpahar', 'tKuwolighat', 'tPhulpahar', 'tSonsuti', 'tNodipar', 'tJharnagaon', 'tPahartoli', 'tSobujbari', 'tKuhipur', 'tPatgaon', 'tRonghat', 'tTilapahar', 'tChandkhola', 'tBorpahar', 'tSuwagaon', 'tMoinapara', 'tKopouphul', 'tPaharHaat', 'tNirjhar', 'tSaatpahar'],
    maps: [{ key: 'map_ne1', emoji: '🍵' }, { key: 'map_ne2', emoji: '🛶' }, { key: 'map_ne3', emoji: '🫚' }, { key: 'map_ne4', emoji: '🧣' }, { key: 'map_ne5', emoji: '🏭' }, { key: 'map_ne6', emoji: '🚂' }, { key: 'map_ne7', emoji: '🎍' }, { key: 'map_ne8', emoji: '📦' }, { key: 'map_ne9', emoji: '☀️' }, { key: 'map_ne10', emoji: '🎪' }],
    ground: '#2d4a2b', rim: '#4d7c0f', sky: '#e0f2fe', rivers: 3, hillRoads: true,
  },
  {
    id: 8, name: 'region8', emoji: '🏔️', goods: ['apples', 'herbs', 'wool', 'timber'], staple: 'herbs',
    towns: ['tSebgaon', 'tBootidhar', 'tOonkot', 'tDevdarbani', 'tChirkhal', 'tBuransdhar', 'tGhatkot', 'tHimpur', 'tKafalgaon', 'tJhulapul', 'tBarfani', 'tGadarikhal', 'tBadalkot', 'tSundardhar', 'tPanchnala', 'tKasturigaon', 'tBhojbani', 'tPathardhar', 'tGhughutikhal', 'tJharnakot', 'tKholgaon', 'tPahadiHaat', 'tSitarakot', 'tNeelidhar'],
    maps: [{ key: 'map_h1', emoji: '🍎' }, { key: 'map_h2', emoji: '🌉' }, { key: 'map_h3', emoji: '🌿' }, { key: 'map_h4', emoji: '🐑' }, { key: 'map_h5', emoji: '🏭' }, { key: 'map_h6', emoji: '🚂' }, { key: 'map_h7', emoji: '🪵' }, { key: 'map_h8', emoji: '📦' }, { key: 'map_h9', emoji: '☀️' }, { key: 'map_h10', emoji: '🎪' }],
    ground: '#4b5b3f', rim: '#e2e8f0', sky: '#e0f2fe', rivers: 2, hillRoads: true,
  },
  {
    id: 9, name: 'region9', emoji: '🌴', goods: ['salt', 'rice', 'silk', 'bronze'], staple: 'rice',
    towns: ['tNelvayal', 'tUppalam', 'tPattunagar', 'tVengalapuram', 'tKalvaimedu', 'tKadalkarai', 'tThennanthoppu', 'tMeenthurai', 'tPoonthottam', 'tAalanchery', 'tKuruvipalayam', 'tSandhaipettai', 'tMarudhavanam', 'tKaraiyur', 'tNeervalai', 'tSemmanmedu', 'tVanampadi', 'tPavalakarai', 'tMuthukarai', 'tKaavalur', 'tOdaikarai', 'tPanaimedu', 'tKizhakkuthurai', 'tAruvimedu'],
    maps: [{ key: 'map_kv1', emoji: '🍚' }, { key: 'map_kv2', emoji: '🛶' }, { key: 'map_kv3', emoji: '🧂' }, { key: 'map_kv4', emoji: '🧣' }, { key: 'map_kv5', emoji: '🏭' }, { key: 'map_kv6', emoji: '🚂' }, { key: 'map_kv7', emoji: '🔔' }, { key: 'map_kv8', emoji: '📦' }, { key: 'map_kv9', emoji: '☀️' }, { key: 'map_kv10', emoji: '🎪' }],
    ground: '#4a6b35', rim: '#0369a1', sky: '#e0f2fe', rivers: 5,
  },
  {
    id: 10, name: 'region10', emoji: '⛏️', goods: ['lac', 'forest', 'iron', 'coal'], staple: 'forest',
    towns: ['tLakhabari', 'tMahuatola', 'tLohapani', 'tKoylari', 'tSaalkhand', 'tTendupani', 'tKhadanpur', 'tPalashgarh', 'tChironjiwada', 'tBhattiganj', 'tKhohghat', 'tLalmati', 'tHarratola', 'tBijasal', 'tPatharkhola', 'tKosamghat', 'tAmlidih', 'tSonpahari', 'tNirmalpur', 'tBelbari', 'tKachnartola', 'tKundpani', 'tMajhHaat', 'tKusumdih'],
    maps: [{ key: 'map_c1', emoji: '🌳' }, { key: 'map_c2', emoji: '🛶' }, { key: 'map_c3', emoji: '🟤' }, { key: 'map_c4', emoji: '⚒️' }, { key: 'map_c5', emoji: '🏭' }, { key: 'map_c6', emoji: '🚂' }, { key: 'map_c7', emoji: '⛏️' }, { key: 'map_c8', emoji: '💧' }, { key: 'map_c9', emoji: '☀️' }, { key: 'map_c10', emoji: '🎪' }],
    ground: '#5a3b2e', rim: '#334155', sky: '#fed7aa', rivers: 4,
  },
];

export const regionOf = (id: number) => REGIONS.find((r) => r.id === id) ?? REGIONS[0];
/** Regions with scenarios so far. */
export const regionsBuilt = () => REGIONS.length;
