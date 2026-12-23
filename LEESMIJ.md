# Skatepark Museumplein droog?

Doe dit op een computer. Stap 1 en 2 zijn genoeg voor een werkende site. Stap 3 maakt hem nauwkeuriger.

## 1. Database (Supabase)
1. Maak een gratis account op supabase.com en daarna een nieuw project (regio: Europa).
2. Open **SQL Editor**, plak de hele inhoud van `database.sql` en klik **Run**.
3. Zoek bij de projectinstellingen de **Project URL** en de **API keys**.
4. Zet de URL en de **openbare** sleutel (publishable of anon) in `instellingen.js`, tussen de aanhalingstekens.
   De **geheime** sleutel (secret of service_role) komt nooit in een bestand, alleen in stap 3.

## 2. Site online (GitHub)
1. Maak een gratis account op github.com en een nieuwe **public** repository.
2. Kies **uploading an existing file** en sleep alle bestanden en mappen uit deze map erin, ook `.github`.
   Zie je `.github` niet? Mac: Cmd+Shift+punt. Windows: zet "Verborgen items" aan.
3. Ga naar **Settings > Pages**, kies **Deploy from a branch**, dan **main** en **/ (root)**. Daarna staat daar je link.

## 3. Radar, webcams en leren aanzetten
Ga in GitHub naar **Settings > Secrets and variables > Actions** en voeg toe:

| Naam | Waar vandaan |
|---|---|
| `SUPABASE_URL` | Project URL uit stap 1 |
| `SUPABASE_GEHEIM` | de geheime sleutel uit stap 1 |
| `KNMI_SLEUTEL` | gratis Open Data API-sleutel via developer.dataplatform.knmi.nl |
| `WINDY_SLEUTEL` | gratis Webcams API-sleutel via api.windy.com/keys |

Leren heeft alleen de eerste twee nodig. KNMI en Windy zijn extra en kunnen later: zonder die sleutels slaat GitHub ze gewoon over.

Maak daarna bij **Settings > Environments** een omgeving met de naam `pauze`, vink **Wait timer** aan en zet die op 18 minuten.

Open **Actions**, zet workflows aan als GitHub dat vraagt, en start **Regenradar en Schiphol** één keer met **Run workflow**.
Vanaf dan zet elke ronde zelf de volgende klaar, ongeveer elke twintig minuten. Die ronde start ook de webcams (elk uur bij daglicht) en het leren (elke nacht).
Er staat dus altijd één ronde op "Waiting". Dat hoort zo. Bij rood: open de regel en kopieer de foutmelding.

## Hoe de site rekent
- Voor wat al gebeurd is telt wat er gemeten is: de regenradar boven het park en weerstation Schiphol (regen, temperatuur, vocht, wind, zon).
- Meet Schiphol regen die de radar daar niet ziet, dan is het motregen. Die telt dan ook voor het park.
- Voor de komende twee uur telt de radarverwachting. Daarna rekenen zeven weermodellen elk hun eigen verloop uit.
- Elk weermodel heeft per ochtend, middag en avond één stem. Droog wint met 30% van de stemmen, nat met de helft. Anders is het vochtig.
- Die regel is getest op twee jaar voorspellingen, met de metingen van Schiphol als waarheid. Zo klopt 79% van de dagdelen, met alleen het KNMI-model was dat 71%.

## Hoe het model leert
- Elke nacht bewaart het bij elke melding het weer van de 72 uur ervoor en wat het zelf dacht, ook als dat klopte.
- Het stelt drie dingen bij: droogsnelheid, beschutting en afvoer. Dat begint bij 5 meldingen op 3 verschillende dagen.
- Een nieuwe versie gaat alleen aan als die ook dagen beter voorspelt die hij bij het oefenen niet zag.
- Het leert ook hoeveel de webcams over het park zeggen. Ze geven alleen de doorslag als het model twijfelt.
- In `logboek.csv` zie je per nacht hoeveel meldingen goed voorspeld waren.

## Goed om te weten
- Komen er even geen metingen binnen, dan rekent de site door op de weermodellen.
- Regenradar gestopt? Start **Regenradar en Schiphol** opnieuw met **Run workflow**. GitHub probeert het zelf ook twee keer per uur.
- De webcams komen van Windy. Kijk of hun voorwaarden bij jouw gebruik passen. Er worden geen beelden bewaard.
- Test het model zelf met `node test/model.test.mjs`.
