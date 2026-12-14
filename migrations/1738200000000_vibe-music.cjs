/* eslint-disable camelcase */

/**
 * Vibes fix (Nov 2026): a Vibe's music is stored as the real track (link +
 * which part to play), like Pulse posts — it used to be only the song's
 * name, so nobody (not even the poster, after a refresh) heard it.
 */
exports.up = (pgm) => {
  pgm.addColumns("vibes", { music: { type: "jsonb" } });
};

exports.down = (pgm) => {
  pgm.dropColumns("vibes", ["music"]);
};
