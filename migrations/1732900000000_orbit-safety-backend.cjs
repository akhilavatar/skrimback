/* eslint-disable camelcase */

/**
 * Orbit v1, Phase 1 — safety-critical backend (fuzzed presence/matching,
 * server-enforced safety-mode filtering, real report/block). Per the
 * completed Orbit scoping report, these five tables ship together — none
 * is safely shippable alone, since presence/matching without safety-mode
 * enforcement and block/report would expose anonymous stranger contact +
 * coarse location with no real safety controls.
 *
 * CONFIRMED against main-app source (srkskrimv15-main-merged) before
 * writing this migration, not guessed: `src/lib/mock/mockOrbit.ts`'s
 * `MoodStatus` union ('want_to_chat'/'busy'/'looking_for_friends'/
 * 'study_partner'/'invisible') and `src/hooks/useOrbit.ts`'s
 * `FemaleSafetyMode` union ('off'/'women_only'/'verified_only'/
 * 'nobody_first') and `OrbitUser.genderForFilter` union
 * ('male'/'female'/'other') are used verbatim as this schema's CHECK
 * constraints, so a future main-app integration doesn't need to remap
 * enum values. `useOrbit.ts`'s own client-side filter
 * (`settings.femaleSafetyMode === 'women_only' && u.genderForFilter !==
 * 'female'`) confirms the intended filtering direction this migration's
 * matching query (src/services/orbitService.ts) enforces server-side:
 * a viewer's OWN safety_mode filters what THEY see, not a mutual/symmetric
 * visibility rule.
 *
 * orbit_profiles.age >= 18: not requested verbatim by the task, but a
 * deliberate, documented safety default for an anonymous-stranger-contact
 * + location-sharing feature — flagged explicitly here rather than
 * silently assumed.
 *
 * orbit_profiles.verified: real verification pipeline is explicitly out of
 * scope for this pass. This column is a manually-set/admin-set flag only —
 * no client-facing endpoint in this pass ever writes it (see
 * src/validators/orbitSchemas.ts's upsertProfileSchema, which does not
 * declare this field at all), and no admin route exists yet either. It
 * defaults to false and can only be flipped by a direct operator DB
 * action until a real admin surface / verification pipeline is built in a
 * future phase. Documenting this limitation here so it isn't mistaken for
 * a working feature.
 *
 * orbit_presence.user_id REFERENCES orbit_profiles(user_id): presence
 * cannot exist without a profile — this also guarantees the matching
 * query's JOIN (src/services/orbitService.ts's findNearby) never hits an
 * orphaned presence row with no interests/gender/nickname to score or
 * filter on.
 *
 * orbit_presence.last_known_geohash_cell: precision-6 geohash
 * (~1.2km x 0.6km at the equator — see src/utils/geohash.ts). This column
 * NEVER stores raw latitude/longitude — the server snaps raw coordinates
 * to this cell in src/services/orbitService.ts's updatePresence BEFORE
 * the INSERT/UPDATE ever reaches this table; raw coordinates are not
 * logged or returned to any client either. See that function's doc
 * comment for the full data-flow explanation this task's location-
 * precision requirement calls for.
 *
 * orbit_presence.expires_at: NULL means "always" (no expiry) — derived
 * from the client's chosen duration (15m/1h/3h/always) at write time, not
 * stored as a raw duration string. Upsert-in-place only (user_id is the
 * PRIMARY KEY, not a synthetic id) — never an append-only history table,
 * per this task's explicit instruction.
 *
 * orbit_safety_flags.safety_mode: 'nobody_first' is accepted and stored by
 * this migration/schema but has NO matching-query filtering effect in this
 * pass (see orbitService.ts's findNearby doc comment) — it requires
 * tracking who sent the first message per pair, which is explicitly
 * deferred to Phase 2's icebreaker records. Storing the setting now, with
 * no enforcement yet, ensures Phase 2 doesn't need a schema change to add
 * that enforcement later.
 *
 * orbit_blocks: PRIMARY KEY (blocker_user_id, blocked_user_id) — a
 * directional block row; src/services/orbitService.ts's findNearby checks
 * BOTH directions (OR blocker_user_id = the other party) so a block is
 * always mutually exclusionary in the matching query regardless of which
 * side created it. Deliberately a separate, Orbit-scoped table — NOT the
 * app's general social-graph block list, which the scoping report
 * confirmed is keyed by username rather than the Cognito sub userId Orbit
 * profiles use, a real keying mismatch that would silently fail to match.
 *
 * orbit_reports.id: app-generated (node:crypto randomUUID(), same
 * convention as call_invites.call_id in
 * src/services/groupChatService.ts) rather than a Postgres-generated uuid,
 * so no pgcrypto/uuid-ossp extension dependency is introduced.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = (pgm) => {
  pgm.createTable("orbit_profiles", {
    user_id: { type: "text", primaryKey: true },
    nickname: { type: "text", notNull: true },
    avatar: { type: "text" },
    interests: { type: "text[]", notNull: true, default: pgm.func("'{}'::text[]") },
    age: { type: "integer", notNull: true },
    gender: { type: "text", notNull: true },
    bio: { type: "text" },
    verified: { type: "boolean", notNull: true, default: false },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("orbit_profiles", "orbit_profiles_gender_check", {
    check: "gender IN ('male', 'female', 'other')",
  });
  pgm.addConstraint("orbit_profiles", "orbit_profiles_age_check", {
    check: "age >= 18 AND age <= 120",
  });
  pgm.addConstraint("orbit_profiles", "orbit_profiles_interests_check", {
    check: "array_length(interests, 1) IS NULL OR array_length(interests, 1) <= 32",
  });

  pgm.createTable("orbit_presence", {
    user_id: {
      type: "text",
      primaryKey: true,
      references: "orbit_profiles",
      onDelete: "CASCADE",
    },
    mood: { type: "text", notNull: true },
    expires_at: { type: "timestamptz" },
    last_known_geohash_cell: { type: "text", notNull: true },
    last_seen_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("orbit_presence", "orbit_presence_mood_check", {
    check: "mood IN ('want_to_chat', 'busy', 'looking_for_friends', 'study_partner', 'invisible')",
  });
  pgm.createIndex("orbit_presence", "last_known_geohash_cell");

  pgm.createTable("orbit_safety_flags", {
    user_id: { type: "text", primaryKey: true },
    safety_mode: { type: "text", notNull: true, default: "off" },
    updated_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("orbit_safety_flags", "orbit_safety_flags_mode_check", {
    check: "safety_mode IN ('off', 'women_only', 'verified_only', 'nobody_first')",
  });

  pgm.createTable("orbit_blocks", {
    blocker_user_id: { type: "text", notNull: true },
    blocked_user_id: { type: "text", notNull: true },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
  });
  pgm.addConstraint("orbit_blocks", "orbit_blocks_pkey", {
    primaryKey: ["blocker_user_id", "blocked_user_id"],
  });
  pgm.addConstraint("orbit_blocks", "orbit_blocks_no_self_block_check", {
    check: "blocker_user_id != blocked_user_id",
  });
  pgm.createIndex("orbit_blocks", "blocked_user_id");

  pgm.createTable("orbit_reports", {
    id: { type: "text", primaryKey: true },
    reporter_user_id: { type: "text", notNull: true },
    reported_user_id: { type: "text", notNull: true },
    reason: { type: "text", notNull: true },
    details: { type: "text" },
    created_at: { type: "timestamptz", notNull: true, default: pgm.func("now()") },
    status: { type: "text", notNull: true, default: "open" },
  });
  pgm.addConstraint("orbit_reports", "orbit_reports_status_check", {
    check: "status IN ('open', 'reviewed')",
  });
  pgm.addConstraint("orbit_reports", "orbit_reports_no_self_report_check", {
    check: "reporter_user_id != reported_user_id",
  });
  pgm.createIndex("orbit_reports", "reported_user_id");
  pgm.createIndex("orbit_reports", "status");
};

exports.down = (pgm) => {
  pgm.dropTable("orbit_reports");
  pgm.dropTable("orbit_blocks");
  pgm.dropTable("orbit_safety_flags");
  pgm.dropTable("orbit_presence");
  pgm.dropTable("orbit_profiles");
};
