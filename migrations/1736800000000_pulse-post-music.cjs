/* eslint-disable camelcase */

/**
 * Music on Pulses. The server only stored the song's title (audio_context),
 * so a posted Pulse had no song link to play. Adds:
 *   music           jsonb   {url, title, startMs, durationS} or NULL
 *   mute_original   boolean video posts: play the chosen music instead of the
 *                           video's own sound
 */
exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", {
    music: { type: "jsonb" },
    mute_original: { type: "boolean", notNull: true, default: false },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("pulse_posts", ["music", "mute_original"]);
};
