import { pool } from "../../src/db/pool.js";
import { RAIL_DEMO_NETWORK_SOURCE } from "../../src/services/rail/demoNetwork.js";
import { clearTrainCache } from "../../src/services/rail/liveService.js";
import { clearLiveMapCache } from "../../src/services/rail/liveMapService.js";
import { clearPassingCache } from "../../src/services/rail/passingService.js";

/** Takes the demo network out again, so other tests see an empty map. */
export async function clearDemoNetwork(): Promise<void> {
  await pool.query(`DELETE FROM rail_trains WHERE source_id = $1`, [RAIL_DEMO_NETWORK_SOURCE.id]).catch(() => undefined);
  await pool.query(`DELETE FROM rail_stations WHERE source_id = $1`, [RAIL_DEMO_NETWORK_SOURCE.id]).catch(() => undefined);
  clearTrainCache();
  clearLiveMapCache();
  clearPassingCache();
}
