/* eslint-disable camelcase */
// Improvements round 6 (Pulse + Spark):
//  - PUL-I06: pulse_posts.edited_at marks a post whose text changed after posting.
//  - PUL-P-I06: pulse_posts.media_alt is the author's description of the photo.
//  - PUL-P-I05: pulse_posts.link_preview keeps the link card the author left on.
//  - PUL-I03: pulse_drafts keeps composer drafts so they show on every device.
//  - PUL-P-I08: saved_items.collection puts a saved post in a folder.
//  - SPK-I03: spark_sticker_responses keeps answers to Question and Poll stickers.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.addColumns("pulse_posts", {
    edited_at: { type: "timestamptz" },
    media_alt: { type: "text" },
    link_preview: { type: "jsonb" },
  });

  pgm.createTable("pulse_drafts", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    text: { type: "text", notNull: true, default: "" },
    extras: { type: "jsonb" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("pulse_drafts", ["user_id", "updated_at"]);

  pgm.addColumns("saved_items", {
    collection: { type: "text" },
  });

  pgm.createTable("spark_sticker_responses", {
    spark_id: { type: "uuid", notNull: true, references: "sparks(id)", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    kind: { type: "text", notNull: true, check: "kind IN ('question', 'poll')" },
    answer: { type: "text" },
    option_index: { type: "integer" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("spark_sticker_responses", "spark_sticker_responses_pkey", { primaryKey: ["spark_id", "user_id", "kind"] });
};

exports.down = (pgm) => {
  pgm.dropTable("spark_sticker_responses");
  pgm.dropColumns("saved_items", ["collection"]);
  pgm.dropTable("pulse_drafts");
  pgm.dropColumns("pulse_posts", ["edited_at", "media_alt", "link_preview"]);
};
