/* eslint-disable camelcase */

/**
 * Reaction set v3: one emoji per reaction, Respect renamed to Clap, Nope added.
 *   feels_frown / feels_slight / feels_worried → feels (😢)
 *   mad_devil → mad (😤)
 *   respect → clap (👏)
 *   + nope (🙅)
 * Nobody loses a reaction: every existing one is moved to its new value.
 */
const V3 = ["pulse", "blaze", "lovii", "giggles", "omg", "feels", "mad", "clap", "nope"];
const V2 = ["pulse", "blaze", "lovii", "giggles", "omg", "feels", "feels_frown", "feels_slight", "feels_worried", "mad", "mad_devil", "respect"];
const list = (xs) => xs.map((x) => `'${x}'`).join(", ");

exports.up = (pgm) => {
  pgm.sql(`ALTER TABLE content_reactions DROP CONSTRAINT IF EXISTS content_reactions_reaction_type_check`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'feels' WHERE reaction_type IN ('feels_frown', 'feels_slight', 'feels_worried')`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'mad' WHERE reaction_type = 'mad_devil'`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'clap' WHERE reaction_type = 'respect'`);
  pgm.sql(`ALTER TABLE content_reactions ADD CONSTRAINT content_reactions_reaction_type_check CHECK (reaction_type IN (${list(V3)}))`);
};

exports.down = (pgm) => {
  pgm.sql(`ALTER TABLE content_reactions DROP CONSTRAINT IF EXISTS content_reactions_reaction_type_check`);
  pgm.sql(`UPDATE content_reactions SET reaction_type = 'respect' WHERE reaction_type = 'clap'`);
  pgm.sql(`DELETE FROM content_reactions WHERE reaction_type = 'nope'`);
  pgm.sql(`ALTER TABLE content_reactions ADD CONSTRAINT content_reactions_reaction_type_check CHECK (reaction_type IN (${list(V2)}))`);
};
