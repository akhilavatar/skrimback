/* eslint-disable camelcase */

/**
 * Text and Image Vibes.
 *
 * Vibes were created mirroring a video-only shape (`video_url NOT NULL`), so
 * the app's Text and Image Vibes could never be saved server-side and stayed
 * on the poster's own device. This adds:
 *   - vibe_type: 'video' | 'image' | 'text' (existing rows are videos)
 *   - image_url: the hosted image for Image Vibes
 *   - bg_color:  the background colour chosen for Text Vibes
 * and makes video_url optional. A CHECK keeps each type's required field set.
 */
exports.up = (pgm) => {
  pgm.addColumns("vibes", {
    vibe_type: { type: "text", notNull: true, default: "video" },
    image_url: { type: "text" },
    bg_color: { type: "text" },
  });
  pgm.alterColumn("vibes", "video_url", { notNull: false });
  pgm.addConstraint("vibes", "vibes_vibe_type_check", {
    check: "vibe_type IN ('video', 'image', 'text')",
  });
  pgm.addConstraint("vibes", "vibes_type_media_check", {
    check:
      "(vibe_type = 'video' AND video_url IS NOT NULL) OR " +
      "(vibe_type = 'image' AND image_url IS NOT NULL) OR " +
      "(vibe_type = 'text' AND length(caption) > 0)",
  });
};

exports.down = (pgm) => {
  pgm.dropConstraint("vibes", "vibes_type_media_check");
  pgm.dropConstraint("vibes", "vibes_vibe_type_check");
  pgm.sql("DELETE FROM vibes WHERE vibe_type <> 'video'");
  pgm.alterColumn("vibes", "video_url", { notNull: true });
  pgm.dropColumns("vibes", ["vibe_type", "image_url", "bg_color"]);
};
