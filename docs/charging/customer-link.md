# Gridex Laddning i Mina sidor och kundappen

Kunden verifierar sitt befintliga laddkonto med laddportalens inloggning. Gridex använder sin etablerade kundsession. En engångskod går tillbaka till samma Gridex-session efter godkännande i laddportalen. Laddplattformen läser aktuell länk, medlemsroll och produktåtkomst vid varje förfrågan. Se laddplattformens kontrakt `contracts/gridex-customer-charging-v1.md` och dess OpenAPI.

Webbvyn är `/mina-sidor/laddning`. Den visar bil, abonnemang och laddhistorik, med kontoval om flera laddkonton är behöriga. Kunden kan ta bort kopplingen. Laddhistoriken pagineras. Översikten visar de första 100 bilarna och abonnemangen. Laddportalen har de fullständiga paginerade listorna.

**Aktuell laddning** visar de senaste 25 aktuella sessionerna som det valda laddkontot har rätt att se, även om en session är äldre än första historiksidan. Vyn visar laddplattformens sparade status för begärd start, osäkert utfall, pågående laddning och begärt stopp. Samma begäran ger aktuell laddning och historiksidan. Under uppgradering kan en tidigare laddplattform leverera bara den befintliga sessionshistoriken. [Kundappens laddkontrakt](mobile-v1.openapi.json)

Appfliken **Laddning** hämtar samma privata uppgifter från `/api/mobile/customer/charging/overview` på appens befintliga kund-API-värd. Koppling och hantering av länken öppnas i Mina sidor på webben. Laddning behöver ingen verifierad elidentitet. En otillgänglig laddplattform, saknad länk och återkallad behörighet har egna kundbesked. Den etablerade inloggningshanteringen används vid ogiltig session.

**Visa beställningar** hämtar högst 25 laddordrar åt gången för det valda laddkontot. Ägare och ekonomibehöriga kan öppna den befintliga orderdetaljen från datumet i listan. Sidmarkören hör till samma konto och orderhistorik. Kontolänk, medlemsroll och produktåtkomst verifieras på nytt vid varje sida och när en order öppnas. [Kundappens laddkontrakt](mobile-v1.openapi.json) · [Laddplattformens orderhistorik](https://github.com/heke99/charging-subscription/pull/126)

Laddkonton med fler än 100 behöriga bilar kan öppna hela fordonslistan och hämta 25 bilar åt gången. Föraren ser de fordon som omfattas av aktuella tilldelningar. Företagsägare och ekonomibehöriga kan också läsa förseglade perioder för publik laddning. Underlaget visar period, antal underlag, energi och kostnad exklusive moms med bevarad precision. Fakturadokument följer utställarens dokumentkälla. [Kundappens laddkontrakt](mobile-v1.openapi.json)

Ägare av det valda företagskontot kan följa **Registrera företagsfordon** till laddportalens fordonsvy. Laddportalen verifierar egen inloggning, aktuellt ägarskap och aktiv laddåtkomst innan registreringen visas. Efter ett medvetet kontobyte används det nya kontot i portalens vanliga fordonsvy.

När kostnadsperioden har en fordonsvy läser webb och kundapp 25 fordon i taget. Periodens oallokerade totaler upprepas på varje sida. Kostnader och laddenergi följer den förseglade avräkningen. Vägt pris räknas från kostnad och energi och visas i kronor per kWh exklusive moms. Det avrundas till närmaste öre och utelämnas vid noll laddenergi. Registreringsnumret hämtas från företagets aktuella fordonsregister när uppgiften är tillgänglig. [Kundappens laddkontrakt](mobile-v1.openapi.json)

När fordonsvyn anger att oallokerade poster är tillgängliga kan ägare och ekonomibehöriga läsa de förseglade underlagsrevisionerna för valt konto och månad. Kundappen hämtar högst 25 poster per sida med samma konto och månad vid nästa anrop. [Kundappens laddkontrakt](mobile-v1.openapi.json)

När kostnadsperioden har portalstöd kan ägare och ekonomibehöriga öppna den stängda månadens CSV-export från Mina sidor. Laddportalen verifierar egen inloggning och behörighet för valt företag och månad. Kunden kan sedan välja att förbereda exporten av det förseglade kostnadsunderlaget. Lägg ut portalstödet före den anslutna Gridex-länken.

Betalda och återbetalda laddordrar med sparad avtalsaccept kan visa kundens ursprungliga månadspris, accepterade villkorsversion och tidpunkt. Ordern visar sparad bekräftelsetid när den finns. För tre verifierade privata versioner visas avtalspart och länk till den publicerade PDF:en. Den publika kopian matchade laddportalens arkiv vid kontrollen den 10 december 2026. [v3](https://ladda.flexexa.com/terms/privat-2026-11-11-v3.pdf) · [v4](https://ladda.flexexa.com/terms/privat-2026-11-12-v4.pdf) · [v5](https://ladda.flexexa.com/terms/privat-2026-11-13-v5.pdf)

Ägare och ekonomibehöriga ser sparad uppsägningsstatus på abonnemanget, med begärt och bekräftat slutdatum när respektive datum finns. Ägaren kan följa ett sparat ångerärende på ordern. Utbetalt belopp visas först när ärendet har avslutats med en verifierad återbetalning. [Kundappens laddkontrakt](mobile-v1.openapi.json)

Ägaren till ett privat laddkonto kan öppna **Beräknat hemunderlag** för ett behörigt abonnemang med accepterade v5-villkor. Vyn visar sparade belopp för stängda svenska kalendermånader. Hemmaersättning inklusive moms och energitillägg visas var för sig. Ett väntande energitillägg visas utan belopp. Verifierad laddenergi visas när den finns i den sparade ersättningsraden. Perioder med senare rättelser hanteras i avstämningen. Utställaren ansvarar för fakturabelopp och krediter. [Kundappens laddkontrakt](mobile-v1.openapi.json)

## Spårbarhet

Svaren från kundappens ladd-API innehåller ett `X-Request-ID` som Gridex Web skapar. Logghändelsen `gridex_charging_upstream` innehåller det ID:t och, när laddplattformen har lämnat ett giltigt `X-Request-ID`, motsvarande `chargingRequestId`. Sök efter det senare ID:t i laddplattformens `gridex_charging_request`. Båda loggposterna innehåller fast operationsnamn och HTTP-status. Loggfälten är avgränsade till tekniska ID:n, operation och status. När inget svar nådde Gridex Web är laddplattformens ID och HTTP-status tomma. [Kundappens laddkontrakt](mobile-v1.openapi.json)

## Isolerad pilot

Granskningsordning, revisionsbevis och återgång finns i [pilotunderlaget](pilot-evidence.md).

1. Använd en separat kundwebb, laddportal och ladddatabas i Sandbox. Kör och verifiera migrationskedjan för den valda laddrevisionen med det isolerade `scripts/migrate.mjs --sandbox` före API och underhållsjobb. Ge ladd-API:t Gridex Auth-utfärdaren och ett nyckel-ID med en separat slumpad 256-bitars tjänstenyckel för miljön. Nyckeln hanteras server-till-server. Ange Gridex webb-origin i laddportalens `VITE_GRIDEX_CHARGING_RETURN_ORIGIN`. [Sandbox-migrering](https://github.com/heke99/charging-subscription/blob/b3594e8bb682746f65344a1d041692a6d71361bd/docs/web/STAGING_DEPLOYMENT.md#isolated-gridex-customer-link-pilot)
2. På den isolerade kundwebben används `GRIDEX_CHARGING_WEB_ORIGIN`, `GRIDEX_CHARGING_PORTAL_ORIGIN` och `GRIDEX_CHARGING_API_ORIGIN` för de avsedda HTTPS-origins. Sätt tjänstenyckel och nyckel-ID från samma sandbox och slå på `GRIDEX_CHARGING_LINK_ENABLED` när migrations- och autentiseringsproven har passerat.
3. Verifiera den faktiska kund-API-värden i respektive signerad iOS- och Android-version. Sätt `EXPO_PUBLIC_CONTRACT_WEB_ORIGIN` till exakt samma HTTPS-origin som webbens `GRIDEX_CHARGING_WEB_ORIGIN` när `EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN` används. Prova kontokoppling och webbreservväg i appen med avsedda adresser för kund-API, kundwebb och länkassociation. Tillåt en verifierad installation genom `GRIDEX_MOBILE_CHARGING_BUILDS` med `platform/channel/applicationId/version/build`. `GRIDEX_MOBILE_CHARGING_ENABLED` och den listan styr om den nya fliken erbjuds. Versionskontrollen styr exponering av funktionen. Session, konto och produktbehörighet verifieras separat.
4. Prova konton för laddning och båda produkter, fel konto, återkallelse, upprepat försök, samma e-post på olika identiteter och tillfälligt avbrott i ladd-API. Spara appens signerade version och revision samt sandboxmiljöns identifierare. Verifiera app- och aviseringarnas länkar i båda signerade appversionerna före aktivering.

### Lokalt prov med två HTTPS-värdar

Använd Gridex Webs låsfil och en lokal checkout av laddplattformen på revision `29e3fcf3d5aaff44b008dcc89e431c4edbf6b766`. Båda behöver sina Node-beroenden. Provet behöver även OpenSSL och Chromium. Det skapar certifikat och databas för körningen. För en sammanslagen kandidat anges dess fulla laddrevision i `CHARGING_FIXTURE_REVISION`.

```sh
env -i PATH="$PATH" CHARGING_FIXTURE_CHECKOUT=/path/to/charging-subscription \
  node --experimental-strip-types \
  --experimental-loader ./tests/typescript-alias-loader.mjs \
  --experimental-loader ./tests/charging-link-browser-loader.mjs \
  --test tests/charging-link-browser.test.mjs
```

Provet använder de faktiska Gridex Web-rutterna för länkning och kundappens läsningar. Webbläsaren följer återresan på två lokala HTTPS-värdar och skickar den säkra länkkakan. Gridex Auth och samtyckessidan har syntetiska testfixturer. Laddplattformens HTTP-router och PGlite läser och skriver testkontonas data. Körningen provar laddkund, kombikund, fel konto, byte av webbsession, återkallelse och avstängning med återaktivering. En pågående session hämtas också när 26 senare avslutade sessioner finns. Mobilens begärande-ID följs till motsvarande serverlogg på vardera sidan. Signerade appbyggen, publicerade domänassociationer och inloggning i den avsedda Auth-miljön återstår i sandboxpiloten.

## Länkar till laddsessioner och laddordrar

Aktivera laddlänkar på en separat HTTPS-värd som betjänas av Gridex Web. Servern använder `GRIDEX_CHARGING_APP_LINK_ORIGIN` och den nya signerade appen använder `EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN`. Den tidigare länkdomänen behåller elens länkar. Äldre appar som saknar den nya domänassociationen öppnar länken i webbläsaren.

`/app-lank/laddsession/<uuid>` och `/app-lank/laddorder/<uuid>` visar uppgiften under **Laddning**. Webbvägen skickar kunden till den kanoniska Gridex-webben och behåller den avsedda vyn över inloggningen. Om laddfliken är avstängd visar den nya appen en länk direkt till den skyddade webbvyn. Detaljauktoriseringen följer aktuellt laddkonto och laddplattformens behörigheter.

Kontrollera domänassociationer, äldre signerade byggen, avstängd appflik, återkallad länk och länkar till en annan kunds resurs i sandbox. Aviserings- och betalflöden kan byta länk efter kvalificering av de publicerade destinationerna.

## Laddaviseringar

Appen hämtar destinationen för en aviseringsreferens med aktuell Gridex-session. När servern returnerar en laddsession öppnar appen fliken **Laddning** och hämtar sessionsdetaljen med den aktuella behörigheten. De lokala testerna simulerar den lösta destinationen och provar att åtkomsten kan nekas vid den efterföljande läsningen.

Befintlig kundinkorg kräver en verifierad elkundskoppling. Laddaviseringar kräver en verifierad avsändare för laddhändelser och en separat mottagarkoppling mellan Gridex-identiteten och rätt laddsession. Före pilot behövs avsett EAS-projekt och pushuppgifter i sandbox, samt opt-in och prov på installerade, signerade iOS- och Android-byggen. Prova aviseringar vid kallstart, i öppen app och efter återkallad behörighet.
