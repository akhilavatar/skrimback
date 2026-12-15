/*
 * Vyapora clean-up (Medium round 8).
 *  - VYA-B03: every shop gets a short public id, so the app never needs the
 *    owner's account id to open a shop page.
 *  - VYA-B19: reviews get their own id, a seller reply and a hidden flag
 *    (hidden after enough reports, like listings).
 *  - VYA-B27: one report per person per thing. Older duplicates are folded
 *    into the first one, then a unique index stops new ones.
 */
exports.up = (pgm) => {
  pgm.sql(`ALTER TABLE vyapora_shops ADD COLUMN IF NOT EXISTS public_id text`);
  pgm.sql(`UPDATE vyapora_shops SET public_id = 's' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16) WHERE public_id IS NULL`);
  pgm.sql(`ALTER TABLE vyapora_shops ALTER COLUMN public_id SET DEFAULT ('s' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))`);
  pgm.sql(`ALTER TABLE vyapora_shops ALTER COLUMN public_id SET NOT NULL`);
  pgm.createIndex("vyapora_shops", ["public_id"], { unique: true, name: "vyapora_shops_public_id_idx" });

  pgm.sql(`ALTER TABLE vyapora_reviews ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid()`);
  pgm.sql(`ALTER TABLE vyapora_reviews ADD COLUMN IF NOT EXISTS seller_reply text`);
  pgm.sql(`ALTER TABLE vyapora_reviews ADD COLUMN IF NOT EXISTS seller_reply_at timestamptz`);
  pgm.sql(`ALTER TABLE vyapora_reviews ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false`);
  pgm.createIndex("vyapora_reviews", ["id"], { unique: true, name: "vyapora_reviews_id_idx" });

  pgm.sql(`ALTER TABLE vyapora_reports ADD COLUMN IF NOT EXISTS review_id uuid`);
  pgm.sql(`
    DELETE FROM vyapora_reports a USING vyapora_reports b
     WHERE a.reporter_id = b.reporter_id
       AND COALESCE(a.listing_id::text, a.requirement_id::text, a.review_id::text, 'seller:' || a.seller_id)
         = COALESCE(b.listing_id::text, b.requirement_id::text, b.review_id::text, 'seller:' || b.seller_id)
       AND (a.created_at > b.created_at OR (a.created_at = b.created_at AND a.id::text > b.id::text))
  `);
  pgm.sql(`CREATE UNIQUE INDEX IF NOT EXISTS vyapora_reports_one_per_reporter_idx ON vyapora_reports
    (reporter_id, (COALESCE(listing_id::text, requirement_id::text, review_id::text, 'seller:' || seller_id)))`);
};
exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS vyapora_reports_one_per_reporter_idx`);
  pgm.sql(`ALTER TABLE vyapora_reports DROP COLUMN IF EXISTS review_id`);
  pgm.sql(`DROP INDEX IF EXISTS vyapora_reviews_id_idx`);
  pgm.sql(`ALTER TABLE vyapora_reviews DROP COLUMN IF EXISTS hidden, DROP COLUMN IF EXISTS seller_reply_at, DROP COLUMN IF EXISTS seller_reply, DROP COLUMN IF EXISTS id`);
  pgm.sql(`DROP INDEX IF EXISTS vyapora_shops_public_id_idx`);
  pgm.sql(`ALTER TABLE vyapora_shops DROP COLUMN IF EXISTS public_id`);
};
