/* eslint-disable camelcase */
/**
 * Truth or Dare rooms: questions the players write themselves (Jan 2027).
 * Each player can add a few truths and dares to their room; the server mixes
 * them into the deck. They're checked when added (length, links, adult
 * words), anyone in the room can report one (it's removed with the rest of
 * that player's questions in the room), and they're deleted when the room
 * closes or after a day.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.createTable("truthdare_party_questions", {
    question_id: { type: "serial", primaryKey: true },
    room_id: { type: "text", notNull: true, references: "truthdare_party_rooms", onDelete: "CASCADE" },
    author_user_id: { type: "text", notNull: true },
    kind: { type: "text", notNull: true },
    text: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("truthdare_party_questions", "truthdare_party_questions_kind_check", { check: "kind IN ('T','D')" });
  pgm.createIndex("truthdare_party_questions", "room_id");
  pgm.createIndex("truthdare_party_questions", "created_at");
};

exports.down = (pgm) => {
  pgm.dropTable("truthdare_party_questions");
};
