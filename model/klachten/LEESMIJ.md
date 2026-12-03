# Luna – stemming en alle klachten voorspellen

| Bestand | Wat |
|---|---|
| `genereer_nepdata_v2.py` | nep-data met alle app-klachten, stemming en zelf getypte tekst (incl. klachten die niet in de lijst staan: duizelig, nachtzweten) |
| `tekst_categorieen.py` | getypte tekst -> klacht-categorie (woordenlijst + tikfouten) en clustering van onbekende tekst tot voorstellen voor nieuwe opties |
| `klachten_model.py` | leert per gebruiker op welke cyclusdag welke klacht optreedt en voorspelt de volgende cyclus; vergelijkt A (alleen aangetikt), B (+ tekst), C (+ temperatuur) |
| `resultaten_klachten.json`, `grafiek_klachten.png` | uitkomsten |

Draaien: `python3 genereer_nepdata_v2.py && python3 klachten_model.py && python3 grafiek_klachten.py`
