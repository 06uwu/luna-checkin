"""
Luna – nep-dataset v2: stemming + ALLE klachten uit de app + zelf getypte tekst.

Elke klacht heeft een eigen patroon rond de cyclus (vrij naar wat bekend is over
premenstruele en menstruele klachten) en elke nep-gebruiker heeft haar eigen
gevoeligheid: niet iedereen krijgt acne of hoofdpijn.
Gebruikers tikken klachten aan, maar typen ze ook vaak zelf ("brain fog", "kort lontje",
"puistjes op mijn kin") of noemen klachten die niet in de lijst staan
("duizelig", "nachtzweten"). Die tekst moet het model zelf leren indelen.

Uitvoer (zelfde vorm als Supabase):
  checkins.csv   (symptoms = aangetikte klachten, notes_text = getypte tekst)
  wearable_data.csv, waarheid.csv, waarheid_klachten.csv (wat er ECHT speelde)

Gebruik:  python3 genereer_nepdata_v2.py [vrouwen] [cycli] [seed]
"""
import sys
import numpy as np
import pandas as pd
from datetime import date, timedelta

N_VROUWEN = int(sys.argv[1]) if len(sys.argv) > 1 else 40
N_CYCLI = int(sys.argv[2]) if len(sys.argv) > 2 else 8
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 7
rng = np.random.default_rng(SEED)

# dtm = dagen tot volgende menstruatie (1 = morgen), cd = cyclusdag, dto = dagen na ovulatie
def patroon(k, cd, dtm, dto):
    """Kans op klacht k op deze dag voor iemand die er gevoelig voor is (0-1)."""
    eerste = 1.0 if cd <= 2 else 0.5 if cd == 3 else 0.0
    pms = max(0.0, 1 - (dtm - 1) / 5) if dtm <= 5 else 0.0          # 1 op de dag ervoor, loopt 5 dagen op
    return {
        "buikpijn":          0.85 * eerste + 0.35 * (dtm == 1),
        "rugpijn":           0.55 * eerste,
        "misselijk":         0.35 * (cd == 1),
        "hoofdpijn":         0.55 * ((dtm <= 2) or cd == 1) + 0.15 * (dto in (0, 1)),
        "opgeblazen":        0.6 * pms,
        "gevoelige_borsten": 0.55 * (dto >= 4 and dtm >= 1) * min(1, dto / 7),
        "huid":              0.6 * (2 <= dtm <= 7),
        "trek":              0.6 * pms,
        "prikkelbaar":       0.6 * pms,
        "somber":            0.45 * pms,
        "onrustig":          0.35 * pms,
        "concentratie":      0.45 * pms + 0.35 * eerste,
        "duizelig":          0.5 * (cd <= 2),                         # NIET in de app-lijst: alleen getypt
        "nachtzweten":       0.5 * (dto >= 3 and dtm <= 6),           # NIET in de app-lijst: alleen getypt
    }[k]

IN_APP = ["hoofdpijn", "buikpijn", "rugpijn", "misselijk", "opgeblazen", "gevoelige_borsten",
          "concentratie", "prikkelbaar", "somber", "onrustig", "huid", "trek"]
ALLEEN_TEKST = ["duizelig", "nachtzweten"]
ALLE = IN_APP + ALLEEN_TEKST

# Zo typen mensen het (met slang, Engels en tikfouten)
ZINNEN = {
    "hoofdpijn": ["hoofdpijn", "barstende koppijn", "migraine vandaag", "hoofpijn", "headache"],
    "buikpijn": ["krampen", "buikkrampen", "menstruatiepijn", "pijn in mn buik", "cramps"],
    "rugpijn": ["pijn onderrug", "rugpijn", "mn rug doet zeer"],
    "misselijk": ["misselijk", "beetje misselijk", "voel me kotsmisselijk", "nauseous"],
    "opgeblazen": ["opgeblazen gevoel", "bloated", "buik zit vol", "opgezwollen buik"],
    "gevoelige_borsten": ["pijnlijke borsten", "gevoelige borsten", "borsten doen pijn"],
    "concentratie": ["brain fog", "kan me niet focussen", "concentratie is weg", "hoofd vol watten"],
    "prikkelbaar": ["kort lontje", "snel geirriteerd", "prikkelbaar", "iedereen irriteert me"],
    "somber": ["somber", "beetje down", "verdrietig zonder reden", "huilerig"],
    "onrustig": ["onrustig", "gestrest", "anxious", "onrustig gevoel"],
    "huid": ["puistjes op mn kin", "acne", "pukkels", "huid is slecht", "breakout"],
    "trek": ["zin in chocola", "vreetbui", "cravings", "honger naar zoet"],
    "duizelig": ["duizelig", "licht in mn hoofd", "duizelig bij opstaan", "dizzy"],
    "nachtzweten": ["nachtzweten", "wakker van het zweten", "badend in zweet wakker", "zweten snachts"],
}
OVERIG = ["drukke dag", "lekker gesport", "slecht geslapen", "deadline morgen", "gezellig met vrienden", ""]

START = date(2026, 1, 5)
checkins, wearable, waarheid, waarheid_k = [], [], [], []
for v in range(N_VROUWEN):
    uid = f"nep-{v+1:02d}"
    type_ = rng.choice(["regelmatig", "wisselend", "onregelmatig"], p=[0.5, 0.35, 0.15])
    foll_mean = rng.normal(15.5, 2.0); foll_sd = {"regelmatig": 1.5, "wisselend": 3.0, "onregelmatig": 5.5}[type_]
    lut_mean = float(np.clip(rng.normal(13.0, 1.0), 10.5, 15.5))
    shift_amp = float(np.clip(rng.normal(0.33, 0.09), 0.12, 0.6)); ruis = float(np.clip(rng.normal(0.11, 0.03), 0.05, 0.2))
    kans_gemist = float(np.clip(rng.normal(0.15, 0.08), 0.02, 0.4)); kans_checkin_gemist = float(np.clip(rng.normal(0.12, 0.07), 0, 0.35))
    gevoelig = {k: (rng.random() < {"buikpijn": .8, "rugpijn": .45, "misselijk": .3, "hoofdpijn": .45,
                                     "opgeblazen": .6, "gevoelige_borsten": .5, "huid": .45, "trek": .55,
                                     "prikkelbaar": .55, "somber": .4, "onrustig": .35, "concentratie": .5,
                                     "duizelig": .2, "nachtzweten": .2}[k]) * rng.uniform(0.6, 1.0) for k in ALLE}
    typt_liever = float(np.clip(rng.normal(0.25, 0.15), 0.0, 0.7))   # kans dat ze een klacht typt i.p.v. aantikt
    stemming_basis = rng.normal(3.6, 0.4); pms_stemming = float(np.clip(rng.normal(1.0, 0.5), 0, 2))
    dag = START + timedelta(days=int(rng.integers(0, 20)))
    for c in range(N_CYCLI):
        foll = int(round(np.clip(rng.normal(foll_mean, foll_sd), 8, 35))); lut = int(round(np.clip(rng.normal(lut_mean, 1.1), 9, 17)))
        lengte = foll + lut; ovulatie = dag + timedelta(days=foll - 1); heeft_shift = rng.random() > 0.18
        waarheid.append(dict(user_id=uid, cyclus=c + 1, menstruatie_start=dag.isoformat(), ovulatie=ovulatie.isoformat(),
                             cycluslengte=lengte, folliculair=foll, luteaal=lut, temperatuurstijging=heeft_shift, profiel=type_))
        for d in range(lengte):
            nu = dag + timedelta(days=d); cd = d + 1; dtm = lengte - d; dto = cd - foll
            st = shift_amp * min(1, dto / 2.5) * (0.5 if dtm <= 2 else 1) if heeft_shift and dto >= 1 else 0
            temp = -0.08 + st + rng.normal(0, ruis) + (rng.uniform(.4, .8) if rng.random() < .03 else 0)
            if rng.random() >= kans_gemist:
                wearable.append(dict(user_id=uid, metric="wrist_temperature", value=round(temp, 2), unit="degC_delta",
                                     measured_at=f"{nu.isoformat()}T04:00:00", source="nep_apple_watch"))
            echte = [k for k in ALLE if rng.random() < min(0.95, gevoelig[k] * patroon(k, cd, dtm, dto) + 0.02)]
            waarheid_k.append(dict(user_id=uid, date=nu.isoformat(), klachten="|".join(echte)))
            if rng.random() < kans_checkin_gemist:
                continue
            aangetikt, getypt = [], []
            for k in echte:
                if k in ALLEEN_TEKST:
                    if rng.random() < 0.6: getypt.append(rng.choice(ZINNEN[k]))   # niet altijd genoemd
                elif rng.random() < typt_liever:
                    getypt.append(rng.choice(ZINNEN[k]))
                else:
                    aangetikt.append(k)
            if rng.random() < 0.15: getypt.append(rng.choice(OVERIG))
            pms = max(0.0, 1 - (dtm - 1) / 5) if dtm <= 5 else 0.0
            stemming = int(np.clip(round(stemming_basis - pms_stemming * pms - 0.15 * len(echte) + rng.normal(0, 0.6)), 1, 5))
            energie = int(np.clip(round(30 + 10 * stemming - 6 * ("concentratie" in echte) + rng.normal(0, 8)), 0, 100))
            checkins.append(dict(user_id=uid, date=nu.isoformat(), energy=energie, mood=stemming, sleep_quality=int(rng.integers(2, 6)),
                                 period=d < int(rng.integers(4, 7)), symptoms="|".join(aangetikt),
                                 notes_text=", ".join(t for t in getypt if t)))
        dag += timedelta(days=lengte)

pd.DataFrame(checkins).to_csv("checkins.csv", index=False)
pd.DataFrame(wearable).to_csv("wearable_data.csv", index=False)
pd.DataFrame(waarheid).to_csv("waarheid.csv", index=False)
pd.DataFrame(waarheid_k).to_csv("waarheid_klachten.csv", index=False)
print(f"{N_VROUWEN} vrouwen x {N_CYCLI} cycli -> {len(checkins)} check-ins, "
      f"{(pd.DataFrame(checkins).notes_text.fillna('') != '').sum()} met getypte tekst")
