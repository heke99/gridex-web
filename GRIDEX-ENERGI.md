# Lokal energipilot

Mina sidor använder requestPlan och appen POST /api/mobile/customer/charging/plan. Båda använder planFor och signerad POST med energy.plan. Verifiera konto, aktiv länk och produkt i Laddning per anrop. JSON-gräns 2 048 byte. V1 är oförändrad för äldre klienter. Nya klienter skickar apiVersion 2 till Web som tar bort versionsfältet före signering.

| Mål i Laddning | Innehåll och svar |
|---|---|
| /v1/gridex/charging/plan | account och vehicle. load, save med version och schedule, clear med version eller preview med schedule och eventuell soc och once. Konflikt ger conflict, aldrig automatisk omskrivning. V1-skrivning ogiltigförklarar tidigare undantag. |
| /v1/gridex/charging/plan/v2 | load och preview med samma fält samt exception med version och change. Skicka {departure:"08:00"}, {skip:true} eller null för återställning. load ger även deadline och exception. Engångstiden avser nästa schemadatum. Ett manuellt once gäller bara prognosen. |
| /v1/gridex/charging/battery/v2 | battery med account utan vehicle. capacity, stored och reserve i kWh, inputLimit, outputLimit, inverterLimit, solar och load i kW, chargeEfficiency och dischargeEfficiency som andelar, mode self eller off. Returnerar lagrad energi efter en kvart, reservePercent, belowReserve, kw, gridKw och not_dispatched. |

Laddning avvisar felaktig indata med 400, nekad åtkomst med 403, avstängd funktion med 404 och saknad koppling med 409. Web visar generiskt fel vid otillgänglig tjänst. Ingen klient lagrar leverantörsnycklar.

Kör ordinarie migreringar i Laddning före de valfria filerna gridex-customer-schedules.sql och sedan gridex-schedule-exceptions.sql. gridex-battery-preview.sql är separat. Aktivera bara i isolerad miljö. GRIDEX_CHARGING_LINK_ENABLED i Web och verifierad länk krävs. GRIDEX_PLAN_PILOT och GRIDEX_PLAN_EXCEPTIONS respektive GRIDEX_BATTERY_PREVIEW sätts till true i båda tjänsterna för respektive prov. Mobil kräver aktiverad laddflik, tillåten installation, GRIDEX_MOBILE_CHARGING_ENABLED och GRIDEX_MOBILE_CHARGING_BUILDS samt aktuella EXPO_PUBLIC_GRIDEX_PLAN_PILOT och EXPO_PUBLIC_GRIDEX_BATTERY_PREVIEW. Alla nya flaggor är av som standard. Stäng först Web-flaggorna, därefter motsvarande flaggor i Laddning. Behåll tabeller, versioner och val.

Privata batteriprov kräver separat tidsbunden rätt. Företag behåller energy_optimization med external_api. Laddkontot måste fortfarande vara kopplat och ha laddprodukt. Elkund utan laddprodukt har ingen ny rätt. Inga kundbundna avtalspriser, enhetsorder eller nya köp ingår. Se [separat underlag](OPS-UNDERLAG-SMARTLADDNING.md).

V2 load kan innehålla en serverberäknad forecast om Laddning har installerat gridex-schedule-publication.sql efter undantagsmigreringen och aktiverat GRIDEX_PLAN_WORKER i test. Klienterna visar prognosen vid hämtning och rensar den vid utgång eller redigering. Saknad, inaktuell eller oförenlig prognos blockerar inte mallen. Stäng workerflaggan i Laddning vid återgång. Ingen separat Web-flagga krävs utöver V2-flaggorna.

## Intervall och provperiod

Plan.tsx och EnergyEditor.tsx använder energyPlan.ts för dygn, månad och enskilda kvartar i Stockholm. V2 totals omfattar bara förslagets tidsfönster. Vid saknad totals visas ingen delsumma. En frånkoppling ger tidsstämplad status vid hämtning. En giltig nivå från serverjobbet visas med mättid. Manuell beräkning är fortsatt möjlig.

I ett isolerat prov kan V2 load också ge closedPeriod för vald bil. Enbart syntetiska perioder med rätt konto, bil, sammanhängande kvartar och tomt fakturabelopp visas. Priser och kostnader kommer från Laddning. Vid saknat mätvärde eller pris visas ofullständigt underlag. Ingen ny flagga, migrering eller verklig datakälla tillkommer.

## Aviseringsval i lokal testkanal

Efter gridex-schedule-publication.sql tillkommer valfri gridex-schedule-notices.sql i Laddning. Bara en uttryckligen vald testidentitet kan se valen med GRIDEX_LOCAL_NOTICES och workerflaggorna aktiva i Laddning. Stäng den lokala flaggan först vid återgång. Inga nya byggflaggor. Via lib/charging/plan.ts använder webb och app befintlig V2 med action notices, konto, bil, version, revision och choices för risk, ready och interruption. Varje val sparas direkt för den hämtade schemaversionen. En ny schemaversion återställer valen. Senaste giltiga testhändelse visas vid hämtning. Ingen extern sändning.

## Två daggrupper

Efter Laddnings valfria gridex-schedule-groups.sql och GRIDEX_PLAN_GROUPS=true i test annonserar V2 load fältet extra. Då visas en andra daggrupp med separat avresa, mål och aktivering. Måltyp, pris och effekt delas. V2 rules sparar båda grupperna i en version. V2 preview visar nästa aktiva grupp. Bara nästa gång i manuell förhandsvisning använder första gruppens mål. Prioritet 1–3 lagras för planering. En valfri lägsta nivå vid procentmål bedöms av serverjobbet med färsk validerad nivå. En manuell prognos ger ingen kapacitetstilldelning mellan bilar.

Stäng GRIDEX_PLAN_GROUPS i Laddning vid återgång och behåll kolumnen. Gamla klienter ser bara den första gruppen och en V1-skrivning ersätter hela mallen. Avgränsa redigering till kompatibla installationer för test med flera grupper. Inga nya Web-flaggor.

## Fristående batteriplatser

Efter den valfria migreringen gridex-independent-battery.sql och testtilldelning i Laddning används GRIDEX_INDEPENDENT_BATTERY=true i båda tjänsterna och EXPO_PUBLIC_GRIDEX_INDEPENDENT_BATTERY=true i testappen. Flaggorna är av som standard. Befintlig tjänstetransport, inloggning och godkänd mobilinstallation krävs. Kontolänk, laddprodukt och bil behövs inte. Kunden hämtar platser från Laddning i Mina sidor eller appens laddflik. Välj en plats uttryckligen. Ett nytt platsval nollställer formuläret. Resultatet är en manuell kvart utan fysisk åtgärd.

Webs requestPlan och mobilens POST /api/mobile/customer/charging/plan använder apiVersion 2 med batterySites eller siteBattery via POST /v1/gridex/charging/battery-sites/v2. account är en separat platsreferens från listan. HTTP 400 och 404 för energy.plan förmedlas nu med generiska felkoder. Stäng Webs flagga först vid återgång, därefter Laddnings. Ta bort mobilflaggan i nästa bygge. Produktionsrätt och kundtilldelning kräver produktbeslut.

## Mätgraf och val av historik

För syntetisk closedPeriod visas kWh, öre/kWh och kr med negativ axel, detaljtext och textalternativ. Web har även tabell. Varje månad visar serverbelopp och faktisk täckning. V2 load med history.day eller history.sessionStart hämtar kvartar utan att ersätta schemats redigerade fält. Äldre svar utan index visar bara levererade intervall. Laddnings testkälla har ett sammanhängande fönster per bil och visar längre pass än 100 kvartar via dygn. Inga nya byggberoenden. Ta bort testkällan för att dölja historiken.

## Delad effekt

Laddnings GRIDEX_SHARED_PLAN i isolerat prov ger V2-prognosen shared, existingOverload och earliest null. Båda klienterna visar delad effekt och varnar för befintlig överlast. Vid underskott förblir ny klartid okänd. Enskild förhandsvisning är oförändrad. Använd kompatibla testinstallationer och stäng delad publicering i Laddning före återgång. Ingen ny Web-flagga.

## Nästa avresa för tilldelad bil

Mobilkontrakt 1.11.0 lägger till det valfria fältet energyAccess i kontolistan. Plan och EnergyEditor visar bara en läsknapp per tilldelad bil vid next. Vid none döljs planeringsvyn. Om fältet saknas används den äldre vyn där servern fortfarande prövar varje operation. V2 nextDeparture är bara läsning och kräver samma pilot- och undantagsflaggor som övrig V2. Ingen ny klientflagga eller paketändring. I Laddning tillkommer gridex-departure-grants.sql efter publiceringsmigreringen och GRIDEX_DEPARTURE_GRANTS för kompatibla testklienter. Stäng den vid återgång.

Visad avresa försvinner vid byte av konto eller bil, omhämtning, avvisat svar och utgång. Redan visad uppgift kan stå kvar till nästa läsning eller utgång. Inget schema, pris eller batterivärde hämtas i den här operationen. Familjefallet kräver tilldelad förarroll plus separat tidsbegränsad rätt. Produktbeslut och administration för tilldelning återstår.

## Bilval och historik för flera bostäder

Web förväljer en ensam bil när vyn öppnas. Flera bilar kräver aktivt val. Web och appen glömmer valet om bilen försvinner eller behörigheten ändras till enbart avresa. Om listan sorteras om ligger rätt bil kvar.

Vid Hämta schema kan V2 load visa historySources. Välj plats och uttag för att läsa avslutade provpass. Vidare hämtning av dygn och pass skickar samma historySource. Tidigare resultat försvinner vid byte och avvisad läsning. Ingen påverkan på prognos eller aktiva sessioner. Kräver Laddnings testvärd med namngivna provkällor, samma pilotflaggor och V2 som tidigare. Ta bort testkällorna före återgång. Inga nya paket eller migreringar.

### Valfri fasberäkning för batteri

I V2 för både battery och siteBattery kan phaseProfile anges vid simulering av en kvart. other, solar och limits har tre kW-värden i ordning L1–L3 för övrig last, solel respektive importgräns. siteLimit är platsens importgräns i kW. Summorna ska matcha load och solar. phases är [0], [1], [2] eller [0,1,2] med jämn fördelning. inverter är separate eller shared. Vid delad växelriktare dras hela soleffekten av från AC-gränsen i båda riktningar som försiktig uppskattning. Batteriet får inte skapa export vid urladdning på någon ansluten fas. netByPhase visar netto i kW, initialOverload och overloaded markerar överlast före respektive efter. Redan för låg batterinivå spärrar urladdning men tillåter laddning.

Installera Laddning före Web och appen i provmiljön. Återställ klienterna först vid återgång. Utan fasuppgifter gäller tidigare totalberäkning. Saknat fassvar vid vald fasberäkning ger fel. Inga nya flaggor eller migreringar. Manuella värden ersätter inte validerade mätningar eller kontroll av fysisk installation. Ingen order skickas.

För GRIDEX_SHARED_PLAN krävs även gridex-shared-revisions.sql efter gridex-schedule-publication.sql i Laddning. Vid återgång ska delad publicering stängas först.

### Familjens avresetid i isolerad pilot

Installera database/optional/gridex-family-departures.sql efter gridex-schedule-publication.sql i Laddning. Kontrollera readiness och aktivera GRIDEX_FAMILY_DEPARTURES enbart i test i Laddning och Web, med GRIDEX_PLAN_PILOT och GRIDEX_PLAN_EXCEPTIONS samt GRIDEX_PLAN_WORKER i Laddning. Appen kräver EXPO_PUBLIC_GRIDEX_FAMILY_DEPARTURES och befintligt stöd för planering. Ingen ny roll för mottagaren.

V2 på planvägen använder familyRequest, familyRead och familyLeave för mottagaren. Koden är ett slumpmässigt engångs-ID knutet till mottagarens verifierade identitet. Ny kod ersätter tidigare oanvänd kod. Privatägaren får koden direkt från mottagaren, väljer bil och godkänner med familyGrant inom 15 minuter. familyList och familyRevoke kräver ägarens konto och bil. Högst 20 aktiva delningar per bil och mottagarvyn läser högst 20. Kontrollera mottagaren personligen före godkännande. Ingen extern avisering.

Delningen gäller i 24 timmar. Endast nästa avresetid efter ny prognos, delnings-ID och giltighet visas. Produktens aktuella version måste stämma. Ändrad regel tar bort kopierad avresa. Båda kan avsluta delningen. Återkallelse spärrar nästa läsning. Redan hämtad avresa kan visas fram till nästa hämtning eller prognosens utgång, högst 15 minuter. Stäng klientflaggorna och serverflaggan vid återgång. Behåll tabell och utlösare tills delningar löpt ut. Vid permanent avveckling måste ansvarig funktion fastställa gallring av förfrågningar och historik.

### Plats för nya scheman

Provvärden skickar testSites till GridexCustomerLink. Varje post knyter ett konto och ett fordon till en anläggning, anslutning, laddbox, uttag, mätare och högsta kW. Använd aktiva gruppflaggor och befintlig gridex-schedule-groups.sql. Separat historik styr aldrig valet. Inga nya migreringar eller leverantörsanrop. Inga platser tilldelas automatiskt.

V2 load annonserar sites med id, label, maxKw och revision. Ange siteId och siteRevision vid rules och preview. Bytt resurs, fel bil eller för hög effekt avvisas. Den sparade bindningen i day_group följer med vid undantag. Worker behöver verifierad connectionId, box, outlet och meter. Äldre klienter kan läsa och rensa men inte skriva över platsbundna regler. Vid återgång stoppa worker först, bevara grupperna och återställ klienterna. Återanslut endast med verifierad tilldelning. Verkligt register och mätvärdeskälla saknas.
