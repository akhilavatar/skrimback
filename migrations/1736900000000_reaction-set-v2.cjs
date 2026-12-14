/* eslint-disable camelcase */

/**
 * Reaction set v2: Pulse ⚡, Blaze 🔥, Lovii 💗, Giggles 😂, OMG 🤯,
 * Feels (😢 ☹️ 🙁 😟), Mad (😤 👿), Respect 👏.
 *
 * Existing reactions are kept where the meaning carries over and removed
 * where it doesn't:
 *   vibe → lovii, dead → giggles, nova → omg
 *   slay, haunt, wave → removed
 * (pulse and blaze are unchanged.)
 */
const NEW_TYPES = [
  "pulse", "blaze", "lovii", "giggles", "omg",
  "feels", "feels_frown", "feels_slight", "feels_worried",
  "mad", "mad_devil", "respect",
];
const OLD_TYPES = ["pulse", "blaze", "vibe", "nova", "slay", "haunt", "dead", "wave"];
const list = (xs) => xs.map((x) => `'${x}'`).join(", ");

exports.up = (pgm) => {
  pgm.sql(`ALTER TABLE content_reactions DROP CONSTRAINT IF EXISTS content_reactions_reaction_type_check`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'lovii' WHERE reaction_type = 'vibe'`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'giggles' WHERE reaction_type = 'dead'`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'omg' WHERE reaction_type = 'nova'`);
  pgm.sql(`DELETE FROM content_reactions WHERE reaction_type IN ('slay', 'haunt', 'wave')`);
  pgm.sql(`ALTER TABLE content_reactions ADD CONSTRAINT content_reactions_reaction_type_check CHECK (reaction_type IN (${list(NEW_TYPES)}))`);
};

exports.down = (pgm) => {
  pgm.sql(`ALTER TABLE content_reactions DROP CONSTRAINT IF EXISTS content_reactions_reaction_type_check`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'vibe' WHERE reaction_type = 'lovii'`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'dead' WHERE reaction_type = 'giggles'`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'nova' WHERE reaction_type = 'omg'`);
  pgm.sql(`DELETE FROM content_reactions WHERE reaction_type NOT IN (${list(OLD_TYPES)})`);
  pgm.sql(`ALTER TABLE content_reactions ADD CONSTRAINT content_reactions_reaction_type_check CHECK (reaction_type IN (${list(OLD_TYPES)}))`);
};
