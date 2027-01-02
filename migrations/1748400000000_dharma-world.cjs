/**
 * Sanatana Dharma world, round 1 (Jan 2027).
 * - worlds.experience: a World that opens a built-in experience from its
 *   lobby. Only 'dharma' exists (the Yuga Yatra gate). NULL for every other
 *   World, so nothing else changes.
 * - The one official "Sanatana Dharma" World, owned by no real account
 *   ('skrim-official'), public and free. An app admin becomes its owner with
 *   one row in world_members (see the merge notes).
 * - dharma_progress: which story chapters, quizzes and Gita verses a person
 *   has finished. Only ids, never free text.
 */
exports.up = (pgm) => {
  pgm.addColumns("worlds", { experience: { type: "text" } });
  pgm.addConstraint("worlds", "worlds_experience_check", { check: "experience IS NULL OR experience IN ('dharma')" });

  pgm.sql(`
    INSERT INTO worlds (world_id, name, description, category, atmosphere_id, is_private, is_paid, owner_user_id,
                        member_rules, admin_rules, channel_mode, lobby_theme, experience)
    VALUES (
      'skrim-sanatana-dharma',
      'Sanatana Dharma',
      'Walk through the four yugas, hear the stories of each age, and sit with Krishna and Arjuna on the chariot as the Bhagavad Gita is told, verse by verse.',
      'spirituality',
      'solar',
      false,
      false,
      'skrim-official',
      ARRAY[
        'Speak about every tradition, deity and teacher with respect.',
        'Disagree kindly. Different texts and families tell some stories differently.',
        'No hate, mockery or attacks on any faith or community.',
        'Share sources when you quote a text.',
        'No selling, fundraising or promotions without the moderators'' OK.'
      ]::text[],
      ARRAY['Remove posts that mock a faith or a deity.', 'When a post is about which version of a story is right, point to the sources, not the person.']::text[],
      'open',
      'garden',
      'dharma'
    )
    ON CONFLICT (world_id) DO NOTHING;
  `);

  pgm.createTable("dharma_progress", {
    user_id: { type: "text", notNull: true },
    item_id: { type: "text", notNull: true },
    done_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("dharma_progress", "dharma_progress_pkey", { primaryKey: ["user_id", "item_id"] });
};

exports.down = (pgm) => {
  pgm.dropTable("dharma_progress");
  pgm.sql(`DELETE FROM worlds WHERE world_id = 'skrim-sanatana-dharma'`);
  pgm.dropConstraint("worlds", "worlds_experience_check");
  pgm.dropColumns("worlds", ["experience"]);
};
