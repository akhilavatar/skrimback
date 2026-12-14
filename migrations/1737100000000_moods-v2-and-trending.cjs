/* eslint-disable camelcase */

/**
 * One mood set for the whole app: funny, chill, inspire, deep, hype, wild.
 *  - "trending" stops being a mood (it is now a real feed sort) → no mood
 *  - "unhinged" → "wild"
 *  - Sparks used to save an emoji (😊 🔥 💀 …) → mapped to the new moods
 * Plus an index that keeps the Trending sort and Mood Weather fast.
 */
const MAP_SQL = (table) => `
  UPDATE ${table} SET mood = CASE
    WHEN lower(btrim(mood)) IN ('funny','chill','inspire','deep','hype','wild') THEN lower(btrim(mood))
    WHEN lower(btrim(mood)) = 'unhinged' OR mood LIKE '🌀%' THEN 'wild'
    WHEN mood LIKE '😂%' OR mood LIKE '💀%' OR lower(mood) ~ '(^| )(lol|dead)$' THEN 'funny'
    WHEN mood LIKE '😊%' OR mood LIKE '🌊%' OR mood LIKE '✨%' OR mood LIKE '🥺%' OR mood LIKE '💫%' OR mood LIKE '💜%' OR mood LIKE '😌%'
      OR lower(mood) ~ '(^| )(happy|vibes|aesthetic|soft)$' THEN 'chill'
    WHEN mood LIKE '😤%' OR mood LIKE '💪%' OR mood LIKE '🚀%' OR lower(mood) ~ '(^| )(motivated|grind)$' THEN 'inspire'
    WHEN mood LIKE '🔥%' AND lower(mood) NOT LIKE '%trending%' THEN 'hype'
    WHEN mood LIKE '🤩%' OR mood LIKE '😍%' OR lower(mood) ~ '(^| )(fire|hyped|obsessed)$' THEN 'hype'
    WHEN mood LIKE '💭%' THEN 'deep'
    ELSE NULL
  END
  WHERE mood IS NOT NULL`;

exports.up = (pgm) => {
  pgm.sql(MAP_SQL("pulse_posts"));
  pgm.sql(MAP_SQL("sparks"));
  pgm.sql(MAP_SQL("vibes"));
  pgm.sql(`CREATE INDEX IF NOT EXISTS pulse_posts_created_at_idx ON pulse_posts (created_at DESC)`);
};

exports.down = (pgm) => {
  // Mood translation is one-way (old values had no 1:1 meaning); only the index is removed.
  pgm.sql(`DROP INDEX IF EXISTS pulse_posts_created_at_idx`);
};
