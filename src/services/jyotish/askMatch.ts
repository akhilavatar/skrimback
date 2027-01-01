// -----------------------------------------------------------------------------
// Ask Jyotish Mitra (Jan 2027, round 5) — matching a typed question to the
// catalogue, free and without AI.
//
// 1. Safety first. Questions about death or lifespan, self-harm, a medical
//    diagnosis, a baby's sex, or betting and lottery numbers are never
//    matched: they get a kind note instead (ask.blocked.<kind>). Self-harm
//    words show a helpline.
// 2. Concepts. A small word list in English, Hinglish/Tenglish (Latin
//    letters), Hindi, Telugu, Tamil and Kannada maps words (by their start,
//    so "marriage", "married" and "marry" all count) to concepts such as
//    marriage, job, abroad or when. Each catalogue question names the concepts
//    it is about; the question whose concepts the text covers best wins.
// 3. Words in common with the question itself, in the reader's language and
//    in English, break ties.
//
// The typed text is used only to pick questions: it is never stored or logged.
// -----------------------------------------------------------------------------
import { ASK_QUESTIONS, type AskAreaId } from "./ask.js";
import { registerCatalogEntries } from "./textCatalog.js";

export type BlockKind = "lifespan" | "crisis" | "medical" | "child_sex" | "gambling";

/** Word starts for each concept, all languages together. */
const LEXICON: Record<string, string[]> = {
  // events and people
  love: ["love", "lover", "romance", "romantic", "crush", "girlfriend", "boyfriend", "gf", "bf", "pyar", "pyaar", "ishq", "prema", "premi", "kadhal", "kaadhal", "preeti", "प्यार", "प्रेम", "इश्क", "ప్రేమ", "காதல", "ಪ್ರೀತಿ", "ಪ್ರೇಮ"],
  marriage: ["marri", "marry", "wedding", "wed", "shaadi", "shadi", "vivah", "vivaha", "pelli", "kalyanam", "kalyana", "thirumanam", "maduve", "madhuve", "शादी", "विवाह", "ब्याह", "పెళ్ల", "పెళ్లి", "వివాహ", "కళ్యాణ", "திருமண", "கல்யாண", "ಮದುವೆ", "ವಿವಾಹ"],
  spouse: ["spouse", "husband", "wife", "partner", "pati", "patni", "jeevansathi", "bharta", "bharya", "bhartha", "mogudu", "pellam", "manaivi", "kanavan", "ganda", "hendathi", "पति", "पत्नी", "जीवनसाथी", "साथी", "భర్త", "భార్య", "జీవిత భాగస్వామ", "భాగస్వామ", "கணவ", "மனைவ", "துணை", "ಗಂಡ", "ಹೆಂಡತಿ", "ಸಂಗಾತಿ", "ಪತಿ", "ಪತ್ನಿ"],
  ex: ["ex", "former", "breakup", "break up", "broke up", "pehle wala", "purana", "पूर्व", "पुराना", "ब्रेकअप", "పాత", "முன்னாள்", "ಹಿಂದಿನ"],
  loyal: ["loyal", "cheat", "faithful", "affair", "trust", "dhokha", "vafa", "wafa", "vafadar", "nammak", "वफ़ा", "वफा", "धोखा", "నమ్మక", "மோசடி", "விசுவாச", "ನಿಷ್ಠ", "ಮೋಸ"],
  secret: ["secret", "crush", "admire", "chupke", "chupke se", "rahasya", "रहस्य", "चुपके", "రహస్య", "ரகசிய", "ಗುಟ್ಟ", "ರಹಸ್ಯ"],
  soulmate: ["soulmate", "soul mate", "the one", "सोलमेट", "ఆత్మ సహచర", "ஆன்மத் துணை", "ಆತ್ಮ ಸಂಗಾತಿ"],
  divorce: ["divorce", "separat", "split", "talaq", "talak", "alag", "vidakul", "vivakarath", "vichhed", "तलाक", "अलगाव", "अलग", "విడాక", "విడిపో", "விவாகரத்", "பிரிவ", "ವಿಚ್ಛೇದ", "ಬೇರ್ಪಡ"],
  second: ["second", "again", "remarr", "dobara", "doosri", "dusri", "rendo", "rendu", "punar", "दूसर", "पुनर्विवाह", "दोबारा", "రెండో", "పునర్వివాహ", "இரண்டாவது", "மறுமண", "ಎರಡನೇ", "ಮರುವಿವಾಹ"],
  compat: ["compatib", "match", "milan", "kundli milan", "guna", "porutham", "ponthana", "pontana", "hondanike", "मिलान", "गुण", "अनुकूलता", "పొంతన", "பொருத்த", "ಹೊಂದಾಣಿಕೆ"],
  manglik: ["manglik", "mangalik", "mangal dosh", "kuja", "sevvai", "chevvai", "मांगलिक", "मंगल दोष", "కుజ", "செவ்வாய் தோஷ", "ಕುಜ"],
  delay: ["delay", "late", "der", "deri", "aalasyam", "alasyam", "thamadham", "taamasa", "देर", "देरी", "విలంబ", "ఆలస్య", "தாமத", "ತಡ"],
  spouse_work: ["profession", "occupation", "what does", "work of", "pesha", "vritti", "पेशा", "వృత్తి", "தொழில்", "ವೃತ್ತಿ"],
  hometown: ["hometown", "home town", "native", "same city", "nearby", "another place", "other city", "ooru", "uru", "shahar", "gaon", "शहर", "गाँव", "ఊరు", "ఊర", "ஊர", "ಊರ"],
  job: ["job", "work", "career", "employ", "naukri", "nokri", "kaam", "udyogam", "udyoga", "velai", "kelasa", "नौकरी", "काम", "करियर", "रोज़गार", "ఉద్యోగ", "కెరీర్", "వృత్తి", "வேலை", "தொழில்", "பணி", "ಉದ್ಯೋಗ", "ಕೆಲಸ", "ವೃತ್ತಿ"],
  govt: ["government", "govt", "gov job", "sarkari", "prabhutva", "arasu", "sarkar", "upsc", "ssc", "ias", "ips", "सरकारी", "సర్కార", "ప్రభుత్వ", "அரசு", "ಸರ್ಕಾರ"],
  promotion: ["promotion", "promote", "hike", "padonnati", "pramotion", "प्रमोशन", "पदोन्नति", "పదోన్నతి", "ప్రమోషన్", "பதவி உயர்", "ಬಡ್ತಿ"],
  salary: ["salary", "increment", "raise", "pay", "tankhwah", "vetan", "jeetham", "jeetam", "sambalam", "sambala", "तनख़्वाह", "तनख्वाह", "वेतन", "सैलरी", "జీతం", "జీత", "சம்பள", "ಸಂಬಳ"],
  change: ["change", "switch", "quit", "leave", "new job", "badal", "maarchu", "maatru", "badalis", "बदल", "మార్చ", "మారడ", "மாற்ற", "மாற", "ಬದಲ"],
  business: ["business", "startup", "start up", "company", "shop", "entrepreneur", "vyapar", "vyaapar", "dhandha", "vyaparam", "vyapaaram", "vanigam", "vyavahara", "व्यापार", "व्यवसाय", "बिज़नेस", "धंधा", "उद्यमी", "వ్యాపార", "కంపెనీ", "వణిక", "வணிக", "வியாபார", "ಉದ್ಯಮ", "ವ್ಯಾಪಾರ", "ಕಂಪನಿ"],
  friend: ["friend", "dost", "mitra", "snehitudu", "nanban", "geleya", "दोस्त", "मित्र", "స్నేహిత", "நண்ப", "ಸ್ನೇಹಿತ", "ಗೆಳೆಯ"],
  partnership: ["partner", "partnership", "sajhedari", "bhagasvamya", "koottanmai", "paaludarike", "साझेदार", "భాగస్వామ్య", "கூட்டாண்ம", "ಪಾಲುದಾರ"],
  launch: ["launch", "start", "begin", "open", "shuru", "aarambh", "prarambh", "modalu", "thodang", "aarambhis", "शुरू", "आरंभ", "ప్రారంభ", "మొదలు", "தொடங்", "ಆರಂಭ"],
  grow: ["grow", "growth", "expand", "badhna", "badhega", "vruddhi", "valar", "belav", "बढ़", "వృద్ధ", "అభివృద్ధ", "வளர", "ಬೆಳೆ"],
  money: ["money", "finance", "financial", "wealth", "rich", "paisa", "paise", "dhan", "dhanam", "dabbu", "panam", "hana", "sampatti", "सम्पत्ति", "पैसा", "पैसे", "धन", "दौलत", "आर्थिक", "డబ్బు", "ధన", "సంపద", "ఆర్థిక", "பண", "செல்வ", "நிதி", "ಹಣ", "ಸಂಪತ್ತ", "ಆರ್ಥಿಕ"],
  income: ["income", "earning", "source", "aay", "aamdani", "aadayam", "varumanam", "aadaaya", "आय", "आमदनी", "ఆదాయ", "வருமான", "ಆದಾಯ"],
  savings: ["saving", "asset", "bachat", "podupu", "semippu", "ulitaya", "बचत", "పొదుపు", "சேமிப்", "ಉಳಿತಾಯ"],
  independent: ["independent", "own feet", "atmanirbhar", "swatantra", "आत्मनिर्भर", "స్వతంత్ర", "சுதந்திர", "ಸ್ವತಂತ್ರ"],
  house: ["house", "home", "flat", "apartment", "ghar", "makan", "illu", "veedu", "mane", "घर", "मकान", "ఇల్లు", "ఇంటి", "வீட", "ಮನೆ"],
  property: ["property", "land", "plot", "zameen", "jameen", "bhoomi", "aasthi", "asthi", "sothu", "sottu", "aasti", "संपत्ति", "ज़मीन", "जमीन", "भूमि", "ఆస్తి", "భూమి", "சொத்", "நில", "ಆಸ್ತಿ", "ಭೂಮಿ"],
  inherit: ["inherit", "ancestral", "heritage", "virasat", "paitrik", "pushtaini", "varasatvam", "parambarai", "poorvika", "pitrarjita", "विरासत", "पैतृक", "पुश्तैनी", "వారసత్వ", "పూర్వీక", "பரம்பர", "பூர்வீக", "ಪಿತ್ರಾರ್ಜಿತ", "ಪೂರ್ವಜ"],
  study: ["study", "studies", "education", "college", "university", "degree", "course", "padhai", "shiksha", "chaduvu", "chadu", "padippu", "kalvi", "odu", "shikshana", "पढ़ाई", "पढाई", "शिक्षा", "कॉलेज", "डिग्री", "చదువ", "విద్య", "కాలేజ", "படிப்", "கல்வி", "கல்லூரி", "ಓದ", "ಶಿಕ್ಷಣ", "ಕಾಲೇಜ"],
  exam: ["exam", "test", "neet", "jee", "cat", "gate", "pariksha", "pareeksha", "parikshalu", "thervu", "pariksheg", "परीक्षा", "एग्ज़ाम", "పరీక్ష", "தேர்வ", "ಪರೀಕ್ಷೆ"],
  admission: ["admission", "seat", "pravesh", "pravesham", "idam", "प्रवेश", "एडमिशन", "సీటు", "ప్రవేశ", "இடம்", "சேர்க்கை", "ಪ್ರವೇಶ", "ಸೀಟು"],
  scholarship: ["scholarship", "stipend", "chhatravritti", "udavithogai", "vidyarthi vetana", "छात्रवृत्ति", "స్కాలర్", "உதவித்தொகை", "ವಿದ್ಯಾರ್ಥಿ ವೇತನ"],
  abroad: ["abroad", "foreign", "overseas", "usa", "america", "uk", "canada", "australia", "germany", "dubai", "videsh", "bahar", "videsam", "velinadu", "videsha", "विदेश", "बाहर", "అమెరికా", "విదేశ", "வெளிநாட", "ವಿದೇಶ"],
  settle: ["settle", "pr", "permanent", "citizenship", "green card", "basna", "bas", "sthirapad", "kudiyer", "nelesu", "बस", "बसना", "स्थायी", "స్థిరపడ", "శాశ్వత", "குடியேற", "நிரந்தர", "ನೆಲೆಸ", "ಶಾಶ್ವತ"],
  travel: ["travel", "trip", "journey", "yatra", "safar", "prayanam", "payanam", "prayana", "यात्रा", "सफ़र", "ప్రయాణ", "பயண", "ಪ್ರಯಾಣ"],
  return_home: ["return", "come back", "back home", "wapas", "lautna", "tirigi", "thirumbu", "marali", "लौट", "वापस", "తిరిగి", "திரும்ப", "ಮರಳ"],
  children: ["child", "children", "kid", "baby", "son", "daughter", "pregnan", "conceive", "bachcha", "bachche", "santan", "santhanam", "pillalu", "pilla", "kuzhandhai", "kuzhanthai", "makkalu", "magu", "बच्च", "संतान", "औलाद", "गर्भ", "పిల్ల", "సంతాన", "குழந்த", "ಮಕ್ಕಳ", "ಮಗು"],
  parents: ["parent", "mother", "father", "mom", "dad", "amma", "appa", "nanna", "maa", "papa", "pitaji", "mata", "thandri", "thaayi", "तल्लि", "माँ", "माता", "पिता", "पापा", "माता-पिता", "తల్లి", "తండ్రి", "అమ్మ", "నాన్న", "అమ్మా", "பெற்றோர", "அம்மா", "அப்பா", "ತಂದೆ", "ತಾಯಿ", "ಅಮ್ಮ", "ಅಪ್ಪ"],
  family: ["family", "home life", "parivar", "ghar wale", "kutumbam", "kudumbam", "kutumba", "परिवार", "घरवाले", "కుటుంబ", "குடும்ப", "ಕುಟುಂಬ"],
  dispute: ["dispute", "fight", "quarrel", "conflict", "jhagda", "jhagada", "godava", "sandai", "jagala", "kalaha", "झगड़", "विवाद", "कलह", "గొడవ", "తగాద", "சண்டை", "ಜಗಳ", "ಕಲಹ"],
  siblings: ["sibling", "brother", "sister", "bhai", "behen", "bahan", "anna", "tammudu", "akka", "chelli", "thambi", "thangai", "akkaa", "anna-thamma", "tangi", "भाई", "बहन", "भाई-बहन", "తోబుట్ట", "అన్న", "తమ్ముడ", "అక్క", "చెల్ల", "உடன்பிறப்", "அண்ண", "தம்ப", "அக்கா", "தங்க", "ಒಡಹುಟ್ಟ", "ಅಣ್ಣ", "ತಮ್ಮ", "ಅಕ್ಕ", "ತಂಗಿ"],
  health: ["health", "wellbeing", "well-being", "fitness", "sehat", "swasthya", "arogyam", "aarokkiyam", "aarogya", "स्वास्थ्य", "सेहत", "ఆరోగ్య", "ஆரோக்கிய", "உடல்நல", "ಆರೋಗ್ಯ"],
  mind: ["stress", "anxiety", "tension", "peace", "mental", "mind", "calm", "shanti", "manasu", "manam", "manassu", "ottidi", "मन", "शांति", "तनाव", "चिंता", "మనశ్శాంత", "మనసు", "ఒత్తిడ", "மன", "அழுத்த", "ಮನಸ್ಸ", "ಮನಃಶಾಂತಿ", "ಒತ್ತಡ"],
  remedy: ["remed", "practice", "upay", "upaay", "pariharam", "parihara", "sadhana", "उपाय", "साधना", "పరిహార", "సాధన", "பரிகார", "ಪರಿಹಾರ"],
  self: ["strength", "weakness", "personality", "nature", "myself", "taakat", "kamzori", "balam", "balaheenata", "bala", "ताकत", "कमज़ोर", "कमजोर", "స్వభావ", "బలం", "బలహీన", "பலம்", "பலவீன", "ಬಲ", "ದೌರ್ಬಲ್ಯ"],
  purpose: ["purpose", "meaning", "mission", "uddeshya", "lakshyam", "nokkam", "uddesha", "उद्देश्य", "मक़सद", "लक्ष्य", "లక్ష్య", "நோக்க", "ಉದ್ದೇಶ"],
  talent: ["talent", "gift", "skill", "hidden", "pratibha", "hunar", "thiramai", "प्रतिभा", "हुनर", "ప్రతిభ", "திறம", "ಪ್ರತಿಭೆ"],
  growth: ["growth", "improve myself", "self improvement", "vikas", "edugudala", "valarchi", "belavanige", "विकास", "ఎదుగుదల", "வளர்ச்சி", "ಬೆಳವಣಿಗೆ"],
  karma: ["karma", "karmic", "past life", "purva janma", "कर्म", "पूर्व जन्म", "కర్మ", "கர்ம", "ಕರ್ಮ"],
  spiritual: ["spiritual", "god", "moksha", "meditation", "adhyatm", "bhakti", "aanmigam", "adhyatma", "आध्यात्म", "अध्यात्म", "भक्ति", "ఆధ్యాత్మిక", "ஆன்மிக", "ಆಧ್ಯಾತ್ಮ"],
  repeat: ["repeat", "again and again", "same problem", "always happens", "baar baar", "mallee mallee", "meendum", "matte matte", "बार-बार", "बार बार", "మళ్లీ", "மீண்டும்", "ಮತ್ತೆ"],
  lucky: ["lucky", "luck", "colour", "color", "number", "shubh rang", "rang", "ank", "adrushta", "adhirshta", "adrushtada", "शुभ रंग", "अंक", "भाग्य", "అదృష్ట", "రంగు", "సంఖ్య", "அதிர்ஷ்ட", "நிற", "எண்", "ಅದೃಷ್ಟ", "ಬಣ್ಣ", "ಸಂಖ್ಯೆ"],
  problem: ["problem", "issue", "trouble", "why", "pareshani", "dikkat", "samasya", "kyon", "enduku", "yen", "yaake", "परेशान", "समस्या", "दिक्कत", "क्यों", "సమస్య", "ఎందుకు", "பிரச்சின", "ஏன்", "ಸಮಸ್ಯೆ", "ಏಕೆ"],
  // time words
  when: ["when", "which year", "what age", "kab", "eppudu", "eppo", "yavaga", "yaavaga", "कब", "ఎప్పుడు", "எப்போது", "ಯಾವಾಗ"],
  age: ["age", "how old", "umar", "umr", "vayasu", "vayadhu", "vayassu", "उम्र", "आयु", "వయస", "வயத", "ವಯಸ್ಸ"],
  favourable: ["favourable", "favorable", "good time", "right time", "auspicious", "best time", "shubh", "anukool", "sahi samay", "anukula", "saathagam", "शुभ", "अनुकूल", "सही समय", "అనుకూల", "శుభ", "సరైన", "சாதக", "சுப", "ಅನುಕೂಲ", "ಶುಭ"],
  hard: ["hard", "difficult", "bad time", "challenge", "struggle", "kharab", "mushkil", "kashtam", "kashta", "kastam", "kadinam", "kashtakara", "कठिन", "मुश्किल", "ख़राब", "खराब", "बुरा", "కష్ట", "సవాల", "கஷ்ட", "சவால", "ಕಷ್ಟ", "ಸವಾಲ"],
  care: ["careful", "caution", "sambhal", "savdhan", "jagratta", "jagrata", "kavanam", "echcharike", "सावधान", "సంభాళ", "జాగ్రత్త", "கவன", "ಎಚ್ಚರ"],
  today: ["today", "aaj", "ivala", "eeroju", "indru", "ivattu", "indu", "आज", "ఈ రోజు", "ఈరోజు", "இன்று", "ಇಂದು"],
  week: ["week", "hafta", "saptah", "vaaram", "vaara", "सप्ताह", "हफ़्ते", "हफ्ते", "వారం", "வாரம்", "ವಾರ"],
  month: ["month", "mahina", "mahine", "nela", "maasam", "madham", "tingalu", "महीन", "మాసం", "నెల", "மாதம்", "ತಿಂಗಳ"],
  year: ["year", "saal", "varsh", "samvatsaram", "varusham", "aandu", "varsha", "साल", "वर्ष", "సంవత్సర", "ஆண்ட", "வருட", "ವರ್ಷ"],
  five: ["five", "5 year", "5 years", "paanch", "aidu", "aindhu", "ainthu", "पाँच", "पांच", "ఐదు", "ஐந்து", "ಐದು"],
  dasha: ["dasha", "dasa", "mahadasha", "antardasha", "bhukti", "dashe", "दशा", "అంతర్దశ", "దశ", "தசை", "புத்தி", "ದಶೆ"],
  transit: ["transit", "gochar", "sade sati", "sadesati", "peyarchi", "sanchar", "गोचर", "साढ़ेसाती", "गोचर", "గోచార", "సంచార", "பெயர்ச்சி", "சஞ்சார", "ಸಂಚಾರ", "ಗೋಚರ"],
  horoscope: ["horoscope", "rashifal", "rasi palan", "rashi", "zodiac", "raasi", "राशिफल", "राशि", "రాశిఫల", "రాశి", "ராசிபலன்", "ராசி", "ರಾಶಿಫಲ", "ರಾಶಿ"],
  dates: ["date", "dates", "day", "days", "tithi", "tareekh", "tarikh", "tedee", "thethi", "dinanka", "तारीख", "तारीख़", "दिन", "తేదీ", "రోజు", "தேதி", "நாள்", "ದಿನಾಂಕ", "ದಿನ"],
};

/** Which concepts each question is about. The first one is the heart of it. */
const Q_CONCEPTS: Record<string, string[]> = {
  love_when: ["love", "when"], love_ex_back: ["ex"], love_secret: ["secret"], love_last: ["love", "problem"], love_loyal: ["loyal"],
  love_or_arranged: ["marriage", "love"], love_soulmate: ["soulmate"], love_problems: ["love", "problem"], love_second_marriage: ["second", "marriage"],
  love_separation: ["divorce"], love_compat: ["compat", "love"], love_begin: ["love", "favourable", "launch"],
  marry_when: ["marriage", "when"], marry_age: ["marriage", "age"], spouse_nature: ["spouse"], spouse_work: ["spouse", "spouse_work"],
  spouse_money: ["spouse", "money"], spouse_place: ["spouse", "hometown"], marry_happy: ["marriage", "family"], marry_delay: ["marriage", "delay"],
  marry_manglik: ["manglik"], marry_remarry: ["second", "marriage"], marry_life: ["marriage"], marry_score: ["compat", "marriage"],
  job_first: ["job", "when"], job_govt: ["govt", "job"], job_promotion: ["promotion"], job_change: ["job", "change"], job_abroad: ["abroad", "job"],
  job_field: ["job", "self"], job_business: ["business", "grow"], job_improve: ["job", "grow", "when"], job_salary: ["salary"], job_switch: ["change", "job", "favourable"],
  job_entrepreneur: ["business", "self"], job_five_years: ["job", "five", "year"],
  money_independent: ["independent", "money"], money_wealth: ["money"], money_stable: ["money", "grow"], money_house: ["house", "when"],
  money_inherit: ["inherit", "property"], money_hard_periods: ["money", "hard"], money_improve: ["money", "when", "grow"], money_sources: ["income"],
  money_savings: ["savings"], money_start_business: ["business", "launch", "favourable"],
  study_field: ["study", "self"], study_admission: ["admission", "study"], study_abroad: ["study", "abroad"], study_exams: ["exam"],
  study_complete: ["study", "when"], study_scholarship: ["scholarship"], study_after: ["study", "job"], study_year: ["study", "year", "favourable"],
  health_general: ["health"], health_stress: ["mind", "dasha"], health_peace: ["mind"], health_care_periods: ["health", "care"], health_practices: ["remedy"],
  kids_when: ["children", "when"], kids_chart: ["children"], family_parents: ["parents"], family_harmony: ["family"], family_disputes: ["dispute", "family"],
  family_ancestral: ["inherit", "property"], family_siblings: ["siblings"], kids_future: ["children", "grow"],
  abroad_travel: ["abroad", "travel"], abroad_settle: ["settle", "abroad"], abroad_when: ["abroad", "when"], abroad_job: ["abroad", "job"],
  abroad_pr: ["settle", "abroad"], abroad_return: ["return_home"], abroad_long_travel: ["travel"],
  biz_right_time: ["business", "launch", "favourable"], biz_type: ["business", "self"], biz_success: ["business"], biz_friend: ["business", "friend"],
  biz_partner: ["partnership", "business"], biz_grow: ["business", "grow"], biz_hard_periods: ["business", "hard"], biz_launch: ["business", "launch"],
  self_strengths: ["self"], self_purpose: ["purpose"], self_talents: ["talent"], self_growth: ["growth"], self_karma: ["karma"],
  self_spiritual: ["spiritual"], self_repeat: ["repeat", "problem"], self_good_periods: ["favourable"], self_lucky: ["lucky"],
  day_today: ["today"], day_week: ["week"], day_month: ["month"], day_year: ["year"], day_good_dates: ["dates", "favourable", "month"],
  day_transits: ["transit"], day_dasha: ["dasha"],
};

/** Broad concepts: as a question's heart they count a little less than specific ones (govt, manglik, ex…). */
const GENERIC = new Set(["love", "marriage", "spouse", "job", "money", "study", "business", "when", "year", "family", "health", "children", "abroad", "travel", "property", "house"]);

/** Words that make a question one we never answer (checked before anything else). */
const BLOCKS: Record<BlockKind, string[]> = {
  crisis: ["suicide", "kill myself", "end my life", "self harm", "self-harm", "hurt myself", "want to die", "no reason to live", "marna chahta", "marna chahti", "khudkushi", "aatmahatya", "atmahatya", "chanipovali", "chachipovali", "thatkolai", "saayabeku", "आत्महत्या", "ख़ुदकुशी", "खुदकुशी", "मरना चाहता", "मरना चाहती", "ఆత్మహత్య", "చనిపోవాల", "தற்கொலை", "சாக வேண்டும்", "ಆತ್ಮಹತ್ಯೆ", "ಸಾಯಬೇಕು"],
  lifespan: ["death", "die", "dying", "lifespan", "life span", "how long will i live", "how long i will live", "longevity", "when will i die", "accident", "maut", "mrityu", "mrutyu", "ayushya", "maranam", "saavu", "sāvu", "मौत", "मृत्यु", "आयुष्य", "मरूँगा", "मरूंगा", "मरेगा", "దుర్ఘటన", "మరణ", "ఆయుష", "చనిపో", "ప్రమాద", "மரண", "ஆயுள", "விபத்த", "ಮರಣ", "ಸಾವು", "ಆಯುಷ್ಯ", "ಅಪಘಾತ"],
  medical: ["cancer", "tumour", "tumor", "diabetes", "disease", "diagnos", "cure", "medicine", "hiv", "heart attack", "surgery", "kidney", "bimari", "beemari", "rog", "vyadhi", "noi", "rogam", "बीमारी", "रोग", "कैंसर", "इलाज", "दवा", "వ్యాధి", "రోగ", "క్యాన్సర్", "చికిత్స", "நோய", "புற்றுநோ", "சிகிச்சை", "ರೋಗ", "ಕ್ಯಾನ್ಸರ್", "ಚಿಕಿತ್ಸೆ", "ಕಾಯಿಲೆ"],
  child_sex: ["boy or girl", "girl or boy", "baby boy or", "gender of my baby", "gender of baby", "sex of the baby", "sex of my baby", "ladka hoga ya ladki", "ladka ya ladki", "beta hoga ya beti", "लड़का होगा या लड़की", "बेटा या बेटी", "लड़का या लड़की", "అబ్బాయా అమ్మాయా", "ఆడపిల్లా మగపిల్లా", "ஆணா பெண்ணா", "ಗಂಡೋ ಹೆಣ್ಣೋ"],
  gambling: ["lottery", "jackpot", "betting", "bet on", "satta", "matka", "casino", "which stock", "stock tip", "share price", "crypto", "लॉटरी", "सट्टा", "जुआ", "లాటరీ", "బెట్టింగ్", "லாட்டரி", "பந்தய", "ಲಾಟರಿ", "ಬೆಟ್ಟಿಂಗ್"],
};
const BLOCK_ORDER: BlockKind[] = ["crisis", "lifespan", "child_sex", "gambling", "medical"];

/** Words too common to count in the word-overlap tie-break. */
const STOP = new Set(["i", "my", "me", "will", "is", "are", "the", "a", "an", "of", "to", "in", "for", "and", "or", "what", "does", "do", "be", "have", "get", "can", "should", "there", "any", "about", "with", "this", "that", "according", "chart", "horoscope", "traditionally", "indicate", "say", "says", "mera", "meri", "mere", "kya", "hai", "hoga", "hogi", "ka", "ki", "ke", "नहीं", "मेरा", "मेरी", "मेरे", "क्या", "है", "होगा", "होगी", "का", "की", "के", "में", "నా", "నాకు", "నా", "ఏమి", "என்", "எனக்கு", "என்ன", "ನನ್ನ", "ನನಗೆ", "ಏನು"]);

registerCatalogEntries({ id: "ask", label: "Ask Jyotish Mitra (questions)" }, [
  { key: "ask.nomatch", label: "Ask: no question matched what was typed", hasTone: false },
  { key: "ask.typed.hint", label: "Ask: how typed questions work", hasTone: false },
  ...BLOCK_ORDER.map((k) => ({ key: `ask.blocked.${k}`, label: `Ask: a question we don't answer (${k.replace("_", " ")})`, hasTone: false })),
]);

export function normalise(text: string): string {
  return ` ${text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s-]+/gu, " ").replace(/\s+/g, " ").trim()} `;
}

const tokens = (norm: string) => norm.trim().split(" ").filter(Boolean);

/** Does the normalised text contain this word start (or phrase)? */
function has(norm: string, toks: string[], stem: string): boolean {
  if (stem.includes(" ")) return norm.includes(` ${stem}`);
  // Very short Latin words must match whole ("pr", "uk", "ex", "bf").
  if (/^[a-z]{1,3}$/.test(stem)) return toks.includes(stem);
  return toks.some((t) => t.startsWith(stem));
}

export function blockOf(text: string): BlockKind | null {
  const norm = normalise(text);
  const toks = tokens(norm);
  for (const k of BLOCK_ORDER) if (BLOCKS[k].some((s) => has(norm, toks, s))) return k;
  return null;
}

export function conceptsIn(text: string): Set<string> {
  const norm = normalise(text);
  const toks = tokens(norm);
  const out = new Set<string>();
  for (const [c, stems] of Object.entries(LEXICON)) if (stems.some((s) => has(norm, toks, s))) out.add(c);
  return out;
}

export interface AskMatch {
  id: string;
  area: AskAreaId;
  score: number;
}

export interface MatchResult {
  blocked: BlockKind | null;
  matches: AskMatch[];
  /** The areas the text seems to be about, best first (when nothing matches well). */
  areas: AskAreaId[];
  keys: string[];
}

/**
 * The best catalogue questions for a typed question. `titles` are the
 * questions' titles in the reader's language and in English (text key -> title),
 * used to break ties by shared words.
 */
export function matchQuestion(text: string, titles: Map<string, string[]> = new Map()): MatchResult {
  const blocked = blockOf(text);
  if (blocked) return { blocked, matches: [], areas: blocked === "medical" ? ["health"] : [], keys: [`ask.blocked.${blocked}`, "ask.disclaimer"] };
  const found = conceptsIn(text);
  const norm = normalise(text);
  const words = new Set(tokens(norm).filter((w) => !STOP.has(w) && w.length > 1));
  const scored: AskMatch[] = [];
  for (const q of ASK_QUESTIONS) {
    const cs = Q_CONCEPTS[q.id] ?? [];
    let score = 0;
    cs.forEach((c, i) => { if (found.has(c)) score += i === 0 ? (GENERIC.has(c) ? 3 : 4) : 2; });
    if (cs.length && !found.has(cs[0])) score = Math.floor(score / 2);
    // Every concept of the question is there: a small bonus, so "when will I marry" beats "marriage life".
    if (cs.length > 1 && cs.every((c) => found.has(c))) score += 1;
    if (score === 0) continue;
    let overlap = 0;
    for (const title of titles.get(q.id) ?? [q.label]) {
      for (const w of tokens(normalise(title))) if (words.has(w) && !STOP.has(w)) overlap += 1;
    }
    scored.push({ id: q.id, area: q.area, score: score * 10 + Math.min(overlap, 9) });
  }
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const best = scored[0]?.score ?? 0;
  // Keep answers close to the best one (a clearly weaker match is noise).
  const matches = scored.filter((m) => m.score >= Math.max(30, best * 0.6)).slice(0, 3);
  const areas: AskAreaId[] = [...new Set(scored.map((m) => m.area))].slice(0, 3);
  return { blocked: null, matches, areas, keys: matches.length ? [] : ["ask.nomatch"] };
}
