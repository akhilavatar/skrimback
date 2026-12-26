/* eslint-disable camelcase */
// 3D round V1: a Vyapora listing can carry a 360° spin — 12 to 24 frames of
// the item turning, each checked like a listing photo. Null = no spin.
// Shape: { status: "pending" | "approved" | "rejected", frames: [{ id, url, status, reason? }] }.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("vyapora_listings", { spin: { type: "jsonb" } });
};

exports.down = (pgm) => {
  pgm.dropColumns("vyapora_listings", ["spin"]);
};
