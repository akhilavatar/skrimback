// Ask Jyotish Mitra round 3 (Jan 2027): built-in English texts for the rules.
// Written in our own words from the classical significations; tendencies only.
import type { StarterText } from "./types.js";

const t = (key: string, title: string, simple: string): StarterText => ({ key, title, simple, detail: null, tone: null });

const OUTCOMES: Array<[string, string, string]> = [
  ["love_or_arranged.love", "Leans towards a love marriage", "Your romance and marriage houses are linked, which tradition reads as a partner you choose yourself, often someone you knew first as a friend or met by your own path."],
  ["love_or_arranged.arranged", "Leans towards an arranged marriage", "Your marriage house leans on the family houses, which tradition reads as a match made with the family's help. Your own liking still matters in it."],
  ["love_or_arranged.either", "Either can happen", "Your chart shows signs of both, so a love marriage that the family welcomes, or an arranged match you warm to, are both natural."],
  ["more_than_one_marriage.some", "Some traditional signs", "Your chart has some of the traditional signs that relationships go through big changes. This is a tendency to be mindful of, not a prediction: care, patience and good communication shape marriages far more than any placement."],
  ["more_than_one_marriage.few", "Few traditional signs", "Your chart shows few of the traditional signs of more than one marriage. Tradition reads this as leaning towards one lasting partnership."],
  ["spouse_money.steady", "Steady resources", "Tradition reads the houses of your spouse's wealth as well supported: a partner who tends to be careful and steady with money."],
  ["spouse_money.mixed", "Mixed", "The houses of your spouse's wealth are mixed: ups and downs that are shared and handled together."],
  ["spouse_money.effort", "Built with effort", "Tradition reads the houses of your spouse's wealth as needing effort: security that the two of you build together over time."],
  ["spouse_place.far", "Likely from farther away", "Your 7th lord leans to houses of distance, which tradition reads as a spouse from another town, state or background."],
  ["spouse_place.near", "Likely from closer to home", "Your 7th lord stays close to the houses of home, which tradition reads as a spouse from nearby or known circles."],
  ["spouse_place.either", "Could be near or far", "The signs are mixed, so your spouse could be from nearby or from farther away."],
  ["marriage_delay.some", "Some signs of taking time", "Your chart has some of the traditional signs that marriage comes a little later or after some waiting. Later often means steadier; this is not a denial."],
  ["marriage_delay.few", "Few signs of delay", "Your chart shows few of the traditional signs of delay in marriage."],
  ["govt_job.leans", "Leans towards public service", "A strong Sun and a supported 10th or 6th house point to government, public service or work with authority. Preparation and exams still decide."],
  ["govt_job.possible", "Possible, with effort", "Some signs of public service are there. A government job is possible with focused preparation; private work also suits you."],
  ["govt_job.other", "Other paths suit you more", "Your chart shows few of the traditional signs of government service; private work, business or your own path may suit you better. Effort can still open that door."],
  ["work_abroad.leans", "Signs of work abroad", "Your work house is linked with the houses of far lands, which tradition reads as chances to work abroad or with foreign companies."],
  ["work_abroad.less", "Work closer to home", "Your chart leans towards work in your own country, though foreign links through work can still come."],
  ["inheritance.signs", "Some signs of inheritance", "The house of inheritance is linked with the houses of wealth and land, which tradition reads as some support from family assets. Family matters decide, not the chart."],
  ["inheritance.few", "Few signs of inheritance", "Tradition reads your wealth as more self-made than inherited."],
  ["many_incomes.many", "More than one source", "Your house of gains is busy, which tradition reads as income from more than one source over life."],
  ["many_incomes.one", "One main source", "Tradition reads one main source of income, built steadily."],
  ["study_abroad.leans", "Signs of study abroad", "A study house is linked with the house of far lands: tradition reads chances to study abroad or far from home."],
  ["study_abroad.less", "Study closer to home", "Your chart leans towards studies in your own country."],
  ["scholarship.signs", "Signs of support for studies", "Your study houses are linked with the house of gains, which tradition reads as help, awards or scholarships for studies."],
  ["scholarship.few", "Few signs", "Few traditional signs of scholarships; your effort is the main support for your studies."],
  ["mental_peace.calm", "A steady mind", "A strong Moon and a well-supported 4th house point to a mind that finds its balance again after ups and downs."],
  ["mental_peace.mixed", "Mixed", "Some factors support peace of mind and some ask for care. Rest, routine and people you trust help."],
  ["mental_peace.care", "A mind that needs gentle care", "Tradition reads a sensitive Moon here: rest, routine, time in nature and talking to people you trust help a lot. If you feel low for long, please talk to a doctor or counsellor."],
  ["parents.mother.warm", "Mother: a warm bond", "The 4th house and the Moon are well supported: tradition reads a warm, caring bond with your mother."],
  ["parents.mother.mixed", "Mother: a bond with ups and downs", "The signs for your mother are mixed: closeness with some differences."],
  ["parents.mother.effort", "Mother: a bond that needs effort", "The signs for your mother ask for patience and effort from both sides."],
  ["parents.father.warm", "Father: a warm bond", "The 9th house and the Sun are well supported: tradition reads support and guidance from your father."],
  ["parents.father.mixed", "Father: a bond with ups and downs", "The signs for your father are mixed: respect with some differences."],
  ["parents.father.effort", "Father: a bond that needs effort", "The signs for your father ask for patience and understanding from both sides."],
  ["family_disputes.some", "Some signs of friction at home", "Strong planets on the family houses ask for patience at home. Tradition reads this as a call for calm talk, not a fate."],
  ["family_disputes.few", "Few signs of friction", "Your family houses show few traditional signs of disputes."],
  ["ancestral_property.signs", "Some signs of ancestral property", "Your houses of land and the father's side are linked, which tradition reads as some ancestral property or support."],
  ["ancestral_property.few", "Few signs", "Tradition reads your property as more likely to be your own making."],
  ["siblings.warm", "A warm bond with siblings", "The 3rd house and Mars are well supported: tradition reads siblings who stand by you."],
  ["siblings.mixed", "A mixed bond", "Closeness with some differences; tradition reads a bond that grows with time."],
  ["siblings.distance", "Some distance", "Tradition reads some distance or differences with siblings; patience and clear talk help."],
  ["settle_abroad.leans", "Signs of life abroad", "Your houses of home and far lands are linked, which tradition reads as a life, or a long part of it, away from the birthplace."],
  ["settle_abroad.less", "Roots closer to home", "Your chart leans towards a life near your roots, with travel rather than settling abroad."],
  ["return_home.home", "Pulled back towards home", "A strong 4th house keeps a pull towards your roots: tradition reads a return home, or close ties with it."],
  ["return_home.away", "Home may be made elsewhere", "Your 4th house leans away from the birthplace: tradition reads a home made in a new place."],
  ["return_home.either", "Either can happen", "The signs are mixed: you may keep one foot in each place."],
];

const SIGNS = [
  "Aries: an energetic, direct and independent partner who likes to lead.",
  "Taurus: a steady, loyal partner who values comfort, beauty and security.",
  "Gemini: a lively, talkative and curious partner who loves ideas.",
  "Cancer: a caring, homely partner who is close to family.",
  "Leo: a warm, proud and generous partner with a strong presence.",
  "Virgo: a practical, careful partner with an eye for detail.",
  "Libra: a graceful, fair-minded partner who values harmony.",
  "Scorpio: a deep, private and intense partner, loyal once trust is won.",
  "Sagittarius: an open, optimistic partner who loves learning and travel.",
  "Capricorn: a responsible, hard-working partner who plans for the long run.",
  "Aquarius: an original, friendly partner with broad interests.",
  "Pisces: a gentle, kind and imaginative partner with a spiritual side.",
];

type Planet = "sun" | "moon" | "mars" | "mercury" | "jupiter" | "venus" | "saturn" | "rahu" | "ketu";
const P: Planet[] = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn", "rahu", "ketu"];
const NAME: Record<Planet, string> = { sun: "Sun", moon: "Moon", mars: "Mars", mercury: "Mercury", jupiter: "Jupiter", venus: "Venus", saturn: "Saturn", rahu: "Rahu", ketu: "Ketu" };

const CAREER: Record<Planet, string> = {
  sun: "Government, administration, leadership roles, politics and medicine.",
  moon: "Caring work: nursing, hospitality, food, water and public-facing roles.",
  mars: "Engineering, the police and armed forces, sport, surgery, land and building.",
  mercury: "Business and trade, accounts, writing, media, IT and teaching.",
  jupiter: "Teaching, law, finance and banking, advice and religious work.",
  venus: "Arts, design, fashion, beauty, films and music, hotels and luxury goods.",
  saturn: "Steady service: engineering, mining, oil, labour and large organisations.",
  rahu: "Technology, foreign companies, aviation, research and new industries.",
  ketu: "Research, healing, spiritual work, coding and technical detail work.",
};
const STUDY: Record<Planet, string> = {
  sun: "Political science, administration, medicine and the sciences.",
  moon: "Nursing, psychology, hotel management, food science and languages.",
  mars: "Engineering, defence studies, sports science and surgery.",
  mercury: "Commerce, mathematics, computer science, languages and journalism.",
  jupiter: "Law, finance, education, philosophy and the humanities.",
  venus: "Fine arts, design, fashion, music, film and hospitality.",
  saturn: "Civil and mechanical engineering, geology, history and public policy.",
  rahu: "Technology, aviation, foreign languages, data and new fields.",
  ketu: "Research, mathematics, coding, medicine and spiritual studies.",
};
const BUSINESS: Record<Planet, string> = {
  sun: "Government contracts, medicines, gold and leadership-led ventures.",
  moon: "Food, dairy, water, hotels, travel and trade with the public.",
  mars: "Real estate, construction, machinery, sports goods and electricals.",
  mercury: "Trade and brokerage, publishing, IT, education and communication.",
  jupiter: "Finance, consulting, education, books and religious goods.",
  venus: "Fashion, beauty, jewellery, arts, entertainment and vehicles.",
  saturn: "Manufacturing, oil, iron, labour-based work and long-term trades.",
  rahu: "Technology, import and export, online business and new markets.",
  ketu: "Research-led work, healing, software and spiritual goods.",
};
const GIFT: Record<Planet, string> = {
  sun: "Confidence, leadership and a strong sense of self.",
  moon: "Care, feeling for people and a good memory.",
  mars: "Courage, energy and the drive to act.",
  mercury: "Quick thinking, words, numbers and humour.",
  jupiter: "Wisdom, teaching and a generous, hopeful outlook.",
  venus: "Taste, charm, art and a gift for harmony.",
  saturn: "Patience, discipline and staying power.",
  rahu: "Boldness with the new and unfamiliar.",
  ketu: "Insight, focus and a deep inner life.",
};
const GROWTH: Record<Planet, string> = {
  sun: "Confidence and self-worth grow with steady, honest effort.",
  moon: "Moods can swing; rest and routine help.",
  mars: "Anger or hurry can get in the way; pause before acting.",
  mercury: "Overthinking or scattered focus; one thing at a time helps.",
  jupiter: "Trusting your own wisdom, and not over-promising.",
  venus: "Balance in pleasures and relationships.",
  saturn: "Fear of delay; patience pays off late but surely.",
  rahu: "Restlessness and chasing too much at once.",
  ketu: "Feeling detached or unsure; grounding helps.",
};
const PURPOSE: Record<Planet, string> = {
  sun: "To lead with integrity and shine a light for others.",
  moon: "To care for and nourish people.",
  mars: "To protect, build and act with courage.",
  mercury: "To learn, share and connect people through words and ideas.",
  jupiter: "To teach, guide and grow in wisdom.",
  venus: "To create beauty, harmony and love.",
  saturn: "To serve patiently and carry responsibility well.",
  rahu: "To explore the new and break old limits.",
  ketu: "To turn inward and find what truly matters.",
};

export const ASK_RULES_EN: StarterText[] = [
  ...OUTCOMES.map(([k, a, b]) => t(`ask.rule.${k}`, a, b)),
  ...SIGNS.map((line, i) => t(`ask.spouse.sign.${i + 1}`, line.split(":")[0], line)),
  ...P.map((p) => t(`ask.field.career.${p}`, `${NAME[p]}: career fields`, CAREER[p])),
  ...P.map((p) => t(`ask.field.study.${p}`, `${NAME[p]}: fields of study`, STUDY[p])),
  ...P.map((p) => t(`ask.field.business.${p}`, `${NAME[p]}: kinds of business`, BUSINESS[p])),
  ...P.map((p) => t(`ask.gift.${p}`, `${NAME[p]}: a strength`, GIFT[p])),
  ...P.map((p) => t(`ask.growth.${p}`, `${NAME[p]}: room to grow`, GROWTH[p])),
  ...P.map((p) => t(`ask.purpose.${p}`, `${NAME[p]} as your soul planet`, PURPOSE[p])),
];
