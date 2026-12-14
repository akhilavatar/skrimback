/* Connect fixes: real online status setting, per-person chat mute/pin/hide,
 * a short intro with message requests, group invite links, and Vibe
 * stories that other people can actually see. */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS show_online_status boolean NOT NULL DEFAULT true;

    ALTER TABLE conversation_members ADD COLUMN IF NOT EXISTS muted boolean NOT NULL DEFAULT false;
    ALTER TABLE conversation_members ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false;
    ALTER TABLE conversation_members ADD COLUMN IF NOT EXISTS hidden_at timestamptz;

    ALTER TABLE message_requests ADD COLUMN IF NOT EXISTS intro_text text;

    CREATE TABLE IF NOT EXISTS group_invite_links (
      conversation_id text PRIMARY KEY REFERENCES conversations(conversation_id) ON DELETE CASCADE,
      token text NOT NULL UNIQUE,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS vibe_stories (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id text NOT NULL,
      content jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS vibe_stories_user_idx ON vibe_stories (user_id, expires_at);

    CREATE TABLE IF NOT EXISTS call_bookmarks (
      user_id text NOT NULL,
      id text NOT NULL,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, id)
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS call_bookmarks, vibe_stories, group_invite_links;
    ALTER TABLE message_requests DROP COLUMN IF EXISTS intro_text;
    ALTER TABLE conversation_members DROP COLUMN IF EXISTS hidden_at, DROP COLUMN IF EXISTS pinned, DROP COLUMN IF EXISTS muted;
    ALTER TABLE users DROP COLUMN IF EXISTS show_online_status;
  `);
};
