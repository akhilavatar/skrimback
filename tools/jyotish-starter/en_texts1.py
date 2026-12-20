# Jyotish Mitra round 30: English starter texts, part 2 (notes, glossary,
# yogas, KP, dignity, book extras, dashas, transits, matching).
# Format: key -> (title or None to use the catalog label, simple, detail or None)

T = {}
def t(key, simple, detail=None, title=None):
    T[key] = (title, simple, detail)

# ---- basics ----
t("disclaimer.general", "Jyotish Mitra follows traditional Vedic astrology. Readings are guidance for reflection, not guarantees. They never replace a doctor, lawyer or financial adviser.", title="Please read")
t("note.single_placement", "One placement never decides a life. Always read it together with the whole chart: the Lagna, the house lords, aspects and the running Dasha.", title="Read the whole chart")
t("note.unknown_time", "Without a birth time there is no Lagna, so the houses are counted from the Moon's sign. Moon-based readings are still useful, but house details are less certain.", title="Birth time unknown")
t("note.old_clock", "Before 1956, parts of India used local times such as Bombay or Calcutta time, and wartime clocks ran an hour ahead from 1942 to 1945. Please check which clock the birth time was written in.", title="Check the old clock")

# ---- glossary ----
t("glossary.kundli", "A Kundli is a map of the sky at the moment and place of birth. It shows where the nine grahas were in the twelve signs and houses.")
t("glossary.lagna", "The Lagna is the sign rising on the eastern horizon at birth. It sets the 1st house and changes about every two hours, so the birth time matters.")
t("glossary.rashi", "Your Rashi is the sign the Moon was in at birth. Most daily horoscopes in India are read from it.")
t("glossary.nakshatra", "The sky is split into 27 Nakshatras (lunar mansions) of 13°20′ each. The Moon's Nakshatra at birth sets your Dasha and much of your nature.")
t("glossary.pada", "Each Nakshatra has four padas (quarters) of 3°20′. The pada decides your naming syllable and your Navamsa sign.")
t("glossary.graha", "Grahas are the nine planets of Jyotish: Sun, Moon, Mars, Mercury, Jupiter, Venus, Saturn, Rahu and Ketu.")
t("glossary.bhava", "A bhava is a house. The twelve houses cover areas of life such as money, home, children, marriage and career.")
t("glossary.ayanamsha", "The ayanamsha is the gap between the tropical zodiac and the star-based (sidereal) zodiac used in India, about 24° today. Jyotish Mitra uses the Lahiri ayanamsha.")
t("glossary.retrograde", "A planet is retrograde (vakri) when it seems to move backward from Earth. Its results often come with delay, review or a second try.")
t("glossary.combust", "A planet is combust (asta) when it is very close to the Sun. Its light is hidden, so its results can feel weaker.")
t("glossary.rahu_ketu", "Rahu and Ketu are the two points where the Moon's path crosses the Sun's. They are shadow planets: Rahu brings desire and worldly drive, Ketu brings detachment.")
t("glossary.dasha", "A Dasha is a planetary period. In Vimshottari Dasha each planet rules a set number of years, and life's themes follow the running Dasha lord.")
t("glossary.antardasha", "An Antardasha is a sub-period inside a Mahadasha. It mixes the themes of both planets for months or a few years.")
t("glossary.pratyantar", "A Pratyantar dasha is the third level, a period of weeks or months inside an Antardasha, used for finer timing.")
t("glossary.gochar", "Gochar means transit: where the planets are moving today, compared with your birth chart, usually counted from your Moon sign.")
t("glossary.sade_sati", "Sade Sati is the roughly seven and a half years when Saturn moves through the sign before your Moon, your Moon sign and the sign after. It asks for patience and steady work.")
t("glossary.dhaiya", "Dhaiya (Small Panoti) is the two and a half years when Saturn is 4th or 8th from your Moon. It can bring extra responsibility or worry.")
t("glossary.yoga", "In a chart, a yoga is a special combination of planets that gives a particular result, such as Raja Yoga for status or Dhana Yoga for wealth.")
t("glossary.dosha", "A dosha is a combination that is read as a difficulty, such as Manglik dosha. Most doshas have cancellations, so they must be checked carefully.")
t("glossary.varga", "Divisional charts (vargas) divide each sign into smaller parts to study one area of life closely, such as D9 for marriage or D10 for career.")
t("glossary.navamsa", "The Navamsa (D9) divides each sign into nine parts. It shows marriage and the inner strength of each planet.")
t("glossary.dasamsa", "The Dasamsa (D10) divides each sign into ten parts and is read for career and achievements.")
t("glossary.shadbala", "Shadbala adds up six kinds of strength for each planet: position, direction, time, motion, natural strength and aspects. A planet with enough rupas can give its results fully.")
t("glossary.ashtakavarga", "Ashtakavarga gives each sign points (bindus) from the planets and the Lagna. Signs with more points give better results, especially in transits.")
t("glossary.panchang", "The Panchang is the Hindu almanac. Its five limbs are Tithi, Vara, Nakshatra, Yoga and Karana, used to pick good times.")
t("glossary.tithi", "A Tithi is a lunar day: each 12° the Moon gains on the Sun. There are 30 in a lunar month, 15 waxing and 15 waning.")
t("glossary.karana", "A Karana is half a Tithi. There are eleven Karanas; Vishti (Bhadra) is avoided for auspicious work.")
t("glossary.nitya_yoga", "The Yoga of the day comes from adding the Sun's and Moon's longitudes. There are 27, some good and some to avoid.")
t("glossary.rahu_kalam", "Rahu Kalam is about an hour and a half each day that is traditionally avoided for new starts. Its time changes with the weekday and sunrise.")
t("glossary.muhurat", "A Muhurat is an auspicious time chosen for an important start, such as a wedding, griha pravesh or a new business.")
t("glossary.hora", "A Hora is a planetary hour. Each hour from sunrise is ruled by a planet, used to choose the right hour for a task.")
t("glossary.choghadiya", "Choghadiya splits day and night into eight parts each, marked good, mixed or bad. It is widely used in western India for quick timing.")
t("glossary.tarabalam", "Tarabalam checks the day's Nakshatra against your birth Nakshatra. Some counts are friendly, some are not.")
t("glossary.chandrabalam", "Chandrabalam checks the day's Moon sign against your Moon sign. The Moon in the 1st, 3rd, 6th, 7th, 10th or 11th from yours is good.")
t("glossary.varshaphal", "Varshaphal is a yearly chart cast for the moment the Sun returns to its birth position each year. It describes that year.")
t("glossary.muntha", "Muntha is a point in the yearly chart that moves one sign each year from the birth Lagna. Its house shows a focus for the year.")
t("glossary.kp", "KP (Krishnamurti Paddhati) is a system that divides each Nakshatra into nine sub-parts. The sub-lord of a house cusp decides whether its matter happens.")
t("glossary.guna_milan", "Guna Milan is the North Indian matching method: eight kootas worth 36 points in all, read from both Moons.")
t("glossary.manglik", "Manglik (Kuja dosha) is read when Mars sits in certain houses. It is very common and often cancelled, so it should never be judged alone.")
t("glossary.lal_kitab", "Lal Kitab is a later North Indian system with its own house rules and simple, practical remedies.")

# ---- yogas ----
t("yoga.gajakesari", "Jupiter and the Moon support each other. It gives good name, wisdom, helpful friends and steady prosperity.", "It is one of the best-known yogas. Its strength depends on the condition of Jupiter: if Jupiter is weak, combust or in an enemy's sign the results are milder.")
t("yoga.budhaditya", "The Sun and Mercury together give intelligence, good speech and skill in studies and business.", "It is very common because Mercury is always close to the Sun. It works best when Mercury is not combust.")
t("yoga.raja", "Lords of a kendra and a trikona join hands. It can bring status, authority and success.", "Raja Yoga gives its results mainly in the Dashas of the planets that form it.")
t("yoga.dhana", "Lords of wealth houses join the lords of luck. It points to earning and keeping money.", "The more and stronger the planets, the better the results. Check the 2nd and 11th houses together.")
t("yoga.ruchaka", "Mars is strong in a kendra. It gives courage, physical strength and a leader in action.", "One of the five Pancha Mahapurusha yogas.")
t("yoga.bhadra", "Mercury is strong in a kendra. It gives sharp intelligence, eloquence and business skill.", "One of the five Pancha Mahapurusha yogas.")
t("yoga.hamsa", "Jupiter is strong in a kendra. It gives wisdom, good conduct and respect from others.", "One of the five Pancha Mahapurusha yogas.")
t("yoga.malavya", "Venus is strong in a kendra. It gives charm, comforts, art and a happy family life.", "One of the five Pancha Mahapurusha yogas.")
t("yoga.sasa", "Saturn is strong in a kendra. It gives authority, endurance and success through hard work.", "One of the five Pancha Mahapurusha yogas.")
t("yoga.chandra_mangala", "The Moon and Mars together give earning power and drive, especially in business.", "It can also make feelings quick to flare, so calm handling of money and words helps.")
t("yoga.sunapha", "Planets in the 2nd from the Moon give self-earned wealth and a resourceful mind.")
t("yoga.anapha", "Planets in the 12th from the Moon give good health, pleasant manners and a generous nature.")
t("yoga.durudhara", "Planets on both sides of the Moon give comfort, wealth and support from others.")
t("yoga.kemadruma", "The Moon has no planets beside it. It can bring loneliness or ups and downs, but it is very often cancelled.", "Planets in a kendra from the Lagna or the Moon, or a strong Moon, reduce or cancel it. Never read it alone.")
t("yoga.vesi", "Planets in the 2nd from the Sun give a truthful, balanced and hard-working nature.")
t("yoga.vasi", "Planets in the 12th from the Sun give a generous and skilful nature.")
t("yoga.ubhayachari", "Planets on both sides of the Sun give a confident, capable person with good standing.")
t("yoga.adhi", "Benefics in the 6th, 7th and 8th from the Moon give leadership, comfort and victory over rivals.")
t("yoga.amala", "A benefic in the 10th gives a spotless reputation and good deeds that are remembered.")
t("yoga.neecha_bhanga", "A debilitated planet has its weakness cancelled. Early struggle can turn into strong success later.")
t("yoga.viparita", "Lords of difficult houses sit in difficult houses. Trouble tends to cancel trouble, giving gains after hardship.")
t("yoga.parivartana", "Two planets sit in each other's signs. They act as a strong team and link the two houses involved.")

# ---- KP ----
t("kp.cusp", "In KP each house begins at an exact degree, the cusp. The cusp's sub-lord decides whether that house's matters will happen.")
t("kp.star_lord", "Every planet sits in a Nakshatra whose lord is its star lord. In KP the star lord shows what results the planet will give.")
t("kp.sub_lord", "Each Nakshatra is split into nine sub-parts in Vimshottari proportions. The sub-lord decides whether the result is good or bad.")
t("kp.significator", "Significators are the planets that can give a house's results. KP ranks them in four levels, strongest first.")
t("kp.ruling_planets", "Ruling planets are the planets ruling the moment: the day, the Moon's sign and star, and the Lagna's sign and star. KP uses them to confirm timing and the birth time.")
t("kp.sub_sub", "The sub-sub lord splits each sub-part again, for very fine timing. It needs an exact birth or question time.")
t("kp.retrograde", "In KP, when a planet sits in the star or sub of a retrograde planet, the matter it promises can be delayed until the planet turns direct.")
t("kp.node_agents", "Rahu and Ketu have no signs of their own. In KP they act as agents of their sign lord, star lord, the planets with them and those aspecting them.")
t("kp.marriage", "KP looks at the sub-lord of the 7th cusp. If it signifies the 2nd, 7th or 11th house, marriage is promised; the 1st, 6th and 10th work against it.")
t("kp.horary", "In KP horary you think of a question and pick a number from 1 to 249. Each number is one slice of the zodiac, which becomes the Lagna for the answer.")
t("kp.transit", "KP times events by the day a moving planet enters the star and sub of the right significators. This list shows those days for one planet.")

# ---- dignity and strength ----
t("dignity.exalted", "Exalted: the planet is in its best sign and can give its results at full strength.")
t("dignity.moolatrikona", "Moolatrikona: the planet is in its office sign, strong and well-intentioned, just below exaltation.")
t("dignity.own", "Own sign: the planet is at home, comfortable and reliable.")
t("dignity.great_friend", "Great friend's sign: the planet is well supported and gives good results.")
t("dignity.friend", "Friend's sign: the planet is fairly comfortable and helpful.")
t("dignity.neutral", "Neutral sign: the planet gives average results, shaped by its house and aspects.")
t("dignity.enemy", "Enemy's sign: the planet is uneasy and its results can come with effort or friction.")
t("dignity.great_enemy", "Great enemy's sign: the planet is under strain; its results need care and patience.")
t("dignity.debilitated", "Debilitated: the planet is in its weakest sign. Check for Neecha Bhanga, which can cancel the weakness.")
t("strength.strong", "This planet has enough Shadbala to give its results fully, good or bad, according to what it rules.")
t("strength.weak", "This planet has less Shadbala than it needs. Its results can be delayed or partial; supporting it helps.")

# ---- book extras (round 27) ----
t("book.shodhana", "These reductions remove repeated points from the Ashtakavarga so only the real strength is left. The Shodhya Pinda is used for timing and longevity.")
t("book.argala", "Argala is support a house gets from planets in the 2nd, 4th and 11th from it. Planets in the 12th, 10th and 3rd can block it (Virodha).")
t("book.nabhasa", "Nabhasa Yogas come from the overall pattern of the seven planets, such as how many signs they fill. They describe the general tone of life.")
t("book.special_lagnas", "Bhava, Hora and Ghati Lagna move faster than the Sun from sunrise. Hora Lagna is read for wealth and Ghati Lagna for power and status.")
t("dasha.ashtottari", "Ashtottari is a 108-year Dasha with eight lords and no Ketu. Some schools use it when Rahu is in a kendra or trikona from the Lagna lord.")

# ---- dashas ----
t("dasha.vimshottari", "Vimshottari is the main Dasha system: 120 years shared by nine planets, starting from the lord of your birth Nakshatra.")
t("dasha.antardasha", "Each Mahadasha is split into nine Antardashas in the same order. The sub-period mixes both planets' themes.")
t("dasha.pratyantar", "The Pratyantar is the third level, used for timing within an Antardasha.")
t("dasha.yogini", "Yogini Dasha is a 36-year cycle of eight Yoginis, popular in North India for quick confirmation of timing.")
t("dasha.char", "Char Dasha (Jaimini) runs by signs rather than planets. Each sign gets 1 to 12 years from where its lord sits.")

# ---- transits ----
t("gochar.intro", "Transits show where the planets are now, counted from your Moon sign. Slow planets (Saturn, Jupiter, Rahu, Ketu) set the long tone; fast ones colour the days.")
t("gochar.sade_sati", "Saturn is passing through the sign before your Moon, your Moon sign or the sign after. It is a time for patience, steady work and simple living, not fear.")
t("gochar.sade_sati.rising", "The first phase: Saturn is 12th from your Moon. Expenses, travel or sleep can need attention. Plan money carefully.")
t("gochar.sade_sati.peak", "The middle phase: Saturn is over your Moon. The mind can feel heavy, so rest, routine and support from others matter most.")
t("gochar.sade_sati.setting", "The last phase: Saturn is 2nd from your Moon. Family and money need care; the burden is lifting.")
t("gochar.dhaiya.4", "Saturn is 4th from your Moon (Kantaka). Home, mother, property and peace of mind need attention.")
t("gochar.dhaiya.8", "Saturn is 8th from your Moon (Ashtama Shani). Health and sudden changes need care; avoid risky decisions.")
t("gochar.varshaphal", "The Varshaphal is your yearly chart. It shows the themes of the year from one birthday to the next.")
t("gochar.muntha", "The Muntha's house in the yearly chart shows where the year's focus lies. In houses 6, 8 and 12 it asks for care.")

# ---- matching ----
t("match.intro", "Matching compares two charts. Guna Milan and the Poruthams look at both Moons; a full check also weighs the 7th house, the Navamsa, Manglik dosha and the Dashas.")
t("koota.varna", "Varna (1 point) compares spiritual temperament. It is the smallest koota.")
t("koota.vashya", "Vashya (2 points) shows natural attraction and who influences whom.")
t("koota.tara", "Tara (3 points) compares birth stars for health and well-being together.")
t("koota.yoni", "Yoni (4 points) compares physical and instinctive compatibility.")
t("koota.maitri", "Graha Maitri (5 points) compares the Moon sign lords: how well the two minds get along.")
t("koota.gana", "Gana (6 points) compares temperament: deva, manushya or rakshasa.")
t("koota.bhakoot", "Bhakoot (7 points) compares Moon signs for family welfare and finances.")
t("koota.nadi", "Nadi (8 points) is the largest koota, read for health and children. Same Nadi gives zero unless cancelled.")
t("match.score.high", "28 or more out of 36 is a very good Guna Milan. Still check Manglik dosha and the two charts.")
t("match.score.good", "18 to 27 out of 36 is an acceptable Guna Milan. Most marriages are arranged in this range.")
t("match.score.low", "Below 18 is a weak Guna Milan. Many astrologers look further at the charts before deciding; cancellations can apply.")
t("match.nadi_dosha", "Both have the same Nadi. Traditionally a serious point, but it is cancelled in several cases, such as the same Rashi with different Nakshatras.")
t("match.bhakoot_dosha", "The Moon signs fall 2/12, 6/8 or 5/9 from each other. It is cancelled when the sign lords are friends or the same.")
t("match.manglik", "Mars sits in a Manglik house in this chart. It is common and often cancelled; compare with the partner's chart.")
t("match.manglik_bhanga", "This Manglik dosha is cancelled, so it is not counted against the match.")
t("match.dasa_porutham", "Dasa Porutham compares the two Dasha timelines: the birth Dasha lords should not be enemies, and both should not change Mahadasha at almost the same time. It is a light check beside each chart's own strength.")
t("match.synastry", "This shows where one person's Moon, Venus, Mars and Jupiter fall in the other's chart. Placements in houses 1, 5, 7 and 11 usually help closeness.")
for k, s in {
    "dina": "Dina Porutham checks the birth stars for health and day-to-day harmony.",
    "gana": "Gana Porutham compares temperament between the two.",
    "mahendra": "Mahendra Porutham is read for progeny and family growth.",
    "stree_deergha": "Stree Deergha Porutham is read for the wife's well-being and prosperity; more distance between the stars is better.",
    "yoni": "Yoni Porutham compares physical compatibility.",
    "rasi": "Rasi Porutham compares Moon signs for family continuity.",
    "rasyadhipathi": "Rasyadhipathi Porutham checks that the Moon sign lords are friendly.",
    "vasya": "Vasya Porutham shows mutual attraction.",
    "rajju": "Rajju Porutham is treated as very important in South India and is read for the couple's long life together.",
    "vedha": "Vedha Porutham checks that the two stars do not obstruct each other.",
}.items():
    t(f"porutham.{k}", s)
