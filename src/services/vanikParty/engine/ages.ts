// Copied from the app (skrimfront src/lib/vanik). Keep the two in step:
// the server runs these same rules for games with friends.
/**
 * Vanik — the three ages. A scenario is set in one age, and each age adds
 * new things to build. Ages are about technology, not about who ruled.
 *
 * Age 1, Haat to Bandar: workshops, bullock-cart roads and river boats.
 * Age 2, Rail and Mill: turn a workshop into a mill (twice the goods, but a
 *   mill in a river town dirties the water), and turn a cart road into a
 *   railway (a train carries twice a cart's load). Groundnut oil appears.
 * Age 3, Digital Bharat: warehouses (hold twice the goods), solar parks
 *   (clean power that makes a town happier) and digital orders (sell a
 *   little to any town that wants it, without a road).
 */
export type Age = 1 | 2 | 3;

export const MILL_COST_TIMES = 1.5;
export const MILL_RATE_TIMES = 2;
export const RAIL_COST_TIMES = 1.5;
/** A train carries this many units in one sale (a cart carries 3). */
export const TRAIN_LOAD = 6;
export const WAREHOUSE_COST = 50;
/** With a warehouse, your workshops in that town hold this many units. */
export const WAREHOUSE_CAP = 12;
export const SOLAR_COST = 70;
export const SOLAR_POINTS = 6;
/** A digital order sells at most this many units, at the base price plus this. */
export const ONLINE_LOAD = 2;
export const ONLINE_BONUS = 2;

export const AGE_EMOJI: Record<Age, string> = { 1: '🐂', 2: '🚂', 3: '📱' };
