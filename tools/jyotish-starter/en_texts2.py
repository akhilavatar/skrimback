# Jyotish Mitra round 30: English starter texts, part 3 (doshas, remedies,
# Panchang, horoscope, Vastu, extras, calendar).
from en_texts1 import T, t

CARE = " Remedies are a matter of faith and discipline; they are not a cure, and they never replace a doctor."

# ---- doshas ----
t("remedy.intro", "Remedies (upaya) are traditional practices such as prayer, charity, fasting and better habits. They help you meet a hard period with calm and discipline. They are not a cure and do not replace medical, legal or financial advice.")
t("remedy.gemstone_caution", "Never wear a gemstone only because an app suggests it. A wrong stone can strengthen the wrong planet. Please ask a qualified astrologer to check your whole chart first, and buy only certified stones.")
t("dosha.kaal_sarp", "All seven planets sit on one side of the Rahu–Ketu axis. It can bring sudden ups and downs and a feeling of being held back, but many successful people have it.", "It is not a classical BPHS yoga; it comes from later traditions. Its effect is softer when planets sit with Rahu or Ketu, or when the chart is otherwise strong.")
t("dosha.pitra", "The 9th house of ancestors, its lord or the Sun is joined by Rahu or Saturn, or a node sits in the 9th. It is read as unfinished duties towards ancestors.", "The usual response is remembering ancestors on Amavasya and in Pitru Paksha, and serving elders.")
t("dosha.grahan", "The Sun or Moon is with Rahu or Ketu, like an eclipse in the chart. It can cloud confidence (Sun) or peace of mind (Moon).")
t("dosha.guru_chandal", "Jupiter is with Rahu or Ketu. Judgement and respect for teachers can be tested; good guidance and honesty help.")
t("dosha.shrapit", "Saturn is with Rahu. Delays and heavy duties can come; patience and service help.")
t("dosha.angarak", "Mars is with Rahu. Energy can turn into anger or risk-taking; physical exercise and calm decisions help.")
t("dosha.vish", "The Moon is with Saturn. The mind can feel heavy or anxious at times; routine, rest and support from others help.")
t("dosha.kemadruma", "The Moon has no planets beside it. It is often cancelled; when it isn't, building friendships and a steady routine helps.")
t("dosha.manglik", "Mars sits in a Manglik house. It is common, often cancelled, and only matters for marriage matching.")
t("dosha.gandmool", "The Moon was in one of the six junction Nakshatras, where one group of signs ends and the next begins. Tradition asks for a simple peace ritual for the child and family; it is not a sign of bad luck for life.", "It is counted strongest in the pada right at the junction (Ashwini 1, Ashlesha 4, Magha 1, Jyeshtha 4, Mula 1, Revati 4) and mild elsewhere. Many families do the Gandmool shanti on the 27th day after birth, when the Moon returns to the same Nakshatra.")
t("dosha.sade_sati", "Sade Sati is running now. It is a time for patience, discipline and simple living, and it also builds maturity.")
KS = ["Anant", "Kulik", "Vasuki", "Shankhpal", "Padma", "Mahapadma", "Takshak", "Karkotak", "Shankhachur", "Ghatak", "Vishdhar", "Sheshnag"]
for i, n in enumerate(KS, 1):
    t(f"dosha.kaal_sarp.{i}", f"{n} Kaal Sarp: Rahu is in your {i}{'st' if i == 1 else 'nd' if i == 2 else 'rd' if i == 3 else 'th'} house. The themes of that house and the opposite one are where the ups and downs show most.", title=f"{n} Kaal Sarp")

DR = {
    "kaal_sarp": ("Rahu and Ketu", "Om Raam Rahave Namah and Om Kem Ketave Namah", "black sesame, blankets or food to the poor", "Saturday fasting, or simple food on Nag Panchami", "worship of Shiva, especially on Mondays and Nag Panchami", "keep your word, avoid shortcuts and keep your home clean and uncluttered"),
    "pitra": ("the Sun and the ancestors", "Om Pitrubhyo Namah", "food to Brahmins, the poor or cows on Amavasya", "a light fast on Amavasya", "Shraddha and tarpan in Pitru Paksha", "respect parents and elders and look after family duties"),
    "grahan": ("the Sun, the Moon and the nodes", "the Surya or Chandra mantra of your choice", "wheat (Sun) or rice and milk (Moon)", "a fast on Sunday or Monday", "prayer to the Sun at sunrise or to Shiva", "keep regular sleep and keep promises"),
    "guru_chandal": ("Jupiter", "Om Gram Grim Graum Sah Gurave Namah", "yellow lentils, books or help to students", "Thursday fasting", "prayer to Vishnu or Dakshinamurthy", "respect teachers and avoid shortcuts in learning and money"),
    "shrapit": ("Saturn and Rahu", "Om Sham Shanaischaraya Namah", "oil, black sesame or help to the elderly and workers", "Saturday fasting", "prayer to Hanuman or Shani", "be honest, patient and kind to those who serve you"),
    "angarak": ("Mars and Rahu", "Om Kram Krim Kraum Sah Bhaumaya Namah", "red lentils or help to soldiers and athletes", "Tuesday fasting", "prayer to Hanuman or Subramanya", "exercise daily and pause before reacting in anger"),
    "vish": ("the Moon and Saturn", "Om Som Somaya Namah", "rice, milk or white cloth on Mondays", "Monday fasting", "prayer to Shiva or Parvati", "keep a calm routine, rest well and talk to people you trust"),
    "kemadruma": ("the Moon", "Om Som Somaya Namah", "rice and milk to those in need", "Monday fasting", "prayer to Shiva or the Mother Goddess", "build friendships and keep regular contact with family"),
    "manglik": ("Mars", "Om Angarakaya Namah", "red lentils or jaggery on Tuesdays", "Tuesday fasting", "prayer to Hanuman or Mangala Gauri", "channel energy into exercise and work, and keep arguments short"),
    "gandmool": ("the Moon and the birth Nakshatra", "the mantra of your birth Nakshatra's ruling planet", "food or clothes to the needy on the day of your birth Nakshatra", "a light fast on the day of your birth Nakshatra each month", "Gandmool shanti puja, traditionally on the 27th day after birth or later on the birth Nakshatra", "keep calm family routines and honour both parents"),
    "sade_sati": ("Saturn", "Om Sham Shanaischaraya Namah", "oil, black sesame or food to the needy on Saturdays", "Saturday fasting", "prayer to Hanuman or Shani on Saturdays", "work steadily, live simply, and help the elderly and the poor"),
}
for d, (focus, mantra, charity, fast, worship, habits) in DR.items():
    t(f"remedy.{d}.mantra", f"Chant {mantra} with a calm mind, ideally 108 times a day, for {focus}." + CARE)
    t(f"remedy.{d}.charity", f"Give {charity}. Give what you can afford, quietly and with a good heart.")
    t(f"remedy.{d}.fasting", f"Keep {fast} if your health allows. Skip fasting if you are pregnant, ill or on medicine without your doctor's advice.")
    t(f"remedy.{d}.worship", f"Traditional worship: {worship}.")
    t(f"remedy.{d}.habits", f"The most useful remedy is daily conduct: {habits}.")

GR = {
    "sun": ("Om Hram Hrim Hraum Sah Suryaya Namah", "wheat, jaggery or copper on Sundays", "Sunday", "offer water to the rising Sun and recite the Aditya Hridayam", "ruby", "rise early and respect your father and seniors"),
    "moon": ("Om Shram Shrim Shraum Sah Chandraya Namah", "rice, milk or white cloth on Mondays", "Monday", "pray to Shiva on Mondays", "pearl", "rest well, drink water and spend time with your mother"),
    "mars": ("Om Kram Krim Kraum Sah Bhaumaya Namah", "red lentils or jaggery on Tuesdays", "Tuesday", "pray to Hanuman or Subramanya", "red coral", "exercise and keep your temper in check"),
    "mercury": ("Om Bram Brim Braum Sah Budhaya Namah", "green gram or books on Wednesdays", "Wednesday", "pray to Vishnu or Ganesha", "emerald", "read, learn and keep your word in business"),
    "jupiter": ("Om Gram Grim Graum Sah Gurave Namah", "yellow lentils, turmeric or books on Thursdays", "Thursday", "pray to Vishnu or Dakshinamurthy", "yellow sapphire", "respect teachers and share knowledge"),
    "venus": ("Om Dram Drim Draum Sah Shukraya Namah", "rice, sugar or white clothes on Fridays", "Friday", "pray to Lakshmi", "diamond", "keep clean, be kind in relationships and enjoy in moderation"),
    "saturn": ("Om Pram Prim Praum Sah Shanaischaraya Namah", "oil, black sesame or blankets on Saturdays", "Saturday", "pray to Hanuman or Shani", "blue sapphire", "work steadily, help the elderly and be patient"),
}
for g, (mantra, charity, day, worship, stone, habit) in GR.items():
    name = g.capitalize()
    t(f"remedy.graha.{g}.mantra", f"For {name}: chant {mantra}, 108 times, ideally on {day}." + CARE)
    t(f"remedy.graha.{g}.charity", f"For {name}: give {charity}.")
    t(f"remedy.graha.{g}.fasting", f"For {name}: a fast or light food on {day}, if your health allows.")
    t(f"remedy.graha.{g}.worship", f"For {name}: {worship}.")
    t(f"remedy.graha.{g}.gemstone", f"{name}'s stone is {stone}. Please wear it only after a qualified astrologer has checked your whole chart; the wrong stone can do harm.")
    t(f"remedy.graha.{g}.habits", f"For {name}: {habit}.")

# ---- Panchang ----
P = {
    "intro": "The Panchang gives the five limbs of each day: Tithi, Vara (weekday), Nakshatra, Yoga and Karana. Together they show whether a day suits a task.",
    "tithi": "The Tithi is the lunar day, the Moon's distance from the Sun in 12° steps. Festivals and vrats follow it.",
    "nakshatra": "The Nakshatra of the day is where the Moon is. It sets the mood of the day and is key for Muhurat.",
    "yoga": "The Yoga of the day comes from the Sun and Moon together. 27 Yogas repeat; a few are avoided for auspicious work.",
    "karana": "A Karana is half a Tithi. Vishti (Bhadra) is avoided for new beginnings.",
    "vara": "Vara is the weekday, each ruled by a planet. Sunday is the Sun's, Monday the Moon's, and so on.",
    "paksha": "Shukla Paksha is the bright half from new Moon to full Moon; Krishna Paksha is the dark half. The bright half is usually preferred for new starts.",
    "month": "Amanta months run from new Moon to new Moon (South and West India). Purnimanta months run from full Moon to full Moon (North India). Both are shown.",
    "rahu_kalam": "Rahu Kalam is one-eighth of the daytime, avoided for new starts. Routine work is fine.",
    "yamaganda": "Yamaganda is another part of the day avoided for auspicious beginnings.",
    "gulika": "Gulika Kalam is the part of the day ruled by Gulika, Saturn's son. Things started now tend to repeat, so avoid starting anything you don't want repeated.",
    "abhijit": "Abhijit Muhurta is the time around local midday, good for most important work (many avoid it on Wednesdays).",
    "brahma": "Brahma Muhurta is about an hour and a half before sunrise, ideal for prayer, meditation and study.",
    "durmuhurta": "Durmuhurta is a short inauspicious window in the day, avoided for important beginnings.",
    "hora": "Each Hora is ruled by a planet. Choose a Hora whose planet suits the task: Jupiter for learning, Venus for arts, Mercury for business.",
    "choghadiya": "Choghadiya divides the day and night into eight parts each. Amrit, Shubh and Labh are good; Char is fine for travel; Udveg, Kaal and Rog are avoided.",
    "lagna_timings": "These are the times each sign rises at your place today. A fixed sign rising is good for lasting work.",
    "panchaka": "Panchaka is when the Moon is in the last five Nakshatras (Dhanishta to Revati). Some activities, such as starting construction, are traditionally avoided then.",
    "tarabala": "Tarabala compares today's Nakshatra with your birth Nakshatra. Some counts are friendly and some are not.",
    "chandrabala": "Chandrabala compares today's Moon sign with yours. It is good when the Moon is 1st, 3rd, 6th, 7th, 10th or 11th from your Moon.",
    "varjyam": "Varjyam (Tyajyam) is a short window in each Nakshatra that is avoided for new work.",
    "amrit_kalam": "Amrit Kalam is a short, very auspicious window in each Nakshatra, good for important beginnings.",
    "vijaya": "Vijaya Muhurta is in the afternoon and favours success, travel and contests.",
    "godhuli": "Godhuli is the dusk time when cattle come home. It is traditionally good for weddings.",
    "samvatsara": "Each year in the 60-year Jovian cycle has a name, such as Krodhi or Vishvavasu, used in rituals.",
    "ritu": "There are six Ritus (seasons) of two lunar months each: Vasanta, Grishma, Varsha, Sharad, Hemanta and Shishira.",
    "disha_shool": "Disha Shool is the direction traditionally avoided for starting a journey on each weekday.",
    "sankalpam": "These are the details a priest recites in the Sankalpam: the year, season, month, fortnight, Tithi, weekday and Nakshatra.",
}
for k, s in P.items():
    t(f"panchang.{k}", s)
for k, s in {
    "bava": "Bava: good for steady, lasting work.", "balava": "Balava: good for religious and charitable work.", "kaulava": "Kaulava: good for friendships and agreements.",
    "taitila": "Taitila: good for home, comfort and beauty.", "gara": "Gara: good for farming and building.", "vanija": "Vanija: good for trade and business.",
    "vishti": "Vishti (Bhadra): avoided for auspicious beginnings; fine for strong, defensive work.", "shakuni": "Shakuni: good for medicine and advice; avoid new starts.",
    "chatushpada": "Chatushpada: linked with animals and land; avoid new starts.", "naga": "Naga: linked with serpents; avoid new starts.", "kimstughna": "Kimstughna: fairly good, used for routine work.",
}.items():
    t(f"karana.{k}", s)
for k, s in {
    "udveg": "Udveg: avoided for new work; can suit government matters.", "char": "Char: moving and changeable, good for travel.", "labh": "Labh: good for gains, trade and learning.",
    "amrit": "Amrit: the best Choghadiya, good for all work.", "kaal": "Kaal: avoided for new work.", "shubh": "Shubh: auspicious, good for ceremonies.", "rog": "Rog: avoided, especially for health matters and new work.",
}.items():
    t(f"chog.{k}", s)

# ---- horoscope and score ----
t("horoscope.intro", "These horoscopes are worked out from the real positions of the planets counted from your Moon sign (or Lagna), not written by hand each day.")
t("score.intro", "The day score adds up the Moon's transit from your Moon, Tarabala, the day's Panchang and the running Dasha. It is a guide to plan your day, not a verdict.")
t("score.good", "A good day: things are likely to move smoothly. A fine day for important tasks.")
t("score.mixed", "A mixed day: some things flow and some need patience. Keep plans flexible.")
t("score.gentle", "Go gently today: avoid big risks and new starts if you can, and give extra time to rest and routine work.")
t("lucky.intro", "Lucky planets come from the lords of your Lagna, 5th and 9th houses. Lucky days, colours, numbers, directions and times follow those planets. They are gentle helps, not guarantees.")

# ---- Vastu ----
V = {
    "intro": "Vastu Shastra gives each direction a nature. This guide shows the traditionally best and avoided directions for each part of a home. Use it as guidance; for building changes please ask a qualified consultant.",
    "entrance": "The main door is best in the north, north-east or east, where morning light and good energy enter.",
    "pooja": "The pooja room is best in the north-east, the most sacred corner, facing east or north while praying.",
    "kitchen": "The kitchen is best in the south-east, the corner of fire (Agni); the north-west is the next choice.",
    "master_bedroom": "The master bedroom is best in the south-west, which gives stability to the head of the family.",
    "children_bedroom": "Children's rooms suit the west or north-west, good for growth and study.",
    "guest_room": "The guest room suits the north-west, the corner of movement, so guests come and go comfortably.",
    "living": "The living room suits the north or east, open and well lit.",
    "study": "The study suits the north-east, east or west; face east or north while studying.",
    "toilet": "Toilets and bathrooms suit the west or north-west; avoid the north-east and the centre.",
    "staircase": "Staircases suit the south, west or south-west, climbing clockwise.",
    "water_underground": "Underground tanks and borewells suit the north-east, north or east.",
    "water_overhead": "Overhead tanks suit the south-west, which can carry weight.",
    "locker": "Keep the locker in the south or south-west, opening towards the north, the direction of Kubera.",
}
for k, s in V.items():
    t(f"vastu.{k}", s)
for d, s in {"N": "The north is ruled by Kubera and Mercury: money, careers and new chances.", "NE": "The north-east (Ishanya) is the most sacred zone: prayer, light and clear thinking. Keep it clean and light.",
             "E": "The east is ruled by the Sun and Indra: health, social standing and fresh starts.", "SE": "The south-east is the fire zone (Agni): cooking, energy and cash flow.",
             "S": "The south is ruled by Yama and Mars: rest, fame and strength. Good for heavy, solid structures.", "SW": "The south-west (Nairutya) gives stability and control. Best for the master bedroom and heavy items.",
             "W": "The west is ruled by Varuna and Saturn: gains from effort, and good for dining and children.", "NW": "The north-west (Vayavya) is the air zone: movement, guests, support and relationships."}.items():
    t(f"vastu.direction.{d}", s)

# ---- extras ----
t("lucky.gem_caution", "A lucky gemstone is only a suggestion from your Lagna, 5th and 9th lords. Please have your whole chart checked by a qualified astrologer before wearing any stone.")
t("career.job", "The chart leans towards a job or service: steady work under an organisation suits you more than running your own business.")
t("career.business", "The chart leans towards business: the 7th and 10th houses and Mercury support trading and your own ventures.")
t("career.both", "Both a job and business are possible. Many people with this pattern do best with a job first and business later, or a side business.")
t("rudraksha.intro", "Rudraksha beads are sacred to Shiva, and each face count (mukhi) is linked with a planet. Buy only genuine, tested beads, and wear them with respect. They are a devotional aid, not a cure.")
t("marriage_nakshatra.intro", "This list shows which partner Nakshatras score well with yours in Guna Milan. It is a first filter only; the two full charts must still be compared.")
t("facing.intro", "Stand at the main door and look outwards: the direction you face is the house's facing. East and north facings are usually preferred, but a good layout matters more.")
for d, s in {"N": "North facing: very good for wealth and opportunities (Kubera's direction).", "NE": "North-east facing: very auspicious, bringing light and good health.",
             "E": "East facing: very good, with morning sunlight and good name.", "SE": "South-east facing: acceptable with a careful layout; fire energy can bring quarrels if unbalanced.",
             "S": "South facing: workable with a good layout; many successful homes face south.", "SW": "South-west facing: usually avoided unless the layout corrects it.",
             "W": "West facing: good for gains from effort; fine with a proper layout.", "NW": "North-west facing: brings movement and support; fine with a good layout."}.items():
    t(f"facing.{d}", s)
ISHTA = {"sun": "Shiva, Rama or Surya", "moon": "Parvati, Gauri or Krishna", "mars": "Hanuman, Subramanya or Narasimha", "mercury": "Vishnu or Ganesha",
         "jupiter": "Vishnu, Dattatreya or Dakshinamurthy", "venus": "Lakshmi or Parashurama", "saturn": "Hanuman, Shani or Kurma", "rahu": "Durga or Varaha", "ketu": "Ganesha or Matsya"}
for g, d in ISHTA.items():
    t(f"ishta.{g}", f"When this planet points to your Ishta Devata, the traditional choices are {d}. Choose the form you feel close to.", title=f"Ishta Devata through {g.capitalize()}")
RUD = {1: "sun", 2: "moon", 3: "mars", 4: "mercury", 5: "jupiter", 6: "venus", 7: "saturn", 8: "rahu", 9: "ketu"}
for n, g in RUD.items():
    t(f"rudraksha.{n}", f"The {n}-mukhi Rudraksha is linked with {g.capitalize()}. It is worn to support that planet's good qualities, after proper purification and with respect.", title=f"{n}-mukhi Rudraksha")
t("ishta.intro", "Your Ishta Devata, the form of God closest to you, is read from the planet in the 12th from the Atmakaraka in the Navamsa (or that sign's lord). Any form you feel devoted to is right; this is only a traditional pointer.")
