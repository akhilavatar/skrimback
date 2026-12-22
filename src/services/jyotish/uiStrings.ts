// -----------------------------------------------------------------------------
// Jyotish Mitra round 16 — the app's own words (screen titles and buttons).
//
// Each key's label is the English wording the app shows today. Translators
// put the translated words in the "title" column; "simple" may be left empty
// for these keys (the import copies the title into it). Until a language has
// an approved text for a key, the app keeps showing its English words.
// -----------------------------------------------------------------------------
import { registerCatalogEntries } from "./textCatalog.js";

export const UI_STRINGS: Array<[string, string]> = [
  ["ui.home.tagline", "Your Kundli, explained simply"],
  ["ui.home.learn", "Learn"],
  ["ui.home.horoscope", "Horoscope"],
  ["ui.home.festivals", "Festivals"],
  ["ui.home.matching", "Matching"],
  ["ui.home.muhurat", "Muhurat"],
  ["ui.home.more", "Numbers, Tarot, Vastu, Pancha Pakshi"],
  ["ui.home.names", "Name sign and baby names"],
  ["ui.screen.names", "Names"],
  ["ui.home.start_title", "Start with your birth details"],
  ["ui.home.start_line", "Date, time and place of birth. You enter them once; every part of Jyotish Mitra uses them."],
  ["ui.home.add_mine", "Add my details"],
  ["ui.home.add_other", "Add family or a friend"],
  ["ui.home.disclaimer", "Jyotish Mitra follows traditional astrology. Readings are guidance, not guarantees, and they don't replace medical, legal or financial advice."],
  ["ui.kundli.title", "Kundli"],
  ["ui.kundli.more", "Divisional charts, houses, strength, Yogas and KP"],
  ["ui.kundli.dashas", "Dashas, transits, Sade Sati and Varshaphal"],
  ["ui.kundli.doshas", "Doshas and remedies"],
  ["ui.kundli.forecast", "100-year forecast and Lal Kitab"],
  ["ui.kundli.extras", "Lucky things, Rudraksha and marriage Nakshatras"],
  ["ui.kundli.nadi", "Nadi-style reading"],
  ["ui.kundli.sections", "Karakas, Arudhas, Upagrahas and more tables"],
  ["ui.kundli.book", "Argala, Nabhasa Yogas, Ashtottari and KP extras"],
  ["ui.kundli.report", "Full report and life areas (save as PDF)"],
  ["ui.kundli.planets", "The nine planets"],
  ["ui.kundli.tools", "Chakras, sign Dashas, Tajaka year and chart basics"],
  ["ui.screen.tools", "More from the books"],
  // round 40
  ["ui.common.gender", "Gender"],
  ["ui.gender.male", "Male"],
  ["ui.gender.female", "Female"],
  ["ui.gender.other", "Other"],
  ["ui.common.reading_language", "Language for readings"],
  // round 48: what time each part of the full report covers
  ["ui.span.whole_life", "Whole life"],
  ["ui.span.age_100", "Age 0 to 100"],
  ["ui.span.next_12", "Next 12 months"],
  ["ui.span.year", "Birthday to birthday"],
  ["ui.span.today", "Today"],
  ["ui.span.today_year", "Today and this year"],
  ["ui.report.prepared_on", "Prepared on"],
  ["ui.screen.analysis", "Charts and strength"],
  ["ui.screen.calendar", "Festivals and vrats"],
  ["ui.screen.dashas", "Dashas and transits"],
  ["ui.screen.doshas", "Doshas and remedies"],
  ["ui.screen.extras", "Lucky things and more"],
  ["ui.screen.nadi", "Nadi-style reading"],
  ["ui.screen.sections", "More tables"],
  ["ui.screen.book", "From the books"],
  ["ui.screen.horary", "KP horary"],
  ["ui.screen.forecast", "100 years and Lal Kitab"],
  ["ui.screen.horoscope", "Horoscope"],
  ["ui.screen.learn", "Learn"],
  ["ui.screen.match", "Kundli matching"],
  ["ui.screen.muhurat", "Muhurat and Prashna"],
  ["ui.screen.other", "Numbers, Tarot, Vastu"],
  ["ui.screen.panchang", "Panchang"],
  ["ui.screen.report", "Full report"],
  ["ui.common.back", "Go back"],
  ["ui.common.loading", "Loading…"],
  ["ui.common.try_again", "Try again"],
  ["ui.common.language", "Language"],
];

registerCatalogEntries(
  { id: "ui", label: "App words (titles and buttons)" },
  UI_STRINGS.map(([key, label]) => ({ key, label, hasTone: false })),
);
