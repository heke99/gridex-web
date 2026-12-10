# Gridex Laddning – pilotunderlag den 10 december 2026

## Granskningsordning och revisionsbevis

Utgångspunkten är [Flexexa #89](https://github.com/heke99/flexexa/pull/89). PR-kedjorna följer respektive basgren. Granska den publika webben och portalprofilen med delad katalog före kontolänken. Granska därefter orderhistorik, spårbarhet och avgränsade trafikändringar.

| Kedja | PR-revisioner |
| --- | --- |
| Publik webb och PWA | [Web #74](https://github.com/heke99/gridex-web/pull/74) `db91af6` → [Web #76](https://github.com/heke99/gridex-web/pull/76) `7ba8eaa` |
| Kundwebb och kundapp | [Web #75](https://github.com/heke99/gridex-web/pull/75) `5fdd626` → [Web #77](https://github.com/heke99/gridex-web/pull/77) `68c2176` → [Web #78](https://github.com/heke99/gridex-web/pull/78) `c313bb5` → [Web #79](https://github.com/heke99/gridex-web/pull/79) `04ebab6` → [Web #80](https://github.com/heke99/gridex-web/pull/80) `a8eec6f` → [Web #81](https://github.com/heke99/gridex-web/pull/81) `77d9c76` → [Web #82](https://github.com/heke99/gridex-web/pull/82) `ffc19e7` |
| Portalprofil och ladd-API | [Ladd #123](https://github.com/heke99/charging-subscription/pull/123) `179ec6c` → [Ladd #124](https://github.com/heke99/charging-subscription/pull/124) `73d2f06` → [Ladd #126](https://github.com/heke99/charging-subscription/pull/126) `16fda3f` → [Ladd #127](https://github.com/heke99/charging-subscription/pull/127) `388b73b` → [Ladd #128](https://github.com/heke99/charging-subscription/pull/128) `29e3fcf` → [Ladd #129](https://github.com/heke99/charging-subscription/pull/129) `573b660` → [Ladd #130](https://github.com/heke99/charging-subscription/pull/130) `d580ecf` → [Ladd #131](https://github.com/heke99/charging-subscription/pull/131) `68044b4` → [Ladd #132](https://github.com/heke99/charging-subscription/pull/132) `0dac512` |
| Bevarade transaktionslänkar | [Ladd #124](https://github.com/heke99/charging-subscription/pull/124) `73d2f06` → [Ladd #125](https://github.com/heke99/charging-subscription/pull/125) `1d3c9c9` |

- **Integrerad lokal kandidat.** Web `dc5e971a15c66e0ac319f988caed94725aca596a` förenar den publika webben, PWA:n och aktuell laddning med det verifierade kundflödet. Ladd `f749a0539fce493be53d26f6437cd49457ae1214` förenar #125 och #128. Webbs produktionsbygge, typkontroll, det sammansatta Chromium-provet och PWA med flagga av och på passerade på Node 22.24.0. Det isolerade Commerce Sandbox-arkivet byggdes på Node 24.19.0. Manifestet verifierar exakt laddrevision och `charging_subscription_sandbox`. Arkivets SHA-256 är `959a2b3092d9bbd2b208736d7d7ed4400a8643177a6b4610c08bda7daf9e12a5`.
- **Flotta och sparade laddavtal.** Web `5203f9cd621a281052657f744056aaab985354c2` och Ladd `ea02efd8ace166fcd693e70bca7148713480d13b` passerade produktionsbygge, Chromium-provet och PWA-provet med flaggan av och på. Den lokala provmiljön använde två HTTPS-värdar med syntetiska roller. De 134 kundappstesten och osignerade iOS- och Android-exporterna passerade. Det isolerade arkivets SHA-256 är `db361e52e6a5f3e33ebb38b0067f77fbef69e191def64c2233084b939e4c2424`. [Läsflöde och revisionsbevis](https://github.com/heke99/gridex-web/pull/82)
- **Mina sidor och kundappens API.** Web #78 mot Ladd #127 använde två lokala HTTPS-värdar, verkliga länknings- och läsrutter, laddplattformens HTTP-router och PGlite. Auth och samtycke använde syntetiska fixturer. Provet visade rätt bil, abonnemang och laddhistorik för laddkund och kombikund, nekade fel konto, sessionsbyte och återkallad länk samt följde samma läsning från kundappens begärande-ID till ladd-API:ts logg. Det hanterade provet behöver avsett Auth-projekt och disponibla användare. [Körbeskrivning](customer-link.md#lokalt-prov-med-två-https-värdar)
- **Publik webb, PWA och portal.** Lokala bygg- och Chromium-prov täckte laddkatalog, Energiguide, äldre länkar, installerbar webbapp och offlinebesked. Testet av gamla och nya portalvärdar täckte inloggning, inbjudan och betalretur med simulerade leverantörssvar. Testerna av bakgrundsjobben provade tappad kvittens och återanvändning av redan valt länkursprung. [Ruttinventering](https://github.com/heke99/gridex-web/blob/db91af6cff0ae6814d3bc5a224f747c1cc517b16/docs/charging/public-route-migration.md) · [Domänflytt](https://github.com/heke99/charging-subscription/blob/1d3c9c9973f28bea35bf7f64e6cbe5eed377e54c/docs/web/GRIDEX_PORTAL_DOMAIN_TRANSITION.md)
- **Driftsverifiering.** Web #74–#78 har noll registrerade GitHub-kontroller på de angivna revisionerna. Ladd #123–#128 har godkänd Vercel-status. GitHub Actions rapporterar att kontots betalning eller utgiftsgräns hindrade jobb från att starta. Repoägaren behöver lösa spärren och godkänna vilka releasekontroller som kan köras inom uppdraget. [GitHubs körbesked för Ladd #128](https://github.com/heke99/charging-subscription/actions/runs/48579055859/job/149267416791)

## Underlag som releaseägaren behöver tillhandahålla

| Prov | Externt underlag |
| --- | --- |
| Hanterat kundflöde | Godkänd separat Commerce Sandbox med kundwebb, portal, Auth och ladddatabas. Bekräfta `charging_subscription_sandbox`, körande revision och arkivhash. Tillhandahåll godkänd migrationsanslutning, verifierad återställningsreferens, HTTPS-origins, Auth-utfärdare, nyckel-ID och miljöns servernyckel via hemlighetshantering. Förbered disponibla ladd- och kombikunder samt konton för fel konto och återkallelse. Den historiska stagingmallen har livebetalning aktiverad. [Sandboxkonfiguration](https://github.com/heke99/charging-subscription/blob/388b73b2cf4cc49e9351659db6d6f8146d383618/docs/web/STAGING_DEPLOYMENT.md#isolated-gridex-customer-link-pilot) |
| Värdar och signerade klienter | Godkända DNS- och TLS-ägare, exakta Auth-returer och CORS-origins, EAS-projekt, signerade iOS- och Android-versioner, rätt appidentiteter och installerade testenheter. Läs tillbaka domänassociationer och kvalificera äldre app, webbväg och gammal samt ny PWA. [App- och länkprov](customer-link.md#isolerad-pilot) |
| Laddaviseringar | Verifierad laddhändelseavsändare och mottagarkoppling mellan Gridex-identitet och laddsession. Tillhandahåll godkända sandboxuppgifter för push, opt-in och signerade enheter för prov vid kallstart, i öppen app och efter återkallelse. [Aviseringsprov](customer-link.md#laddaviseringar) |
| Betalning, fysisk laddning och kapacitet | Godkänd Stripe Sandbox med verklig signerad kvittens, exakt en förlängning, omspel och städning. Efterperiodsprovet är planerat till den 1 januari 2027 kl. 01.00 svensk tid. Separat operatörsmandat, två verifierade EVSE, avtalade kvoter och oberoende mätning från laddsession till faktura. Två godkända ordinarie R51-kortprov före koncentrerat och fördelat dygnsprov med 12 000 bilar på samma kandidat. [Kvarstående laddprov](https://github.com/heke99/charging-subscription/blob/388b73b2cf4cc49e9351659db6d6f8146d383618/docs/audit/2026-12-08-flexexa-leveransstatus.md#kvarstående-prov-per-fynd) |
| Fakturadokument och flottkostnader | Kundens fakturalänk behöver en verifierad dokumentreferens från utställaren, bunden till rätt laddkonto, period och faktura. Läsflödet för fordon och stängda perioder använder laddplattformens behörigheter. Föraren ser tilldelade fordon, och ägare och ekonomi ser periodens förseglade publika laddkostnad exklusive moms. Prova med avsedda företagstestkunder i pilot. [Laddplattformens avräknings- och flotttester](https://github.com/heke99/charging-subscription/blob/388b73b2cf4cc49e9351659db6d6f8146d383618/docs/audit/2026-12-08-flexexa-leveransstatus.md) |

## Reversibel releaseordning

1. Fastställ godkända revisioner, sandboxmiljö och återställningsreferens. Kör migration 166 före API och underhållsjobb. Aktivera kontolänken i sandbox efter migrations- och Auth-prov och spara utfallet för kontomatrisen, inklusive signerad appversion och miljö-ID. [Pilotsteg](customer-link.md#isolerad-pilot)
2. Publicera målsidor före omdirigeringstest. Verifiera båda värdarna, Auth- och betalreturer, associationer samt installerade klienter och PWA. Uppdatera bakgrundsjobben, låt äldre processer avsluta sina jobb och stäm av äldre omförsök innan portalens utfärdandeadress ändras. [Domänväxling](https://github.com/heke99/charging-subscription/blob/1d3c9c9973f28bea35bf7f64e6cbe5eed377e54c/docs/web/GRIDEX_PORTAL_DOMAIN_TRANSITION.md#villkor-för-växling)
3. Flytta godkända rutter en i taget. Använd senast verifierad portaladress och version vid fel. Behåll utgivna transaktionslänkar, mottagning av betalhändelser och tillgång till tidigare beställningar under återgång. [Ruttinventering och återgång](https://github.com/heke99/gridex-web/blob/db91af6cff0ae6814d3bc5a224f747c1cc517b16/docs/charging/public-route-migration.md#verifierade-gridex-web-mål)

Beroenden som förutsätter Gridex Ops hanteras separat av respektive ägare utanför det här uppdraget.

## Lokal diagnos för flottkapacitet

Ett kort diagnosprov på laddplattformens lokala revision `f749a0539fce493be53d26f6437cd49457ae1214` och Flexexa-harnessen `6d3c187` använde 12 000 syntetiska fordon, separat PostgreSQL 18.6 och 12 sekunders blandad topplast per profil. Gränsen för partnerläsning är 500 ms vid p95. Båda diagnosprofilerna överskred gränsen.

| Profil | Slutförda HTTP-anrop | Sparad telemetri | Partnerläsning p95 | Rårapportens SHA-256 |
| --- | ---: | ---: | ---: | --- |
| Koncentrerad | 2 323 av 3 600 | 6 994 av 7 200 | 4 173,8 ms | `45f805e913d7d553af2fffd9a8368ef1ada7a5f5d6d88b4c2b31a51eef691d431` |
| Fördelad | 3 600 av 3 600 | 7 200 av 7 200 | 684,4 ms | `774d33b03a01ad9c4fc498ebdd79172cc84bb2ec4330044ee848cc809c98746a` |

Väntan på databasanslutning stod för 98,7 respektive 87,1 procent av summerad tjänstetid i partnerns fordonsläsning. P95 för fordonsfrågan var 7,41 respektive 2,62 ms. Den koncentrerade profilen slog i HTTP-köns tak. CPU-strypning, väntan på transaktionsskrivning och rådgivande lås behöver särskiljas på samma isolerade värd före en kapacitetsändring. Ett riktat omprov jämför 4 och 8 vCPU i ordningen 4–8–8–4 med samma testdata, disk, pooler, PostgreSQL-inställningar och topplast. De ordinarie 780-sekundersproven och dygnsproven har egna acceptansvillkor. [Tidigare ordinarie kortprov](https://github.com/heke99/charging-subscription/blob/80414678eb518f6f48d6151c40544a85d2235475/docs/audit/2026-12-08-flexexa-r51-omprov.json) · [Dygnsprofil och avstämning](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/docs/progress/capacity-verification.md#L350)

Ett lokalt omprov begränsade Node, PostgreSQL och lastgeneratorn till 2, 4, 4 och 2 CPU-kärnor i samma fyrkärniga resursgrupp. Varje körning använde en ny PostgreSQL-instans, samma revisionspar och 12 sekunder koncentrerad syntetisk topplast. Alla körningar hade noll avvikelse i sparad Wh. Fyra kärnor räckte för fullständigt inflöde i båda körningarna, och partnerläsningen överskred gränsen i samtliga fyra körningar. Resultatet visar en lokal effekt av CPU-utrymmet. Jämförelsen mellan 4 och 8 vCPU, de ordinarie kortproven och dygnsproven återstår.

| Körning | CPU-kärnor | Tappade HTTP-anrop av 3 600 | Sparad telemetri av 7 200 | Partnerläsning p95 | API-poolens väntan p95 | Rårapportens SHA-256 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| A1 | 2 | 1 573 | 6 730 | 4 399,2 ms | 1 600,44 ms | `f6fa04529783a2e88a80f8a8c4b2e173a2ec4a602dd5097a82b6525a4cf1b79c` |
| B1 | 4 | 0 | 7 200 | 1 817,5 ms | 604,92 ms | `ef1e93ef08a51ce6240b4eccf17954770d7850926c5c3a629546174277061ee0` |
| B2 | 4 | 0 | 7 200 | 908,0 ms | 303,91 ms | `ea859e0ce429d2e7ec8b94f5a25327228a378ca6d1cd617d35a1189a33666460` |
| A2 | 2 | 1 414 | 6 875 | 4 230,1 ms | 1 496,75 ms | `7cd04d6991b020bb5d995abb20370ee91484ed669c7d2da741d44e8053a3facc` |

På laddrevision `6f0005ba972537cd0316d764ee24dea4d6fb7312` kördes samma koncentrerade 12-sekunderslast på fyra tillgängliga kärnor med profileringen av, på, på och av. Alla körningar sparade 7 200 telemetriobservationer och stämde på 531 457 200 Wh. Annan CPU-belastning före första körningen begränsar jämförelsen av profileringens kostnad. Den sista körningen slutförde alla HTTP-anrop och överskred ändå svarstidsgränsen.

| Körning | Profilering | Tappade HTTP-anrop av 3 600 | Partnerläsning p95 | Rårapportens SHA-256 |
| --- | --- | ---: | ---: | --- |
| A1 | Av | 169 | 2 434,5 ms | `39c3296ead7f8964f1c13919b6b2f20695bd07760417d30d55a17f9b8daf9148` |
| B1 | På | 427 | 2 635,2 ms | `84266475c2bea10816163e491ca7cf3d86f67193b98bb1aec3356563a8429121` |
| B2 | På | 411 | 2 596,7 ms | `2f13a6a226b615a069400620b05baec9893c6ed6a6ded4b52ff69971e161d2a7` |
| A2 | Av | 0 | 1 688,3 ms | `8273b90d1bcfc0b13fa8f1ba5d79bdd1826d1189988aa02aaf582200a65a80fd` |
