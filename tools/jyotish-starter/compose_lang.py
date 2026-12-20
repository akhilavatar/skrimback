# Jyotish Mitra round 31: builds the core starter drafts for one Indian
# language from its building blocks (lang_<code>.py).
#
# Covered: app words (ui.*), the nine planets, 12 houses, 12 Moon signs,
# 12 Lagnas, 27 Nakshatras, the nine Mahadashas, planet in house (108),
# planet in sign (108) and Antardashas (81). Every other key falls back to
# approved English until a translator writes it.
#
# Tones come from the same classical rules as English. These are DRAFTS: a
# native speaker must check them before the astrologer approves them.
from en_base import G, NAK, RLORD
from compose_en import house_tone, rel, BENEFIC, EXALT, DEBIL, OWN
from en_base import DASHA_LORD

YEARS = {"sun": 6, "moon": 10, "mars": 7, "rahu": 18, "jupiter": 16, "saturn": 19, "mercury": 17, "ketu": 7, "venus": 20}
UI_KEYS = [
    "common.back", "common.language", "common.loading", "common.try_again",
    "home.add_mine", "home.add_other", "home.disclaimer", "home.festivals", "home.horoscope", "home.learn", "home.matching",
    "home.more", "home.muhurat", "home.names", "home.start_line", "home.start_title", "home.tagline",
    "kundli.book", "kundli.dashas", "kundli.doshas", "kundli.extras", "kundli.forecast", "kundli.more", "kundli.nadi",
    "kundli.planets", "kundli.report", "kundli.sections", "kundli.title",
    "screen.analysis", "screen.book", "screen.calendar", "screen.dashas", "screen.doshas", "screen.extras", "screen.forecast",
    "screen.horary", "screen.horoscope", "screen.learn", "screen.match", "screen.muhurat", "screen.nadi", "screen.names",
    "screen.other", "screen.panchang", "screen.report", "screen.sections",
]


def sign_kind(g, s):
    if EXALT[g] == s:
        return "supportive", "exalt", None
    if DEBIL[g] == s:
        return "challenging", "debil", None
    if s in OWN[g]:
        return "supportive", "own", None
    lord = RLORD[s - 1]
    r = rel(g, lord)
    if r > 0:
        return "supportive", "friend", lord
    if r < 0:
        return "challenging", "enemy", lord
    return "mixed", "neutral", lord


def antar_tone(md, ad):
    if md == ad:
        return "mixed", "same"
    r = rel(ad, md)
    tone = "supportive" if r > 0 else "challenging" if r < 0 and ad not in BENEFIC else "mixed"
    return tone, tone


def build(L):
    T = {}
    GS, GT, HT, RS, RT = L["GS"], L["GTHEME"], L["HTHEME"], L["RS"], L["RTRAIT"]
    assert len(L["UI"]) == len(UI_KEYS) and len(L["NAK"]) == 27 and len(RS) == 12 and len(RT) == 12

    for k, word in zip(UI_KEYS, L["UI"]):
        T[f"ui.{k}"] = (word, word, None)

    for g in G:
        T[f"graha.{g}"] = (GS[g], L["graha"](g), None)
        T[f"dasha_lord.{g}"] = (L["dasha_title"](g), L["dasha"](g, YEARS[g]), L["dasha_detail"], DASHA_LORD[g][0])
    for h in range(1, 13):
        T[f"house.{h}"] = (L["house_title"](h), L["house"](h), None)
    for s in range(1, 13):
        lord = GS[RLORD[s - 1]]
        T[f"rashi.{s}"] = (L["rashi_title"](s), L["rashi"](s, lord), None)
        T[f"lagna.{s}"] = (L["lagna_title"](s), L["lagna"](s, lord), None)
    for i, ((_, lord, _), name) in enumerate(zip(NAK, L["NAK"]), 1):
        first = int((i - 1) * 40 / 3 // 30)
        last = int((i * 40 / 3 - 0.001) // 30)
        where = L["where1"](first + 1) if first == last else L["where2"](first + 1, last + 1)
        GC = L.get("GC", GS)  # compound form of a planet's name ("Kuja dasha"), where the language needs one
        T[f"nakshatra.{i}"] = (name, L["nakshatra"](name, GS[lord], GC[lord], where), None)

    for g in G:
        for h in range(1, 13):
            tone = house_tone(g, h)
            T[f"graha_in_house.{g}.{h}"] = (L["gih_title"](g, h), L["gih"](g, h, L["TONE"][tone]), L["gih_detail"](g, h), tone)
        for s in range(1, 13):
            tone, kind, lord = sign_kind(g, s)
            line = L["SIGN"][kind](GS[lord]) if lord else L["SIGN"][kind]
            T[f"graha_in_rashi.{g}.{s}"] = (L["gir_title"](g, s), L["gir"](g, s, line), L["gir_detail"](g), tone)
    for md in G:
        for ad in G:
            tone, mood = antar_tone(md, ad)
            T[f"antardasha.{md}.{ad}"] = (L["ad_title"](md, ad), L["ad"](md, ad, L["MOOD"][mood]), L["ad_detail"](ad), tone)
    return T
