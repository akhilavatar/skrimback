// Jyotish Mitra round 30: one starter draft text (see tools/jyotish-starter).
export interface StarterText {
  key: string;
  title: string;
  simple: string;
  detail: string | null;
  tone: "supportive" | "mixed" | "challenging" | null;
}
