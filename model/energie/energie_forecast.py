"""Energie-forecast testen op de nep-data (v2).

Vraag: kan Luna een energiedip een paar dagen van tevoren zien aankomen?
We voorspellen op elk 'nu'-moment de energie voor de komende 7 dagen,
alleen met wat Luna op dat moment al weet (eerdere check-ins), en vergelijken
drie manieren:

  A. persoonlijk gemiddelde            (geen cyclus)
  B. A + fase-correctie uit onderzoek  (zelfde voor iedereen)
  C. B + jouw eigen patroon per cyclusdag (wordt sterker naarmate er meer data is)

Dezelfde rekenregels staan in de app (index.html: energieVoorspelling).
"""
import json, numpy as np, pandas as pd
from pathlib import Path

HIER = Path(__file__).parent
ck = pd.read_csv(HIER.parent / "v2" / "checkins.csv", parse_dates=["date"])
ck = ck.sort_values(["user_id", "date"])
wh = pd.read_csv(HIER.parent / "v2" / "waarheid.csv", parse_dates=["menstruatie_start"])
# echte 'dagen tot de volgende menstruatie' – wat een perfecte nachtsensor Luna zou vertellen
echte_starts = {u: sorted(g.menstruatie_start) for u, g in wh.groupby("user_id")}
def dagen_tot(uid, d):
    v = [s for s in echte_starts[uid] if s > d]
    return (v[0] - d).days if v else None

# fase-correctie (punten op 0-100) – gebaseerd op onderzoek, NIET geschat op deze data
FASE_EFFECT = {"men1": -12, "men": -6, "foll": 4, "ovu": 5, "lut": -1, "pms": -9}
K = 4  # hoeveel eigen metingen tellen even zwaar als het 'gemiddelde' patroon (zelfde idee als klachtenmodel)

def fase(cd, L):
    ov = L - 14
    if cd <= 2: return "men1"
    if cd <= 5: return "men"
    if cd < ov - 1: return "foll"
    if cd <= ov + 1: return "ovu"
    if cd >= L - 5: return "pms"
    return "lut"

def starts_uit(df):
    p = df[df.period == True].date.sort_values()
    s = [d for d in p if (d - pd.Timedelta(days=1)) not in set(p)]
    out = []
    for d in s:
        if not out or (d - out[-1]).days >= 15: out.append(d)
    return out

rijen = []
for uid, df in ck.groupby("user_id"):
    df = df.set_index("date")
    alle_dagen = df.index
    eerste = alle_dagen.min()
    for t in pd.date_range(eerste + pd.Timedelta(days=21), alle_dagen.max() - pd.Timedelta(days=7), freq="5D"):
        verleden = df[df.index <= t].reset_index()
        st = starts_uit(verleden)
        if not st: continue
        lens = [(b - a).days for a, b in zip(st, st[1:]) if 18 <= (b - a).days <= 45]
        L = int(np.median(lens)) if len(lens) >= 2 else 28
        gem = verleden.energy.mean()
        # eigen afwijking per cyclusdag in het verleden
        def cd_van(d):
            v = [s for s in st if s <= d]
            return (d - v[-1]).days + 1 if v else None
        verleden["cd"] = verleden.date.map(cd_van)
        verleden["fase"] = verleden.cd.map(lambda c: fase(c, L) if c else None)
        verleden["rest"] = verleden.energy - gem - verleden.fase.map(lambda f: FASE_EFFECT.get(f, 0) if f else 0)
        n_cycli = len(st) - 1
        for h in range(1, 8):
            d = t + pd.Timedelta(days=h)
            if d not in df.index: continue
            echt = df.loc[d, "energy"]
            cd = (d - st[-1]).days + 1
            cd = ((cd - 1) % L) + 1 if cd > L + 7 else cd   # simpele doorrol als menstruatie te laat is
            f = fase(cd, L)
            A = gem
            B = gem + FASE_EFFECT[f]
            buren = verleden[(verleden.cd.notna()) & ((verleden.cd - cd).abs() <= 2)]
            n = len(buren)
            C = B + (buren.rest.sum() / (n + K) if n else 0)
            # D: alleen eigen patroon (geen onderzoeksgemiddelde), ook voorzichtig
            D = A + ((buren.energy - gem).sum() / (n + K) if n else 0)
            # F: begint bij het onderzoeksgemiddelde en schuift naar jouw eigen patroon naarmate er meer data is
            w = n / (n + K)
            F = A + (1 - w) * FASE_EFFECT[f] + (((buren.energy - gem).mean()) * w if n else 0)
            # E: als Luna precies wist wanneer de menstruatie komt (ideale nachtsensor)
            dt = dagen_tot(uid, d)
            vd = verleden.assign(dt=verleden.date.map(lambda x: dagen_tot(uid, x)))
            bur2 = vd[(vd.dt.notna()) & ((vd.dt - dt).abs() <= 1)] if dt is not None else vd.iloc[:0]
            E = A + ((bur2.energy - gem).sum() / (len(bur2) + K) if len(bur2) else 0)
            rijen.append(dict(user_id=uid, horizon=h, echt=echt, A=A, B=B, C=C, D=D, E=E, F=F, dt_echt=dt, n_cycli=n_cycli, fase=f))

r = pd.DataFrame(rijen)
uit = {}
for m in "ABCDEF":
    fout = (r[m] - r.echt).abs()
    dip = r.echt < 40
    voorspeld = r[m] < 48
    uit[m] = dict(mae=round(fout.mean(), 1),
                  dip_gevonden=round((voorspeld & dip).sum() / max(1, dip.sum()) * 100),
                  vals_alarm=round((voorspeld & ~dip).sum() / max(1, voorspeld.sum()) * 100))
per_cyc = r.assign(g=r.n_cycli.clip(upper=4)).groupby("g")[["A","B","C","D","E","F"]].apply(
    lambda x: (x.sub(r.loc[x.index, "echt"], axis=0)).abs().mean().round(1)).to_dict("index")
# vrouwen met een duidelijke dip voor de menstruatie (achteraf bepaald op alle data)
dipper = ck.assign(_=1)
sterk = []
for uid, df in ck.groupby("user_id"):
    st = starts_uit(df)
    if len(st) < 2: continue
    cds = df.date.map(lambda d: next((st[i+1]-d).days for i in range(len(st)-1) if st[i] <= d < st[i+1]) if any(st[i] <= d < st[i+1] for i in range(len(st)-1)) else None)
    pms_e = df.energy[(cds.notna()) & (cds <= 5)].mean()
    if df.energy.mean() - pms_e >= 7: sterk.append(uid)
rs = r[r.user_id.isin(sterk)]
uit_sterk = {m: dict(mae=round((rs[m]-rs.echt).abs().mean(),1),
             dip_gevonden=round(((rs[m]<48)&(rs.echt<40)).sum()/max(1,(rs.echt<40).sum())*100)) for m in "ABCDEF"}
per_fase = r.groupby("fase")[["echt"]].mean().round(1).echt.to_dict()
res = dict(vrouwen_met_duidelijke_pms_dip=len(sterk), methoden_bij_die_vrouwen=uit_sterk, n_voorspellingen=len(r), n_vrouwen=r.user_id.nunique(), methoden=uit,
           mae_per_aantal_cycli=per_cyc, echte_energie_per_fase=per_fase, fase_effect=FASE_EFFECT, K=K)
(HIER / "resultaten_energie.json").write_text(json.dumps(res, indent=2, ensure_ascii=False))
print(json.dumps(res, indent=2, ensure_ascii=False))

# --- Plannings-maat: vindt Luna de 2 zwaarste dagen van de komende week? ---------
# Voor plannen is de vraag niet "hoeveel energie precies", maar "welke dagen zijn
# voor jou relatief het zwaarst". Gok = 2/7 = 29%.
r["venster"] = r.groupby("user_id").cumcount() // 7
def treffer(g, m):
    if len(g) < 7: return np.nan
    echt_laag = set(g.nsmallest(2, "echt").index)
    if m == "gok": return 2/7
    voorspeld = set(g.nsmallest(2, m).index)
    return len(echt_laag & voorspeld) / 2
plan = {}
for m in ["B", "C", "D", "E", "gok"]:
    vals = [treffer(g, m) for _, g in r.groupby(["user_id", "venster"])]
    plan[m] = round(np.nanmean(vals) * 100)
vals_s = {m: round(np.nanmean([treffer(g, m) for _, g in r[r.user_id.isin(sterk)].groupby(["user_id","venster"])]) * 100) for m in ["B","C","D","E","gok"]}
res["zwaarste_2_dagen_gevonden_pct"] = plan
res["zwaarste_2_dagen_bij_pms_dip_vrouwen_pct"] = vals_s
(HIER / "resultaten_energie.json").write_text(json.dumps(res, indent=2, ensure_ascii=False))
print("PLAN", plan, "STERK", vals_s)

# --- "Let op"-dagen: waarschuwt Luna voor de 2 dagen vóór de menstruatie? -------
# Een dag krijgt een 'let op' als de voorspelling minstens 5 punten onder jouw gemiddelde ligt.
lo = {}
for m in ["B", "C", "D", "E", "F"]:
    vlag = (r[m] <= r.A - 5)
    zwaar = r.dt_echt.between(1, 2)
    lo[m] = dict(op_tijd_gewaarschuwd=round((vlag & zwaar).sum() / zwaar.sum() * 100),
                 waarschuwing_klopte=round((vlag & (r.echt <= r.A - 5)).sum() / max(1, vlag.sum()) * 100),
                 waarschuwingen_per_week=round(vlag.mean() * 7, 1))
lo["echte_dip_dag_voor_menstruatie"] = round(r[r.dt_echt == 1].echt.mean() - r[r.dt_echt == 1].A.mean(), 1)
res["let_op_dagen"] = lo
(HIER / "resultaten_energie.json").write_text(json.dumps(res, indent=2, ensure_ascii=False))
print("LETOP", json.dumps(lo))
