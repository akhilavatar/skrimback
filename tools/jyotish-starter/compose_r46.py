# Jyotish Mitra round 46: more texts in an Indian language, built from the
# building blocks in lang_<code>_r46.py with the core blocks of
# lang_<code>.py (planet names, house themes, sign names, tone lines).
#
# Covered: lord of a house in a house (144), transits from the Moon (108),
# Nadi links, the year's Jupiter link and the Nadi karakas (198), Lal Kitab
# planet in house and its upay (216), life areas (44), remedies for doshas
# and planets (without the mantras, which stay as written in English
# letters), Tarot (156) and the free texts listed in R["texts"].
#
# Tones come from the English texts, which follow the classical rules.
# DRAFTS in our own words: a native speaker must check them. They ship as
# built-in texts (round 32 decision); an editor's approved text replaces them.
from compose_en import T as EN
from en_base import G

LINKS = ["together", "trine", "opposite", "front", "behind"]
DOSHAS = ["kaal_sarp", "pitra", "grahan", "guru_chandal", "shrapit", "angarak", "vish", "kemadruma", "manglik", "gandmool", "sade_sati"]
PLANETS7 = ["sun", "moon", "mars", "mercury", "jupiter", "venus", "saturn"]
SUITS = ["wands", "cups", "swords", "pentacles"]


def build_r46(R, L):
    T = {}
    GS, HT, RS = L["GS"], L["HTHEME"], L["RS"]

    def tone_of(key):
        return EN[key][3] if len(EN[key]) > 3 else None

    # lord of a house in a house
    for a in range(1, 13):
        for b in range(1, 13):
            k = f"bhava_lord.{a}.{b}"
            T[k] = (R["bl_title"](a, b), R["bl"](a, b, HT[a], HT[b], L["TONE"][tone_of(k)]), R["bl_detail"])

    # transits from the Moon
    for g in G:
        for h in range(1, 13):
            k = f"gochar.{g}.{h}"
            T[k] = (R["go_title"](GS[g], h), R["go"](GS[g], h, HT[h], R["GLINE"][tone_of(k)], R["LEN"][g]), R["go_detail"])

    # Nadi
    for i, a in enumerate(G):
        for b in G[i + 1:]:
            for link in LINKS:
                k = f"nadi.{a}.{b}.{link}"
                T[k] = (R["nadi_title"](GS[a], GS[b], R["LINKNAME"][link]), R["LINK"][link](GS[a], R["KS"][a], GS[b], R["KS"][b]), R["nadi_detail"])
    for g in G:
        T[f"nadi.year.jupiter.{g}"] = (R["ny_title"](GS[g]), R["ny"](GS[g], R["KS"][g]), R["ny_detail"])
        T[f"nadi.karaka.{g}"] = (R["kar_title"](GS[g]), R["kar"](GS[g], R["KARAKA"][g]), None)

    # Lal Kitab
    for g in G:
        for h in range(1, 13):
            k = f"lalkitab.{g}.{h}"
            T[k] = (R["lk_title"](GS[g], h), R["lk"](GS[g], h, RS[h - 1], HT[h], L["TONE"][tone_of(k)]), R["lk_detail"])
            T[f"lalkitab_upay.{g}.{h}"] = (R["up_title"](GS[g], h), R["up"](GS[g], h, R["UPAY"][g]), None)

    # life areas
    for a, (name, what) in R["AREAS"].items():
        T[f"area.{a}"] = (name, R["area"](name, what), None)
        for tone in ("supportive", "mixed", "challenging"):
            title, simple = R["area_t"][tone]
            T[f"area.{a}.{tone}"] = (title(name), simple(name), None)

    # remedies (the mantras stay in English letters, so their keys are left out)
    for d in DOSHAS:
        focus, charity, fast, worship, habits = R["DR"][d]
        T[f"remedy.{d}.charity"] = (None, R["r_charity"](charity), None)
        T[f"remedy.{d}.fasting"] = (None, R["r_fast"](fast), None)
        T[f"remedy.{d}.worship"] = (None, R["r_worship"](worship), None)
        T[f"remedy.{d}.habits"] = (None, R["r_habits"](habits), None)
    for g in PLANETS7:
        charity, day, worship, stone, habit = R["GR"][g]
        n = GS[g]
        T[f"remedy.graha.{g}.charity"] = (None, R["gr_charity"](n, charity), None)
        T[f"remedy.graha.{g}.fasting"] = (None, R["gr_fast"](n, day), None)
        T[f"remedy.graha.{g}.worship"] = (None, R["gr_worship"](n, worship), None)
        T[f"remedy.graha.{g}.gemstone"] = (None, R["gr_stone"](n, stone), None)
        T[f"remedy.graha.{g}.habits"] = (None, R["gr_habit"](n, habit), None)

    # Tarot
    if "MAJOR" in R:
        for n, (name, up, rev) in enumerate(R["MAJOR"]):
            T[f"tarot.major_{n}.upright"] = (R["t_up_title"](name), R["t_major_up"](name, up), None)
            T[f"tarot.major_{n}.reversed"] = (R["t_rev_title"](name), R["t_major_rev"](name, rev), None)
        for suit in SUITS:
            sname, area, cards = R["SUIT"][suit]
            for i, (up, rev) in enumerate(cards, 1):
                name = R["card"](R["RANKS"][i - 1], sname)
                T[f"tarot.{suit}_{i}.upright"] = (R["t_up_title"](name), R["t_minor_up"](name, area, up), None)
                T[f"tarot.{suit}_{i}.reversed"] = (R["t_rev_title"](name), R["t_minor_rev"](name, area, rev), None)

    # Numerology: one theme per number, three templates.
    if "NUMTHEME" in R:
        NUMPLANET = {1: "sun", 2: "moon", 3: "jupiter", 4: "rahu", 5: "mercury", 6: "venus", 7: "ketu", 8: "saturn", 9: "mars"}
        for n in range(1, 10):
            p, th = GS[NUMPLANET[n]], R["NUMTHEME"][n]
            for kind in ("birth", "destiny", "name"):
                title, simple = R["num"][kind]
                T[f"numerology.{kind}.{n}"] = (title(n), simple(n, p, th), None)

    # Prashna topics: the houses looked at for each kind of question.
    if "PRASHNA" in R:
        HOUSES = {"education": [4, 5], "general": [11], "health": [1, 6], "job": [10], "legal": [6, 7], "lost": [2, 4, 7], "marriage": [7], "money": [2, 11], "property": [4], "travel": [3, 9, 12]}
        for topic, label in R["PRASHNA"].items():
            T[f"prashna.topic.{topic}"] = (R["prashna_title"](label), R["prashna"](HOUSES[topic]), None)

    # Free texts, one a line: key|title|simple|detail
    for line in R.get("LINES", "").strip().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split("|")
        assert len(parts) == 4, line
        key, title, simple, detail = parts
        T[key] = (title or None, simple, detail or None)

    for key, v in R.get("texts", {}).items():
        T[key] = v

    out = {}
    for key, v in T.items():
        assert key in EN, key
        title, simple, detail = v
        out[key] = (title, simple, detail, tone_of(key))
    return out
