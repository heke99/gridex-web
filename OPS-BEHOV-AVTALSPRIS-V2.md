# Återstående behov för avtalspris v2

Komplement till [underlaget](OPS-UNDERLAG-SMARTLADDNING.md). Inga ändringar eller anrop till Ops. Läsmodellen är isolerad. Den har ingen registrerad produktionsrutt, ingen prisimport till kundkonton och ingen koppling till styrning, köp eller fakturering.

## Lokalt verifierat

`lib/charging/retailPrices.ts` tar emot betrodd sessionskontext och två injicerade läsfunktioner. Den publika frågan får bara innehålla `facility_reference`, `from` och `to`. Exakta kvartgränser i UTC-millisekunder gäller för ett halvöppet intervall på högst 32 dygn. Längre perioder måste delas med bibehållen revision. Tiden för avläsning hålls separat från leveransperioden.

* Kopplingen kräver en träff för inloggad kund, konto och anläggning samt exakt en bekräftad förbrukningsleverans per kvart. Svaret måste matcha avtalsreferens, version, område och typ. Leveransbyte får ske på en kvartgräns.
* Prisunderlaget använder `{snapshot,records}` och valfri `nextCursor`. Varje sida måste tillhöra samma låsta version. Priser anges i miljondels öre per kWh, inklusive moms och påslag. Inga extra påslag beräknas. Produktion ger inget förbrukningspris. Rättelser visas först vid sin hämtningstid.
* Felaktig fråga ger 400, fel eller oklar kontokoppling ger 403 och felaktig eller avbruten prisleverans ger 503. Ogiltig sida kasserar hela läsningen. Saknad kvart i en giltig serie ger null och orsak. Samma sak gäller tvetydiga leveranser eller revisioner. Fakturabelopp är alltid null.
* `packages/mobile-foundation/src/retailPrices.ts` och komponenterna RetailQuarter i Web och app kräver rätt konto, anläggning, intervall och avläsningstid. De visar rättelse, källa och tid eller saknat pris. Komponenterna har bara monterats i prov. Provfilen `tests/fixtures/retail-snapshot.json` innehåller två bostäder i SE3. Den lokala källan avgränsar svaret innan adaptern tar emot det.

Kör från Web med installerade beroenden i både roten och apps/mobile.

```bash
node --experimental-strip-types --experimental-loader ./tests/mobile-account-loader.mjs --test tests/retail-prices.test.mjs tests/retail-ui.test.mjs
```

## Före anslutning

1. Kunddata behöver verifiera serverns behörighetskedja från autentiserad kund eller företagsroll till laddkonto och publikt anläggnings-id. Prova återkallelse, flytt och två adresser i samma elområde. Bekräfta faktisk leverans och historiska kvartgränser. Dagens datumfält och offertuppgifter räcker inte.
2. Avtals- och pristeamen behöver publicera versionerat läskontrakt och facit för bekräftad leverans, ändringar, tidsstämplar, tidszon, valuta, momssats, påslag, ingående delar, negativa priser, preliminära och rättade revisioner. Bekräfta stabil ögonblicksbild vid paginering och en serverstyrd tidpunkt för historiska läsningar. Testa 92, 96 och 100 kvartar samt månadsgräns. Inga priser får härledas ur adress, offert eller spotserie.
3. Web behöver efter godkänd specifikation ansluta autentiserad transport med tidsgräns, knyta svaret till aktiv session, avbryta vid kontobyte och visa frånvaro vid fel. Koppla sedan in båda vyerna och kontrollera på verkliga enheter. Laddning behöver möta samma bekräftade avtal och prisrevision vid varje intervall. Den lokala fixturen kan återanvändas för kontraktsprov.
4. Ekonomi behöver stämma av avslutad period per produkt mot fakturafacit och mätansvarig behöver verifiera box, fordon, epok, kvalitet och mätrevision. Håll skatt, nät, effekt, fasta avgifter och krediter skilda från elhandeln. Produktion, kundstyrning, försäljning och debitering kräver separata beslut.
