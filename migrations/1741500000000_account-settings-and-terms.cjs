/*
 * Account settings and terms (Medium round 11).
 *  - TRM-B07: who accepted which version of the Terms, and when, kept on the
 *    server per account (a consent record), not per browser.
 *  - SET-B06 / SET-B13 / SET-B20: typing indicators and read receipts are
 *    account settings the server can enforce; other app preferences (data
 *    saver, regional boost, screen-time timer, accessibility, chat themes,
 *    the retention setup flag) follow the account in one small JSON object.
 *  - SET-B13: the two online-status switches are folded into one value:
 *    if either was off, both become off (the more private choice).
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS terms_acceptances (
      user_id text NOT NULL,
      terms_version text NOT NULL,
      accepted_at timestamptz NOT NULL DEFAULT now(),
      user_agent text,
      PRIMARY KEY (user_id, terms_version)
    )
  `);
  pgm.sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS show_typing boolean NOT NULL DEFAULT true`);
  pgm.sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS send_read_receipts boolean NOT NULL DEFAULT true`);
  pgm.sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS app_settings jsonb NOT NULL DEFAULT '{}'::jsonb`);
  pgm.sql(`
    UPDATE users
       SET show_online_status = (show_online_status AND show_activity_status),
           show_activity_status = (show_online_status AND show_activity_status)
     WHERE show_online_status IS DISTINCT FROM show_activity_status
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS terms_acceptances`);
  pgm.sql(`ALTER TABLE users DROP COLUMN IF EXISTS show_typing`);
  pgm.sql(`ALTER TABLE users DROP COLUMN IF EXISTS send_read_receipts`);
  pgm.sql(`ALTER TABLE users DROP COLUMN IF EXISTS app_settings`);
};
