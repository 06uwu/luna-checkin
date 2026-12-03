"""
Luna – nep-dataset (synthetische data) voor het testen van voorspellingen.

Maakt data in HETZELFDE formaat als de Supabase-tabellen van Luna:
  checkins.csv       -> zoals public.checkins   (wat vrouwen zelf invullen)
  wearable_data.csv  -> zoals public.wearable_data (nachtelijke polstemperatuur)
  waarheid.csv       -> wat we in nep-data WEL weten en in echte data NIET:
                        de echte ovulatiedag en echte startdag van elke menstruatie.

Waarom nep-data? Met echte data weet je nooit zeker wanneer iemand ovuleerde.
Met nep-data weten we dat wel, dus kunnen we meten hoe goed een voorspelling is.

Aannames (onderbouwd in de productbiografie, §Nep-data):
- Luteale fase (ovulatie -> menstruatie) is vrij stabiel (~13 dagen, kleine spreiding);
  de folliculaire fase varieert veel meer. (Baird/Prior et al.; Fehring et al.)
- Na ovulatie stijgt de nachtelijke huidtemperatuur ~0,2-0,5 °C (Shilaih et al., 2018;
  Zhu et al., 2021). In ~18% van de cycli is er geen duidelijke stijging.
- Ruis: meetruis, gemiste nachten (Watch niet gedragen/opgeladen), uitschieters (ziek, alcohol).
- Energie, stemming en klachten hangen deels samen met de echte cyclusfase,
  deels met slaap, en deels met toeval.

Gebruik:  python3 genereer_nepdata.py  [aantal_vrouwen] [aantal_cycli] [seed]
"""
import sys
import numpy as np
import pandas as pd
from datetime import date, timedelta

N_VROUWEN = int(sys.argv[1]) if len(sys.argv) > 1 else 40
N_CYCLI = int(sys.argv[2]) if len(sys.argv) > 2 else 8
SEED = int(sys.argv[3]) if len(sys.argv) > 3 else 7
rng = np.random.default_rng(SEED)

START = date(2026, 1, 5)
checkins, wearable, waarheid = [], [], []

for v in range(N_VROUWEN):
    uid = f"nep-{v+1:02d}"
    # --- persoonlijk profiel ---
    type_ = rng.choice(["regelmatig", "wisselend", "onregelmatig"], p=[0.5, 0.35, 0.15])
    foll_mean = rng.normal(15.5, 2.0)
    foll_sd = {"regelmatig": 1.5, "wisselend": 3.0, "onregelmatig": 5.5}[type_]
    lut_mean = float(np.clip(rng.normal(13.0, 1.0), 10.5, 15.5))
    shift_amp = float(np.clip(rng.normal(0.33, 0.09), 0.12, 0.6))  # °C
    ruis = float(np.clip(rng.normal(0.11, 0.03), 0.05, 0.2))       # °C meetruis
    kans_gemist = float(np.clip(rng.normal(0.15, 0.08), 0.02, 0.4))  # nachten zonder data
    kans_checkin_gemist = float(np.clip(rng.normal(0.12, 0.07), 0.0, 0.35))
    hoofdpijn_gevoelig = rng.random() < 0.45
    pms_sterkte = float(np.clip(rng.normal(18, 8), 0, 35))  # hoeveel energie zakt voor menstruatie
    basis_energie = float(np.clip(rng.normal(62, 8), 40, 80))

    dag = START + timedelta(days=int(rng.integers(0, 20)))
    for c in range(N_CYCLI):
        foll = int(round(np.clip(rng.normal(foll_mean, foll_sd), 8, 35)))
        lut = int(round(np.clip(rng.normal(lut_mean, 1.1), 9, 17)))
        lengte = foll + lut
        ovulatie = dag + timedelta(days=foll - 1)        # cyclusdag 'foll' = ovulatiedag
        menstr_duur = int(rng.integers(4, 7))
        heeft_shift = rng.random() > 0.18
        waarheid.append(dict(user_id=uid, cyclus=c + 1, menstruatie_start=dag.isoformat(),
                             ovulatie=ovulatie.isoformat(), cycluslengte=lengte,
                             folliculair=foll, luteaal=lut, temperatuurstijging=heeft_shift,
                             profiel=type_))
        for d in range(lengte):
            nu = dag + timedelta(days=d)
            cyclusdag = d + 1
            dagen_tot_menstruatie = lengte - d  # 1 = morgen begint menstruatie
            na_ovulatie = cyclusdag - foll       # >0 = luteale fase

            # ---- nachtelijke polstemperatuur (afwijking t.o.v. eigen basislijn, °C) ----
            if heeft_shift and na_ovulatie >= 1:
                stijging = shift_amp * min(1.0, na_ovulatie / 2.5)   # stijgt in ~2-3 dagen
                if dagen_tot_menstruatie <= 2:
                    stijging *= 0.5                                   # zakt rond menstruatie
            else:
                stijging = 0.0
            temp = -0.08 + stijging + rng.normal(0, ruis)
            if rng.random() < 0.03:
                temp += rng.uniform(0.4, 0.8)                         # uitschieter (ziek/alcohol/warm)
            if rng.random() >= kans_gemist:
                wearable.append(dict(user_id=uid, metric="wrist_temperature", value=round(temp, 2),
                                     unit="degC_delta", measured_at=f"{nu.isoformat()}T04:00:00",
                                     source="nep_apple_watch"))

            # ---- check-in (zelf ingevuld) ----
            if rng.random() < kans_checkin_gemist:
                continue
            menstruatie = d < menstr_duur
            slaap = int(np.clip(round(rng.normal(3.4, 0.9) - (0.6 if 0 < dagen_tot_menstruatie <= 3 else 0)), 1, 5))
            energie = basis_energie + rng.normal(0, 11) + (slaap - 3) * 6
            if dagen_tot_menstruatie <= 3:
                energie -= pms_sterkte * (1 - (dagen_tot_menstruatie - 1) / 3)
            if d < 2:
                energie -= pms_sterkte * 0.7
            if 0 <= na_ovulatie <= 2 or -3 <= na_ovulatie < 0:
                energie += 5                                             # rond ovulatie vaak iets meer energie
            energie = int(np.clip(round(energie), 0, 100))
            klachten = []
            p_hoofdpijn = 0.06 + (0.35 if hoofdpijn_gevoelig and (dagen_tot_menstruatie <= 2 or d == 0) else 0)
            if rng.random() < p_hoofdpijn: klachten.append("hoofdpijn")
            if d < 3 and rng.random() < 0.6: klachten.append("buikpijn")
            if energie < 35: klachten.append("moe")
            if dagen_tot_menstruatie <= 4 and rng.random() < 0.35: klachten.append("prikkelbaar")
            stemming = int(np.clip(round(1 + energie / 25 + rng.normal(0, 0.7)), 1, 5))
            werk = ("moest_stoppen" if energie < 25 else "moest_pauzeren" if energie < 40
                    else "ging_goed") if nu.weekday() < 5 else "niet_gewerkt"
            checkins.append(dict(user_id=uid, date=nu.isoformat(), energy=energie, mood=stemming,
                                 sleep_quality=slaap, period=menstruatie,
                                 symptoms="|".join(klachten), work_today=werk))
        dag = dag + timedelta(days=lengte)

pd.DataFrame(checkins).to_csv("checkins.csv", index=False)
pd.DataFrame(wearable).to_csv("wearable_data.csv", index=False)
pd.DataFrame(waarheid).to_csv("waarheid.csv", index=False)
print(f"{N_VROUWEN} nep-vrouwen, {N_CYCLI} cycli elk -> "
      f"{len(checkins)} check-ins, {len(wearable)} nachtmetingen, {len(waarheid)} cycli")
