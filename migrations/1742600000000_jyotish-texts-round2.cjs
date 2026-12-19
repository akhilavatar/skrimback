/* eslint-disable camelcase */
// Jyotish Mitra round 2: the explanation library.
//  - jyotish_texts: one row per (text key, language). The PUBLISHED fields are
//    what users read; the DRAFT fields hold the astrologer's or translator's
//    unapproved edit. Approving copies the draft into the published fields,
//    so users never see half-finished text and never lose the last approved one.
//  - jyotish_text_history: every save and every approval, for review.
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("jyotish_texts", {
    key: { type: "text", notNull: true },
    lang: { type: "text", notNull: true },
    title: { type: "text" },
    simple: { type: "text" },
    detail: { type: "text" },
    tone: { type: "text" },
    version: { type: "integer", notNull: true, default: 0 },
    approved_by: { type: "text" },
    approved_at: { type: "timestamptz" },
    draft_title: { type: "text" },
    draft_simple: { type: "text" },
    draft_detail: { type: "text" },
    draft_tone: { type: "text" },
    draft_by: { type: "text" },
    draft_at: { type: "timestamptz" },
  });
  pgm.addConstraint("jyotish_texts", "jyotish_texts_pkey", { primaryKey: ["key", "lang"] });
  pgm.addConstraint("jyotish_texts", "jyotish_texts_tone_check", "CHECK (tone IS NULL OR tone IN ('supportive','mixed','challenging'))");
  pgm.addConstraint("jyotish_texts", "jyotish_texts_draft_tone_check", "CHECK (draft_tone IS NULL OR draft_tone IN ('supportive','mixed','challenging'))");

  pgm.createTable("jyotish_text_history", {
    id: "bigserial",
    key: { type: "text", notNull: true },
    lang: { type: "text", notNull: true },
    action: { type: "text", notNull: true }, // 'draft' | 'approve' | 'discard'
    title: { type: "text" },
    simple: { type: "text" },
    detail: { type: "text" },
    tone: { type: "text" },
    changed_by: { type: "text", notNull: true },
    changed_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.createIndex("jyotish_text_history", ["key", "lang", "changed_at"]);
};

exports.down = (pgm) => {
  pgm.dropTable("jyotish_text_history");
  pgm.dropTable("jyotish_texts");
};
