# Jyotish Mitra rounds 33–37: English texts for the new sections, in our own
# words from the classical rules. Built into the app (round 32 decision); an
# editor's approved text replaces any of them.
from en_texts3 import T, t  # noqa: F401

# ---- round 33: favourable and unfavourable things ----
t("favour.intro", "Your favourable planets are the lords of your Lagna, 5th and 9th houses: the self, merit and fortune. Their days, colours, numbers, directions, metals and gods are the ones tradition links with support for you.", "Use them for new starts, important meetings and prayer. Without an exact birth time they are counted from your Moon sign.")
t("favour.unfavourable", "The lords of your 6th, 8th and 12th houses rule effort, sudden change and loss. Their days and colours are less suited for big beginnings like a wedding, a business launch or a purchase.", "This is not bad luck. These planets also give strength to work through problems, and their gods are prayed to for protection. Any planet that also rules a good house is left out of this list.")
t("favour.metal", "Each planet has a metal: copper for the Sun and Mars, silver for the Moon and Venus, bronze for Mercury, gold for Jupiter, iron for Saturn, lead for Rahu and mixed metal for Ketu. Tradition suggests rings, bangles or vessels of your favourable metals.", "Metals are a traditional practice, not a cure. Check with a doctor if you have a skin allergy to any metal.")
t("favour.god", "Each planet is linked with a form of God. Praying on the planet's day to the god of a favourable planet is the simplest and safest traditional way to strengthen it.", "Pray in whatever way your family follows; sincerity matters more than the form.")

# ---- round 34: chakras ----
t("chakra.sarvatobhadra", "The Sarvatobhadra chakra is a 9 by 9 square with the 28 Nakshatras round the edge. A planet in a Nakshatra 'strikes' (vedha) along three lines across the square. We check what today's planets strike among your birth points: your birth Nakshatra, Lagna sign, birth tithi and birth weekday.", "Strikes by the Moon, Mercury, Jupiter and Venus help; strikes by the Sun, Mars, Saturn, Rahu and Ketu hinder. One strike means little. Two or three on your birth points at once is a time to act (benefics) or to go carefully (malefics), and it should agree with the running Dasha.")
t("chakra.sudarshana", "Parasara's Sudarshana chakra puts three charts in one: houses counted from the Lagna (body), the Moon (mind) and the Sun (soul). A house that is strong from all three gives its results most surely.", "Its Dasha gives each year of life to one house: year 1 the 1st house, year 2 the 2nd, and so on, starting again every 12 years. Each year splits into 12 one-month parts, one for each sign from the year's sign.")
t("chakra.sudarshana.year", "This year's house is judged from where the planets stood when the year began (your solar return). Benefics in the 1st, 4th, 5th, 7th, 8th, 9th or 10th from the year's sign help, and malefics help in the 3rd, 6th and 11th.", "Malefics elsewhere spoil the houses they sit in; Rahu on the year's sign is the hardest. Read the three signs (from Lagna, Moon and Sun) together.")
t("chakra.kota", "The Kota chakra pictures your birth Nakshatra as a fort with four rings: the inner hall, the middle, the walls and the outside. Today's planets are placed in it by their Nakshatras.", "Benefics inside the fort protect; malefics in the inner hall call for care with health and safety. The Kota Swami, the lord of your Moon sign, shows how well you hold the fort. Layouts of this chakra differ between books, so treat it as a second opinion.")

for _k, _w in [("ui.kundli.tools", "Chakras, sign Dashas, Tajaka year and chart basics"), ("ui.screen.tools", "More from the books")]:
    t(_k, _w, title=_w)

# ---- round 35: chart basics ----
t("basics.functional", "Besides being kind or harsh by nature, each planet does good or harm for your Lagna by the houses it rules. Lords of the trines (1st, 5th, 9th) help; lords of the 3rd, 6th and 11th tend to cause trouble; a kind planet ruling a quadrant (4th, 7th, 10th) turns less helpful; lords of the 2nd, 8th and 12th are neutral, the 8th the hardest.", "Functional benefics in quadrants and trines give good results. Functional malefics do best in the 3rd, 6th, 8th and 12th, where they spoil the troubles of those houses.")
t("basics.yogakaraka", "A Yogakaraka rules both a quadrant and a trine from your Lagna, so it joins effort with fortune. It is the most helpful planet in your chart, and its periods often bring rise and recognition.", "Only some Lagnas have one: Saturn for Taurus and Libra, Mars for Cancer and Leo, Venus for Capricorn and Aquarius.")
t("basics.badhaka", "The Badhaka house brings obstacles that come from outside: delays, blocks and troubles that are hard to explain. It is the 11th from a movable Lagna, the 9th from a fixed one and the 7th from a dual one; its lord is the Badhaka planet.", "Periods of the Badhaka planet and of planets in that house can bring hurdles. Prayer and patience are the traditional answer.")
t("basics.rasi_drishti", "Signs aspect signs too. A movable sign aspects the three fixed signs except the one next to it, a fixed sign the three movable signs except the one next to it, and a dual sign the other three dual signs. A planet aspects whatever its sign aspects.", "Sign aspects are used mostly in Jaimini astrology, for Arudhas, Chara Karakas and sign-based Dashas.")
t("basics.graha_arudha", "A planet's Arudha shows how that planet's matters look to the world: the image rather than the reality. Count from the planet to its own sign, then the same number again; if that lands on the planet or opposite it, take the 10th from there.", "For planets that own two signs, the stronger sign is used, by the textbook's rules: more planets, then the help of Jupiter, Mercury and the lord, and so on.")
t("basics.sree_lagna", "Sree Lagna is the point of prosperity. It is the Lagna moved on by the share of its Nakshatra the Moon had covered at birth, applied to the whole zodiac.", "Planets and good yogas involving the Sree Lagna, its lord and the houses from it show wealth and comfort. It is also the starting sign of Sudasa.")

# ---- round 36: sign-based Dashas ----
t("sign_dasha.narayana", "Narayana Dasha runs through the signs rather than the planets, and shows the outer events of life: what the world brings you. It starts from the stronger of your Lagna and 7th house.", "Read each period's sign as a temporary Lagna: planets in it and in the quadrants and trines from it show what comes forward. Its sub-periods are equal twelfths of the period.")
t("sign_dasha.kendradi", "Lagna Kendradi Dasha takes the quadrants from your Lagna first, then the next houses, then the last ones. It is used much like Narayana Dasha for the general course of life.", "Periods of signs holding strong benefics or a Yogakaraka tend to be the better ones.")
t("sign_dasha.sudasa", "Sudasa starts from the Sree Lagna, the point of prosperity, and shows the rise and fall of wealth and comfort over life.", "Only the unspent part of the first period is left at birth. Periods of signs with the Sree Lagna's lord or strong benefics bring growth in money and status.")
t("sign_dasha.drig", "Drig Dasha starts from the 9th house and the signs it aspects, then the 10th and 11th. It is used for growth in religion, philosophy and inner life.", "Periods of signs linked to the 9th, its lord and Jupiter tend to bring learning, travel for faith and spiritual progress.")

# ---- round 37: the full Varshaphal (Tajaka) ----
t("tajaka.intro", "The Tajaka reading judges one year of life from the chart cast when the Sun comes back to its birth position. It looks at the Muntha, the lord of the year, the strength of each planet that year, special Tajaka aspects and yogas, sensitive points called Sahams, and Dashas that run inside the year.", "The yearly chart works only as a layer on top of the birth chart: a promise missing from the birth chart is rarely given by one year alone.")
t("tajaka.day_night", "A year that begins between sunrise and sunset is a day year; otherwise it is a night year. This changes which candidate leads for the lord of the year, how Harsha bala is counted and how most Sahams are worked out.", "Day years favour the Sun's sign lord and the masculine planets; night years favour the Moon's sign lord and the feminine planets.")
_MUNTHA = {
    1: "Muntha in the 1st house of the year's chart brings good health, confidence and new beginnings.",
    2: "Muntha in the 2nd house favours money, family meals and kind words. Savings tend to grow.",
    3: "Muntha in the 3rd house brings success through your own effort, courage, short trips and help from siblings.",
    4: "Muntha in the 4th house can bring disputes about home, property or vehicles and some loss of standing. Keep calm at home and check papers carefully.",
    5: "Muntha in the 5th house brings fame, good ideas, joy from children and success in studies.",
    6: "Muntha in the 6th house points to health care, debts and quarrels needing attention. Steady routines and regular check-ups help.",
    7: "Muntha in the 7th house can bring strain in marriage and partnerships and many demands. Patience and clear talks help.",
    8: "Muntha in the 8th house is a year of sudden turns and hurdles. Avoid big risks, drive carefully and keep money reserves.",
    9: "Muntha in the 9th house is excellent: luck, blessings, long journeys and help from elders and teachers.",
    10: "Muntha in the 10th house is excellent for career: promotion, status and recognition.",
    11: "Muntha in the 11th house is excellent for gains: income, wishes fulfilled and support from friends.",
    12: "Muntha in the 12th house brings heavy spending and travel. Plan expenses, and use the year for rest, charity and inner work.",
}
for _h, _s in _MUNTHA.items():
    t(f"tajaka.muntha.house.{_h}", _s, "Planets with the Muntha colour these results: Jupiter or Venus there help, Saturn or Mars there add strain. The Muntha's lord and its strength also matter.")
t("tajaka.year_lord", "The lord of the year (Varsheshwara) is the most important planet of the year. Five planets are candidates: the lord of the Sun's sign (day year) or the Moon's sign (night year), your birth Lagna lord, the Muntha lord, the year chart's Lagna lord and the Triraasi lord. The strongest one with a friendly aspect on the year's Lagna wins.", "Its own nature, the houses it rules in the year's chart and its strength show the year's main tone. Its Dasha inside the year brings the important events.")
_YL = {
    "sun": "With the Sun as lord of the year, authority, government work, father and health come to the front. A strong Sun brings recognition; a weak one asks you to avoid ego clashes.",
    "moon": "With the Moon as lord of the year, mind, mother, travel and public life come to the front. Moods can swing; a strong Moon brings comfort and popularity.",
    "mars": "With Mars as lord of the year, energy, property, siblings and courage come to the front. It is a year for bold action; take care with anger, fire and driving.",
    "mercury": "With Mercury as lord of the year, studies, trade, writing and communication come to the front. Good for business deals, learning and new skills.",
    "jupiter": "With Jupiter as lord of the year, wisdom, children, teachers and good fortune come to the front. It is often a year of growth, faith and good advice.",
    "venus": "With Venus as lord of the year, love, marriage, comfort, arts and vehicles come to the front. A pleasant year for relationships and enjoyment, if spending is kept in check.",
    "saturn": "With Saturn as lord of the year, hard work, duty and patience come to the front. Results come slowly but last; it rewards discipline and service.",
}
for _p, _s in _YL.items():
    t(f"tajaka.year_lord.{_p}", _s, "How much of this comes depends on its strength (Pancha vargeeya bala) and the houses it rules in the year's chart.")
t("tajaka.aspects", "Tajaka uses its own aspects, counted by sign: the 5th and 9th (trine) are strongly friendly, the 3rd and 11th (sextile) mildly friendly, the 4th and 10th (square) mildly hostile, the same sign and the 7th strongly hostile, and the 2nd and 12th neutral. The 6th and 8th have none.", "Each planet has an orb (deeptamsa): Sun 15°, Moon 12°, Mars 8°, Mercury 7°, Jupiter 9°, Venus 7°, Saturn 9°. An aspect matters most when the two planets' degrees in their signs are within that orb.")
t("tajaka.harsha", "Harsha bala is a planet's cheerfulness in the year, from 0 to 20. It comes from four things: sitting in its own special house, being exalted or in its own sign, sitting in houses that suit its gender, and the year being a day or night year.", "20 is excellent, 15 fully strong, 10 average, 5 a little, and 0 none.")
t("tajaka.pancha_vargeeya", "Pancha vargeeya bala measures a planet's strength in the year from five parts: its sign, its closeness to exaltation, its Hadda, its Drekkana and its Navamsa.", "Below 5 is weak, 5 to 10 ordinary, 10 to 15 strong, 15 to 20 very strong and above 20 exceptional. The book gives values for own, friendly and enemy places; we give a neutral place the middle value.")
_YOGAS = {
    "ishkavala": ("Ishkavala yoga: every planet sits in the 1st, 2nd, 4th, 5th, 7th, 8th, 10th or 11th house of the year's chart. It promises wealth, happiness and good fortune.", None),
    "induvara": ("Induvara yoga: every planet sits in the 3rd, 6th, 9th or 12th house of the year's chart. It warns of worries, disappointments and health care needs.", None),
    "ithasala": ("Ithasala yoga: two planets in aspect where the faster one is coming up to the slower one. The matters the two planets rule come together and get done this year.", "Poorna (within 1°) is quickest and surest, Vartamana (within orb) is working now, and Bhavishya (just outside orb) comes after some delay."),
    "eesarpha": ("Eesarpha yoga: two planets in aspect where the faster one has already passed the slower one. It points to plans that slip away and some disappointment in what the two planets rule.", None),
    "nakta": ("Nakta yoga: two planets with no Ithasala of their own are joined by a faster planet in Ithasala with both. The matter gets done with the help of someone shown by that third planet.", None),
    "yamaya": ("Yamaya yoga: two planets with no Ithasala of their own are joined by a slower planet in Ithasala with both. The matter gets done with someone's help, after delays.", None),
    "manahoo": ("Manahoo yoga: Mars or Saturn sits close to the faster planet of an Ithasala and spoils it. Expect hitches, arguments or money loss in that matter.", None),
    "kamboola": ("Kamboola yoga: the Moon joins an Ithasala by forming one with either planet. It strengthens the promise, more so when the Moon is strong.", None),
    "radda": ("Radda yoga: an Ithasala where one planet is debilitated, combust or weak. The promise is spoiled or delayed and needs extra effort.", None),
    "khallasara": ("Khallasara yoga: the Lagna lord sits in the sign between the Moon and another planet with no Ithasala with either. The matters of that other planet may disappoint this year.", None),
}
for _y, (_s, _d) in _YOGAS.items():
    t(f"tajaka.yoga.{_y}", _s, _d or "Judge the yoga by the houses the planets rule in the year's chart, the related Sahams and their strength.")
t("tajaka.sahams", "Sahams are sensitive points worked out from the positions of planets and the Lagna, one for each matter of life, such as money, marriage, studies or travel. When the lord of a Saham's sign has a good yoga with the year's Lagna lord, that matter tends to come forward in the year.", "We leave out the Sahams of death, bad death, imprisonment, adultery and chronic disease on purpose.")
_SAH = {
    "punya": "Punya Saham: good fortune and merit. Its strength shows how much luck supports the year.",
    "vidya": "Vidya Saham: education and learning, exams and courses.",
    "yasas": "Yasas Saham: fame and reputation.",
    "mitra": "Mitra Saham: friends and good company.",
    "mahatmya": "Mahatmya Saham: greatness and honour.",
    "asha": "Asha Saham: desires and wishes, and how far they are met.",
    "samartha": "Samartha Saham: ability, drive and enterprise.",
    "bhratri": "Bhratri Saham: brothers and sisters.",
    "gaurava": "Gaurava Saham: respect from others.",
    "pitri": "Pitri Saham: father and his well-being.",
    "rajya": "Rajya Saham: power, position and authority at work.",
    "matri": "Matri Saham: mother and her well-being.",
    "putra": "Putra Saham: children.",
    "jeeva": "Jeeva Saham: life energy and vitality.",
    "karma": "Karma Saham: work and career actions.",
    "roga": "Roga Saham: health care needs in the year. It never replaces a doctor's advice.",
    "kali": "Kali Saham: hard times and quarrels to be careful about.",
    "sastra": "Sastra Saham: learning, sciences and scriptures.",
    "bandhu": "Bandhu Saham: relatives.",
    "paradesa": "Paradesa Saham: foreign lands and going abroad.",
    "artha": "Artha Saham: money and wealth.",
    "vanik": "Vanik Saham: trade and commerce.",
    "karyasiddhi": "Karyasiddhi Saham: success in your efforts.",
    "vivaha": "Vivaha Saham: marriage. Jupiter crossing or aspecting it often marks a marriage year.",
    "santapa": "Santapa Saham: sadness and worry to be careful about.",
    "sraddha": "Sraddha Saham: devotion and sincerity.",
    "preeti": "Preeti Saham: love and attachment.",
    "vyapara": "Vyapara Saham: business.",
    "satru": "Satru Saham: rivals and opponents.",
    "jalapatana": "Jalapatana Saham: crossing the sea, long journeys over water.",
    "labha": "Labha Saham: material gains and income.",
}
for _k, _s in _SAH.items():
    t(f"tajaka.saham.{_k}", _s, "Look at the lord of the Saham's sign: its Ithasala with the year's Lagna lord brings the matter forward; Eesarpha or weakness delays it.")
t("tajaka.mudda", "Mudda Dasha is Vimshottari Dasha squeezed into one year: each planet's years become three times as many days (Sun 18, Moon 30, Mars 21, Rahu 54, Jupiter 48, Saturn 57, Mercury 51, Ketu 21, Venus 60).", "The first period moves on by one planet every year of life, and only its unspent share is left at the start. Days here are solar days (the Sun moving 1°), a little longer than clock days.")
t("tajaka.patyayini", "Patyayini Dasha is made only for the yearly chart. The Lagna and the seven planets are put in order of their degrees in their signs, and each gets a share of the year in proportion to its gap from the one before.", "The book finds it shows events of the year more sharply than Mudda Dasha; read both together.")
t("tajaka.months", "Each month of the year starts when the Sun moves 30° further on. A chart is cast for that moment and its own lord of the month is found the same way as the lord of the year, with the year's lord as a sixth candidate.", "The month lord's strength and the houses it rules in the month's chart show the month's tone.")

# Tones for the round 37 keys that carry one.
_TONES = {f"tajaka.muntha.house.{h}": ("supportive" if h in (1, 2, 3, 5, 9, 10, 11) else "challenging" if h in (6, 8, 12) else "mixed") for h in range(1, 13)}
_TONES.update({f"tajaka.year_lord.{p}": ("supportive" if p in ("jupiter", "venus", "mercury", "moon") else "mixed") for p in _YL})
_TONES.update({f"tajaka.yoga.{y}": ("supportive" if y in ("ishkavala", "ithasala", "nakta", "yamaya", "kamboola") else "challenging") for y in _YOGAS})
for _k, _tone in _TONES.items():
    _title, _simple, _detail = T[_k][:3]
    T[_k] = (_title, _simple, _detail, _tone)

# ---- round 39: Kalachakra Dasha, the rest of the 16 Tajaka yogas, Kota check ----
t("kalachakra.intro", "Kalachakra Dasha, the 'wheel of time', is called the most respected of all Dashas in Parashara's text. It runs through signs, chosen by the quarter (pada) of the Nakshatra your Moon was in at birth. Each sign's period lasts by its lord: Sun 5 years, Moon 21, Mars 7, Mercury 9, Jupiter 10, Venus 16, Saturn 4.", "Read each period's sign as a temporary Lagna: the planets in it, its lord and its strength show the themes. Sub-periods run through the next nine signs on the same wheel, each in proportion to its years. We follow Parashara (Santhanam's edition) for the sequences.")
t("kalachakra.deha_jeeva", "Deha (body) and Jeeva (life) are the first and ninth signs of your Kalachakra Dashas; for Moon Nakshatras of the backward (Apasavya) group they swap. Deha speaks for health and the body, Jeeva for spirit and enthusiasm.", "Kind planets passing over these signs lift you; harsh ones passing over them ask for extra care with health and safety.")
_GATI = {
    "mandooka": ("A frog's leap (Mandooka gati) skips one sign, Virgo to Cancer or Leo to Gemini. The period that begins with such a leap can bring sudden shifts and some strain for relatives and elders.", "Tradition advises patience, care for elders and prayer at the start of such a period."),
    "markati": ("A monkey's leap (Markati gati) turns back to the sign just passed, Leo to Cancer or Cancer to Leo. The period it starts can bring a step back in money, land or position for a while.", "Plan money and work carefully in such a period, and look after parents and elders."),
    "simhavalokana": ("A lion's leap (Simhavalokana gati) jumps to a trine, Sagittarius to Aries, Pisces to Scorpio or back. The period it starts can bring a big change of scene: a move, a new role or a break with the past.", "Take care with travel, vehicles and health at the start of such a period; a strong sign and lord soften it."),
}
for _g, (_s, _d) in _GATI.items():
    t(f"kalachakra.gati.{_g}", _s, _d)
_YOGAS.update({
    "gairi_kamboola": ("Gairi-Kamboola yoga: the Moon, in the last degree of its sign, will join an Ithasala as soon as it moves on. The matter gets done with help from others, after a short wait.", None),
    "duhphali_kutta": ("Duhphali-Kutta yoga: in an Ithasala the slower planet is strong and the faster one weak. The goal is reached, though it takes more effort from you than from the helper.", None),
    "duttota": ("Duttota yoga: both planets of an Ithasala are weak, but one of them has an Ithasala with a strong planet. Help from a capable person turns a weak promise good.", None),
    "thambira": ("Thambira yoga: a planet in the last degree of its sign will form an Ithasala with a slower planet once it moves on. Hopes come true after some delay and hard work.", None),
    "kutta": ("Kutta yoga: a planet in the year's Lagna is aspected by a planet in its own or exaltation sign from a strong house. The wishes of the planet in the Lagna are fulfilled.", None),
    "durupha": ("Durupha yoga: both planets of an Ithasala are weak (debilitated, combust, retrograde or in the 6th, 8th or 12th). The promise has little power to deliver this year.", None),
})
for _y in ("gairi_kamboola", "duhphali_kutta", "duttota", "thambira", "kutta", "durupha"):
    _s, _d = _YOGAS[_y]
    t(f"tajaka.yoga.{_y}", _s, _d or "Judge the yoga by the houses the planets rule in the year's chart, the related Sahams and their strength.")
t("chakra.kota", "The Kota chakra, as Narapati Jayacharya's Swarodaya draws it, pictures your birth Nakshatra as a fort. The 28 Nakshatras (with Abhijit) are counted from it, seven to each side, in four rings: Bahya (outside), Prakara (walls), Madhya or Durgantara (inside the walls) and Stambha (the pillar at the heart). Today's planets are placed in it by their Nakshatras.", "Benefics coming in or in the Stambha protect; malefics coming in or in the Stambha call for care with health and safety. Some books use a different layout, so treat it as a second opinion.")
t("chakra.kota.paths", "In each side of the fort, the first three Nakshatras are the way in and the last three the way out. A planet moving forward on the way in is entering the fort; on the way out it is leaving. A retrograde planet, and Rahu and Ketu, which always move back, go the other way.", "Malefics entering are read as an attack on the fort; benefics entering as help arriving.")
t("chakra.kota.swami_pala", "The Kota Swami, the lord of your Moon sign, is the keeper of the fort; the Kota Pala, the lord of your birth Nakshatra, is its guard. Both are strongest when inside the fort.", "When the keeper or guard is outside while malefics enter, the time asks for extra care. Some astrologers take the Navamsa lord of the Moon as the Kota Pala.")

_TONES2 = {"kalachakra.gati.mandooka": "challenging", "kalachakra.gati.markati": "challenging", "kalachakra.gati.simhavalokana": "challenging",
           "tajaka.yoga.gairi_kamboola": "supportive", "tajaka.yoga.duhphali_kutta": "supportive", "tajaka.yoga.duttota": "supportive",
           "tajaka.yoga.thambira": "supportive", "tajaka.yoga.kutta": "supportive", "tajaka.yoga.durupha": "challenging"}
for _k, _tone in _TONES2.items():
    _title, _simple, _detail = T[_k][:3]
    T[_k] = (_title, _simple, _detail, _tone)

# ---- round 40: app words ----
for _k, _w in [("ui.common.gender", "Gender"), ("ui.gender.male", "Male"), ("ui.gender.female", "Female"), ("ui.gender.other", "Other"), ("ui.common.reading_language", "Language for readings")]:
    t(_k, _w, title=_w)

# ---- round 42: "what this means for you" openings for each part of the PDF ----
t("report.glance", "This page is the short version of your whole chart: your rising sign, Moon sign and birth star, the planet period you are living in now, your strongest planets and the main yogas. If you read only one page, read this one, then turn to the parts that interest you.", "Everything here is explained in more detail later in the report.")
_WHY = {
    "basics": ("Think of these as the address of your birth in the sky. Your Lagna (rising sign) shows your body, nature and how you meet the world; your Moon sign shows your mind and feelings; your birth star (Nakshatra) shows your deeper habits and the planet periods you will pass through.", "Most astrologers in India first ask your Moon sign and star, because daily and yearly predictions are counted from them."),
    "charts": ("The birth chart (D1) is the photograph of the sky at the moment you were born, divided into twelve houses. The Navamsa (D9) is a closer zoom on the same sky, used for marriage, inner strength and how promises in the birth chart finally turn out.", "A planet that is strong in both charts gives its results fully; one strong in only one of them gives mixed results."),
    "planets": ("Each planet stands for one side of life: the Sun for self and father, the Moon for mind and mother, Mars for courage and property, Mercury for learning and speech, Jupiter for wisdom and children, Venus for love and comforts, Saturn for work and discipline, and Rahu and Ketu for desire and letting go. Where each one sits tells you where that side of life plays out.", "Retrograde (R) planets act in an inward, repeated way; combust (C) planets are hidden by the Sun's light and need extra effort."),
    "houses": ("The twelve houses are the twelve rooms of your life: self, money and family, courage and siblings, home and mother, children and studies, health and work, marriage and partners, change and hidden matters, luck and dharma, career, gains and friends, and expenses and rest. Each room has a lord, and where that lord sits shows where the room's results come from.", "The number of Ashtakavarga points per house shows how easily that room gives results: above 28 is easy, below 25 asks for effort."),
    "yogas": ("Yogas are special combinations of planets that astrologers look for first, like signatures in the chart. Some promise wealth, fame or learning; some ask for care. A yoga gives its fruit mainly when the planets that form it run their periods.", "A yoga made of weak planets gives a smaller version of its promise."),
    "shadbala": ("Shadbala measures how strong each planet is in six ways, like a report card. A strong planet can deliver what it promises; a weaker one needs support from remedies, good habits and the right timing.", "The unit is rupas; each planet has its own minimum."),
    "areas": ("Here the chart is read the way people actually ask: about career, money, marriage, children, health, education and more. For each area we show whether the chart is supportive, mixed or asks for care, and the main reasons in plain words.", "When an area is marked active in the current Dasha, it is the one most likely to move in these years."),
    "vimshottari": ("The Vimshottari Dasha is the main clock of Indian astrology. Your life is divided into planet periods (Mahadashas) of different lengths, and each is divided again into sub-periods (Antardashas). The planet running now colours what happens and how you feel about it.", "The planet's own strength, its house and the houses it rules decide whether its period is easy or hard."),
    "sade_sati": ("Sade Sati is the seven and a half years when Saturn passes over the sign before your Moon, your Moon sign and the sign after it. Dhaiya is Saturn's two and a half years in the 4th or 8th from the Moon. They are times of hard work, responsibility and growing up, not only of trouble.", "Steady effort, honesty and service to elders and the needy are the traditional ways to meet Saturn."),
    "doshas": ("A dosha is a pattern in the chart that astrologers check before marriage and big decisions, such as Mangal (Manglik), Kaal Sarp, Pitra or Gandmool. We show which are present and which are not, and what softens them. A dosha is a point of care, not a curse.", "Many doshas are cancelled or softened by other placements; we list those too."),
    "remedies": ("Remedies are simple acts that people traditionally use to strengthen a weak planet or calm a difficult one: prayers, mantras, fasting, charity, and in some cases gemstones or Rudraksha. They support your own effort; they are not a cure for any illness or a guarantee of results.", "Please ask a qualified astrologer before wearing any gemstone."),
    "yogini": ("Yogini Dasha is a shorter clock of 36 years with eight Yoginis, each linked to a planet. Many astrologers use it to confirm what the Vimshottari Dasha shows; when both point the same way, the result is more certain.", None),
    "char": ("Chara Dasha, from Jaimini astrology, runs by signs instead of planets. Each sign's period shows which part of life comes forward, read from the houses counted from that sign.", None),
    "sign_dashas": ("Narayana, Kendradi, Sudasa and Drig are sign-based clocks from Jaimini astrology. Narayana is read for general events, Sudasa for wealth and status, and Drig for spiritual growth. They are used by advanced astrologers alongside the main Dasha.", None),
    "kalachakra": ("Kalachakra Dasha, described in Parashara's book as the most respected, runs through signs from your Moon's Nakshatra quarter. Its jumps (gatis) mark years of sudden change. Deha and Jeeva are the signs read for body and life force.", None),
    "ashtottari": ("Ashtottari is a 108-year planet clock used mainly in some parts of India and when Rahu is in a certain position from the Lagna lord. It is another view to compare with the Vimshottari Dasha.", None),
    "ashtakavarga": ("Ashtakavarga gives each sign a score from each planet. The totals show which signs are strong for you, so when a planet passes through a high-scoring sign in transit, it tends to give good results, and in a low-scoring one it asks for care.", "A house with 28 or more total points is considered strong."),
    "kp": ("KP (Krishnamurti Paddhati) is a precise modern system that divides each sign into small parts called subs. The sub lord of each house cusp tells whether that house's matter is promised, and the significators show which planets will bring it about in their periods.", "KP uses its own ayanamsha and house system, so some positions differ slightly from the main chart."),
    "nadi": ("Nadi astrology reads planets that are linked by sign (the same sign, or 5th, 9th, 2nd, 12th or 7th from each other) as working together. The combinations below are short stories about your life built from those links, and the year line shows what Jupiter's present sign activates.", None),
    "lal_kitab": ("Lal Kitab is a popular book of astrology from North India with simple, home-based remedies. It reads each planet by the house it sits in, and marks some planets and houses as 'sleeping', meaning their results wait to be woken up.", "Lal Kitab remedies are traditional customs; follow only those that suit your beliefs and health."),
    "forecast100": ("This is a year-by-year outline for a full life of 100 years, showing the running planet periods, where Jupiter and Saturn pass, and whether each year leans supportive, mixed or asks for care. Use it as a map for planning, not as fixed fate.", None),
    "transits": ("Transits (Gochar) are where the planets are in the sky today, counted from your Moon sign and Lagna. They show the weather around you now: which areas are getting support and which need patience. Slow planets like Saturn, Jupiter, Rahu and Ketu matter most.", None),
    "varshaphal": ("Varshaphal (Tajaka) is your yearly chart, made for the moment the Sun returns to its exact birth position each year. It shows the theme of the year, the year's lord and the Muntha (the sign of focus), and how each month may go.", None),
    "chakras": ("Chakras are special diagrams astrologers use for timing. The Sarvatobhadra chakra shows which planets are touching your birth star and name today; the Sudarshana chakra reads the year from the Lagna, Moon and Sun together; and the Kota chakra pictures your birth star as a fort that planets enter and leave.", None),
    "functional": ("For your rising sign, some planets work as friends (benefics) and some as troublemakers (malefics), whatever their usual nature. A Yogakaraka is the best friend of all for your Lagna. This tells you whose periods and transits to welcome and whose to handle with care.", None),
    "argala": ("Argala means 'intervention': planets in the 2nd, 4th and 11th from a house step in to help or hold that house, and planets in the 12th, 10th and 3rd can block them. It shows which life areas get outside support.", None),
    "nabhasa": ("Nabhasa yogas describe the overall shape of the chart, how the planets are spread across the signs. They speak about your general nature and the pattern of your life rather than single events.", None),
    "vargas": ("Divisional charts zoom into one part of life each: D2 for wealth, D3 for siblings, D4 for property, D7 for children, D10 for career, D12 for parents, D16 for vehicles and comforts, D20 for spiritual practice, D24 for learning, D30 for troubles and D60 for past karma. A planet strong in a divisional chart gives good results in that area.", None),
    "lucky": ("These are the planets, days, numbers, colours, times and gemstones that suit your chart. Use them for small choices like the day to start something or the colour to wear for an interview. They tilt the odds a little; they do not replace effort.", "Please ask a qualified astrologer before wearing any gemstone."),
    "favourables": ("Favourable things support you, and unfavourable things are simply less suited for big beginnings. Nothing here is forbidden; it is a guide for choosing a day, a colour or a direction when you have the choice.", None),
    "jaimini": ("Jaimini astrology gives each planet a role (karaka) by its degree: the Atmakaraka is the soul's main lesson, the Darakaraka shows the spouse. Arudhas are how the world sees each area of your life, such as your image (AL) and your marriage (UL).", None),
    "upagrahas": ("Upagrahas are sensitive points worked out from the Sun's position and the time of day, such as Gulika and Mandi. Astrologers check them for hidden troubles and for timing.", None),
    "avasthas": ("Avasthas are the moods or ages of each planet: young, adult or old; awake or asleep; bright or dim. A planet in a good state gives its results happily and fully; one in a weak state gives them late or partly.", None),
    "bhava_spashta": ("Bhava Spashta shows the exact middle of each house. Sometimes a planet near the edge of a sign falls into the next house this way (Bhava Chalit), and its results show more in that house.", None),
    "strength_more": ("Ishta and Kashta Phala show how much good and how much difficulty each planet can bring, and Bhava Bala shows the strength of each house. Together they help judge which promises in the chart are strongest.", None),
    "dasha_support": ("This table is our own simple score of how much each planet's period supports each life area, from -100 to +100. It helps you see at a glance which coming periods are good for career, money, family or health.", None),
    "shodasha": ("Shodasha Varga is the full set of sixteen divisional charts, and Vimshopaka is a score out of 20 for each planet across them. A planet with a high score is dependable in many parts of life.", None),
    "ghata": ("Ghata Chakra lists the month, tithi, weekday, star and sign that are traditionally less suited to you for new beginnings. Avakahada is the summary of your birth star used in matching and naming: Varna, Vashya, Yoni, Gana, Nadi and more.", None),
}
for _id, (_s, _d) in _WHY.items():
    t(f"report.why.{_id}", _s, _d or "Your astrologer can explain how this part fits the rest of your chart.", title="What this means for you")

# ---- round 43: the personal horoscope ----
t("personal.intro", "This horoscope is made only for this person. Instead of reading the sky for everyone with the same Moon sign, it counts each planet from their own Moon and rising sign, checks how many Ashtakavarga points their own chart gives that sign, and adds the planet period they are running and any Sade Sati.", "The overall lean is a simple sum of these parts. It is guidance for planning, not a promise.", title="Your own horoscope")
t("personal.overall.supportive", "The planets mostly support you in this period. It is a good time to start things you have been planning, meet people who matter, and ask for what you want. Keep doing the basics well and the period works for you.", "Supportive does not mean effortless; it means effort is likely to be rewarded.", title="A supportive time")
t("personal.overall.mixed", "This period brings a mix: some planets help, some ask for patience. Move ahead with things already in motion, pick your days for important steps, and keep some room for delays.", "The best and gentlest days below help you choose when to act.", title="A mixed time")
t("personal.overall.challenging", "This period asks you to go gently. More planets are in places that test patience than in places that help. Finish what is pending, avoid big risks and quarrels, rest well, and keep new beginnings for the better days.", "A testing period often builds strength; it passes, and steady effort is never wasted.", title="A time to go gently")
t("personal.ashtakavarga.high", "Some planets are passing through signs where your own chart gives them many Ashtakavarga points (5 or more of 8). Even if the planet's position looks average, it tends to give good results for you there.", "This is why two people with the same Moon sign can have quite different periods.", title="Planets in your strong signs")
t("personal.ashtakavarga.low", "Some planets are passing through signs where your own chart gives them few Ashtakavarga points (2 or fewer of 8). Their results there may be weaker or slower than the general horoscope suggests, so allow extra time.", None, title="Planets in your weaker signs")
t("personal.partner.male", "For a man, the classics read Venus as the significator of the wife and of romance. Where Venus moves from your Moon in this period shows how relationships and family harmony are likely to feel.", None, title="Love and partnership")
t("personal.partner.female", "For a woman, the classics read Jupiter as the significator of the husband and of a happy married life. Where Jupiter moves from your Moon in this period shows how relationships and family support are likely to feel.", None, title="Love and partnership")
t("personal.partner.other", "Venus, the planet of love and harmony, and Jupiter, the planet of support and commitment, are both read here for relationships. Their places from your Moon show how close relationships are likely to feel in this period.", None, title="Love and partnership")
t("personal.sade_sati", "Saturn's Sade Sati touches this period. It is a time of responsibility, hard work and slow but solid results. Keep promises, be patient with delays, look after your health and elders, and avoid shortcuts.", "Saturn rewards honest, steady effort; many people make their most lasting gains in Sade Sati.", title="Sade Sati is running")
t("personal.dhaiya", "Saturn's Dhaiya (its two and a half years in the 4th or 8th sign from your Moon) touches this period. Home, peace of mind or health may need extra care. Keep routines steady and avoid big risks without planning.", None, title="Dhaiya is running")
t("personal.dasha", "Behind every transit is the planet period (Dasha) you are running. Transits decide the weather of the day or month, while the Dasha decides the season of life. When both point the same way, results are clearest.", None, title="Your running planet period")

# ---- round 47: this year, month by month ----
t("report.why.year_ahead", "This part looks at the next twelve months, one page each. For every month it shows how the month is likely to feel, the planet periods running, the big movements in the sky, which life areas get support and which need care, and a few good and careful dates. Use it to plan, not to worry.", "The months follow the same rules as your personal horoscope in the app, so the two always agree.", title="What this means for you")
t("yearahead.intro", "Each month is read from your own chart: where the moving planets pass from your Moon sign, how many Ashtakavarga points they find there, the planet period (Dasha) you are running, and Saturn's long spells. Months are marked supportive, mixed or a time to go gently.", "These are tendencies to plan around, never fixed events. Good effort in a slow month still counts, and care in a good month keeps the gains.", title="How the months are read")
t("yearahead.summary", "This table puts the whole year on one page. For each life area it lists the months that look good and the months that ask for care. Months not listed are steady. Plan big steps in the good months where you can, and keep the careful months for patience and preparation.", None, title="Your year at a glance")
t("yearahead.dates", "Good dates are days when the Moon and the day's panchang suit your chart, so they are handy for starting things, meetings and important calls. Careful dates are better for routine work, rest and finishing what is already started.", None, title="Good and careful dates")
t("yearahead.month.supportive", "A supportive month. More planets are placed well for you than not, so efforts are likely to move faster and help comes more easily. It is a good month for new steps you have been planning.", None, title="A supportive month")
t("yearahead.month.mixed", "A mixed month. Some things move easily and some need patience. Keep plans flexible, push where doors open, and wait where they stay shut.", None, title="A mixed month")
t("yearahead.month.challenging", "A month to go gently. Several planets are placed in harder spots for you, so results may come slowly. Keep to routines, avoid big risks you can postpone, and look after rest and health.", None, title="A month to go gently")
t("yearahead.event.ingress.jupiter", "Jupiter changes sign this month and starts about a year in a new house from your Moon. Jupiter brings growth, guidance and protection to the area it moves into.", None, title="Jupiter changes sign")
t("yearahead.event.ingress.saturn", "Saturn changes sign this month and starts about two and a half years in a new house from your Moon. Saturn asks for steady work and patience in the area it moves into, and rewards honest effort.", None, title="Saturn changes sign")
t("yearahead.event.ingress.rahu", "Rahu changes sign this month and starts about eighteen months in a new house from your Moon. Rahu brings ambition, new ideas and sudden openings, but also restlessness, to that area.", None, title="Rahu changes sign")
t("yearahead.event.ingress.ketu", "Ketu changes sign this month and starts about eighteen months in a new house from your Moon. Ketu brings detachment and inner focus to that area, and asks you to let go of what no longer fits.", None, title="Ketu changes sign")
t("yearahead.event.retrograde.mercury", "Mercury turns retrograde for about three weeks. Read papers twice, back up files, and expect delays in travel and messages. It is a good time to review and finish old work.", None, title="Mercury turns retrograde")
t("yearahead.event.retrograde.venus", "Venus turns retrograde for about six weeks. Old relationships and money matters may come back for a second look. Big purchases of luxury items are better after it turns direct.", None, title="Venus turns retrograde")
t("yearahead.event.retrograde.mars", "Mars turns retrograde for about two months. Energy can feel stuck or come out as frustration. Finish pending work, avoid quarrels, and take extra care with machines and driving.", None, title="Mars turns retrograde")
t("yearahead.event.retrograde.jupiter", "Jupiter turns retrograde for about four months. Growth turns inward: a good time to revisit plans, learning and beliefs before the next push.", None, title="Jupiter turns retrograde")
t("yearahead.event.retrograde.saturn", "Saturn turns retrograde for about four and a half months. Old duties and unfinished work come back for completion. Patience now prepares the ground for later results.", None, title="Saturn turns retrograde")
t("yearahead.event.direct", "A planet turns direct again this month. Matters it slowed down start moving forward, and decisions held back during its retrograde can now be taken.", None, title="A planet turns direct")
t("yearahead.event.eclipse.solar", "A solar eclipse falls this month. Traditionally people avoid new beginnings around the eclipse day and spend the time in prayer, quiet and charity. Where it is seen, Sutak rules apply.", None, title="Solar eclipse")
t("yearahead.event.eclipse.lunar", "A lunar eclipse falls this month. Traditionally people keep the day quiet, avoid new beginnings, and pray or give in charity. Where it is seen, Sutak rules apply.", None, title="Lunar eclipse")
t("yearahead.dasha.change", "A planet period changes this month. When a new period begins, the themes of its planet come forward, so you may feel a shift in focus around that date.", None, title="Your planet period changes")
t("yearahead.mudda", "Mudda Dasha is the planet clock inside your yearly chart (Varshaphal). The planet running it this month adds its own colour to the month.", None, title="Year-chart period (Mudda Dasha)")
t("yearahead.area.career.good", "Career looks good this month. Planets support your work houses, so it is a good time to ask for responsibility, apply, pitch or start a project.", None, title="Career: good")
t("yearahead.area.career.careful", "Career asks for care this month. Keep your head down, finish what is pending, and avoid clashes with seniors. Big moves can wait for a better month.", None, title="Career: careful")
t("yearahead.area.money.good", "Money looks good this month. Income and gains get support, so it is a good time to collect dues, invest carefully or close a deal.", None, title="Money: good")
t("yearahead.area.money.careful", "Money asks for care this month. Watch spending, avoid lending and risky investments, and check bills and papers before you sign.", None, title="Money: careful")
t("yearahead.area.marriage.good", "Marriage and partnership look good this month. It is a good time for talks about marriage, for time together, and for mending small gaps.", None, title="Marriage and partner: good")
t("yearahead.area.marriage.careful", "Marriage and partnership ask for care this month. Listen more than you speak, avoid old arguments, and give each other space.", None, title="Marriage and partner: careful")
t("yearahead.area.health.good", "Health looks good this month. Energy is better, so it is a good time to start a healthy routine.", None, title="Health: good")
t("yearahead.area.health.careful", "Health asks for care this month. Rest well, eat simply, and do not ignore small problems. See a doctor if something feels wrong.", None, title="Health: careful")
t("yearahead.area.education.good", "Studies look good this month. Focus and memory get support, so it is a good time for exams, courses and new learning.", None, title="Studies: good")
t("yearahead.area.education.careful", "Studies ask for care this month. Make a fixed study plan, revise more, and avoid leaving work to the last minute.", None, title="Studies: careful")
t("yearahead.area.property.good", "Home and property look good this month. It is a good time to look at a house, plan repairs or deal with property papers.", None, title="Home and property: good")
t("yearahead.area.property.careful", "Home and property ask for care this month. Check documents carefully, delay big property decisions if you can, and keep peace at home.", None, title="Home and property: careful")
t("yearahead.area.steady", "Steady this month: no strong push either way. Keep going with your normal effort.", None, title="Steady")
t("yearahead.tip.sun", "This month's sub-period is run by the Sun. Support it by waking early, offering water to the rising Sun and respecting your father and seniors.", None, title="This month: support the Sun")
t("yearahead.tip.moon", "This month's sub-period is run by the Moon. Support it with good sleep, enough water, time with your mother and a calm routine.", None, title="This month: support the Moon")
t("yearahead.tip.mars", "This month's sub-period is run by Mars. Support it with daily exercise, helping your siblings and counting to ten before reacting in anger.", None, title="This month: support Mars")
t("yearahead.tip.mercury", "This month's sub-period is run by Mercury. Support it by reading and learning, keeping your word in business and writing things down.", None, title="This month: support Mercury")
t("yearahead.tip.jupiter", "This month's sub-period is run by Jupiter. Support it by respecting teachers, sharing what you know and giving to students or temples.", None, title="This month: support Jupiter")
t("yearahead.tip.venus", "This month's sub-period is run by Venus. Support it by keeping yourself and your home clean and beautiful, and by being kind in relationships.", None, title="This month: support Venus")
t("yearahead.tip.saturn", "This month's sub-period is run by Saturn. Support it with steady, honest work, helping elders and workers, and patience with delays.", None, title="This month: support Saturn")
t("yearahead.tip.rahu", "This month's sub-period is run by Rahu. Support it by avoiding shortcuts and gossip, keeping your space tidy and finishing what you start.", None, title="This month: support Rahu")
t("yearahead.tip.ketu", "This month's sub-period is run by Ketu. Support it with quiet time, prayer or meditation, feeding a dog and letting go of what no longer helps you.", None, title="This month: support Ketu")

# ---- round 48: what time each part of the full report covers ----
for _k, _w in [("ui.span.whole_life", "Whole life"), ("ui.span.age_100", "Age 0 to 100"), ("ui.span.next_12", "Next 12 months"), ("ui.span.year", "Birthday to birthday"), ("ui.span.today", "Today"), ("ui.span.today_year", "Today and this year"), ("ui.report.prepared_on", "Prepared on")]:
    t(_k, _w, title=_w)
t("report.timespan", "Most of this report reads your birth chart for your whole life. A few parts cover a set time: the 100-year outline and Saturn's spells (age 0 to 100), your year chart (birthday to birthday), the next 12 months month by month, and today's sky. Each part's heading carries a small label that says which.", None, title="What time each part covers")
t("report.areas_lifetime", "What your birth chart shows for this area over your whole life. For this year, see \"This year, month by month\".", None, title="Whole-life reading")
