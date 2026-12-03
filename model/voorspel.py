"""
Luna – voorspelmodel: wat voegt nachtelijke temperatuur toe aan de cycluskalender?

Werkt op nep-data én op echte data uit Supabase (exporteer de tabellen
checkins en wearable_data als CSV en zet ze in deze map).
- Met waarheid.csv (alleen bij nep-data) wordt de nauwkeurigheid gemeten.
- Zonder waarheid.csv geeft het script per persoon de huidige voorspelling.

Twee vragen:
 1. Menstruatie voorspellen: alleen kalender  vs.  kalender + temperatuur.
 2. 'Rotdag morgen' voorspellen (energie < 35 of hoofdpijn): getraind model
    zonder vs. met temperatuur-kenmerken.

Gebruik:  python3 voorspel.py
"""
import json, os
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

D = pd.Timedelta(days=1)
ck = pd.read_csv("checkins.csv", parse_dates=["date"])
wd = pd.read_csv("wearable_data.csv")
wd = wd[wd.metric == "wrist_temperature"].copy()
wd["date"] = pd.to_datetime(wd.measured_at.str[:10])
heeft_waarheid = os.path.exists("waarheid.csv")
if heeft_waarheid:
    wa = pd.read_csv("waarheid.csv", parse_dates=["menstruatie_start", "ovulatie"])

# ---------------------------------------------------------------- hulpfuncties
def menstruatie_starts(c):
    """Startdagen uit zelf gelogde menstruatiedagen (1 gemiste dag wordt overbrugd)."""
    dagen = set(c.loc[c.period.astype(str).str.lower() == "true", "date"])
    kandidaten = sorted(d for d in dagen if (d - D) not in dagen and (d - 2 * D) not in dagen)
    starts = []
    for d in kandidaten:  # twee 'starts' binnen 15 dagen = dezelfde menstruatie met gaten in het loggen
        if not starts or (d - starts[-1]).days >= 15:
            starts.append(d)
    return starts

def detecteer_stijging(temp, van, tot):
    """Zoek de eerste aanhoudende temperatuurstijging tussen 'van' en 'tot'.
    Regel (vereenvoudigde 3-boven-6): 3 opeenvolgende nachten elk > basis+0,10 °C
    en gemiddeld >= basis+0,20 °C, waarbij basis = gemiddelde van de 6 geldige
    nachten ervoor. Geeft (geschatte ovulatiedag, dag waarop dit bekend is) of None."""
    t = van + 7 * D
    while t + 2 * D <= tot:
        vorige = [temp[d] for d in pd.date_range(van, t - D) if d in temp][-6:]
        drie = [temp.get(t + i * D) for i in range(3)]
        if len(vorige) >= 4 and None not in drie:
            basis = float(np.mean(vorige))
            if min(drie) > basis + 0.10 and np.mean(drie) >= basis + 0.20:
                return t - D, t + 2 * D
        t += D
    return None

def kalender(starts_tot_nu):
    lengtes = np.diff(starts_tot_nu).astype("timedelta64[D]").astype(int)[-6:]
    gem = int(round(np.median(lengtes))) if len(lengtes) else 28
    return starts_tot_nu[-1] + gem * D

# ---------------------------------------------------------------- per persoon
uitkomst_menstruatie, dagregels, nu_voorspellingen = [], [], []
for uid, c in ck.groupby("user_id"):
    c = c.sort_values("date")
    temp = dict(zip(wd.loc[wd.user_id == uid, "date"], wd.loc[wd.user_id == uid, "value"]))
    starts = menstruatie_starts(c)
    if len(starts) < 2:
        continue
    # stijging per (gelogde) cyclus zoeken
    stijgingen = {}
    for k in range(len(starts)):
        eind = starts[k + 1] - D if k + 1 < len(starts) else c.date.max()
        s = detecteer_stijging(temp, starts[k], eind)
        if s: stijgingen[k] = s
    def luteaal_persoonlijk(k):
        l = [(starts[j + 1] - stijgingen[j][0]).days for j in range(k) if j in stijgingen and j + 1 < len(starts)]
        l = [x for x in l if 8 <= x <= 18]
        return int(round(np.mean(l))) if l else 13

    def voorspel(P, k):
        """Voorspelling van de volgende menstruatie, gemaakt op dag P in cyclus k."""
        kal = kalender(starts[:k + 1])
        met_temp, bron = kal, "kalender"
        if k in stijgingen and stijgingen[k][1] <= P:
            met_temp, bron = stijgingen[k][0] + luteaal_persoonlijk(k) * D, "temperatuur"
        return kal, met_temp, bron

    # 1. menstruatie voorspellen (alleen met waarheid te meten)
    echte_starts = sorted(wa.loc[wa.user_id == uid, "menstruatie_start"]) if heeft_waarheid else starts
    for k in range(0, len(starts) - 1):
        # vergelijk met de ECHTE start (uit waarheid.csv) die het dichtst bij de gelogde start ligt
        echt = min(echte_starts, key=lambda s: abs((s - starts[k + 1]).days))
        for horizon in (7, 3):
            P = echt - horizon * D
            if P < starts[k]: continue
            kal, mt, bron = voorspel(P, k)
            uitkomst_menstruatie.append(dict(user_id=uid, cyclus=k + 1, horizon=horizon,
                geschiedenis=("geen (1e cyclus)" if k == 0 else "1 cyclus" if k == 1 else "2+ cycli"),
                fout_kalender=abs((kal - echt).days), fout_temperatuur=abs((mt - echt).days),
                temperatuur_gebruikt=(bron == "temperatuur")))
    # huidige voorspelling (ook voor echte data)
    k = len(starts) - 1
    kal, mt, bron = voorspel(c.date.max(), k)
    nu_voorspellingen.append(dict(user_id=uid, laatste_start=str(starts[-1].date()),
        volgende_kalender=str(kal.date()), volgende_met_temperatuur=str(mt.date()), bron=bron))

    # 2. dagregels voor 'rotdag morgen'
    perdag = c.set_index("date")
    for t in perdag.index:
        morgen = t + D
        if morgen not in perdag.index: continue
        ks = [j for j, s in enumerate(starts) if s <= t]
        if not ks or ks[-1] < 1: continue
        k = ks[-1]
        kal, mt, bron = voorspel(t, k)
        vorige6 = [temp[d] for d in pd.date_range(t - 9 * D, t - 3 * D) if d in temp]
        laatste3 = [temp[d] for d in pd.date_range(t - 2 * D, t) if d in temp]
        m = perdag.loc[morgen]
        dagregels.append(dict(
            user_id=uid,
            energie_vandaag=perdag.loc[t, "energy"], slaap_vandaag=perdag.loc[t, "sleep_quality"],
            dagen_tot_menstruatie_kalender=(kal - t).days,
            cyclusdag=(t - starts[k]).days + 1,
            temp_vannacht=temp.get(t, np.nan),
            temp_trend=(np.mean(laatste3) - np.mean(vorige6)) if laatste3 and vorige6 else np.nan,
            stijging_gezien=int(bron == "temperatuur"),
            dagen_tot_menstruatie_temp=(mt - t).days,
            rotdag_morgen=int(m.energy < 35 or "hoofdpijn" in str(m.symptoms)),
        ))

# ---------------------------------------------------------------- resultaten
res = {}
pd.DataFrame(nu_voorspellingen).to_csv("voorspellingen_nu.csv", index=False)

if heeft_waarheid and uitkomst_menstruatie:
    um = pd.DataFrame(uitkomst_menstruatie)
    profiel = wa.groupby("user_id").profiel.first()
    um["profiel"] = um.user_id.map(profiel)
    res["menstruatie"] = {}
    for h in (7, 3):
        x = um[um.horizon == h]
        res["menstruatie"][f"{h}_dagen_vooraf"] = dict(
            cycli=len(x),
            temperatuur_beschikbaar_pct=round(100 * x.temperatuur_gebruikt.mean(), 1),
            gem_fout_kalender=round(x.fout_kalender.mean(), 2),
            gem_fout_temperatuur=round(x.fout_temperatuur.mean(), 2),
            binnen_2_dagen_kalender_pct=round(100 * (x.fout_kalender <= 2).mean(), 1),
            binnen_2_dagen_temperatuur_pct=round(100 * (x.fout_temperatuur <= 2).mean(), 1),
            per_profiel={p: dict(kalender=round(g.fout_kalender.mean(), 2),
                                 temperatuur=round(g.fout_temperatuur.mean(), 2), cycli=len(g))
                         for p, g in x.groupby("profiel")},
            per_geschiedenis={p: dict(kalender=round(g.fout_kalender.mean(), 2),
                                      temperatuur=round(g.fout_temperatuur.mean(), 2),
                                      binnen_2_kalender_pct=round(100 * (g.fout_kalender <= 2).mean(), 1),
                                      binnen_2_temperatuur_pct=round(100 * (g.fout_temperatuur <= 2).mean(), 1),
                                      cycli=len(g))
                              for p, g in x.groupby("geschiedenis")})
    um.to_csv("uitkomst_menstruatie.csv", index=False)

    # ovulatie-detectie vs. waarheid
    det = []
    for uid, c in ck.groupby("user_id"):
        temp = dict(zip(wd.loc[wd.user_id == uid, "date"], wd.loc[wd.user_id == uid, "value"]))
        w = wa[wa.user_id == uid].sort_values("menstruatie_start").reset_index(drop=True)
        for i in range(len(w) - 1):
            s = detecteer_stijging(temp, w.menstruatie_start[i], w.menstruatie_start[i + 1] - D)
            det.append(dict(gevonden=s is not None, echte_stijging=bool(w.temperatuurstijging[i]),
                            fout=abs((s[0] - w.ovulatie[i]).days) if s else np.nan))
    det = pd.DataFrame(det)
    res["ovulatie_achteraf"] = dict(
        gevonden_bij_echte_stijging_pct=round(100 * det[det.echte_stijging].gevonden.mean(), 1),
        vals_alarm_zonder_stijging_pct=round(100 * det[~det.echte_stijging].gevonden.mean(), 1),
        gem_fout_dagen=round(det.fout.mean(), 2))

if dagregels:
    dr = pd.DataFrame(dagregels).dropna(subset=["energie_vandaag", "slaap_vandaag"])
    basis = ["energie_vandaag", "slaap_vandaag", "dagen_tot_menstruatie_kalender", "cyclusdag"]
    plus = basis + ["temp_vannacht", "temp_trend", "stijging_gezien", "dagen_tot_menstruatie_temp"]
    X = dr.copy()
    for col in ["temp_vannacht", "temp_trend"]:
        X[col + "_ontbreekt"] = X[col].isna().astype(int)
        X[col] = X[col].fillna(0.0)
    plus += ["temp_vannacht_ontbreekt", "temp_trend_ontbreekt"]
    # menselijke kenmerk: 'binnen 3 dagen voor menstruatie' (rotdagen zitten vooral daar)
    X["kal_pms"] = X.dagen_tot_menstruatie_kalender.between(0, 3).astype(int)
    X["temp_pms"] = X.dagen_tot_menstruatie_temp.between(0, 3).astype(int)
    basis += ["kal_pms"]; plus += ["kal_pms", "temp_pms"]
    y, groepen = X.rotdag_morgen.values, X.user_id.values
    if heeft_waarheid and y.sum() > 20 and len(set(groepen)) >= 5:
        def cv_auc(cols):
            scores = np.zeros(len(y))
            for tr, te in GroupKFold(n_splits=5).split(X, y, groepen):
                m = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
                m.fit(X.iloc[tr][cols], y[tr])
                scores[te] = m.predict_proba(X.iloc[te][cols])[:, 1]
            return roc_auc_score(y, scores), scores
        auc_b, s_b = cv_auc(basis)
        auc_p, s_p = cv_auc(plus)
        # 'treffers': van de 10% dagen met hoogste kans, hoeveel waren echt een rotdag?
        def top10(s):
            n = max(1, int(0.1 * len(s))); idx = np.argsort(-s)[:n]; return round(100 * y[idx].mean(), 1)
        res["rotdag_morgen"] = dict(
            dagen=int(len(y)), rotdagen_pct=round(100 * y.mean(), 1),
            auc_zonder_temperatuur=round(auc_b, 3), auc_met_temperatuur=round(auc_p, 3),
            treffers_top10pct_zonder=top10(s_b), treffers_top10pct_met=top10(s_p))

json.dump(res, open("resultaten.json", "w"), indent=2, ensure_ascii=False)
print(json.dumps(res, indent=2, ensure_ascii=False))
