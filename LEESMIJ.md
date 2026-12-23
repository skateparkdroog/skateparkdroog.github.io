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

Open daarna **Actions**, zet workflows aan als GitHub dat vraagt, en start **Regenradar**, **Webcams** en **Leren** één keer met **Run workflow**.
Groen is goed. Bij rood: open de regel en kopieer de foutmelding.

## Hoe het model leert
- Elke nacht bewaart het bij elke melding het weer van de 72 uur ervoor en wat het zelf dacht, ook als dat klopte.
- Het stelt drie dingen bij: droogsnelheid, beschutting en afvoer. Dat begint bij 5 meldingen op 3 verschillende dagen.
- Een nieuwe versie gaat alleen aan als die ook dagen beter voorspelt die hij bij het oefenen niet zag.
- Het leert ook hoeveel de webcams over het park zeggen. Ze geven alleen de doorslag als het model twijfelt.
- In `logboek.csv` zie je per nacht hoeveel meldingen goed voorspeld waren.

## Goed om te weten
- GitHub start geplande taken soms later dan gepland. Is de radar te oud, dan rekent de site met het weermodel.
- De webcams komen van Windy. Kijk of hun voorwaarden bij jouw gebruik passen. Er worden geen beelden bewaard.
- Test het model zelf met `node test/model.test.mjs`.
