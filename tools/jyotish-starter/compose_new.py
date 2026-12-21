# Jyotish Mitra round 38: texts for the sections added in rounds 33–37
# (favourables, chakras, chart basics, sign Dashas and the Tajaka year) in an
# Indian language, from lang_<code>_new.py. Tones are taken from the English
# texts, which follow the classical rules.
#
# DRAFTS in our own words: a native speaker must check them. They ship as
# built-in texts (round 32 decision); an editor's approved text replaces them.
from compose_en import T as EN


def build_new(N):
    T = {}
    for key, v in N["texts"].items():
        T[key] = v
    for h, line in enumerate(N["muntha"], 1):
        T[f"tajaka.muntha.house.{h}"] = (N["muntha_title"](h), line, N["muntha_detail"])
    for p, line in N["year_lord"].items():
        T[f"tajaka.year_lord.{p}"] = (N["year_lord_title"](p), line, N["year_lord_detail"])
    for y, (title, line) in N["yogas"].items():
        T[f"tajaka.yoga.{y}"] = (title, line, N["yoga_detail"])
    for s, (title, line) in N["sahams"].items():
        T[f"tajaka.saham.{s}"] = (title, line, N["saham_detail"])
    out = {}
    for key, (title, simple, detail) in T.items():
        assert key in EN, key
        en = EN[key]
        out[key] = (title, simple, detail, en[3] if len(en) > 3 else None)
    return out
