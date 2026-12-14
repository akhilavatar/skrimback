/* eslint-disable camelcase */
/**
 * Orbit → Vyapora: an IndiaMART-style marketplace for farmers, artisans,
 * rural shops, wholesalers and buyers (B2B + B2C). Buyers and sellers find
 * each other, send enquiries / quotes and talk in Connect. There is NO
 * in-app payment: they pay each other directly (no escrow, no money held).
 *
 *   vyapora_shops              a seller's shop page (one per user)
 *   vyapora_listings           products / produce / services for sale or hire
 *   vyapora_enquiries          a buyer's enquiry on a listing (a "lead")
 *   vyapora_requirements       "I need …" posts from buyers (RFQ)
 *   vyapora_quotes             a seller's quote on a requirement
 *   vyapora_reviews            1–5 star review of a seller (only after real contact)
 *   vyapora_reports            reports on listings / shops (reviewed by the team)
 *   vyapora_saved              saved listings
 *   vyapora_group_buys         buy together to reach a bulk quantity
 *   vyapora_group_buy_members  who joined, and how much they want
 *
 * Money is stored in paise (integers), never decimals.
 */
exports.up = (pgm) => {
  pgm.createTable("vyapora_shops", {
    user_id: { type: "text", primaryKey: true },
    name: { type: "text", notNull: true },
    seller_type: { type: "text", notNull: true, default: "shop" },
    about: { type: "text", notNull: true, default: "" },
    phone: { type: "text" },
    show_phone: { type: "boolean", notNull: true, default: false },
    state: { type: "text", notNull: true, default: "" },
    district: { type: "text", notNull: true, default: "" },
    village: { type: "text", notNull: true, default: "" },
    pincode: { type: "text", notNull: true, default: "" },
    languages: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    verified: { type: "boolean", notNull: true, default: false },
    status: { type: "text", notNull: true, default: "active" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_shops", "vyapora_shops_type_check", { check: "seller_type IN ('farmer', 'artisan', 'shop', 'wholesaler', 'manufacturer', 'service')" });
  pgm.addConstraint("vyapora_shops", "vyapora_shops_status_check", { check: "status IN ('active', 'suspended')" });

  pgm.createTable("vyapora_listings", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    seller_id: { type: "text", notNull: true },
    kind: { type: "text", notNull: true, default: "product" },
    category: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    description: { type: "text", notNull: true, default: "" },
    photos: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    unit: { type: "text", notNull: true },
    retail_price_paise: { type: "bigint" },
    bulk_price_paise: { type: "bigint" },
    bulk_min_qty: { type: "numeric(12,2)" },
    min_order_qty: { type: "numeric(12,2)", notNull: true, default: 1 },
    available_qty: { type: "numeric(12,2)" },
    state: { type: "text", notNull: true, default: "" },
    district: { type: "text", notNull: true, default: "" },
    village: { type: "text", notNull: true, default: "" },
    pincode: { type: "text", notNull: true, default: "" },
    status: { type: "text", notNull: true, default: "active" },
    views: { type: "integer", notNull: true, default: 0 },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_listings", "vyapora_listings_kind_check", { check: "kind IN ('product', 'service')" });
  pgm.addConstraint("vyapora_listings", "vyapora_listings_status_check", { check: "status IN ('active', 'paused', 'sold_out', 'hidden', 'removed')" });
  pgm.addConstraint("vyapora_listings", "vyapora_listings_price_check", { check: "(retail_price_paise IS NULL OR retail_price_paise >= 0) AND (bulk_price_paise IS NULL OR bulk_price_paise >= 0)" });
  pgm.createIndex("vyapora_listings", ["status", "category", "created_at"]);
  pgm.createIndex("vyapora_listings", ["seller_id"]);
  pgm.createIndex("vyapora_listings", ["district"]);

  pgm.createTable("vyapora_enquiries", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    listing_id: { type: "uuid", notNull: true, references: "vyapora_listings(id)", onDelete: "CASCADE" },
    buyer_id: { type: "text", notNull: true },
    seller_id: { type: "text", notNull: true },
    quantity: { type: "numeric(12,2)" },
    message: { type: "text", notNull: true, default: "" },
    status: { type: "text", notNull: true, default: "new" },
    conversation_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_enquiries", "vyapora_enquiries_status_check", { check: "status IN ('new', 'replied', 'closed')" });
  pgm.createIndex("vyapora_enquiries", ["seller_id", "created_at"]);
  pgm.createIndex("vyapora_enquiries", ["buyer_id", "created_at"]);

  pgm.createTable("vyapora_requirements", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    buyer_id: { type: "text", notNull: true },
    category: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    details: { type: "text", notNull: true, default: "" },
    quantity: { type: "numeric(12,2)", notNull: true },
    unit: { type: "text", notNull: true },
    target_price_paise: { type: "bigint" },
    state: { type: "text", notNull: true, default: "" },
    district: { type: "text", notNull: true, default: "" },
    needed_by: { type: "date" },
    status: { type: "text", notNull: true, default: "open" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_requirements", "vyapora_requirements_status_check", { check: "status IN ('open', 'closed', 'hidden')" });
  pgm.createIndex("vyapora_requirements", ["status", "category", "created_at"]);

  pgm.createTable("vyapora_quotes", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    requirement_id: { type: "uuid", notNull: true, references: "vyapora_requirements(id)", onDelete: "CASCADE" },
    seller_id: { type: "text", notNull: true },
    price_paise: { type: "bigint", notNull: true },
    quantity: { type: "numeric(12,2)", notNull: true },
    message: { type: "text", notNull: true, default: "" },
    valid_until: { type: "date" },
    status: { type: "text", notNull: true, default: "sent" },
    conversation_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_quotes", "vyapora_quotes_status_check", { check: "status IN ('sent', 'accepted', 'declined', 'withdrawn')" });
  pgm.addConstraint("vyapora_quotes", "vyapora_quotes_one_per_seller", { unique: ["requirement_id", "seller_id"] });

  pgm.createTable("vyapora_reviews", {
    reviewer_id: { type: "text", notNull: true },
    seller_id: { type: "text", notNull: true },
    rating: { type: "smallint", notNull: true },
    text: { type: "text", notNull: true, default: "" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_reviews", "vyapora_reviews_pkey", { primaryKey: ["reviewer_id", "seller_id"] });
  pgm.addConstraint("vyapora_reviews", "vyapora_reviews_rating_check", { check: "rating BETWEEN 1 AND 5" });
  pgm.createIndex("vyapora_reviews", ["seller_id"]);

  pgm.createTable("vyapora_reports", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    reporter_id: { type: "text", notNull: true },
    seller_id: { type: "text", notNull: true },
    listing_id: { type: "uuid" },
    requirement_id: { type: "uuid" },
    reason: { type: "text", notNull: true },
    details: { type: "text" },
    status: { type: "text", notNull: true, default: "open" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("vyapora_reports", ["listing_id"]);

  pgm.createTable("vyapora_saved", {
    user_id: { type: "text", notNull: true },
    listing_id: { type: "uuid", notNull: true, references: "vyapora_listings(id)", onDelete: "CASCADE" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_saved", "vyapora_saved_pkey", { primaryKey: ["user_id", "listing_id"] });

  pgm.createTable("vyapora_group_buys", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    organizer_id: { type: "text", notNull: true },
    category: { type: "text", notNull: true },
    title: { type: "text", notNull: true },
    details: { type: "text", notNull: true, default: "" },
    unit: { type: "text", notNull: true },
    target_qty: { type: "numeric(12,2)", notNull: true },
    listing_id: { type: "uuid", references: "vyapora_listings(id)", onDelete: "SET NULL" },
    state: { type: "text", notNull: true, default: "" },
    district: { type: "text", notNull: true, default: "" },
    deadline: { type: "date", notNull: true },
    status: { type: "text", notNull: true, default: "open" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_group_buys", "vyapora_group_buys_status_check", { check: "status IN ('open', 'closed', 'cancelled')" });

  pgm.createTable("vyapora_group_buy_members", {
    group_id: { type: "uuid", notNull: true, references: "vyapora_group_buys(id)", onDelete: "CASCADE" },
    user_id: { type: "text", notNull: true },
    quantity: { type: "numeric(12,2)", notNull: true },
    joined_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("vyapora_group_buy_members", "vyapora_group_buy_members_pkey", { primaryKey: ["group_id", "user_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("vyapora_group_buy_members");
  pgm.dropTable("vyapora_group_buys");
  pgm.dropTable("vyapora_saved");
  pgm.dropTable("vyapora_reports");
  pgm.dropTable("vyapora_reviews");
  pgm.dropTable("vyapora_quotes");
  pgm.dropTable("vyapora_requirements");
  pgm.dropTable("vyapora_enquiries");
  pgm.dropTable("vyapora_listings");
  pgm.dropTable("vyapora_shops");
};
