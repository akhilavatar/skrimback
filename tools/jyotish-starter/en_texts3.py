# Jyotish Mitra round 30: English starter texts, part 4 (calendar, Lal Kitab,
# life areas, report, Muhurat, Nadi, names, numerology, Pakshi, Prashna,
# report sections, Tarot intro, app words).
from en_texts2 import T, t

# ---- festivals ----
F = {
    "ugadi": "The lunar new year in the Deccan and Maharashtra, on Chaitra Shukla Pratipada. Homes are cleaned, the new year's Panchang is read, and Chaitra Navratri begins.",
    "rama_navami": "The birthday of Lord Rama on Chaitra Shukla Navami, celebrated at midday with prayer and reading of the Ramayana.",
    "hanuman_jayanti": "Hanuman's birthday, kept on Chaitra Purnima in North India (some regions keep other dates).",
    "akshaya_tritiya": "A day whose blessings are believed never to fade. Popular for buying gold, charity and new beginnings.",
    "buddha_purnima": "Vaishakha Purnima, remembering the birth, awakening and passing of the Buddha.",
    "rath_yatra": "Lord Jagannath's chariot festival in Puri on Ashadha Shukla Dwitiya.",
    "guru_purnima": "Ashadha Purnima, a day to honour teachers and Veda Vyasa.",
    "nag_panchami": "Shravana Shukla Panchami, a day of serpent worship and gratitude to nature.",
    "raksha_bandhan": "Shravana Purnima, when sisters tie a rakhi on their brothers' wrists. It is tied outside Bhadra.",
    "janmashtami": "Lord Krishna's birthday, celebrated at midnight on Bhadrapada Krishna Ashtami (Amanta Shravana).",
    "ganesh_chaturthi": "Ganesha's festival on Bhadrapada Shukla Chaturthi; the idol is worshipped at midday.",
    "anant_chaturdashi": "The last day of Ganesh festival, when idols are immersed, and a day of Vishnu worship.",
    "sharad_navratri": "Nine nights of the Goddess in Ashvina, beginning on Shukla Pratipada.",
    "durga_ashtami": "The eighth day of Navratri, especially sacred to Durga.",
    "saraswati_puja_south": "In South India, Saraswati Puja and Ayudha Puja fall on Navami: books and tools are worshipped.",
    "dussehra": "Vijayadashami, the victory of good over evil. A very auspicious day to begin learning or new work.",
    "sharad_purnima": "The full Moon of Ashvina, when the Moon is said to shower nectar; kheer is kept in moonlight.",
    "karwa_chauth": "A fast kept by married women for their husbands' long life, broken after seeing the Moon.",
    "dhanteras": "The first day of Diwali, for buying metal and worshipping Dhanvantari and Lakshmi.",
    "naraka_chaturdashi": "Choti Diwali, remembering Krishna's victory over Narakasura, with an early oil bath.",
    "diwali": "The festival of lights. Lakshmi Puja is done in the evening (Pradosh) on Amavasya.",
    "govardhan": "The day after Diwali, remembering Krishna lifting Govardhan hill.",
    "bhai_dooj": "A day for brothers and sisters, two days after Diwali.",
    "chhath": "The Sun festival of Bihar and eastern Uttar Pradesh, with offerings at sunset and sunrise.",
    "kartik_purnima": "The full Moon of Kartika, sacred for bathing in rivers and lighting lamps.",
    "vasant_panchami": "The festival of Saraswati and the start of spring, good for beginning studies.",
    "maha_shivaratri": "The great night of Shiva, kept with fasting and night-long prayer.",
    "holika_dahan": "The bonfire on the evening of Phalguna Purnima, burning away the negative.",
    "holi": "The festival of colours, the day after Holika Dahan.",
    "makar_sankranti": "The Sun enters Makara (sidereal Capricorn), marking the turn towards Uttarayana. Celebrated as Pongal, Lohri, Bihu and Uttarayan.",
    "puthandu": "The Tamil New Year, on the first day of Chithirai when the Sun enters Mesha.",
    "vishu": "Kerala's new year festival when the Sun enters Mesha, with the Vishukkani seen first in the morning.",
    "pohela_boishakh": "The Bengali New Year, the first day of Boishakh.",
    "pana_sankranti": "The Odia New Year, on Mesha Sankranti, with a sweet drink called pana.",
    "pongal": "The Tamil harvest festival on the first day of Thai, thanking the Sun.",
    "malayalam_new_year": "The first day of Chingam, the start of the Kollam year in Kerala.",
    "karthikai_deepam": "The festival of lamps in Tamil Nadu, when the Moon is in Krittika in the month of Karthigai.",
    "vaikunta_ekadashi": "The Shukla Ekadashi in Margazhi, when the gates of Vaikuntha are said to open; a very sacred Vishnu fast.",
    "varalakshmi_vratam": "A vow to Lakshmi kept by married women on the Friday before Shravana Purnima, mainly in South India.",
}
for k, s in F.items():
    t(f"festival.{k}", s)
for k, s in {
    "ekadashi": "Ekadashi, the 11th lunar day, is kept twice a month as a fast for Vishnu. Each one has its own name and story.",
    "pradosh": "Pradosh is the 13th lunar day, when Shiva is worshipped at dusk. On Mondays it is Soma Pradosh, on Saturdays Shani Pradosh.",
    "sankashti": "Sankashti Chaturthi is the 4th day of the dark half, a fast for Ganesha broken after moonrise.",
    "vinayaka": "Vinayaka Chaturthi is the 4th day of the bright half, a day of Ganesha worship.",
    "masik_shivaratri": "Masik Shivaratri is the 14th day of the dark half each month, a night of Shiva worship.",
    "purnima": "Purnima, the full Moon, is a day for prayer, charity and Satyanarayana Puja.",
    "amavasya": "Amavasya, the new Moon, is a day to remember ancestors.",
}.items():
    t(f"vrat.{k}", s)
t("calendar.pitru_paksha", "Pitru Paksha is the dark fortnight of Bhadrapada (Amanta), when Shraddha is offered to ancestors on the Tithi of their passing.")
t("calendar.sankranti", "Sankranti is the day the Sun enters a new sidereal sign. Charity and holy baths are customary.")
t("calendar.eclipse", "Eclipses (Grahan) are times for prayer and quiet. Sutak, a period before the eclipse, is observed only when the eclipse is visible at your place. Never look at a solar eclipse without proper eye protection.")
t("calendar.transit", "A planet changing sign starts a new transit. Slow planets changing sign can shift the tone for months or years.")
t("calendar.retrograde", "A planet stationing retrograde or direct is a turning point; matters of that planet may slow down or pick up.")
t("calendar.asta", "A planet is combust (asta) when too close to the Sun. Venus or Jupiter combust is traditionally avoided for weddings.")
t("calendar.tithi_birthday", "Your Tithi birthday is the day the same lunar day returns in the same lunar month, as many families celebrate.")

# ---- forecast and Lal Kitab ----
t("forecast.intro", "The 100-year forecast follows the Vimshottari Dashas and the slow transits through your life. It shows broad periods, not fixed events.")
t("lalkitab.intro", "Lal Kitab is a North Indian system from the last century with its own house-based rules and simple household remedies (upay). Houses are fixed: Aries is always the 1st.")
t("lalkitab.sleeping_planet", "In Lal Kitab a planet is 'sleeping' when no planet aspects it in that system. It waits to be woken by a transit or a remedy.")
t("lalkitab.sleeping_house", "A house is 'sleeping' when no planet sits in it or aspects it in Lal Kitab. Its matters stay quiet until woken.")
t("lalkitab.pakka_ghar", "Each planet has a Pakka Ghar (permanent house) in Lal Kitab, such as the 1st for the Sun and the 4th for the Moon. A planet there is steady.")

# ---- life areas ----
AREAS = {
    "career": ("Career and work", "the 10th house, its lord, the Sun, Saturn and Mercury"),
    "money": ("Money and savings", "the 2nd and 11th houses, their lords and Jupiter"),
    "marriage": ("Marriage and partnership", "the 7th house, its lord, Venus (and Jupiter for women) and the Navamsa"),
    "health": ("Health and energy", "the 1st and 6th houses, the Lagna lord, the Sun and the Moon"),
    "education": ("Education and learning", "the 4th and 5th houses, Mercury and Jupiter"),
    "children": ("Children", "the 5th house, its lord and Jupiter"),
    "property": ("Home, property and vehicles", "the 4th house, its lord, Mars and Venus"),
    "abroad": ("Travel and life abroad", "the 9th and 12th houses, Rahu and the Moon"),
    "spiritual": ("Spiritual life", "the 9th and 12th houses, Jupiter and Ketu"),
    "business": ("Business and trade", "the 7th, 10th and 11th houses, Mercury and Rahu"),
    "love": ("Love and romance", "the 5th and 7th houses, Venus and the Moon"),
}
for a, (name, what) in AREAS.items():
    t(f"area.{a}", f"{name} is read from {what}. The index below adds up their placement, strength and the running Dasha.")
    t(f"area.{a}.supportive", f"{name}: the chart supports this area overall. Steady effort is likely to be rewarded.", title=f"{name}: supportive")
    t(f"area.{a}.mixed", f"{name}: the chart is mixed here. Good phases and slower phases alternate; timing and effort matter.", title=f"{name}: mixed")
    t(f"area.{a}.challenging", f"{name}: this area needs more patience and care. It is a place to put conscious effort, not a fixed outcome.", title=f"{name}: needs care")
t("report.intro", "This report reads your chart part by part: the basics, planets, houses, yogas, Dashas and life areas. Read it as a whole; no single line decides anything.")
t("report.closing", "Astrology shows tendencies and timing. Your choices and effort shape the outcome. May this report help you plan with confidence and peace.")

# ---- Muhurat ----
for k, s in {
    "intro": "The Muhurat finder checks each day for a good Tithi, Nakshatra, weekday, Yoga and Lagna for your purpose, and leaves out Rahu Kalam, Bhadra and other avoided times.",
    "marriage": "Wedding Muhurats avoid Kharmas, Chaturmas, combust Venus or Jupiter and inauspicious Tithis, and prefer stars such as Rohini, Mrigashira, Magha, Uttara Phalguni, Hasta, Swati, Anuradha, Mula, Uttara Ashadha, Uttara Bhadrapada and Revati.",
    "griha_pravesh": "Griha pravesh is preferred in Uttarayana with fixed stars and a fixed Lagna, avoiding Chaturmas.",
    "vehicle": "For buying a vehicle, movable stars and days such as Wednesday, Thursday and Friday are preferred.",
    "business": "For opening a business, stars such as Ashwini, Pushya, Hasta and Chitra with a good Hora of Mercury or Jupiter are preferred.",
    "namkaran": "The naming ceremony is usually on the 11th or 12th day after birth, on a gentle star and a good weekday.",
    "travel": "For travel, Disha Shool and the day's star are checked; movable stars suit journeys.",
    "property": "For buying land or a home, fixed stars and a strong 4th house in the Muhurat chart are preferred.",
    "general": "A general good time: a good Tithi, star and Yoga, outside Rahu Kalam and Bhadra.",
    "kharmas": "Kharmas is when the Sun is in Dhanu or Meena. Weddings and griha pravesh are usually avoided then.",
    "chaturmas": "Chaturmas runs from Devshayani Ekadashi to Prabodhini Ekadashi. Weddings are usually avoided in these four months.",
    "bhadra": "Bhadra (Vishti Karana) is avoided for auspicious beginnings; it is accepted for strong or defensive work.",
}.items():
    t(f"muhurat.{k}", s)

# ---- Nadi, names, numerology ----
t("nadi.intro", "This is a Nadi-style reading worked out from your chart: planets linked by sign (together, trine, opposite, front and behind) and this year's links from Jupiter. It is not a palm-leaf reading and makes no claim to be one.")
t("naming.intro", "Each Nakshatra pada has a traditional first syllable. Names starting with the syllable of the Moon's pada are considered auspicious for a newborn.")
t("names.nama_rashi", "The Nama Rashi is the sign of the first sound of a name. Some use it instead of the birth Moon sign for daily horoscopes and Muhurat.")
t("names.baby_intro", "Baby names here start with the syllables of the Moon's Nakshatra pada. The list is added and checked by the astrologer; pick a name your family loves.")
t("numerology.intro", "Numerology here uses your birth date (birth number), your full date (destiny number) and the letters of your name (name number). It is a light companion to the chart.")
NUM = {
    1: ("Sun", "leadership, independence and new beginnings"), 2: ("Moon", "sensitivity, cooperation and care"), 3: ("Jupiter", "wisdom, teaching and optimism"),
    4: ("Rahu", "hard work, originality and unusual paths"), 5: ("Mercury", "communication, travel and business"), 6: ("Venus", "love, beauty and family"),
    7: ("Ketu", "inner search, research and spirituality"), 8: ("Saturn", "discipline, endurance and slow success"), 9: ("Mars", "courage, energy and service"),
}
for n, (planet, ideas) in NUM.items():
    t(f"numerology.birth.{n}", f"Birth number {n} is ruled by {planet}: {ideas} show in your everyday nature.", title=f"Birth number {n}")
    t(f"numerology.destiny.{n}", f"Destiny number {n} ({planet}) points to a life path of {ideas}.", title=f"Destiny number {n}")
    t(f"numerology.name.{n}", f"Name number {n} ({planet}) brings {ideas} to how others see you.", title=f"Name number {n}")

# ---- Pancha Pakshi ----
t("pakshi.intro", "Pancha Pakshi is a Tamil system with five birds. Your birth bird comes from your Nakshatra and the Moon's phase; each bird has active and resting periods through the day.")
for k, s in {"vulture": "Your birth bird is the vulture: strong, patient and watchful.", "owl": "Your birth bird is the owl: wise, quiet and alert at night.",
             "crow": "Your birth bird is the crow: clever, social and quick to adapt.", "cock": "Your birth bird is the cock: early, active and bold.",
             "peacock": "Your birth bird is the peacock: graceful, artistic and proud."}.items():
    t(f"pakshi.{k}", s)

# ---- Prashna ----
t("prashna.intro", "A Prashna (question) chart is cast for the moment you ask. The Lagna, the Moon and the house of your question show the likely answer.")
t("prashna.yes", "The question chart leans towards yes. The house of the matter and its lord are well supported.")
t("prashna.mixed", "The question chart is mixed: it can happen with effort or delay.")
t("prashna.no", "The question chart leans towards no for now. Timing or a different approach may help.")
for k, s in {"marriage": "the 7th house", "job": "the 10th house", "health": "the 1st and 6th houses", "money": "the 2nd and 11th houses", "lost": "the 2nd, 4th and 7th houses",
             "travel": "the 3rd, 9th and 12th houses", "property": "the 4th house", "education": "the 4th and 5th houses", "legal": "the 6th and 7th houses", "general": "the 11th house of wishes"}.items():
    t(f"prashna.topic.{k}", f"For this question the chart looks mainly at {s} and its lord, with the Moon.")

# ---- report sections ----
for k, s in {
    "ghata": "The Ghata Chakra lists a month, Tithis, weekday, Nakshatra and sign that are traditionally unlucky for you. They are avoided for major beginnings.",
    "avakahada": "The Avakahada Chakra sums up your birth star details: Varna, Vashya, Yoni, Gana, Nadi and more, used mainly in matching.",
    "karakas": "Jaimini Karakas rank the planets by degrees. The Atmakaraka (highest) shows the soul's main lesson; the Darakaraka shows the spouse.",
    "arudhas": "Arudhas show how each house's matters appear to the world. The Arudha Lagna is your image; the Upapada describes marriage.",
    "upagrahas": "Upagrahas are sensitive points worked out from the Sun or from the parts of the day, such as Gulika and Mandi. They add finer detail.",
    "avasthas": "Avasthas describe a planet's state: its age (Baladi), how awake it is (Jagradadi) and its mood (Deeptadi). They show how fully it can give results.",
    "bhava_spashta": "Bhava Spashta gives each house's exact middle and edges. Bhava Chalit shows which house a planet really acts in when it sits near an edge.",
    "ishta_kashta": "Ishta Phala shows how much good a planet can give; Kashta Phala shows how much trouble. They come from its exaltation and motion strength.",
    "bhava_bala": "Bhava Bala is the strength of each house, from its lord's Shadbala, its direction and the aspects it gets.",
    "dasha_support": "These indices show how well each planet's Dasha supports each life area, from -100 to 100. They are our own summary, for guidance only.",
    "sookshma_prana": "Sookshma and Prana are the 4th and 5th Dasha levels, lasting days and hours, used for very fine timing.",
    "friendships": "Planets are friends, neutral or enemies by nature, and by their positions in your chart (Tatkalika). The two combine into the five-fold relationship.",
    "aspects": "Every planet aspects the 7th house from itself; Mars also the 4th and 8th, Jupiter the 5th and 9th, and Saturn the 3rd and 10th.",
    "shodasha": "The Shodasha Varga table shows each planet's sign in all 16 divisional charts. Vimshopaka Bala scores how well placed it is across them, out of 20.",
}.items():
    t(f"section.{k}", s)
t("tarot.intro", "Tarot here is for reflection, not prediction. Draw with a calm question in mind and read the card as a prompt to think, not as a verdict.")

# ---- app words: the title is the word; simple repeats it ----
UI = {
    "ui.home.tagline": "Your Kundli, explained simply", "ui.home.learn": "Learn", "ui.home.horoscope": "Horoscope", "ui.home.festivals": "Festivals", "ui.home.matching": "Matching",
    "ui.home.muhurat": "Muhurat", "ui.home.more": "Numbers, Tarot, Vastu, Pancha Pakshi", "ui.home.names": "Name sign and baby names", "ui.screen.names": "Names",
    "ui.home.start_title": "Start with your birth details", "ui.home.add_mine": "Add my details", "ui.home.add_other": "Add family or a friend",
    "ui.kundli.title": "Kundli", "ui.kundli.more": "Divisional charts, houses, strength, Yogas and KP", "ui.kundli.dashas": "Dashas, transits, Sade Sati and Varshaphal",
    "ui.kundli.doshas": "Doshas and remedies", "ui.kundli.forecast": "100-year forecast and Lal Kitab", "ui.kundli.extras": "Lucky things, Rudraksha and marriage Nakshatras",
    "ui.kundli.nadi": "Nadi-style reading", "ui.kundli.sections": "Karakas, Arudhas, Upagrahas and more tables", "ui.kundli.book": "Argala, Nabhasa Yogas, Ashtottari and KP extras",
    "ui.kundli.report": "Full report and life areas (save as PDF)", "ui.kundli.planets": "The nine planets", "ui.screen.analysis": "Charts and strength",
    "ui.screen.calendar": "Festivals and vrats", "ui.screen.dashas": "Dashas and transits", "ui.screen.doshas": "Doshas and remedies", "ui.screen.extras": "Lucky things and more",
    "ui.screen.nadi": "Nadi-style reading", "ui.screen.sections": "More tables", "ui.screen.book": "From the books", "ui.screen.horary": "KP horary",
    "ui.screen.forecast": "100 years and Lal Kitab", "ui.screen.horoscope": "Horoscope", "ui.screen.learn": "Learn", "ui.screen.match": "Kundli matching",
    "ui.screen.muhurat": "Muhurat and Prashna", "ui.screen.other": "Numbers, Tarot, Vastu", "ui.screen.panchang": "Panchang", "ui.screen.report": "Full report",
    "ui.common.back": "Go back", "ui.common.loading": "Loading…", "ui.common.try_again": "Try again", "ui.common.language": "Language",
}
for k, v in UI.items():
    t(k, v, title=v)
t("ui.home.start_line", "Date, time and place of birth. You enter them once; every part of Jyotish Mitra uses them.", title="Date, time and place of birth. You enter them once; every part of Jyotish Mitra uses them.")
D = "Traditional astrology, for guidance, not guarantees. It doesn't replace medical, legal or financial advice."
t("ui.home.disclaimer", D, title=D)
