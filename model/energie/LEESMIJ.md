# Energie-voorspelling (nep-data)

`energie_forecast.py` test hoe goed Luna een energiedip van tevoren kan zien, op de nep-data uit `model/klachten` (40 nep-gebruikers, 9.915 voorspellingen, 1–7 dagen vooruit, alleen met data van vóór het voorspelmoment).

| Methode | Zware dagen op tijd gewaarschuwd | Waarschuwing klopte | Waarschuwingen per week |
|---|---|---|---|
| B. Alleen onderzoeksgemiddelde per fase | 93% | 39% | 2,8 |
| F. Begint bij onderzoek, schuift naar jouw patroon (**in de app**) | 73% | 42% | 1,8 |
| D. Alleen jouw eigen patroon (kalender) | 32% | 47% | 0,6 |
| E. Jouw patroon + ideale nachtsensor | 55% | 63% | 0,4 |

"Zware dag" = de 2 dagen vóór de menstruatie (in de nep-data gemiddeld 11,6 punten lager). In de app krijgen hooguit 2 dagen per week een 'let op'.

Let op: de nep-data is door mij gemaakt, dus dit laat zien of de **rekenmethode** werkt, niet of echte vrouwen zo'n dip hebben.
