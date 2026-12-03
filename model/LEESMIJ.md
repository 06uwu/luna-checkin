# Luna – voorspelmodel met nep-data

Feedback Robin (3 dec): "fabriceer data om AI te trainen". Deze map test met nep-data wat nachtelijke temperatuur toevoegt aan de cycluskalender.

| Bestand | Wat |
|---|---|
| `genereer_nepdata.py` | maakt nep-data in hetzelfde formaat als de Supabase-tabellen `checkins` en `wearable_data`, plus `waarheid` (echte ovulatie/menstruatie, alleen bij nep-data bekend) |
| `voorspel.py` | vergelijkt kalender vs. kalender + temperatuur, en traint een model voor "rotdag morgen" |
| `grafieken.py` | maakt de grafieken |
| `resultaten.json` | uitkomsten (40 nep-gebruikers × 8 cycli) |

**Draaien:** `python3 genereer_nepdata.py && python3 voorspel.py && python3 grafieken.py`

**Met echte data:** exporteer in Supabase de tabellen `checkins` en `wearable_data` als CSV, noem ze `checkins.csv` en `wearable_data.csv`, en draai `python3 voorspel.py`. Zonder `waarheid.csv` geeft het script per persoon de huidige voorspelling (`voorspellingen_nu.csv`).
