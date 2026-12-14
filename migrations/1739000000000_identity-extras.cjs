/* eslint-disable camelcase */
/**
 * Identity fixes — things that used to live only on one phone:
 *   - users.banner_theme / users.status_message: shown on your profile to everyone.
 *   - portfolio_entries: your public project cards.
 *   - creator_payout_methods: the UPI id creators get paid to.
 *   - pdf_publications / pdf_bookmarks: the Books page (uploaded PDFs + reading bookmarks).
 */
exports.up = (pgm) => {
  pgm.addColumns("users", {
    banner_theme: { type: "text" },
    status_message: { type: "text" },
  });

  pgm.createTable("portfolio_entries", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    description: { type: "text", notNull: true, default: "" },
    media_url: { type: "text" },
    external_link: { type: "text" },
    position: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("portfolio_entries", ["user_id", "position"]);

  pgm.createTable("creator_payout_methods", {
    user_id: { type: "text", primaryKey: true },
    upi_id: { type: "text", notNull: true },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.createTable("pdf_publications", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    owner_user_id: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    author: { type: "text", notNull: true, default: "" },
    publisher: { type: "text", notNull: true, default: "" },
    description: { type: "text", notNull: true, default: "" },
    file_url: { type: "text", notNull: true },
    file_name: { type: "text", notNull: true, default: "" },
    size_bytes: { type: "bigint", notNull: true, default: 0 },
    cover_color: { type: "text", notNull: true, default: "" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("pdf_publications", ["owner_user_id", "created_at"]);

  pgm.createTable("pdf_bookmarks", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    user_id: { type: "text", notNull: true },
    publication_id: { type: "uuid", notNull: true, references: "pdf_publications(id)", onDelete: "CASCADE" },
    page_index: { type: "integer", notNull: true },
    label: { type: "text", notNull: true, default: "" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("pdf_bookmarks", ["user_id", "publication_id"]);
};

exports.down = (pgm) => {
  pgm.dropTable("pdf_bookmarks");
  pgm.dropTable("pdf_publications");
  pgm.dropTable("creator_payout_methods");
  pgm.dropTable("portfolio_entries");
  pgm.dropColumns("users", ["banner_theme", "status_message"]);
};
