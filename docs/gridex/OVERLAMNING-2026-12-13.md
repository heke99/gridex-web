# Gridex – överlämning 13 december 2026

Automatisk målkörning stoppad på ägarens begäran. Starta inte ny bevakning utan uppdrag. Återrapportera vid nya resultat eller konkret beslut. Lämna Gridex Ops helt orört. Gridex Web är endast produktion. Använd separata privata piloter för tester. Allt kunden ser ska heta Gridex, även Stripe, app, mejl och kvitton. Det äldre namnet kan finnas internt. Skicka aldrig lösenord eller återställningslänkar i chatten.

**235 av 258 revisionspunkter verifierade.** F-06 är stängt av de ursprungliga 24. Tabellen nedan omfattar även de två punkter som bara systemägaren får verifiera. Ett lokalt prov räcker inte för att stänga ett krav på verklig drift.

## Börja här

1. Kontrollera GitHub main och CI i heke99/gridex-web, heke99/flexexa och heke99/charging-subscription. Kontrollera Vercels faktiska alias separat. Synkronisering av main innebär ingen beställning av en ny produktionsrelease.
2. F-05 har högst prioritet. I privata Supabase-projektet gridex-commerce-pilot (aobflocfoaisznfofefv), kontrollera Authentication → SMTP Settings via behörig administratör. Använd Gridex Laddning <noreply@gridex.se> och en godkänd isolerad inkorg. Hanterad recover gav 200 och loggad återställning men inget matchande kvitto hos Resend. Simulatorkvittot gällde ett separat direktutskick. Testkontot togs bort. DNS hos Strato är verifierad av två resolvrar. Enda MX för send har prioritet 20 mot rekommenderade 10 och rätt värd. Inga nya SPF-poster behövs. Bekräfta faktisk mottagning, avsändare, länkmål, lösenordsbyte, nekade tidigare sessioner och städning. Spara bara maskerade kvitton.
3. Kontrollera befintligt kapacitetsprov innan någon omstart. I samma arbetsmiljö finns /workspace/scratch/gridex-r51-docker-proof med pilot-day-queue.log, day-pilot-165079f/resource-observations.jsonl och first-read-pilot med lokala kvitton, fyndavstamning.md och next-release-checks.md. Dessa filer kan saknas i ny miljö. Kontrollera senaste tidsstämpel, aktiv process och förseglat resultat. Återanvänd aldrig ett avbrutet dygn. Undvik att starta om miljön eller köra AWS run_script under provet.
4. Två kortprov passerade på 165079f med 12 000 bilar. Fördelad profil startade 13 december kl. 08.45.51 svensk tid. Koncentrerad profil står i kö efter godkänt första dygn och minst 12 712 MiB ledigt efter städning. Tidigast båda klara 15 december kl. 08.46 om oavbrutet. Köraren är ad50e62. Resultaten gäller exakt 165079f, kvalificera senare ändringar separat.

## Aktiva versioner vid överlämning

- Gridex Web på gridex.se kör bd28c95, Vercel dpl_F3nkY7cmxzBLvvaVLjJ7HFsoH1Q1. Katalogen finns även i main från 4b03f9e. Behåll spärren mot automatisk main-publicering. Senaste schemakontrollen saknade 21 migrationsposter och 11 tabeller i webbens databas. Funktionen apply_ops_domain_event_v2 avvek. Säkerställ kompatibilitet i isolerad kopia och backup före migrering. Ingen åtkomst till Gridex Ops.
- Äldre webb på www.flexexa.com kör b545a25, dpl_6o2ANFdU7hB3j8PnzkJr6TVRxGeL. Föregående dpl_FCERhbuTcd511iNxrCaMCLBSAJ7r. Produktionsspärren FLEXEXA_VERIFIED_PRODUCTION_SHA pekar på b545a2529625c2b79d9afefd230fda8487d2f37e. FLEXEXA_GRIDEX_FLEET_INFO_REDIRECT är true. GET och HEAD /energi ger 307 till https://gridex.se/foretag/flottladdning#main-content. /energi?visa=webb ger 200. Övriga flyttar och PWA måste bedömas separat. Bredare kandidat 5dbcc93 är inte produktionsversion.
- Ladda och partner har informationsflöden. V6 privat-2026-12-11-v6 på ladda.gridex.se har verifierad PDF och 1 660 respektive 1 570 kr inklusive moms. Rabatten kräver bekräftad elleverans. Köp och portalåtkomst ska förbli stängda tills slutproven godkänts. Kontrollera Stripe-profil, support och kortutdrag separat. Aktivera inte livebetalning.
- Commerce 165079f är pilotbas. 401946f och a774109 binder priset till accepterad order vid förnyelse och anslutning av testklocka. Ändra inte historiskt v5-avtal till v6. Testkunden är syntetisk och har betald order 166000 öre. Ingen testklocka var kopplad. Inhämta uttryckligt beslut före oåterkallelig anslutning. Kontrollera schemaläggningen separat.
- F-06 avser verifierat prov av två kända rättighetsprofiler, inte en utförd produktionsmigrering. Den separata optimeringen i PR 88 kräver eget hanterat prov. Granska utkast individuellt. Lokala experiment och parallella grenar kan överlappa integrerad kod.

## Sju paket

### 1. Publik Gridex-design

Header i produktion verifierad på fem skärmbredder. Laddbilden matchar den genererade källbilden och visas utan fotografkreditering. 133 publika adresser, inklusive hela Gridex-sajtkartan och ingångar från Ladda och Partner, svarade 200 utan synligt äldre varumärke. Samma sak verifierades för v6-villkoren och båda publika API-dokumenten.

Publika priser och villkor verifierade i produktion på mobil och dator.

### 2. Laddportal och delad katalog

V6 är i produktion på Gridex. Katalogen svarar 200, båda priserna stämmer, samma v6-PDF visas på båda erbjudandena och köp är stängda.

Slutprova den skyddade kundportalen före aktivering.

### 3. Konto och första läsflödet

Skyddad Vercel Preview, signerad OIDC-transport till tio AWS-läsvägar och fem hanterade Auth-sessioner i två isolerade projekt. Kontoroller och företagsgränser provades lokalt.

Kör kundprovet i en teambehörig Vercel-session med el-, ladd- och kombikund samt rättigheter över företagsgränser.

### 4. Kundappen och partneråtkomst

Lokala prov av partnerkvoter, OAuth-rotation, återkallad åtkomst och appkonfiguration. Båda applänksvärdarnas separata appidentiteter är avstämda.

Verifiera signerade iOS- och Android-byggen, applänkar, uppgradering, webbfallback, push och företagsvyer på enheter. Prova avtalade kvoter i staging.

### 5. Kombikassa och faktura

41 lokala förnyelse- och avstämningsprov samt signerad syntetisk förnyelse på 1 273,75 kr. Faktisk obetald Stripe Sandbox-kassa visade Gridex-namn och exakt originalsymbol på mobil och dator. Stripe bekräftade att testkassan löpte ut obetald, utan kund eller betalning. Integrerad malländring `60d24e2` lägger bara till ikoninställningen i betalningsworkern. 83 prov passerade.

Betald kombikassa i Sandbox, båda avtalsaccepter, bekräftad elleverans och rabatt, återupptagning och planerat förnyelseprov. Kontots företagswebb, supportuppgifter, kontosymbol och kortutdrag behöver uppdateras i Dashboard. Eventuella Ops-kvitton hämtas hos ansvarig systemägare.

### 6. Fysisk laddning och flotta

Lokala prov för laddstart, leverantörsbyte, återkallad rättighet och förseglad fordonskostnad.

Fysisk laddpunkt och hemmabox, mätning, stopp, avstämning till faktura och verifiering av varje integration före aktivering av flexibilitet eller Rewards.

### 7. Trafikflytt och bred aktivering

Isolerad AWS- och Vercel-pilot, 154 migrationer, giltiga orderindex och lokalt återställningsprov. Båda kortprofilerna är godkända på `165079f` och det första dygnsprovet startade 13 december. Ruttflytt och återgång har provats lokalt.

Slutför båda dygnsprofilerna, återställ hanterad backup till ett separat mål och flytta publika kundvägar efter godkänt katalogprov i drift.

## Öppna revisionspunkter

### F-01

Slutför båda dygnsprofilerna på samma kandidat och verifiera de förseglade slutkvittona.

### FORTS-27

Kör det koncentrerade dygnet på `165079f` efter båda kortproven och den fördelade dygnsprofilen. Kontrollera schematapp, accepterad trafik och telemetri.

### FORTS-28

Läs tillbaka den förseglade rårapporten från `165079f` och skilj schematapp från trafik- och telemetriutfall.

### F-02

Få backup- eller PITR-referens och behörig migrationsanslutning i avsedd devmiljö. Läs tillbaka driftrevision, readiness och autentiserade målflöden efter tillämpning.

### FORTS-29

Kör den skrivskyddade avläsningen mot AWS och matcha aktuell digest mot den verifierade byggreleasen före gemensamt Commerce- och Energy-slutprov.

### F-08

Verifiera och godkänn den äldre miljöns migrationsbaslinje. Slutprova index, databasexekvering och hela anropet i målmiljön med relevant roll.

### F-11

Återställ från verifierad hanterad backup eller PITR till separat hanterat mål. Mät faktisk återställningstid och senast återlästa bekräftade transaktion mot RTO och RPO.

### F-04

Kvalificera prisrättningen i Sandbox och koppla det syntetiska abonnemanget till en testklocka. Verifiera att det schemalagda provet den 1 januari 2027 kl. 01.00 svensk tid kör mot avsedd kvalificerad Sandbox och läs tillbaka faktisk Stripe-händelse, en förlängning, omspel och städning.

### FORTS-30

Läs tillbaka offertversion, period, faktura och Commerce-journal från det gemensamma Stripe Sandbox-slutprovet.

### FX-44

Verifiera exakt Expo Web-förhandsvärd och Auth-callback med riktiga sandboxmejl. Öppna två överlappande försök och slutför det äldsta först enligt Expo-kontraktet.

### F-05

Slutprova hanterad Auth med Gridex SMTP, återställning och mottagning i en godkänd testinkorg.

### F-10

Fatta beslut efter funktionell granskning av utkasten och deras gemensamma baser. Verifiera hela konto–tenant-kopplingen och städningen av den avsedda disponibla inkorgen.

### FORTS-26

Hämta signerade aktuella och tidigare stödda butiksversioner eller bygg dem i det befintliga EAS-projektet med godkända profiler. Prova uppgradering, länkar, avbrott, återkomst och betalretur på enheter.

### FX-05

Läs Apples signerade `application-identifier` och Googles Play App Signing-certifikat för avsedd app. Publicera verifierade associationer och prova Stripe Sandbox-retur från signerade installerade klienter.

### F-07

Återfå originalarkivet och manifestet för 3.1.0 från verifierbar källa och bind signerade mobilbyggen till exakta versioner och revisioner.

### FORTS-11

Kör samma profil via godkänd staginggateway med hanterad Auth. Den befintliga signerade läspiloten har lägre gatewaybudget.

### F-09

Läs tillbaka verkliga identitetsuppslag och poolväntan i hanterad Auth och staginggateway.

### F-32

Verifiera samma kvotidentitet över dygnsgränsen i den skyddade miljön där Vercel faktiskt anropar Lambda och Valkey för F-42.

### F-42

Bekräfta AWS-aktuell kvotinfrastruktur, klientbudget, global budget och reserverad samtidighet. Kör verklig dev-plan och prova Lambda, Valkey, regional latens och avbrott i skyddad staging.

### FXA-39-04

Kör fysisk laddpilot med operatörskvittens och oberoende mätning av Wh och effektgränser.

### FORTS-31

Kör med två godkända EVSE och avtalade operatörskvoter. Matcha operatörskvittens och oberoende mätning för samma session från start, paus, återupptagning och stopp till faktura.

### API-08

Avvakta ägarens verifierade kvitto för nyckelövergång i den publicerade gatewayen. Gridex Ops lämnas orört.

### OPS-1811B-01

Avvakta ägarens prov med två disponibla bolag för adresskällor och faktiska mottagare. Gridex Ops lämnas orört.


## Rättningar och kontroller vid överlämning

- heke99/flexexa kombinerar b494e38, b545a25 och den bredare webbversionen 5dbcc93. Webbträdet matchar 5dbcc93. 8bfe490 innehåller F-06 och 45a4d3d avser utvecklingsmiljöns OIDC-konfiguration. Alla 22 riktade prov på den sammanförda versionen passerade. Inga nya trafikflaggor aktiverades.
- heke99/charging-subscription integrerar 165079f, prisbindningen a774109, fakturaprovet 9013239, partnerkvoten e9df619 och ikonkonfigurationen 60d24e2 i aa8fb92. Grundkörningen gav 140 godkända och två överhoppade. Båda kördes sedan med separat PostgreSQL och passerade. Dessutom passerade förnyelseprovet, kvotprovet och elva prov av pilotgatewayen. Detta är riktade prov, inte full CI eller ett nytt dygnsprov.
- heke99/gridex-web har katalogen i 4b03f9e. Senaste ändringen där gäller endast överlämningen. Fortsätt använda separat privat läspilot för inloggning.
- I heke99/flexexa finns kontroller under docs/gridex/verification. Kör python3 check-catalogue-live.py live och python3 check-fleet-live.py för att läsa av publika adresser. check-mail-dns.py läser publik DNS. Den rapporterar faktisk MX-prioritet separat från värdnamnet. Inget av dessa prov skickar mejl.
