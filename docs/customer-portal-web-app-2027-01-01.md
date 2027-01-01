# Gridex Web och Gridex-appen · Kundportalen den 1 januari 2027

**Beslut inför release**
Koden har testats med syntetiska kunder. En riktig testkund i staging och signerade mobilbyggen återstår. Inga befintliga kundkonton har använts. Den här ändringen omfattar `gridex-web`, inklusive `apps/mobile`. Gridex Ops och databasschemat är oförändrade. Vercels lista över tillåtna dokumentservrar har konfigurerats för kommande byggen.

## Databastest i gridex-prod

En tillfällig kund med en adress under example.invalid skapades i en återställbar transaktion. Kontot saknade lösenord och bekräftad e-post. Testet verifierade kundrollen, kopplingen mellan konto, profil och kundutkast samt att marknadsföring var avstängd. Efter återställning kontrollerades separat att inga testposter fanns kvar bland konton, profiler, kundutkast, ansökningar eller onboardingjobb. Testet omfattade ingen inloggning, teckning eller kommunikation med Ops.

## Vilka källor som styr

[Integrationsguiden](https://app.gridex.se/developers/customer-portal-api) har dokumentversion `2027-01-01.2` och svarsschema `2026-10-09.1`. Webbens server sköter OPS-nyckeln, kundkopplingen och nya intyg för anrop som kräver dem. Mobilappen använder sin verifierade inloggning mot webbens mobil-API. Kundens identitet hämtas från sessionen. Partner- och personalfunktioner hålls åtskilda från kundvyerna. Den här granskningen omfattar deras gräns mot webben och appen. Den ger inget driftgodkännande av externa partners, webhooks eller OPS interna processer.

`npm run api:check:live` jämförde publicerade filer med lokala kopior. Alla fem stämde. Det kontrollerar vilket kontrakt koden är byggd för. Det säger inget om en viss organisations aktiverade behörigheter.

| Lokal specifikation | Dokumentversion |
| --- | --- |
| [Teckning](openapi/website-integration-v1.json) | 2027-01-01.2 |
| [Kundportal](openapi/customer-portal-v1.json) | 2027-01-01.2 |
| [Fullmaktsarkiv](openapi/poa-archive-v1.json) | 2027-01-01.2 |
| [Förbrukning](openapi/customer-consumption-v1.json) | 2026-11-13.1 |
| [Personal](openapi/staff-v1.json) | 2027-01-01.2 |

## Beteende och verifiering

| Flöde | Kundens resultat och kontroll | Lokal verifiering |
| --- | --- | --- |
| P0 · Teckning och offert | Pris, valt erbjudande och juridisk version hör ihop. Ett oförändrat omförsök behåller försöks-id och godkännanden. Ändrade villkor kräver nya godkännanden. | API-kontrakt, låsta dokument, omförsök och separat samtycke för dynamiskt pris |
| P0 · Företag | Personen anger sin roll och bekräftar behörigheten separat. Ändringar av företrädaren nollställer bekräftelsen. Fullmakten använder exakt primärdokument i samma accepterade underlag. | Privat/företag, saknad eller felaktig roll, versionsfel och felaktig omfattning |
| P0 · Kvitto | Första beskedet kommer från POST-svaret. Signerad status kräver ett sammanhängande kvitto med `thank_you_ready`, resultat, sidläge, avtal och tidpunkt. Kundåtgärd, mejlstatus och leverantörsbyte följs var för sig. Ångerfristen hämtas från OPS. | Serverrendering och isolerat webbläsartest av statuskort, svensk tid, återförsök, anslutningsavbrott samt avslutad status |
| P0 · Kund och anläggning | Gränssnitten använder befintlig verifierad kundkoppling. Avtal, anläggningar, profil, aviseringar och dokument läses med rätt kund och referens. | 48 testfall för kundresor och 4 för lagring och återhämtning vid teckning |
| P0 · Fakturor | Båda gränssnitten skiljer på bruttobelopp, avdrag för produktion, kreditering och resterande belopp. Okänt saldo ersätts inte med ett uträknat belopp. En betald faktura visas inte som en aktuell betalningsuppmaning. | Listor, detaljvyer, noll, saknat saldo, betalstatus, dokumentversion och kundkoppling |
| P0 · Fullmakter | Arkivet visar de historiskt godkända ändamålen och tillgängliga avtals- och anläggningsreferenser. Appen hämtar PDF via en separat autentiserad läsväg. Referens, filformat, storlek och SHA-256 kontrolleras före delning. | 42 arkivtester samt mobiltester med fel fil, fel referens, ändrat konto, simulerad delning och borttagning av temporär fil |
| P1 · Förbrukning och support | Befintliga vägar för avtal, mätvärden, aviseringar och support har behållits. Appen öppnar webbflödet för teckning, flyttanmälan och supportbilagor. | Automatiska tester för förbrukningskontrakt, mobilens kundanrop och 47 supporttester i fyra grupper |

Mobilens fullmaktsarkiv ligger under **Fullmaktsarkiv** för Gridex. Vanliga dokument och fakturabilagor kräver en godkänd HTTPS-server. Fullmaktsarkivet behöver ingen sådan extern server. Se [teknisk beskrivning](customer-poa-archive-consumer.md).

## Resultat från lokala tester

- `npm run verify:delivery` godkände API-kompatibilitet och manifestet för 87 migreringar. Inga nya migreringar behövs i den här ändringen.
- 19 tester för beställningsbekräftelse och separat samtycke för dynamiskt pris gick igenom. Webbläsartesterna fann att ett misslyckat försök kunde återställa kryssrutorna utan att formulärets sparade värden ändrades. Nu skyddas återställningen direkt i formuläret och behörigheten kontrolleras även vid slutsteget.
- Den riktiga React-komponenten för teckning testades isolerat i Chromium vid 390 och 1 440 pixlar. Privatkund, företagskund och låsta fullmaktslänkar gick igenom i båda bredderna. Kvitto och statuskort testades separat med simulerade svar. Alla 36 körningar av kundresan på riktiga Next-sidor gick igenom. Samma 18 scenarier kördes i separata Chromium-processer vid 390 och 1 440 pixlar med förlängd uppstartstid och begränsad parallellitet. Tidigare försök avbröts när testservern stängde anslutningen eller webbläsarprocessen kraschade. Även de fyra separata grupperna för kundärenden, kalkyl, kvitto och samtycke gick igenom efter omkörning. Vid omkörning av kvitto och samtycke startades en ny Chromium-process per sida. Ingen kontroll i testfallen togs bort.
- Exporten av appens källkod saknade först två nya filer. Efter rättningen gick samtliga 12 tester i gruppen för distribution och enhetsverktyg igenom. Expo exporterade både iOS och Android med Hermes. Fildelning har testats med en simulerad plattformstjänst.
- Appens ursprungliga samlade körning hade en underkänd grupp för den portabla exporten. Gruppen kördes om separat efter rättningen. De övriga 14 grupperna, inklusive typkontrollerna och lint, gick igenom i den samlade körningen. De tre separata testerna av mobilens fristående grundpaket gick också igenom.
- Nexts genererade sidtyper hittade fel på `/admin/users`, `/admin/portfolio-pricing` och `/admin/spot-settings`. Ändringen flyttar hanteringen av saknade argument till sidans funktion och behåller den befintliga frågehanteringen. Detta är den enda ändringen av administrationen. Alla 44 testerna av användaradministrationen gick igenom efter rättningen.

## Begränsningar i den lokala miljön

Webbens produktionsbygge med webpack slutfördes med godkänd typkontroll och alla 168 statiska sidor. De två nya läsvägarna för mobilens arkiv finns med som dynamiska serverrutter. Miljön saknade konfigurerad anslutning till OPS och databasens avtalssnapshot. Startsidan använde därför sitt reservläge. Kontrollera i staging att en publicerad produkt, rätt elområde och prisval når startsidan, kalkylen och beställningen samt att en avpublicerad produkt inte kan tecknas. Byggresultatet i denna miljö ska inte publiceras som en kundversion.

## Kvar före produktionsgodkännande

1. **Filservrar.** `GRIDEX_MOBILE_DOCUMENT_ORIGINS` har registrerats och lästs tillbaka i Vercel för preview och produktion. Endast Gridex egen Supabase-adress är tillåten. Båda befintliga lagringsytorna `customer-documents` och `contract-pdfs` är privata. Servern accepterar bara länkar till dessa ytor via `/storage/v1/object/sign/` med en token. Lagringstjänsten kontrollerar signatur och giltighet vid öppning. Dokumentutgivaren behöver leverera en aktuell signerad `secure_url` för rätt kund och referens. Spara inte en kortlivad länk som permanent dokumentadress. Ingen automatisk uppladdning eller förnyelse i Ops ingår. Kontrollera efter bygge att en giltig länk öppnas och att en utgången länk samt en annan kunds dokument nekas.
2. **Inställningar och kundintyg.** Bekräfta `GRIDEX_MOBILE_API_ENABLED` och dokumentfunktionen i testmiljön. Kontrollera att nyckeln har `customer_power_of_attorney.read` och `customer_documents.read`, att portalkopplingen är aktiv och att OPS godtar ett nytt kundintyg vid varje anrop. Inga hemliga värden har hämtats.
3. **Staging.** `npm run test:staging:ops` kräver en stagingnyckel i `GRIDEX_API_KEY` och en testkundsfil i `GRIDEX_STAGING_E2E_FIXTURE`. Dessa saknades i körmiljön. Använd endast en isolerad testorganisation. Följ ett privat- och ett företagsärende genom offert, teckning, kvitto, konto och återläsning. Kontrollera att ett upprepat försök bara skapar ett avtal, att bekräftelse och PDF kommer fram och att ett annat konto saknar åtkomst.
4. **iOS och Android.** Skapa nya signerade byggen med `expo-file-system` och `expo-sharing`. Verifiera hämtning, avbruten delning, kontobyte, bakgrundsläge och filborttagning på båda plattformarna. Koppla uppdateringar till rätt inbyggd runtime. Ett exporterat JavaScript-paket räcker inte som enhetstest.
5. **Dokumentationslucka i OPS.** Vid ny hämtning av en fakturabilaga använder klienten `document_reference` för `GET /api/v1/customer/invoices/{id}`. Den granskade OPS-koden läser parametern, men den saknas i den publicerade operationsbeskrivningen. Lägg till den i OPS OpenAPI och verifiera omhämtning mot den driftsatta versionen. Ingen ändring av OPS har gjorts här.

## Reproducerbara kontroller

Kör med Node 22 från projektroten och installera låsta beroenden med `npm ci` samt `npm --prefix apps/mobile ci`. Håll hemligheter och testkunder utanför Git. För lokala kontroller används bland annat följande kommandon.

```sh
npm run verify:delivery
npm run api:contract
npm run api:check:live
npm run test:customer-journey
npm run test:poa-archive
npm run test:customer-support
npm run mobile:verify
npm run test:customer-journey:browser
npm run test:audit:browser
npm run build -- --webpack
```
