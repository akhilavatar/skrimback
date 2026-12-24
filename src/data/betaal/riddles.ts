// -----------------------------------------------------------------------------
// Vikram aur Betaal: the daily riddle bank. Written fresh for SkrimChat; no
// riddle depends on wordplay in one language, so each one works in
// translation. In every riddle the FIRST choice is the right one: the server
// shuffles the four choices for each day, so the app never sees which is right
// until the player has answered.
// -----------------------------------------------------------------------------

export interface Riddle {
  /** The riddle as Betaal asks it. */
  q: string;
  /** Four short choices; choices[0] is the right answer. */
  a: [string, string, string, string];
  /** One or two sentences on why the answer is right. */
  why: string;
}

export const RIDDLES: Riddle[] = [
  { q: "I tick without a heart, I keep going without legs, and I tell you something all day without a mouth. What am I?", a: ["A clock", "A mirror", "A coin", "A doll"], why: "A clock ticks, keeps going all day, and tells you the time without speaking." },
  { q: "The more you take from me, the bigger I get. What am I?", a: ["A hole", "A river", "A debt", "A shadow"], why: "Every spade of earth you take out of a hole makes the hole bigger." },
  { q: "I am always in front of you, yet you can never see me. Each night that passes, I come one day closer. What am I?", a: ["Tomorrow", "Your nose", "The horizon", "The wind"], why: "Tomorrow is always ahead of you, and you can never stand in it." },
  { q: "A rooster stands on the top of a temple roof and lays an egg. Which side does the egg roll down?", a: ["No side, roosters don't lay eggs", "The east side", "The side facing the river", "It stays on top"], why: "Only hens lay eggs, so there is no egg to roll." },
  { q: "I start small in the hills and grow wide on the plains. I travel all the way to the sea, but I have no legs and never come back. What am I?", a: ["A river", "A road", "A train", "A cloud"], why: "A river is a stream in the hills, grows wide on the plains and flows to the sea, never back uphill." },
  { q: "A farmer has 17 goats. All but 9 run away to the next village. How many goats does the farmer have left?", a: ["9", "8", "17", "0"], why: "\"All but 9\" means 9 stayed behind." },
  { q: "I can fill a whole room, yet I take up no space at all. You can't touch me, and when you open a window in the morning, I rush in. What am I?", a: ["Light", "Air", "Sound", "Smoke"], why: "Sunlight fills the room when you open the window, and it takes up no room at all." },
  { q: "What has many teeth but never bites, and helps you every morning?", a: ["A comb", "A saw", "A zip", "A key"], why: "A comb has many teeth and works through your hair, never biting." },
  { q: "Two mothers and two daughters go to the mela together. They buy exactly three bangles, and each of them gets one. How?", a: ["They are a grandmother, a mother and a daughter", "One bangle broke in two", "One of them didn't want one", "They shared one"], why: "A grandmother, her daughter and her granddaughter make two mothers and two daughters, but only three people." },
  { q: "What can you hold in your right hand but never in your left hand?", a: ["Your left elbow", "A pen", "Your right thumb", "A glass of water"], why: "Your right hand can hold your left elbow, but your left hand can never reach its own elbow." },
  { q: "The poor have it. The rich need it. If you eat it, you will go hungry. What is it?", a: ["Nothing", "Gold", "Bread", "Time"], why: "The poor have nothing, the rich need nothing, and if you eat nothing you go hungry." },
  { q: "What gets wetter the more it dries?", a: ["A towel", "A sponge", "Rain", "Ice"], why: "A towel dries you and becomes wetter as it does." },
  { q: "Ravi's mother has four children: Monday, Tuesday, Wednesday, and who is the fourth?", a: ["Ravi", "Thursday", "Sunday", "No one"], why: "The riddle starts by saying they are Ravi's mother's children, so Ravi is the fourth." },
  { q: "I have cities with no houses, rivers with no water and forests with no trees. What am I?", a: ["A map", "A dream", "A painting of a village", "A desert"], why: "A map shows cities, rivers and forests as drawings and names." },
];
