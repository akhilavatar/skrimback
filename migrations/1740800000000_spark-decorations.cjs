/* eslint-disable camelcase */
/**
 * Fix round 7 (SPK-B01): what people add on top of a Spark (text on the
 * photo, photo filter, video trim, tagged people, Challenge, Add Yours,
 * link and countdown stickers) is now saved with the Spark, so everyone who
 * views it sees the same thing. Checked and size-capped by
 * validators/contentSchemas.ts's sparkDecorationsSchema.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("sparks", { decorations: { type: "jsonb" } });
};

exports.down = (pgm) => {
  pgm.dropColumns("sparks", ["decorations"]);
};
