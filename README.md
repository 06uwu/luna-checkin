# Luna – dagelijkse check-in (versie 0)

Een web-app voor je dagelijkse check-in: energie, stemming, slaap, menstruatie, klachten, werk en een vrije notitie. Je vriendinnen zetten hem op het beginscherm van hun iPhone. Een App Store is daarvoor niet nodig.

**Bestanden in deze map**

| Bestand | Wat het is |
|---|---|
| `index.html` | de hele app |
| `icon.png` | het app-icoon op het beginscherm |
| `schema.sql` | de database met beveiliging, plak je in Supabase |
| `LEESMIJ.md` | deze handleiding |

**Eerst kijken?** Open `index.html` op je computer. Zolang er nog geen Supabase-gegevens in staan, draait de app in **demo-modus**: alles werkt, maar de data blijft alleen in die browser.

---

## Stap 1 – Supabase-project maken (±10 min)

1. Ga naar **supabase.com**, maak een gratis account en klik op **New project**.
   - Kies regio **West EU (Frankfurt/Ireland)**, zodat de data in de EU blijft.
   - Bewaar het databasewachtwoord ergens veilig.
2. Ga naar **SQL Editor → New query**, plak de hele inhoud van `schema.sql` erin en klik **Run**.
   - Je krijgt 4 tabellen: `profiles`, `consents`, `checkins` en `wearable_data`.
   - Row Level Security staat aan: iedereen kan alleen haar eigen data zien.
3. **E-mailbevestiging uitzetten.** De ingebouwde mail van Supabase stuurt alleen naar je eigen teamleden, dus je vriendinnen zouden geen bevestigingsmail krijgen.
   Ga naar **Authentication → Sign In / Providers → Email** en zet **Confirm email** uit.
   *Alternatief:* laat het aanstaan en maak hun accounts zelf aan via **Authentication → Users → Add user** met "Auto confirm user" aangevinkt.
4. Ga naar **Project Settings → API** (of "API Keys") en kopieer:
   - de **Project URL**
   - de **anon public key** of **publishable key**. Dit is de openbare sleutel.
   - ⚠️ Gebruik **nooit** de `service_role` of `secret` key in de app.

## Stap 2 – Gegevens in de app zetten

Open `index.html` in een teksteditor, bijvoorbeeld VS Code, en vul bovenaan in het script in:

```js
const SUPABASE_URL      = "https://jouwproject.supabase.co";
const SUPABASE_ANON_KEY = "eyJ...";   // of sb_publishable_...
```

Sla het bestand op. Bovenaan de app staat nu geen gele demo-melding meer.

## Stap 3 – Online zetten (±5 min)

De makkelijkste route is **Netlify Drop**:

1. Maak een gratis account op **netlify.com**.
2. Ga naar **app.netlify.com/drop** en sleep de hele map `cyclus-checkin` erin.
3. Je krijgt een link, zoals `https://iets-random.netlify.app`. Bij *Site configuration* kun je die naam aanpassen, bijvoorbeeld `luna-checkin`.
4. **Bij een aanpassing:** ga in Netlify naar *Deploys* en sleep de map opnieuw erin.

*Alternatief:* GitHub Pages of Vercel werken ook.

## Stap 4 – Op de iPhone van je vriendinnen

1. Open de link in **Safari**. Het moet echt Safari zijn, geen andere browser.
2. Tik op het **deel-icoon** (vierkantje met pijl) en dan op **Zet op beginscherm**.
3. Open Luna vanaf het beginscherm, maak een account aan, geef toestemming en vul het profiel in.
4. Laat ze een dagelijkse herinnering zetten in de app **Herinneringen**, bijvoorbeeld om 21:00.

## Stap 5 – De data bekijken (alleen jij)

- Ga in Supabase naar **Table Editor → checkins**. Als projecteigenaar zie je daar de check-ins van iedereen, want het dashboard gaat langs de beveiliging. Je vriendinnen zien alleen hun eigen data.
- Met **Export → CSV** open je alles in Excel of Google Sheets voor je analyse.
- Handige kolommen voor je onderzoek:
  - `duration_seconds`: hoe lang het invullen duurde
  - `yesterday_check`: klopte de vergelijking met gisteren?
  - `work_today`: moest iemand pauzeren of stoppen?
  - `cycle_day`: de cyclusdag

## Goed om te weten

- **Gratis Supabase-projecten pauzeren na ±1 week zonder gebruik.** Bij dagelijkse check-ins gebeurt dat niet, maar check het na een vakantie.
- **De tabel `wearable_data` is al klaar** voor later, als de Apple Watches er zijn. Dan komt er een kleine iPhone-app die hartslag en temperatuur uit Apple Gezondheid hierheen stuurt.
- **Account verwijderen:** in de app kan een gebruiker al haar data verwijderen en haar toestemming intrekken. Het account zelf (het e-mailadres) verwijder jij in **Authentication → Users**.
- **Toestemmingsversie:** pas je de toestemmingstekst aan, verhoog dan `CONSENT_VERSION` in `index.html`. Iedereen moet dan opnieuw akkoord geven.
