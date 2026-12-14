/**
 * Signal fixes — new notification settings: new Vibes from people you
 * follow, likes only at milestones, and the Blaze Run reminder time.
 */
exports.up = (pgm) => {
  pgm.addColumns("notification_preferences", {
    new_vibes_enabled: { type: "boolean", notNull: true, default: true },
    reaction_milestones_only: { type: "boolean", notNull: true, default: false },
    blaze_reminder_time: { type: "text", notNull: true, default: "21:00" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("notification_preferences", ["new_vibes_enabled", "reaction_milestones_only", "blaze_reminder_time"]);
};
