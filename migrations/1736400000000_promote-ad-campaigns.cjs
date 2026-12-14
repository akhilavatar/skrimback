/* eslint-disable camelcase */

/**
 * Phase 17A — real Promote/Ads backend. Root cause: Promote was 100% mock
 * before this task — `GET /promote/eligibility` (the one real backend call
 * `PromoteScreen.tsx` already attempts) 404s, campaign launch hardcodes
 * `'cmp1'` as "the new campaign," and "Proceed to Pay" runs a generic
 * Razorpay charge with no `campaignId` tie-in anywhere (confirmed by
 * reading `SharedPaymentModal.tsx`/`PromoteScreen.tsx` before writing this
 * migration — `purchaseType: "ad_campaign"` was already reserved in
 * `paymentsRegistry.ts`'s `KNOWN_PURCHASE_TYPES`, but nothing ever created
 * a `payment_orders` row for it with a real campaign behind it).
 *
 * Confirmed against main-app's real `src/lib/mock/monetizationMockData.ts`
 * before choosing every enum below, not guessed from this task's own
 * illustrative field list: `format` is really
 * `'video'|'post'|'story'|'carousel'` (NOT `'video'|'pulse'|'spark'|
 * 'carousel'` as this task's own instructions assumed — 'post'/'story' are
 * the real values, informally branded "Pulse Ad"/"Spark Ad" in the UI
 * copy only); `reach_scope` is really `'radius'|'city'|'state'|'country'|
 * 'worldwide'` (NOT `'radius_10km'`); `goal` is a real 5-value enum
 * (`'clicks'|'calls'|'whatsapp'|'followers'|'boost'`), not just `'boost'`.
 *
 * `content_type`/`content_id` (nullable pair) vs. `creative_url`
 * (nullable) — confirmed against `StepCreative.tsx`'s real "From your
 * content" / "Upload new" toggle: exactly one of the two creative sources
 * is required per campaign (enforced by `promoteSchemas.ts`'s `.refine`,
 * not a DB constraint, matching this repo's established "cross-field
 * validity enforced at the request layer, not the schema" convention —
 * see e.g. `content_comments.reply_to_id`). `content_type`/`content_id`
 * are validated against the caller's OWN real content
 * (`pulse_posts`/`sparks`/`vibes`, Phase 0b) at creation time — no FK
 * (same polymorphic-target trade-off `content_reactions`/
 * `content_comments` already accept). `creative_url` is a plain URL
 * string — same "accept whatever URL the client already has" convention
 * every other media field in this repo uses (this repo's real S3
 * presigned-upload pipeline, `src/mediaRegistry.ts`, is what a client
 * would call first to get one).
 *
 * `duration_days`/`base_cost_paise`/`gst_paise`/`total_paise` are all
 * SERVER-COMPUTED at creation time (`src/services/promoteService.ts`,
 * never a client-supplied price) and then PERSISTED — not recomputed a
 * second, possibly-different way at pay time — so a campaign's
 * `POST /ad-campaigns/:id/pay` always charges exactly the amount the
 * caller was already quoted at creation, immune to a pricing-table change
 * landing in the gap between the two calls.
 *
 * `status` includes `'pending_start'` (beyond this task's own literal
 * status list) — required by this task's own explicit instruction to
 * "mark 'active' (or 'pending_start' if start_date is in the future —
 * check and handle both)" on successful payment.
 *
 * `ad_campaign_payments.payment_id` is a REAL foreign key to
 * `payment_orders(order_id)` — this repo owns that table (unlike the
 * no-FK convention for user-keyed columns), same precedent
 * `coin_transactions.related_payment_id` already established. Nullable
 * (and left null) for a `paid_with = 'skrim_coins'` row, which has no
 * corresponding Razorpay order at all.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("ad_campaigns", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    creator_user_id: { type: "text", notNull: true },

    format: { type: "text", notNull: true },
    content_type: { type: "text" },
    content_id: { type: "text" },
    creative_url: { type: "text" },
    headline: { type: "text" },
    cta_text: { type: "text" },
    goal: { type: "text", notNull: true },
    destination_value: { type: "text" },

    reach_scope: { type: "text", notNull: true },
    target_country: { type: "text" },
    target_state: { type: "text" },
    target_city: { type: "text" },
    age_min: { type: "smallint", notNull: true, default: 18 },
    age_max: { type: "smallint", notNull: true, default: 65 },
    gender: { type: "text", notNull: true, default: "all" },
    interests: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    languages: { type: "jsonb", notNull: true, default: pgm.func("'[]'::jsonb") },
    device_target: { type: "text", notNull: true, default: "all" },
    frequency_cap_per_day: { type: "smallint", notNull: true, default: 3 },

    duration_days: { type: "smallint", notNull: true },
    base_cost_paise: { type: "integer", notNull: true },
    gst_paise: { type: "integer", notNull: true },
    total_paise: { type: "integer", notNull: true },

    start_date: { type: "date", notNull: true },
    end_date: { type: "date", notNull: true },
    status: { type: "text", notNull: true, default: "pending_payment" },

    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("ad_campaigns", "ad_campaigns_format_check", {
    check: "format IN ('video', 'post', 'story', 'carousel')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_content_type_check", {
    check: "content_type IS NULL OR content_type IN ('pulse_post', 'spark', 'vibe')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_goal_check", {
    check: "goal IN ('clicks', 'calls', 'whatsapp', 'followers', 'boost')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_reach_scope_check", {
    check: "reach_scope IN ('radius', 'city', 'state', 'country', 'worldwide')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_gender_check", {
    check: "gender IN ('all', 'male', 'female')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_device_target_check", {
    check: "device_target IN ('all', 'android', 'ios')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_status_check", {
    check: "status IN ('pending_payment', 'pending_start', 'active', 'paused', 'completed', 'cancelled')",
  });
  pgm.addConstraint("ad_campaigns", "ad_campaigns_age_check", {
    check: "age_min >= 13 AND age_max >= age_min AND age_max <= 100",
  });

  pgm.createIndex("ad_campaigns", "creator_user_id");
  pgm.createIndex("ad_campaigns", ["creator_user_id", "status"]);

  pgm.createTable("ad_campaign_payments", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    campaign_id: {
      type: "uuid",
      notNull: true,
      references: "ad_campaigns(id)",
      onDelete: "CASCADE",
    },
    payment_id: {
      type: "text",
      references: "payment_orders(order_id)",
      onDelete: "SET NULL",
    },
    amount_paise: { type: "integer", notNull: true },
    paid_with: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });

  pgm.addConstraint("ad_campaign_payments", "ad_campaign_payments_paid_with_check", {
    check: "paid_with IN ('razorpay', 'skrim_coins')",
  });
  pgm.createIndex("ad_campaign_payments", "campaign_id");
};

exports.down = (pgm) => {
  pgm.dropTable("ad_campaign_payments");
  pgm.dropTable("ad_campaigns");
};
