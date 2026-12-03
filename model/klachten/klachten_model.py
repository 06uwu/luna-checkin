"""
Luna – stemming en ALLE klachten voorspellen (ook klachten die je zelf typt).

Werkwijze per gebruiker:
 - Getypte tekst -> categorieën (tekst_categorieen.py). Vaak genoemde onbekende
   tekst wordt een nieuwe optie, bijv. 'nieuw:duizelig'.
 - Voor elke klacht leert het model op welke cyclusdag (gerekend vanaf het begin
   van de menstruatie, of terug vanaf de volgende) die klacht bij JOU optreedt.
   Weinig eigen data? Dan leunt het op het gemiddelde van andere gebruikers
   en schuift het naar jouw patroon naarmate je meer cycli invult.
 - Voor de nieuwe cyclus voorspelt het per dag de kans op elke klacht,
   op basis van de voorspelde datum van de volgende menstruatie
   (alleen kalender, of kalender + nachttemperatuur).

Gemeten op nep-data tegen wat er ECHT speelde (waarheid_klachten.csv):
 A  alleen aangetikte klachten, kalender
 B  aangetikt + getypte tekst, kalender
 C  aangetikt + getypte tekst, kalender + temperatuur
"""
import json
import numpy as np
import pandas as pd
from collections import defaultdict
from sklearn.metrics import roc_auc_score
from tekst_categorieen import deel_in

D = pd.Timedelta(days=1)
ALPHA = 4.0   # hoe sterk het populatiegemiddelde meetelt bij weinig eigen data

ck = pd.read_csv("checkins.csv", parse_dates=["date"])
wd = pd.read_csv("wearable_data.csv"); wd["date"] = pd.to_datetime(wd.measured_at.str[:10])
wa = pd.read_csv("waarheid.csv", parse_dates=["menstruatie_start", "ovulatie"])
wk = pd.read_csv("waarheid_klachten.csv", parse_dates=["date"]).fillna("")

ck, voorstellen = deel_in(ck)
ck["aangetikt"] = ck.symptoms.fillna("").astype(str)

# ------------------------------------------------ cyclus-hulpfuncties (zoals voorspel.py)
def menstruatie_starts(c):
    dagen = set(c.loc[c.period.astype(str).str.lower() == "true", "date"])
    kand = sorted(d for d in dagen if (d - D) not in dagen and (d - 2 * D) not in dagen)
    s = []
    for d in kand:
        if not s or (d - s[-1]).days >= 15: s.append(d)
    return s

def stijging(temp, van, tot):
    t = van + 7 * D
    while t + 2 * D <= tot:
        vorige = [temp[d] for d in pd.date_range(van, t - D) if d in temp][-6:]
        drie = [temp.get(t + i * D) for i in range(3)]
        if len(vorige) >= 4 and None not in drie:
            b = float(np.mean(vorige))
            if min(drie) > b + .1 and np.mean(drie) >= b + .2:
                return t - D, t + 2 * D
        t += D
    return None

def sleutel(cd, dtm):
    """Positie in de cyclus: eerste 5 dagen tellen vooruit, daarna terug vanaf de volgende menstruatie."""
    return f"c{cd}" if cd <= 5 else f"m{min(max(dtm, 1), 20)}"

# ------------------------------------------------ data per gebruiker voorbereiden
per_user = {}
for uid, c in ck.groupby("user_id"):
    c = c.sort_values("date").set_index("date")
    starts = menstruatie_starts(c.reset_index())
    temp = dict(zip(wd.loc[wd.user_id == uid, "date"], wd.loc[wd.user_id == uid, "value"]))
    per_user[uid] = dict(c=c, starts=starts, temp=temp)

ALLE_KLACHTEN = sorted({k for s in ck.klachten_alles for k in s.split("|") if k} |
                       {k for s in wk.klachten for k in s.split("|") if k})

def tellingen(uid, kolom, tot_cyclus):
    """Telt per positie hoe vaak elke klacht (en stemming) voorkwam in cycli < tot_cyclus."""
    u = per_user[uid]; c, s = u["c"], u["starts"]
    n = defaultdict(float); k = defaultdict(float); stem = defaultdict(list)
    for j in range(min(tot_cyclus, len(s) - 1)):
        for t in pd.date_range(s[j], s[j + 1] - D):
            if t not in c.index: continue
            key = sleutel((t - s[j]).days + 1, (s[j + 1] - t).days)
            n[key] += 1
            for kl in str(c.loc[t, kolom]).split("|"):
                if kl and kl != "nan": k[(key, kl)] += 1
            if not pd.isna(c.loc[t, "mood"]): stem[key].append(c.loc[t, "mood"])
    return n, k, stem

# populatie-tellingen (alle cycli van iedereen), per kolom
def populatie(kolom):
    N, K, S = defaultdict(float), defaultdict(float), defaultdict(list)
    per = {}
    for uid in per_user:
        n, k, s = tellingen(uid, kolom, 999)
        per[uid] = (n, k, s)
        for a, b in n.items(): N[a] += b
        for a, b in k.items(): K[a] += b
        for a, b in s.items(): S[a] += b
    return N, K, S, per

POP = {kol: populatie(kol) for kol in ["aangetikt", "klachten_alles"]}
GEZIEN = {kol: {k for s_ in ck[kol] for k in str(s_).split("|") if k and k != "nan"} for kol in ["aangetikt", "klachten_alles"]}

# ------------------------------------------------ voorspellen en meten
waar = {(r.user_id, r.date): set(r.klachten.split("|")) - {""} for r in wk.itertuples()}
naam_map = {"nieuw:duizelig": "duizelig"}  # wordt hieronder automatisch aangevuld
for v in voorstellen:
    n = v["nieuwe_optie"]
    if "duizel" in n or "dizzy" in n or "licht in" in n: naam_map["nieuw:" + n] = "duizelig"
    if "zweet" in n or "zweten" in n: naam_map["nieuw:" + n] = "nachtzweten"

uitkomst = {v: defaultdict(lambda: ([], [])) for v in "ABC"}
stemming_fout = {"model": [], "eigen_gemiddelde": []}
for uid, u in per_user.items():
    c, s, temp = u["c"], u["starts"], u["temp"]
    for k in range(1, len(s) - 1):                    # minstens 1 eerdere cyclus als eigen geschiedenis
        lengtes = np.diff(s[:k + 1]).astype("timedelta64[D]").astype(int)
        kal_volgende = s[k] + int(round(np.median(lengtes))) * D
        st = stijging(temp, s[k], s[k + 1] - D)
        for var, kolom in [("A", "aangetikt"), ("B", "klachten_alles"), ("C", "klachten_alles")]:
            N, K, S, per = POP[kol := kolom]
            un, uk, us = tellingen(uid, kolom, k)
            # populatie zonder deze gebruiker
            pn, pk, _ = per[uid]
            for t in pd.date_range(s[k], s[k + 1] - D):
                volgende = kal_volgende
                if var == "C" and st and st[1] <= t - D:            # temperatuurinfo die gisteren bekend was
                    volgende = st[0] + 13 * D
                key = sleutel((t - s[k]).days + 1, (volgende - t).days)
                echt = waar.get((uid, t.strftime("%Y-%m-%d")) if False else (uid, t), None)
                if echt is None: continue
                beste = {}
                for kl in ALLE_KLACHTEN:
                    if kl.startswith("nieuw:") and kl not in naam_map: continue
                    if kl not in GEZIEN[kolom]:
                        continue                                  # nooit waargenomen in deze databron
                    doel = naam_map.get(kl, kl)
                    p_pop = (K[(key, kl)] - pk[(key, kl)] + 0.5) / (N[key] - pn[key] + 10)
                    p = (uk[(key, kl)] + ALPHA * p_pop) / (un[key] + ALPHA)
                    beste[doel] = max(beste.get(doel, 0.0), p)      # meerdere tekstvarianten -> hoogste kans
                for doel, p in beste.items():
                    uitkomst[var][doel][0].append(p)
                    uitkomst[var][doel][1].append(int(doel in echt))
                if var == "B" and t in c.index and not pd.isna(c.loc[t, "mood"]):
                    eigen = c.loc[c.index < s[k], "mood"].mean()
                    pop_m = np.mean(S[key]) if S[key] else 3.5
                    m = (np.sum(us[key]) + ALPHA * pop_m) / (len(us[key]) + ALPHA) if us[key] else (eigen + pop_m) / 2
                    stemming_fout["model"].append(abs(m - c.loc[t, "mood"]))
                    stemming_fout["eigen_gemiddelde"].append(abs(eigen - c.loc[t, "mood"]))

def auc(p, y):
    return round(roc_auc_score(y, p), 3) if 0 < sum(y) < len(y) else None

klachten = sorted(set(uitkomst["A"]) | set(uitkomst["B"]))
res = {"klachten": {}, "stemming": {}, "voorstellen_nieuwe_opties": voorstellen[:12]}
for kl in klachten:
    r = {v: auc(*uitkomst[v][kl]) if kl in uitkomst[v] else "niet mogelijk" for v in "ABC"}
    r["dagen_met_klacht_pct"] = round(100 * np.mean(uitkomst["B"][kl][1]), 1) if kl in uitkomst["B"] else None
    res["klachten"][kl] = r
res["stemming"] = dict(gem_fout_model=round(float(np.mean(stemming_fout["model"])), 3),
                       gem_fout_eigen_gemiddelde=round(float(np.mean(stemming_fout["eigen_gemiddelde"])), 3),
                       dagen=len(stemming_fout["model"]))
res["n_voorstellen"] = len(voorstellen)
json.dump(res, open("resultaten_klachten.json", "w"), indent=2, ensure_ascii=False)
print(json.dumps({k: v for k, v in res.items() if k != "voorstellen_nieuwe_opties"}, indent=2, ensure_ascii=False))
print("voorbeelden voorstellen:", [(v["user_id"], v["nieuwe_optie"], v["keer_genoemd"]) for v in voorstellen[:10]])
