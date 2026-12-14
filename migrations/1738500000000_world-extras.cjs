/* Worlds fixes: real post comments + likes ("sparks"), World reports, and
 * per-member World notification settings. */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS world_post_comments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      world_id text NOT NULL REFERENCES worlds(world_id) ON DELETE CASCADE,
      post_id text NOT NULL REFERENCES world_posts(id) ON DELETE CASCADE,
      author_user_id text NOT NULL,
      text text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS world_post_comments_post_idx ON world_post_comments (post_id, created_at);

    CREATE TABLE IF NOT EXISTS world_post_sparks (
      post_id text NOT NULL REFERENCES world_posts(id) ON DELETE CASCADE,
      user_id text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (post_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS world_reports (
      world_id text NOT NULL REFERENCES worlds(world_id) ON DELETE CASCADE,
      reporter_user_id text NOT NULL,
      reason text NOT NULL,
      details text,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (world_id, reporter_user_id)
    );

    CREATE TABLE IF NOT EXISTS world_notification_settings (
      world_id text NOT NULL REFERENCES worlds(world_id) ON DELETE CASCADE,
      user_id text NOT NULL,
      settings jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (world_id, user_id)
    );

    -- An event created without a time used to show "00:00".
    ALTER TABLE world_events ADD COLUMN IF NOT EXISTS has_time boolean NOT NULL DEFAULT true;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`ALTER TABLE world_events DROP COLUMN IF EXISTS has_time; DROP TABLE IF EXISTS world_notification_settings, world_reports, world_post_sparks, world_post_comments;`);
};
