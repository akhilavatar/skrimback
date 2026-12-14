/* eslint-disable camelcase */

/**
 * Sparks fix (Nov 2026): a Spark's music is stored as the real track (link +
 * which part to play), like Vibes — it used to stay only on the poster's
 * phone. `media_duration_s` is a video Spark's real length, so the viewer's
 * progress bar matches the video (it used to be a random 10–24s).
 */
exports.up = (pgm) => {
  pgm.addColumns("sparks", {
    music: { type: "jsonb" },
    media_duration_s: { type: "real" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("sparks", ["music", "media_duration_s"]);
};
