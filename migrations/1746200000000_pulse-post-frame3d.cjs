/* eslint-disable camelcase */
// 3D round S3: a Pulse photo post can have a frame with depth (neon, gold,
// festival lights, polaroid). Null = no frame. The list is checked here and in
// validators/contentSchemas.ts (SPARK_3D_FRAMES).
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", { frame3d: { type: "text" } });
  pgm.addConstraint("pulse_posts", "pulse_posts_frame3d_check", "CHECK (frame3d IS NULL OR frame3d IN ('neon','gold','festival','polaroid'))");
};

exports.down = (pgm) => {
  pgm.dropConstraint("pulse_posts", "pulse_posts_frame3d_check");
  pgm.dropColumns("pulse_posts", ["frame3d"]);
};
