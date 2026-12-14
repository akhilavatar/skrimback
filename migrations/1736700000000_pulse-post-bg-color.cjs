/* eslint-disable camelcase */

/**
 * Coloured text Pulses. The composer lets people pick a background colour
 * for a text post, but the server never stored it, so the colour vanished
 * after a refresh and on everyone else's screen. Adds pulse_posts.bg_color
 * (a "#RRGGBB" hex value, or NULL for a normal post).
 */
exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", { bg_color: { type: "text" } });
  pgm.addConstraint("pulse_posts", "pulse_posts_bg_color_check", {
    check: "bg_color IS NULL OR bg_color ~ '^#[0-9A-Fa-f]{6}$'",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("pulse_posts", "pulse_posts_bg_color_check");
  pgm.dropColumns("pulse_posts", ["bg_color"]);
};
