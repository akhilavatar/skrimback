# Jyotish Mitra round 30: builds every English starter text.
# The many "planet in a house", Dasha, transit, Nadi and Lal Kitab texts are
# put together from the building blocks in en_base.py, in our own words, with
# a tone from the classical rules. The astrologer reviews each before approval.
from en_base import *  # noqa
from en_texts4 import T, t
from en_tarot import MAJOR, MAJOR_NAMES, RANKS, SUIT

BENEFIC = {"moon", "mercury", "jupiter", "venus"}
NATURAL = {
    "sun": {"moon": 1, "mars": 1, "jupiter": 1, "mercury": 0, "venus": -1, "saturn": -1},
    "moon": {"sun": 1, "mercury": 1, "mars": 0, "jupiter": 0, "venus": 0, "saturn": 0},
    "mars": {"sun": 1, "moon": 1, "jupiter": 1, "venus": 0, "saturn": 0, "mercury": -1},
    "mercury": {"sun": 1, "venus": 1, "mars": 0, "jupiter": 0, "saturn": 0, "moon": -1},
    "jupiter": {"sun": 1, "moon": 1, "mars": 1, "saturn": 0, "mercury": -1, "venus": -1},
    "venus": {"mercury": 1, "saturn": 1, "mars": 0, "jupiter": 0, "sun": -1, "moon": -1},
    "saturn": {"mercury": 1, "venus": 1, "jupiter": 0, "sun": -1, "moon": -1, "mars": -1},
}
AS7 = {"rahu": "saturn", "ketu": "mars"}
p7 = lambda g: AS7.get(g, g)


def rel(a, b):
    a, b = p7(a), p7(b)
    return 1 if a == b else NATURAL[a].get(b, 0)


def ordn(n):
    return f"{n}{'st' if n % 10 == 1 and n != 11 else 'nd' if n % 10 == 2 and n != 12 else 'rd' if n % 10 == 3 and n != 13 else 'th'}"


GOOD = {"sun": "confidence and respect", "moon": "peace of mind and care", "mars": "drive and courage", "mercury": "clever ideas and good dealings",
        "jupiter": "wisdom and blessings", "venus": "comfort, beauty and affection", "saturn": "patience and lasting results", "rahu": "ambition and new openings",
        "ketu": "insight and freedom from attachment"}
WATCH = {"sun": "pride or clashes with authority", "moon": "worry or changing moods", "mars": "anger, haste or quarrels", "mercury": "nervousness or careless words",
         "jupiter": "over-confidence or careless spending", "venus": "indulgence or relationship strain", "saturn": "delays, burdens or loneliness",
         "rahu": "confusion, restlessness or shortcuts", "ketu": "detachment, losses or a sense of emptiness"}
HSHORT = {1: "health and personality", 2: "money, family and speech", 3: "courage, siblings and efforts", 4: "home, mother and comforts", 5: "children, studies and creativity",
          6: "work, health and rivals", 7: "marriage and partnerships", 8: "sudden changes and hidden matters", 9: "luck, teachers and faith", 10: "career and reputation",
          11: "gains and friendships", 12: "expenses, travel abroad and spiritual life"}
TONE_LINE = {"supportive": "This is usually a helpful placement.", "mixed": "Its results are mixed and depend on the planet's sign, strength and aspects.",
             "challenging": "This placement asks for care; its sign, aspects and the running Dasha decide how much it is felt."}


def house_tone(g, h):
    if h == 11:
        return "supportive"
    if g in BENEFIC:
        if g == "moon" and h in (6, 8, 12):
            return "challenging"
        if g == "venus" and h == 12:
            return "supportive"
        if h in (1, 2, 4, 5, 7, 9, 10):
            return "supportive"
        return "mixed"
    if h in (3, 6, 10):
        return "supportive"
    if h in (8, 12):
        return "challenging"
    return "mixed"


EXALT = {"sun": 1, "moon": 2, "mars": 10, "mercury": 6, "jupiter": 4, "venus": 12, "saturn": 7, "rahu": 2, "ketu": 8}
DEBIL = {"sun": 7, "moon": 8, "mars": 4, "mercury": 12, "jupiter": 10, "venus": 6, "saturn": 1, "rahu": 8, "ketu": 2}
OWN = {"sun": [5], "moon": [4], "mars": [1, 8], "mercury": [3, 6], "jupiter": [9, 12], "venus": [2, 7], "saturn": [10, 11], "rahu": [11], "ketu": [8]}


def sign_tone(g, s):
    if EXALT[g] == s:
        return "supportive", f"{GSHORT[g]} is exalted here, at its strongest."
    if DEBIL[g] == s:
        return "challenging", f"{GSHORT[g]} is debilitated here; check for Neecha Bhanga, which can cancel it."
    if s in OWN[g]:
        return "supportive", f"{GSHORT[g]} is in its own sign and acts with confidence."
    lord = RLORD[s - 1]
    r = rel(g, lord)
    if r > 0:
        return "supportive", f"It sits in a friend's sign ({GSHORT[lord]}), which helps."
    if r < 0:
        return "challenging", f"It sits in an enemy's sign ({GSHORT[lord]}), so its results need more effort."
    return "mixed", f"It sits in a neutral sign ({GSHORT[lord]})."


# ---- building blocks ----
for g in G:
    title, simple, detail = GRAHA[g]
    t(f"graha.{g}", simple, detail, title=title)
for h in range(1, 13):
    title, simple, detail = HOUSE[h]
    t(f"house.{h}", simple, detail, title=title)
for s in range(1, 13):
    t(f"rashi.{s}", RASHI[s], f"This Moon sign is {RTRAIT[s - 1]} by nature. Its lord, {GSHORT[RLORD[s - 1]]}, matters a lot for your mind and moods.", title=f"Moon in {RASHIN[s - 1]}")
    t(f"lagna.{s}", LAGNA[s], f"The Lagna lord's sign, house and strength say a lot about health and direction in life. Planets in the 1st house and aspects to it change the picture.", title=f"{RASHIN[s - 1]} Lagna")
for i, (name, lord, s) in enumerate(NAK, 1):
    first = int((i - 1) * 40 / 3 // 30)
    last = int((i * 40 / 3 - 0.001) // 30)
    where = RSHORT[first] if first == last else f"{RSHORT[first]} and {RSHORT[last]}"
    t(f"nakshatra.{i}", s, f"{name} is ruled by {GSHORT[lord]}, so the Vimshottari Dasha of someone born in it begins with {GSHORT[lord]}'s period. It lies in {where}.", title=name)
for k, (title, s) in CHART.items():
    t(f"chart.{k}", s, title=title)
for g, (tone, s) in DASHA_LORD.items():
    T[f"dasha_lord.{g}"] = (f"{GSHORT[g]} Mahadasha", s, "What it brings depends on the planet's sign, house, strength and the houses it rules in your chart.", tone)
for i, (name, s) in enumerate(TITHI, 1):
    t(f"tithi.{i}", s, title=name)
for i, (name, s) in enumerate(PYOGA, 1):
    t(f"pyoga.{i}", s, title=f"{name} Yoga")
KARAKA = {"sun": "father, the soul, government and authority", "moon": "mother, the mind and journeys", "mars": "the husband (in a woman's chart), brothers, land and courage",
          "mercury": "learning, friends, trade and maternal relatives", "jupiter": "the native (in a man's chart), children and wisdom",
          "venus": "the wife (in a man's chart), comforts, vehicles and the native in a woman's chart", "saturn": "work, servants, long life and hardship",
          "rahu": "foreign things, the paternal grandfather and sudden events", "ketu": "detachment, the maternal grandfather and spiritual matters"}
for g in G:
    t(f"nadi.karaka.{g}", f"In the Nadi way {GSHORT[g]} stands for {KARAKA[g]}. Wherever it links, these people and matters are involved.", title=f"What {GSHORT[g]} stands for")


def toned(key, title, simple, detail, tone):
    T[key] = (title, simple, detail, tone)


# planet in house / sign
for g in G:
    for h in range(1, 13):
        tone = house_tone(g, h)
        toned(f"graha_in_house.{g}.{h}", f"{GSHORT[g]} in house {h}",
              f"{GSHORT[g]} in the {ordn(h)} house links {GTHEME[g]} with {HTHEME[h]}. {TONE_LINE[tone]}",
              f"At its best it brings {GOOD[g]} to {HSHORT[h]}; the thing to watch is {WATCH[g]}. Read it with the sign it sits in and the house it rules.", tone)
    for s in range(1, 13):
        tone, line = sign_tone(g, s)
        toned(f"graha_in_rashi.{g}.{s}", f"{GSHORT[g]} in {RSHORT[s - 1]}",
              f"{GSHORT[g]} in {RSHORT[s - 1]} expresses {GTHEME[g]} in a {RTRAIT[s - 1]} way. {line}",
              f"At its best: {GOOD[g]}. To watch: {WATCH[g]}. The house it sits in shows where this shows up in life.", tone)

# antardashas
for md in G:
    for ad in G:
        if md == ad:
            tone, mood = "mixed", f"{GSHORT[md]}'s own themes come through most strongly, good or hard, depending on its strength."
        else:
            r = rel(ad, md)
            tone = "supportive" if r > 0 else "challenging" if r < 0 and ad not in BENEFIC else "mixed"
            mood = {"supportive": "The two planets are friendly, so this is usually a smooth sub-period.", "mixed": "The two planets are neutral to each other, so results depend on their places in your chart.",
                    "challenging": "The two planets don't get along naturally, so patience and care help in this sub-period."}[tone]
        toned(f"antardasha.{md}.{ad}", f"{GSHORT[md]}–{GSHORT[ad]} period",
              f"In the {GSHORT[md]} Mahadasha, the {GSHORT[ad]} Antardasha brings {GTHEME[ad]} into the larger story of {GTHEME[md]}. {mood}",
              f"Look at the houses {GSHORT[ad]} sits in and rules: those areas of life come forward now.", tone)

# transits from the Moon
GOOD_FROM_MOON = {"sun": {3, 6, 10, 11}, "moon": {1, 3, 6, 7, 10, 11}, "mars": {3, 6, 11}, "mercury": {2, 4, 6, 8, 10, 11}, "jupiter": {2, 5, 7, 9, 11},
                  "venus": {1, 2, 3, 4, 5, 8, 9, 11, 12}, "saturn": {3, 6, 11}, "rahu": {3, 6, 11}, "ketu": {3, 6, 11}}
LENGTH = {"sun": "about a month", "moon": "about two and a half days", "mars": "about six weeks", "mercury": "about three to four weeks", "jupiter": "about a year",
          "venus": "about a month", "saturn": "about two and a half years", "rahu": "about eighteen months", "ketu": "about eighteen months"}
for g in G:
    for h in range(1, 13):
        good = h in GOOD_FROM_MOON[g]
        tone = "supportive" if good else "challenging" if h in (8, 12) or (h in (1, 4) and g in ("saturn", "mars", "rahu", "ketu")) else "mixed"
        line = {"supportive": "Traditionally a good transit.", "mixed": "Traditionally a mixed transit.", "challenging": "Traditionally a transit that asks for care."}[tone]
        toned(f"gochar.{g}.{h}", f"{GSHORT[g]} transiting your {ordn(h)} house",
              f"{GSHORT[g]} moving through the {ordn(h)} house from your Moon touches {HTHEME[h]}. {line} It lasts {LENGTH[g]}.",
              f"Read it with your Ashtakavarga points for that sign and the running Dasha: a strong Dasha softens a hard transit, and a weak one dulls a good transit.", tone)

# lord of a house in a house
for a in range(1, 13):
    for b in range(1, 13):
        dus = {6, 8, 12}
        if a in dus and b in dus:
            tone = "mixed"
        elif b in (1, 4, 5, 7, 9, 10, 11):
            tone = "supportive"
        elif b in dus:
            tone = "challenging"
        else:
            tone = "mixed"
        toned(f"bhava_lord.{a}.{b}", f"Lord of the {ordn(a)} in the {ordn(b)}",
              f"The lord of the {ordn(a)} house sits in the {ordn(b)}: the matters of {HSHORT[a]} are tied to {HSHORT[b]}. {TONE_LINE[tone]}",
              "How much it shows depends on the lord's sign, strength and the planets aspecting it.", tone)

# Nadi links
LINK = {
    "together": "sit together in one sign, so {A} ({a}) and {B} ({b}) are closely joined in life",
    "trine": "are in trine (5th or 9th from each other), so {A} ({a}) and {B} ({b}) support each other",
    "opposite": "face each other from opposite signs, so {A} ({a}) and {B} ({b}) pull against and balance each other",
    "front": "are one sign apart with {B} ahead, so {A} ({a}) leads on to {B} ({b})",
    "behind": "are one sign apart with {B} behind, so {B} ({b}) stands behind and backs {A} ({a})",
}
KSHORT = {"sun": "the father and authority", "moon": "the mother and the mind", "mars": "brothers, land and drive", "mercury": "learning, friends and trade",
          "jupiter": "the native, children and wisdom", "venus": "the wife, comforts and vehicles", "saturn": "work and long effort",
          "rahu": "foreign things and sudden events", "ketu": "detachment and spiritual matters"}
for i, a in enumerate(G):
    for b in G[i + 1:]:
        for link, s in LINK.items():
            r = rel(a, b) + rel(b, a)
            tone = "mixed" if link == "opposite" else "supportive" if r > 0 else "challenging" if r < 0 else "mixed"
            toned(f"nadi.{a}.{b}.{link}", f"{GSHORT[a]} and {GSHORT[b]}, {link}",
                  f"{GSHORT[a]} and {GSHORT[b]} " + s.format(a=KSHORT[a], b=KSHORT[b], A=GSHORT[a], B=GSHORT[b]) + ".",
                  "In the Nadi way this link shows up when either planet's Dasha runs, or when Jupiter or Saturn moves over these signs.", tone)
for g in G:
    tone = "mixed" if g in ("saturn", "rahu", "ketu") else "supportive"
    toned(f"nadi.year.jupiter.{g}", f"This year: Jupiter and your {GSHORT[g]}",
          f"Jupiter in the sky now links to your natal {GSHORT[g]}, bringing {KSHORT[g]} forward this year.",
          "Jupiter stays about a year in a sign, so this link colours the whole year.", tone)

# Lal Kitab
UPAY = {"sun": "offer water to the rising Sun and avoid taking things for free", "moon": "keep a small piece of silver and look after your mother",
        "mars": "share sweets on Tuesdays and help your brothers", "mercury": "feed green fodder to cows and keep your word", "jupiter": "apply a saffron tilak and respect teachers",
        "venus": "give cow fodder and keep yourself and home clean", "saturn": "serve workers and the elderly and avoid alcohol",
        "rahu": "keep a silver coin with you and avoid shortcuts", "ketu": "feed a dog and pray to Ganesha"}
for g in G:
    for h in range(1, 13):
        tone = house_tone(g, h)
        toned(f"lalkitab.{g}.{h}", f"Lal Kitab: {GSHORT[g]} in house {h}",
              f"In Lal Kitab, {GSHORT[g]} in house {h} ({RSHORT[h - 1]}'s house) acts on {HSHORT[h]}. {TONE_LINE[tone]}",
              "Lal Kitab reads houses as fixed (Mesha is always the 1st). Check whether the planet is sleeping and whether its Pakka Ghar is occupied.", tone)
        t(f"lalkitab_upay.{g}.{h}", f"A simple Lal Kitab upay for {GSHORT[g]} in house {h}: {UPAY[g]}. Traditionally it is done for 40 to 43 days, without harming anyone. It is a practice of faith, not a cure.",
          title=f"Lal Kitab upay: {GSHORT[g]} in house {h}")

# Tarot
for n, ((up, rev), name) in enumerate(zip(MAJOR, MAJOR_NAMES)):
    t(f"tarot.major_{n}.upright", f"{name} upright points to {up}.", title=f"{name} (upright)")
    t(f"tarot.major_{n}.reversed", f"{name} reversed points to {rev}.", title=f"{name} (reversed)")
for suit, (sname, area, cards) in SUIT.items():
    for i, (rank, (up, rev)) in enumerate(zip(RANKS, cards), 1):
        name = f"{rank} of {sname}"
        t(f"tarot.{suit}_{i}.upright", f"{name} upright, in {area}: {up}.", title=f"{name} (upright)")
        t(f"tarot.{suit}_{i}.reversed", f"{name} reversed, in {area}: {rev}.", title=f"{name} (reversed)")
