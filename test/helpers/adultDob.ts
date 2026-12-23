// Creator round 3: money tools (paid Worlds, payout UPI id, ads) need an
// 18+ date of birth on file. Tests that use them give their accounts one.
import { pool } from "../../src/db/pool.js";

export async function giveAdultDob(...userIds: string[]): Promise<void> {
  for (const id of userIds) {
    await pool.query(
      `INSERT INTO users (user_id, date_of_birth) VALUES ($1, current_date - interval '25 years')
       ON CONFLICT (user_id) DO UPDATE SET date_of_birth = excluded.date_of_birth`,
      [id],
    );
  }
}
