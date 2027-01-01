// Ask Jyotish Mitra round 6 (Jan 2027): texts for the extra reports. English
// for everything; the report headings in Hindi, Telugu, Tamil and Kannada
// (machine-drafted, a native speaker should check them). Yantra, pooja and
// temple lists stay English for now (temple names are proper names); yantra
// and pooja lines have Indian-language drafts.
import type { StarterText } from "./types.js";

const t = (key: string, title: string, simple: string): StarterText => ({ key, title, simple, detail: null, tone: null });
type Row = [string, string, string];

const EN: Row[] = [
  ["more.vargas", "Divisional charts", "Each divisional chart looks at one part of life more closely. A planet in its own or exalted sign there is strong for that part of life; a Vargottama planet (the same sign as in the birth chart) is steady and reliable. These charts depend on an exact birth time."],
  ["more.shani", "Saturn (Shani) report", "Saturn is the planet of time, patience and steady work. It rewards effort that is honest and patient, often late but surely. Its long stays near your Moon (Sade Sati and Dhaiya) are periods for discipline and care, not bad-luck sentences."],
  ["more.shani.shrapit", "Saturn with Rahu", "Saturn and Rahu sit together in your chart, which some traditions call Shrapit. Read it as a call for patience, honesty and service; steady routines and kindness are the traditional remedies."],
  ["more.family", "Family report", "Your bonds with your mother, father and siblings, the harmony of your home and any ancestral support, read from the family houses."],
  ["more.purpose", "Life purpose report", "Your soul planet (Atmakaraka), your strongest planets and your gifts, read as a direction for growth, not a fixed fate."],
  ["more.five_years", "The next five years", "Year by year: the running dasha, where Jupiter and Saturn move from your Moon, and whether the year leans supportive, mixed or challenging."],
  ["more.returns", "Planet returns", "A planet returns when it comes back to the sign it was in at your birth. Tradition sees these as turning points that renew what the planet stands for."],
  ["more.returns.jupiter", "Jupiter return", "About every 12 years Jupiter comes back to its birth sign: a time for growth, learning, faith and new beginnings."],
  ["more.returns.saturn", "Saturn return", "About every 29 to 30 years Saturn comes back to its birth sign: a time of taking stock, responsibility and building something lasting."],
  ["more.remedies", "Yantra, pooja and temple", "Traditional ways to honour the planets that need support in your chart. They are acts of faith and focus, never a purchase that changes fate: don't pay large sums for any remedy."],
];

type P = "sun" | "moon" | "mars" | "mercury" | "jupiter" | "venus" | "saturn" | "rahu" | "ketu";
const NAME: Record<P, string> = { sun: "Sun", moon: "Moon", mars: "Mars", mercury: "Mercury", jupiter: "Jupiter", venus: "Venus", saturn: "Saturn", rahu: "Rahu", ketu: "Ketu" };
const YANTRA: Record<P, string> = {
  sun: "Surya Yantra, kept facing east and honoured on Sunday mornings.",
  moon: "Chandra Yantra, honoured on Monday evenings.",
  mars: "Mangal Yantra, honoured on Tuesdays.",
  mercury: "Budh Yantra, honoured on Wednesdays.",
  jupiter: "Guru (Brihaspati) Yantra, honoured on Thursdays.",
  venus: "Shukra Yantra, honoured on Fridays.",
  saturn: "Shani Yantra, honoured on Saturdays.",
  rahu: "Rahu Yantra, honoured on Saturdays.",
  ketu: "Ketu Yantra, honoured on Tuesdays.",
};
const POOJA: Record<P, string> = {
  sun: "Surya Namaskar and water offered to the rising Sun; the Aditya Hridayam on Sundays.",
  moon: "Worship of Lord Shiva or the Mother on Mondays; milk or water offered at a Shiva temple.",
  mars: "Prayers to Lord Hanuman or Lord Murugan (Kartikeya) on Tuesdays.",
  mercury: "Worship of Lord Vishnu or Lord Ganesha on Wednesdays.",
  jupiter: "Prayers to Guru (Dakshinamurthy) or Lord Vishnu on Thursdays; respect for teachers.",
  venus: "Worship of Goddess Lakshmi on Fridays.",
  saturn: "A sesame-oil lamp on Saturdays; prayers to Lord Shani or Lord Hanuman; service to those in need.",
  rahu: "Worship of Goddess Durga; the Durga Saptashati or Rahu mantra on Saturdays.",
  ketu: "Worship of Lord Ganesha; the Ketu mantra on Tuesdays.",
};
const TEMPLE: Record<P, string> = {
  sun: "Suryanar Kovil near Kumbakonam (Tamil Nadu), or the Sun shrine at any Navagraha temple; the Konark Sun Temple is a place of pilgrimage.",
  moon: "Thingalur (Kailasanathar temple) near Thanjavur, or the Moon shrine at any Navagraha temple.",
  mars: "Vaitheeswaran Koil near Sirkazhi, or the Mars shrine at any Navagraha temple.",
  mercury: "Thiruvenkadu (Swetharanyeswarar temple) near Sirkazhi, or the Mercury shrine at any Navagraha temple.",
  jupiter: "Alangudi (Apatsahayesvarar temple) near Kumbakonam, or the Jupiter shrine at any Navagraha temple.",
  venus: "Kanjanur (Agniswarar temple) near Kumbakonam, or the Venus shrine at any Navagraha temple.",
  saturn: "Thirunallar (Dharbaranyeswarar temple) near Karaikal, or Shani Shingnapur in Maharashtra, or the Saturn shrine at any Navagraha temple.",
  rahu: "Thirunageswaram (Naganathaswamy temple) near Kumbakonam, or Sri Kalahasti in Andhra Pradesh, or the Rahu shrine at any Navagraha temple.",
  ketu: "Keezhaperumpallam (Naganathaswamy temple) near Poompuhar, or Sri Kalahasti, or the Ketu shrine at any Navagraha temple.",
};

const HEADINGS: Record<string, Array<[string, string]>> = {
  hi: [["विभाजन कुंडलियाँ", "हर विभाजन कुंडली जीवन के एक हिस्से को पास से देखती है। वहाँ अपनी या उच्च राशि में ग्रह उस हिस्से के लिए बलवान है; वर्गोत्तम ग्रह स्थिर और भरोसेमंद है।"], ["शनि रिपोर्ट", "शनि समय, धैर्य और लगातार मेहनत का ग्रह है; ईमानदार मेहनत का फल देर से पर पक्का देता है। साढ़ेसाती और ढैय्या अनुशासन और देखभाल के समय हैं, दुर्भाग्य नहीं।"], ["शनि और राहु साथ", "कुंडली में शनि और राहु साथ हैं, जिसे कुछ परंपराएँ श्रापित कहती हैं। इसे धैर्य, ईमानदारी और सेवा का संकेत मानें।"], ["परिवार रिपोर्ट", "माता, पिता और भाई-बहनों से आपका संबंध, घर का सामंजस्य और पैतृक सहारा।"], ["जीवन उद्देश्य रिपोर्ट", "आपका आत्मकारक, सबसे बलवान ग्रह और गुण, विकास की दिशा के रूप में।"], ["अगले पाँच वर्ष", "वर्ष-दर-वर्ष: चल रही दशा, चंद्र से गुरु और शनि की स्थिति, और वर्ष का झुकाव।"], ["ग्रहों की वापसी", "जब कोई ग्रह जन्म की राशि में लौटता है, परंपरा इसे नए मोड़ के रूप में देखती है।"], ["गुरु की वापसी", "लगभग हर 12 वर्ष में: विकास, शिक्षा, आस्था और नई शुरुआत का समय।"], ["शनि की वापसी", "लगभग हर 29-30 वर्ष में: आत्म-मूल्यांकन, ज़िम्मेदारी और कुछ स्थायी बनाने का समय।"], ["यंत्र, पूजा और मंदिर", "सहारा माँगने वाले ग्रहों के पारंपरिक उपाय। ये आस्था के कार्य हैं, भाग्य बदलने वाली ख़रीद नहीं: किसी उपाय पर बड़ी रकम न दें।"]],
  te: [["విభాగ చక్రాలు", "ప్రతి విభాగ చక్రం జీవితంలో ఒక భాగాన్ని దగ్గరగా చూస్తుంది. అక్కడ స్వక్షేత్ర లేదా ఉచ్చ గ్రహం ఆ భాగానికి బలం; వర్గోత్తమ గ్రహం స్థిరమైనది."], ["శని నివేదిక", "శని కాలం, ఓపిక, నిరంతర కృషి గ్రహం; నిజాయితీ కృషికి ఆలస్యంగానైనా ఖచ్చితంగా ఫలం ఇస్తాడు. ఏలినాటి శని, అష్టమ/అర్ధాష్టమ శని క్రమశిక్షణ కాలాలు, దురదృష్టం కాదు."], ["శని, రాహువు కలిసి", "జాతకంలో శని, రాహువు కలిసి ఉన్నారు; కొన్ని సంప్రదాయాలు దీన్ని శాపిత అంటాయి. దీన్ని ఓపిక, నిజాయితీ, సేవకు సూచనగా చదవండి."], ["కుటుంబ నివేదిక", "తల్లి, తండ్రి, తోబుట్టువులతో బంధం, ఇంటి సామరస్యం, పూర్వీకుల సహాయం."], ["జీవిత లక్ష్య నివేదిక", "మీ ఆత్మకారకుడు, బలమైన గ్రహాలు, ప్రతిభలు, ఎదుగుదల దిశగా."], ["వచ్చే ఐదేళ్లు", "సంవత్సరం వారీగా: నడుస్తున్న దశ, చంద్రుడి నుండి గురు, శని స్థానం, సంవత్సరపు ధోరణి."], ["గ్రహాల పునరాగమనం", "ఒక గ్రహం జన్మ రాశికి తిరిగి వచ్చినప్పుడు సంప్రదాయం దాన్ని కొత్త మలుపుగా చూస్తుంది."], ["గురు పునరాగమనం", "సుమారు ప్రతి 12 ఏళ్లకు: ఎదుగుదల, విద్య, విశ్వాసం, కొత్త ఆరంభాల కాలం."], ["శని పునరాగమనం", "సుమారు ప్రతి 29-30 ఏళ్లకు: ఆత్మపరిశీలన, బాధ్యత, శాశ్వతమైనది నిర్మించే కాలం."], ["యంత్రం, పూజ, ఆలయం", "సహాయం కావాల్సిన గ్రహాలకు సంప్రదాయ పరిహారాలు. ఇవి విశ్వాస కార్యాలు, విధిని మార్చే కొనుగోలు కాదు: ఏ పరిహారానికీ పెద్ద మొత్తం చెల్లించవద్దు."]],
  ta: [["பிரிவு ஜாதகங்கள்", "ஒவ்வொரு பிரிவு ஜாதகமும் வாழ்வின் ஒரு பகுதியை நெருக்கமாகப் பார்க்கிறது. அங்கு ஆட்சி அல்லது உச்சத்தில் உள்ள கிரகம் அந்தப் பகுதிக்கு வலிமை; வர்கோத்தம கிரகம் நிலையானது."], ["சனி அறிக்கை", "சனி காலம், பொறுமை, தொடர் உழைப்பின் கிரகம்; நேர்மையான உழைப்புக்குத் தாமதமாக ஆனாலும் உறுதியாகப் பலன் தருவார். ஏழரைச் சனி, அஷ்டம/அர்த்தாஷ்டம சனி ஒழுக்கக் காலங்கள், துரதிர்ஷ்டம் அல்ல."], ["சனியும் ராகுவும் சேர்ந்து", "ஜாதகத்தில் சனியும் ராகுவும் சேர்ந்துள்ளனர்; சில மரபுகள் இதைச் சாபம் என்கின்றன. இதைப் பொறுமை, நேர்மை, சேவைக்கான அழைப்பாகப் படியுங்கள்."], ["குடும்ப அறிக்கை", "அம்மா, அப்பா, உடன்பிறப்புகளுடன் உறவு, வீட்டின் இணக்கம், பூர்வீக உதவி."], ["வாழ்க்கை நோக்க அறிக்கை", "உங்கள் ஆத்மகாரகன், வலுவான கிரகங்கள், திறமைகள், வளர்ச்சியின் திசையாக."], ["அடுத்த ஐந்து ஆண்டுகள்", "ஆண்டுவாரியாக: நடக்கும் தசை, சந்திரனிலிருந்து குரு, சனியின் நிலை, ஆண்டின் போக்கு."], ["கிரகத் திரும்புதல்", "ஒரு கிரகம் பிறந்த ராசிக்குத் திரும்பும்போது பாரம்பரியம் அதைப் புதிய திருப்பமாகப் பார்க்கிறது."], ["குருத் திரும்புதல்", "சுமார் 12 ஆண்டுகளுக்கு ஒருமுறை: வளர்ச்சி, கல்வி, நம்பிக்கை, புதிய தொடக்கங்களின் காலம்."], ["சனித் திரும்புதல்", "சுமார் 29-30 ஆண்டுகளுக்கு ஒருமுறை: சுயமதிப்பீடு, பொறுப்பு, நீடித்ததைக் கட்டும் காலம்."], ["யந்திரம், பூஜை, கோயில்", "உதவி தேவைப்படும் கிரகங்களுக்குப் பாரம்பரியப் பரிகாரங்கள். இவை நம்பிக்கையின் செயல்கள், விதியை மாற்றும் வாங்குதல் அல்ல: எந்தப் பரிகாரத்துக்கும் பெரிய தொகை செலுத்தாதீர்கள்."]],
  kn: [["ವಿಭಾಗ ಚಕ್ರಗಳು", "ಪ್ರತಿ ವಿಭಾಗ ಚಕ್ರ ಜೀವನದ ಒಂದು ಭಾಗವನ್ನು ಹತ್ತಿರದಿಂದ ನೋಡುತ್ತದೆ. ಅಲ್ಲಿ ಸ್ವಕ್ಷೇತ್ರ ಅಥವಾ ಉಚ್ಚ ಗ್ರಹ ಆ ಭಾಗಕ್ಕೆ ಬಲ; ವರ್ಗೋತ್ತಮ ಗ್ರಹ ಸ್ಥಿರ."], ["ಶನಿ ವರದಿ", "ಶನಿ ಕಾಲ, ತಾಳ್ಮೆ ಮತ್ತು ನಿರಂತರ ಶ್ರಮದ ಗ್ರಹ; ಪ್ರಾಮಾಣಿಕ ಶ್ರಮಕ್ಕೆ ತಡವಾದರೂ ಖಚಿತ ಫಲ ನೀಡುತ್ತಾನೆ. ಸಾಡೇಸಾತಿ ಮತ್ತು ಢೈಯಾ ಶಿಸ್ತಿನ ಕಾಲಗಳು, ದುರದೃಷ್ಟವಲ್ಲ."], ["ಶನಿ ಮತ್ತು ರಾಹು ಒಟ್ಟಿಗೆ", "ಜಾತಕದಲ್ಲಿ ಶನಿ ಮತ್ತು ರಾಹು ಒಟ್ಟಿಗೆ ಇದ್ದಾರೆ; ಕೆಲವು ಸಂಪ್ರದಾಯಗಳು ಇದನ್ನು ಶಾಪಿತ ಎನ್ನುತ್ತವೆ. ಇದನ್ನು ತಾಳ್ಮೆ, ಪ್ರಾಮಾಣಿಕತೆ ಮತ್ತು ಸೇವೆಯ ಕರೆಯಾಗಿ ಓದಿ."], ["ಕುಟುಂಬ ವರದಿ", "ತಾಯಿ, ತಂದೆ ಮತ್ತು ಒಡಹುಟ್ಟಿದವರೊಂದಿಗಿನ ಬಂಧ, ಮನೆಯ ಸಾಮರಸ್ಯ ಮತ್ತು ಪೂರ್ವಜರ ಬೆಂಬಲ."], ["ಜೀವನ ಉದ್ದೇಶ ವರದಿ", "ನಿಮ್ಮ ಆತ್ಮಕಾರಕ, ಬಲವಾದ ಗ್ರಹಗಳು ಮತ್ತು ಪ್ರತಿಭೆಗಳು, ಬೆಳವಣಿಗೆಯ ದಿಕ್ಕಾಗಿ."], ["ಮುಂದಿನ ಐದು ವರ್ಷಗಳು", "ವರ್ಷವಾರು: ನಡೆಯುತ್ತಿರುವ ದಶೆ, ಚಂದ್ರನಿಂದ ಗುರು ಮತ್ತು ಶನಿಯ ಸ್ಥಾನ, ವರ್ಷದ ಒಲವು."], ["ಗ್ರಹಗಳ ಮರಳುವಿಕೆ", "ಒಂದು ಗ್ರಹ ಹುಟ್ಟಿನ ರಾಶಿಗೆ ಮರಳಿದಾಗ ಸಂಪ್ರದಾಯ ಅದನ್ನು ಹೊಸ ತಿರುವಾಗಿ ನೋಡುತ್ತದೆ."], ["ಗುರು ಮರಳುವಿಕೆ", "ಸುಮಾರು ಪ್ರತಿ 12 ವರ್ಷಕ್ಕೊಮ್ಮೆ: ಬೆಳವಣಿಗೆ, ಕಲಿಕೆ, ನಂಬಿಕೆ ಮತ್ತು ಹೊಸ ಆರಂಭಗಳ ಕಾಲ."], ["ಶನಿ ಮರಳುವಿಕೆ", "ಸುಮಾರು ಪ್ರತಿ 29-30 ವರ್ಷಕ್ಕೊಮ್ಮೆ: ಆತ್ಮಾವಲೋಕನ, ಜವಾಬ್ದಾರಿ ಮತ್ತು ಶಾಶ್ವತವಾದುದನ್ನು ಕಟ್ಟುವ ಕಾಲ."], ["ಯಂತ್ರ, ಪೂಜೆ ಮತ್ತು ದೇವಾಲಯ", "ಬೆಂಬಲ ಬೇಕಾದ ಗ್ರಹಗಳಿಗೆ ಸಾಂಪ್ರದಾಯಿಕ ಪರಿಹಾರಗಳು. ಇವು ನಂಬಿಕೆಯ ಕಾರ್ಯಗಳು, ವಿಧಿ ಬದಲಿಸುವ ಖರೀದಿಯಲ್ಲ: ಯಾವ ಪರಿಹಾರಕ್ಕೂ ದೊಡ್ಡ ಮೊತ್ತ ಕೊಡಬೇಡಿ."]],
};

// Yantra and pooja in the four Indian languages: [planet name, yantra name,
// weekday, deity line]. Machine-drafted; a native speaker should check them.
type IndicRemedy = { name: string; yantra: string; day: string; pooja: string };
const INDIC_REMEDY: Record<string, { yantraTitle: (n: string) => string; poojaTitle: (n: string) => string; yantraLine: (r: IndicRemedy) => string; rows: Record<P, IndicRemedy> }> = {
  hi: {
    yantraTitle: (n) => `${n} के लिए यंत्र`,
    poojaTitle: (n) => `${n} के लिए पूजा`,
    yantraLine: (r) => `${r.yantra}, ${r.day} को पूजा में रखें।`,
    rows: {
      sun: { name: "सूर्य", yantra: "सूर्य यंत्र", day: "रविवार सुबह", pooja: "सूर्य नमस्कार और उगते सूर्य को जल; रविवार को आदित्य हृदयम्।" },
      moon: { name: "चंद्र", yantra: "चंद्र यंत्र", day: "सोमवार शाम", pooja: "सोमवार को शिव या देवी माँ की पूजा; शिव मंदिर में दूध या जल अर्पण।" },
      mars: { name: "मंगल", yantra: "मंगल यंत्र", day: "मंगलवार", pooja: "मंगलवार को हनुमान जी या कार्तिकेय की प्रार्थना।" },
      mercury: { name: "बुध", yantra: "बुध यंत्र", day: "बुधवार", pooja: "बुधवार को विष्णु या गणेश जी की पूजा।" },
      jupiter: { name: "गुरु", yantra: "गुरु (बृहस्पति) यंत्र", day: "गुरुवार", pooja: "गुरुवार को दक्षिणामूर्ति या विष्णु की प्रार्थना; गुरुजनों का सम्मान।" },
      venus: { name: "शुक्र", yantra: "शुक्र यंत्र", day: "शुक्रवार", pooja: "शुक्रवार को लक्ष्मी माँ की पूजा।" },
      saturn: { name: "शनि", yantra: "शनि यंत्र", day: "शनिवार", pooja: "शनिवार को तिल के तेल का दीपक; शनि देव या हनुमान जी की प्रार्थना; ज़रूरतमंदों की सेवा।" },
      rahu: { name: "राहु", yantra: "राहु यंत्र", day: "शनिवार", pooja: "दुर्गा माँ की पूजा; शनिवार को दुर्गा सप्तशती या राहु मंत्र।" },
      ketu: { name: "केतु", yantra: "केतु यंत्र", day: "मंगलवार", pooja: "गणेश जी की पूजा; मंगलवार को केतु मंत्र।" },
    },
  },
  te: {
    yantraTitle: (n) => `${n} కోసం యంత్రం`,
    poojaTitle: (n) => `${n} కోసం పూజ`,
    yantraLine: (r) => `${r.yantra}, ${r.day} పూజించండి.`,
    rows: {
      sun: { name: "సూర్యుడు", yantra: "సూర్య యంత్రం", day: "ఆదివారం ఉదయం", pooja: "సూర్య నమస్కారం, ఉదయించే సూర్యుడికి అర్ఘ్యం; ఆదివారం ఆదిత్య హృదయం." },
      moon: { name: "చంద్రుడు", yantra: "చంద్ర యంత్రం", day: "సోమవారం సాయంత్రం", pooja: "సోమవారం శివుడు లేదా అమ్మవారి పూజ; శివాలయంలో పాలు లేదా జలం అర్పణ." },
      mars: { name: "కుజుడు", yantra: "కుజ యంత్రం", day: "మంగళవారం", pooja: "మంగళవారం హనుమంతుడు లేదా సుబ్రహ్మణ్యస్వామి ప్రార్థన." },
      mercury: { name: "బుధుడు", yantra: "బుధ యంత్రం", day: "బుధవారం", pooja: "బుధవారం విష్ణువు లేదా వినాయకుడి పూజ." },
      jupiter: { name: "గురువు", yantra: "గురు (బృహస్పతి) యంత్రం", day: "గురువారం", pooja: "గురువారం దక్షిణామూర్తి లేదా విష్ణువు ప్రార్థన; గురువులను గౌరవించండి." },
      venus: { name: "శుక్రుడు", yantra: "శుక్ర యంత్రం", day: "శుక్రవారం", pooja: "శుక్రవారం లక్ష్మీదేవి పూజ." },
      saturn: { name: "శని", yantra: "శని యంత్రం", day: "శనివారం", pooja: "శనివారం నువ్వుల నూనె దీపం; శనిదేవుడు లేదా హనుమంతుడి ప్రార్థన; అవసరంలో ఉన్నవారికి సేవ." },
      rahu: { name: "రాహువు", yantra: "రాహు యంత్రం", day: "శనివారం", pooja: "దుర్గాదేవి పూజ; శనివారం దుర్గా సప్తశతి లేదా రాహు మంత్రం." },
      ketu: { name: "కేతువు", yantra: "కేతు యంత్రం", day: "మంగళవారం", pooja: "వినాయకుడి పూజ; మంగళవారం కేతు మంత్రం." },
    },
  },
  ta: {
    yantraTitle: (n) => `${n} யந்திரம்`,
    poojaTitle: (n) => `${n} பூஜை`,
    yantraLine: (r) => `${r.yantra}, ${r.day} வழிபடுங்கள்.`,
    rows: {
      sun: { name: "சூரியன்", yantra: "சூரிய யந்திரம்", day: "ஞாயிறு காலை", pooja: "சூரிய நமஸ்காரம், உதிக்கும் சூரியனுக்கு நீர் அர்ப்பணம்; ஞாயிறு ஆதித்ய ஹ்ருதயம்." },
      moon: { name: "சந்திரன்", yantra: "சந்திர யந்திரம்", day: "திங்கள் மாலை", pooja: "திங்கள் சிவன் அல்லது அம்மன் வழிபாடு; சிவன் கோயிலில் பால் அல்லது நீர் அர்ப்பணம்." },
      mars: { name: "செவ்வாய்", yantra: "செவ்வாய் யந்திரம்", day: "செவ்வாய்க்கிழமை", pooja: "செவ்வாய்க்கிழமை ஆஞ்சநேயர் அல்லது முருகன் வழிபாடு." },
      mercury: { name: "புதன்", yantra: "புதன் யந்திரம்", day: "புதன்கிழமை", pooja: "புதன்கிழமை விஷ்ணு அல்லது விநாயகர் வழிபாடு." },
      jupiter: { name: "குரு", yantra: "குரு (பிருகஸ்பதி) யந்திரம்", day: "வியாழன்", pooja: "வியாழன் தட்சிணாமூர்த்தி அல்லது விஷ்ணு வழிபாடு; ஆசிரியர்களை மதியுங்கள்." },
      venus: { name: "சுக்கிரன்", yantra: "சுக்கிர யந்திரம்", day: "வெள்ளி", pooja: "வெள்ளிக்கிழமை மகாலட்சுமி வழிபாடு." },
      saturn: { name: "சனி", yantra: "சனி யந்திரம்", day: "சனிக்கிழமை", pooja: "சனிக்கிழமை எள் எண்ணெய் தீபம்; சனீஸ்வரர் அல்லது ஆஞ்சநேயர் வழிபாடு; தேவைப்படுவோருக்குச் சேவை." },
      rahu: { name: "ராகு", yantra: "ராகு யந்திரம்", day: "சனிக்கிழமை", pooja: "துர்க்கை வழிபாடு; சனிக்கிழமை துர்கா சப்தசதி அல்லது ராகு மந்திரம்." },
      ketu: { name: "கேது", yantra: "கேது யந்திரம்", day: "செவ்வாய்க்கிழமை", pooja: "விநாயகர் வழிபாடு; செவ்வாய்க்கிழமை கேது மந்திரம்." },
    },
  },
  kn: {
    yantraTitle: (n) => `${n}ಗಾಗಿ ಯಂತ್ರ`,
    poojaTitle: (n) => `${n}ಗಾಗಿ ಪೂಜೆ`,
    yantraLine: (r) => `${r.yantra}, ${r.day} ಪೂಜಿಸಿ.`,
    rows: {
      sun: { name: "ಸೂರ್ಯ", yantra: "ಸೂರ್ಯ ಯಂತ್ರ", day: "ಭಾನುವಾರ ಬೆಳಿಗ್ಗೆ", pooja: "ಸೂರ್ಯ ನಮಸ್ಕಾರ, ಉದಯಿಸುವ ಸೂರ್ಯನಿಗೆ ಅರ್ಘ್ಯ; ಭಾನುವಾರ ಆದಿತ್ಯ ಹೃದಯ." },
      moon: { name: "ಚಂದ್ರ", yantra: "ಚಂದ್ರ ಯಂತ್ರ", day: "ಸೋಮವಾರ ಸಂಜೆ", pooja: "ಸೋಮವಾರ ಶಿವ ಅಥವಾ ದೇವಿಯ ಪೂಜೆ; ಶಿವ ದೇವಾಲಯದಲ್ಲಿ ಹಾಲು ಅಥವಾ ನೀರಿನ ಅರ್ಪಣೆ." },
      mars: { name: "ಮಂಗಳ", yantra: "ಮಂಗಳ ಯಂತ್ರ", day: "ಮಂಗಳವಾರ", pooja: "ಮಂಗಳವಾರ ಹನುಮಂತ ಅಥವಾ ಸುಬ್ರಹ್ಮಣ್ಯ ಪ್ರಾರ್ಥನೆ." },
      mercury: { name: "ಬುಧ", yantra: "ಬುಧ ಯಂತ್ರ", day: "ಬುಧವಾರ", pooja: "ಬುಧವಾರ ವಿಷ್ಣು ಅಥವಾ ಗಣೇಶನ ಪೂಜೆ." },
      jupiter: { name: "ಗುರು", yantra: "ಗುರು (ಬೃಹಸ್ಪತಿ) ಯಂತ್ರ", day: "ಗುರುವಾರ", pooja: "ಗುರುವಾರ ದಕ್ಷಿಣಾಮೂರ್ತಿ ಅಥವಾ ವಿಷ್ಣು ಪ್ರಾರ್ಥನೆ; ಗುರುಗಳನ್ನು ಗೌರವಿಸಿ." },
      venus: { name: "ಶುಕ್ರ", yantra: "ಶುಕ್ರ ಯಂತ್ರ", day: "ಶುಕ್ರವಾರ", pooja: "ಶುಕ್ರವಾರ ಲಕ್ಷ್ಮೀ ದೇವಿಯ ಪೂಜೆ." },
      saturn: { name: "ಶನಿ", yantra: "ಶನಿ ಯಂತ್ರ", day: "ಶನಿವಾರ", pooja: "ಶನಿವಾರ ಎಳ್ಳೆಣ್ಣೆ ದೀಪ; ಶನಿದೇವ ಅಥವಾ ಹನುಮಂತನ ಪ್ರಾರ್ಥನೆ; ಅಗತ್ಯವಿರುವವರ ಸೇವೆ." },
      rahu: { name: "ರಾಹು", yantra: "ರಾಹು ಯಂತ್ರ", day: "ಶನಿವಾರ", pooja: "ದುರ್ಗಾ ದೇವಿಯ ಪೂಜೆ; ಶನಿವಾರ ದುರ್ಗಾ ಸಪ್ತಶತಿ ಅಥವಾ ರಾಹು ಮಂತ್ರ." },
      ketu: { name: "ಕೇತು", yantra: "ಕೇತು ಯಂತ್ರ", day: "ಮಂಗಳವಾರ", pooja: "ಗಣೇಶನ ಪೂಜೆ; ಮಂಗಳವಾರ ಕೇತು ಮಂತ್ರ." },
    },
  },
};

const PS = Object.keys(NAME) as P[];
const indicRemedies = (lang: string): StarterText[] => {
  const x = INDIC_REMEDY[lang];
  if (!x) return [];
  return [
    ...PS.map((p) => t(`more.yantra.${p}`, x.yantraTitle(x.rows[p].name), x.yantraLine(x.rows[p]))),
    ...PS.map((p) => t(`more.pooja.${p}`, x.poojaTitle(x.rows[p].name), x.rows[p].pooja)),
  ];
};
export const MORE_REPORTS_TEXTS: Record<string, StarterText[]> = {
  en: [
    ...EN.map(([k, a, b]) => t(k, a, b)),
    ...PS.map((p) => t(`more.yantra.${p}`, `Yantra for ${NAME[p]}`, YANTRA[p])),
    ...PS.map((p) => t(`more.pooja.${p}`, `Pooja for ${NAME[p]}`, POOJA[p])),
    ...PS.map((p) => t(`more.temple.${p}`, `Temple for ${NAME[p]}`, TEMPLE[p])),
  ],
  ...Object.fromEntries(Object.entries(HEADINGS).map(([lang, rows]) => [lang, [...rows.map(([a, b], i) => t(EN[i][0], a, b)), ...indicRemedies(lang)]])),
};
