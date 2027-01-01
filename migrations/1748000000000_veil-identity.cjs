/**
 * Connect & Veil round 4 — a Veil name and avatar. Inside Veil (your chat
 * list and open chats), the people you talk to see these instead of your
 * real name, username and profile photo. The avatar is the id of a
 * built-in picture (no upload), e.g. "fox".
 */
exports.up = (pgm) => {
  pgm.addColumns("veil_accounts", {
    veil_name: { type: "text" },
    veil_avatar: { type: "text" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns("veil_accounts", ["veil_name", "veil_avatar"]);
};
