/* eslint-disable camelcase */

/**
 * Sparks fix (Nov 2026): Highlights are named collections ("Travel ✈️"),
 * like Instagram. The collection (id, title, emoji, cover) used to live only
 * on the owner's phone, so nobody else saw it and it was lost on a new
 * phone. Each highlighted Spark now records which collection it's in.
 * Existing rows (no collection) show as a "Highlights" collection.
 */
exports.up = (pgm) => {
  pgm.addColumns("spark_highlights", {
    collection_id: { type: "text" },
    collection_title: { type: "text" },
    collection_emoji: { type: "text" },
    collection_cover: { type: "text" },
  });
  pgm.createIndex("spark_highlights", ["user_id", "collection_id"]);
};

exports.down = (pgm) => {
  pgm.dropIndex("spark_highlights", ["user_id", "collection_id"]);
  pgm.dropColumns("spark_highlights", ["collection_id", "collection_title", "collection_emoji", "collection_cover"]);
};
