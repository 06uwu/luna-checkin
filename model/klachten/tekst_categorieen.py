"""
Luna – zelf getypte tekst indelen in klacht-categorieën.

Stap 1  Herkennen: zinnetjes worden vergeleken met een woordenlijst per klacht
        uit de app (ook slang, Engels en tikfouten via 'fuzzy' vergelijken).
Stap 2  Clusteren: wat niet herkend wordt, wordt gegroepeerd op gelijkenis
        (bijv. 'duizelig' / 'duizelig bij opstaan' / 'duizelg').
Stap 3  Voorstellen: een cluster dat bij iemand vaak terugkomt, wordt een
        voorstel voor een NIEUWE optie ("Je schreef 4x 'duizelig'. Toevoegen als klacht?").
        In de app beslist de gebruiker; dan kan Luna die klacht ook voorspellen.

In de echte app kan stap 1-2 door een AI-model (Edge Function) gebeuren, dat ook
betekenis begrijpt ('dizzy' = 'duizelig'). Dit script laat het principe zien zonder AI-dienst.
"""
import re
import difflib
from collections import Counter
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.cluster import AgglomerativeClustering

WOORDEN = {  # stammen/woorden die op een klacht wijzen (niet gelijk aan de nep-data-zinnen)
    "hoofdpijn": ["hoofdpijn", "koppijn", "migraine", "headache", "hoofd bonkt"],
    "buikpijn": ["kramp", "buikpijn", "menstruatiepijn", "cramps", "buik doet pijn", "pijn in mijn buik", "pijn in buik"],
    "rugpijn": ["rugpijn", "onderrug", "rug doet", "rug pijn"],
    "misselijk": ["misselijk", "nauseous", "nausea", "kotsen", "overgeven"],
    "opgeblazen": ["opgeblazen", "bloated", "opgezwollen", "buik zit vol", "vol gevoel"],
    "gevoelige_borsten": ["borsten", "borst pijn", "tieten"],
    "concentratie": ["brain fog", "focus", "concentr", "watten", "vergeetachtig"],
    "prikkelbaar": ["lontje", "geirriteerd", "geïrriteerd", "prikkelbaar", "irriteert", "chagrijnig", "snauw"],
    "somber": ["somber", "down", "verdrietig", "huilerig", "huilen", "depri"],
    "onrustig": ["onrustig", "gestrest", "anxious", "angstig", "stress", "paniek"],
    "huid": ["puist", "acne", "pukkel", "huid", "breakout", "pimple"],
    "trek": ["chocola", "vreetbui", "craving", "trek", "honger", "snaai", "zoet"],
}
NORMALISEER = {"mn": "mijn", "m'n": "mijn", "hoofpijn": "hoofdpijn", "snachts": "'s nachts"}

def normaliseer(t):
    t = t.lower().strip()
    t = re.sub(r"[^\wäëïöüé' ]+", " ", t)
    return " ".join(NORMALISEER.get(w, w) for w in t.split())

def stukjes(tekst):
    if not isinstance(tekst, str) or not tekst.strip():
        return []
    delen = re.split(r",|;|\.|\ben\b|\bmaar\b|\+", tekst.lower())
    return [normaliseer(d) for d in delen if normaliseer(d)]

def herken(stuk):
    """Geeft de klacht-categorie of None. Eerst letterlijk, dan fuzzy per woord (tikfouten)."""
    for cat, woorden in WOORDEN.items():
        if any(w in stuk for w in woorden):
            return cat
    for woord in stuk.split():
        for cat, woorden in WOORDEN.items():
            for w in woorden:
                if " " not in w and len(w) >= 5 and difflib.SequenceMatcher(None, woord, w).ratio() >= 0.85:
                    return cat
    return None

def cluster_onbekend(stukken, afstand=0.75):
    """Groepeer onbekende stukjes op lettergelijkenis. Geeft {stukje: clusternaam}."""
    uniek = sorted(set(stukken))
    if len(uniek) < 2:
        return {s: s for s in uniek}
    X = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4)).fit_transform(uniek).toarray()
    labels = AgglomerativeClustering(n_clusters=None, distance_threshold=afstand, metric="cosine",
                                     linkage="average").fit_predict(X)
    telling = Counter(stukken)
    naam = {}
    for lab in set(labels):
        leden = [u for u, l in zip(uniek, labels) if l == lab]
        hoofd = max(leden, key=lambda s: (telling[s], -len(s)))     # vaakst gebruikt, kortst
        for l in leden:
            naam[l] = hoofd
    return naam

def deel_in(checkins, min_keer=3):
    """Voegt kolom 'klachten_alles' toe (aangetikt + herkend + voorgestelde nieuwe opties).
    Geeft (checkins, tabel met voorstellen voor nieuwe opties)."""
    df = checkins.copy()
    onbekend = []
    herkend, rest = [], []
    for txt in df.get("notes_text", [""] * len(df)):
        h, r = set(), []
        for s in stukjes(txt):
            c = herken(s)
            if c: h.add(c)
            else: r.append(s); onbekend.append(s)
        herkend.append(h); rest.append(r)
    namen = cluster_onbekend(onbekend)
    df["_rest"] = [[namen[s] for s in r] for r in rest]
    # voorstel per gebruiker: cluster dat >= min_keer genoemd is
    voorstellen = []
    for uid, g in df.groupby("user_id"):
        tel = Counter(x for lst in g["_rest"] for x in lst)
        for naam, n in tel.items():
            if n >= min_keer:
                voorstellen.append(dict(user_id=uid, nieuwe_optie=naam, keer_genoemd=n))
    vs = {(v["user_id"], v["nieuwe_optie"]) for v in voorstellen}
    alles = []
    for (_, row), h, r in zip(df.iterrows(), herkend, df["_rest"]):
        k = set(str(row.get("symptoms", "") or "").split("|")) - {"", "nan"}
        k |= h
        k |= {"nieuw:" + x for x in r if (row.user_id, x) in vs}
        alles.append("|".join(sorted(k)))
    df["klachten_alles"] = alles
    return df.drop(columns=["_rest"]), voorstellen

if __name__ == "__main__":
    voorbeelden = ["barstende koppijn, kort lontje", "puistjes op mn kin", "brain fog en cravings",
                   "duizelig bij opstaan", "wakker van het zweten", "hoofpijn", "dizzy", "drukke dag"]
    for v in voorbeelden:
        print(f"{v:35s} -> {[herken(s) or '(onbekend: ' + s + ')' for s in stukjes(v)]}")
