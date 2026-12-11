# Gridex Laddning på webben

Källan för ruttinventeringen är Flexexa `6d3c187`. Gridex Webs granskade målsidor finns i `28e8872`. Kundnamnen är Gridex Laddning, Gridex Laddabonnemang och Gridex El + Laddning. Produkt-ID:n och historiska dokumentlänkar tillhör laddplattformen. [Flexexa PR #89](https://github.com/heke99/flexexa/pull/89) · [Gridex Web PR #74](https://github.com/heke99/gridex-web/pull/74)

Priser, moms, köpstatus och villkorsversion hämtas från partnerkatalogen. Laddvillkor länkas till exakt publicerad PDF. Avtalsparten för laddning är Trafexa Nordic AB. Gridex El AB fakturerar sitt elavtal separat. Vid saknad eller ogiltig publicering får kunden ett tillfälligt felbesked i erbjudandeavsnittet. [Partnerkatalogen](https://www.flexexa.com/api/v1/partners/gridex/offers) · [Gridex Webs katalogläsare](https://github.com/heke99/gridex-web/blob/28e887255d898ad70e86780dc11a9918f923b510/lib/charging/publicOffers.ts)

## Portal för nya besök från Gridex

Sätt `GRIDEX_PUBLIC_CHARGING_PORTAL_ORIGIN=https://ladda.gridex.se` i Gridex Web när den nya värden är kvalificerad för kunder. Inställningen omfattar inloggnings- och orderlänkar på `/laddning`, partnererbjudanden, Energiguidens kampanjlänk och portalvägen i Mina sidor när kontolänkningen är avstängd. Kampanjkod och exakta villkorslänkar från partnerkatalogen bevaras. Portalen för själva kontolänkningen styrs via `GRIDEX_CHARGING_PORTAL_ORIGIN`. [Kontolänkningens miljöinställningar](customer-link.md)

Använd `https://ladda.flexexa.com` som inställning för att peka alla nya besök tillbaka till Flexexa. Utan inställning använder informationssidorna Flexexa och erbjudandena använder respektive publicerad adress. Verifiera båda lägena i avsedd miljö före växling. Utfärdade länkar för inloggning, inbjudan och betalning fortsätter till sina ursprungliga värdar.

En äldre förarinbjudan till `/forarinbjudan` öppnas i webbläsaren på båda portalvärdarna. Mottagaren anger sin kod separat i formuläret eller under Bilar i den äldre laddappen. Den vägen har ingen appassociation. När partnerkatalogen tillfälligt fallerar visas fortfarande vägen till befintlig beställning och Energiguiden.

## Publika informationssidor

Gamla vägar i tabellen hör till Flexexas webbvärd. Flexexas sitemap annonserar `flexexa.com`. Testa både apex och `www.flexexa.com` när trafik ska flyttas. Gridex sitemap innehåller `/laddning`, `/energiguide`, `/foretag/flottladdning` och `/utvecklare`. [Flexexas sitemap](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/sitemap.ts) · [Gridex Webs ruttlista](../../lib/seo/content.ts)

| Gammal väg | Motsvarighet och krav före omdirigering |
| --- | --- |
| `/` | `/laddning` är kandidat för den publika laddstartsidan. Roten fungerar även som startadress för installerad PWA. Kvalificera företag, support, juridik och PWA-start före en omdirigering. |
| `/ladda` | `/laddning` länkar till Energiguiden och den befintliga ladddemon på `https://flexexa.com/app`. Verifiera katalog, portal och demolänk i avsedd webbmiljö före omdirigering. |
| `/elbilsabonnemang` | `/laddning` innehåller abonnemangspriser, köpstatus och länkar till rätt villkors-PDF. Målsidan behåller `#erbjudanden` och `#fragor`. Första bindningsperiodens minsta fasta kostnad och uppsägning visas från katalogen när hela bindningsinformationen finns. Frågor om ånger, ersättning och energitillägg leder till gällande underlag och befintlig beställning har en egen portalväg. Verifiera i avsedd miljö före omdirigering. |
| `/energy-wizard`, `/energioptimering` | `/energiguide` har kartläggning, lokalt utkast och JSON-export. Den gamla `/energioptimering` visar samma guide som `/energy-wizard`. Kampanjmålet är `/energiguide?partner=gridex` för länkar med ett enda `partner`-värde `gridex`. Guiden visar rabattvillkoret och bevarar kampanjkoden i bilrekommendationens befintliga portallänk. Utkast är bundna till respektive webbvärd. |
| `/energi` | `/foretag/flottladdning` täcker flottkontakt, planering för fastigheter och frågor om smartladdning för partner. Sidan länkar till den befintliga företagsinformationen om behörig planering. Verifiera informationssidan och de ämnesspecifika kontaktvägarna i avsedd miljö före omdirigering. |
| `/energy-wizard/planering` | `/foretag/flottladdning` länkar till den befintliga informationssidan på `https://flexexa.com/energy-wizard/planering`. Därifrån kan företag begära åtkomst via `/app/produkter`. Verifiera den kundvägen och godkänd produktåtkomst före en separat migrering. |
| `/kontakt`, `/kontakt?intresse=partner`, `/kontakt?intresse=energi` | `/laddning` länkar till `info@flexexa.com` för frågor om täckning och kompatibilitet. `/foretag/flottladdning` har en mejllänk för flottkontakt. Behåll de befintliga kontaktvägarna hos Flexexa tills deras ämnesspecifika destinationer är verifierade. |
| `/integritet`, `/elbilsabonnemang/integritet` | Flexexas webbpolicy respektive Trafexa Nordic AB:s information om tidigare intresseanmälningar. Ge båda dokumenten en verifierad adress och bevara historisk åtkomst. |
| `/cookies`, `/villkor` | Flexexas webblagring och webbplatsvillkor. Bevara dokumenten för den webbplats och appförhandsvisning de gäller. Gridex Web har egna dokument för sin webbplats och sina elavtal. |
| `/sitemap.xml`, `/robots.txt` | Behåll åtkomst per värd och uppdatera efter de enskilda ruttbytena. Flexexas robotsregler omfattar `/app`, `/admin` och `/partner`. |

Källor till erbjudanden, guidealias, företagsinformation och juridik finns i respektive sida. [Laddabonnemang och ankare](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/elbilsabonnemang/page.tsx) · [Guidealias](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/energioptimering/page.tsx) · [Företagssidan](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/energi/page.tsx) · [Gamla webbplatsvillkor](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/villkor/page.tsx) · [Gridex elavtalsvillkor](https://github.com/heke99/gridex-web/blob/28e887255d898ad70e86780dc11a9918f923b510/app/%28public%29/allmanna-villkor/page.tsx)

## Partner och publicerade API:er

| Gammal väg | Motsvarighet och krav före omdirigering |
| --- | --- |
| `/partner/gridex` | Gridex Webs motsvarande kampanjsida återanvänder erbjudandena från `/laddning`. Energiguiden öppnas på `/energiguide?partner=gridex`. Befintliga beställningar öppnas på den kända portaladressen med samma kampanjkod. Okända kampanjkoder ger 404. Läs tillbaka målsidan och båda fortsättningsvägarna i avsedd miljö före omdirigering från den gamla värden. |
| `/utvecklare`, `/utvecklare#planering` | Gridex Webs `/utvecklare` behåller `#planering`, katalogens läsdokumentation och länkar till båda publicerade OpenAPI-filerna på `www.flexexa.com`. Företagsåtkomst begärs fortsatt via `https://flexexa.com/app/produkter`. Läs tillbaka kanonisk adress, djuplänken till `#planering`, publicerade dokument och behörig produktväg i avsedd miljö före omdirigering från den gamla värden. |
| `GET /api/v1/partners/gridex/offers`, `/openapi/partner-offers-v1.json` | Behåll API-värd, CORS, felstatus och kontraktsversion. Gridex Web hämtar katalogen från `https://www.flexexa.com`. Publicerade köplänkar och villkors-PDF får använda de exakta HTTPS-ursprungen `ladda.flexexa.com` och `ladda.gridex.se` med sina fasta vägar. Ett erbjudande kan länka till köp på den nya värden och sin publicerade villkorsversion på den gamla. Inloggning och befintliga ordersökvägar använder fortsatt den kvalificerade gamla värden till separat portalverifiering. |
| `/openapi/energy-planner-v1.json`, `POST /api/v1/energy-wizard/assess`, `POST /api/v1/energy-wizard/plan`, `GET /api/v1/energy-wizard/prices` | Behåll dokumentationen och de tre publika 403-svaren medan behörig planering hanteras av sitt befintliga API. |
| `GET/POST /api/applications` | Särskild ansökningsväg för tidigare intresseflöde, med egen åtkomst och svarsmodell. Hantera eventuella kvarvarande konsumenter och historik separat från sidomdirigeringarna. |

[Godkända partnerkoder och handoff](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/domains/partner-offers/catalog.ts) · [Publik katalogrutt](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/api/v1/partners/%5Bpartner%5D/offers/route.ts) · [Utvecklarsidan](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/utvecklare/page.tsx)

## Installerad PWA och kundportal

Flexexas manifest har `id`, `start_url` och `scope` på `/` för respektive webbursprung. Manifestet nås via `/manifest.webmanifest` och länkar till `/icon-192.png` och `/icon-512.png`. `/service-worker.js` ger en statisk 503-offlinevy vid nätfel för `/`, `/ladda`, `/energi`, `/elbilsabonnemang`, `/energioptimering`, `/energy-wizard` och `/energy-wizard/planering` vid dokumentnavigering utan query. Prova gammal installerad PWA, uppdatering, start och nätbortfall före en värdändring. [Manifestet](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/manifest.ts) · [Service workern](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/public/service-worker.js)

| Värd och väg | Krav före ändring |
| --- | --- |
| Flexexa `/app` | Behåll ladddemon till dess att en ersättande väg är kvalificerad. |
| Flexexa `/app/konto`, `/app/produkter` | Behåll 307-svaren med `Cache-Control: no-store`. Med kontoförhandsvisning går vägarna till `/app/konto/oversikt` respektive `/app/konto/oversikt#produkter`. I annat fall går de till `https://ladda.flexexa.com/` respektive `https://ladda.flexexa.com/produkter`. |
| Flexexa `/app/konto/oversikt`, `/app/konto/hjalp`, `/app/konto/pilot`, `/api/kundkonto/*` | Behåll värd och autentiseringsvägar. Prova e-postkod, säker inloggning och läsbehörighet innan en separat migrering. |
| Laddportalen `/elbilsabonnemang`, `/elbilsabonnemang/flexexa`, `/elbilsabonnemang/flexexa/orderoversikt?partner=gridex`, `/elbilsabonnemang/flexexa-gridex` med eller utan `?partner=gridex` | Flexexas webb och katalog länkar till dessa erbjudande- och ordervägar på `ladda.flexexa.com`. Behåll adresserna och kontrollera kampanjkälla, produkt-ID och köpstatus vid fortsatt portalmigrering. |
| Laddportalen `/bestallningar`, `/bestallningar?order=<uuid>`, `/bestallningar?partner=gridex`, `/foretag/order`, `/historik`, `/produkter` | Behåll kundvägar och tillhörande sparade referenser. Prova samma behöriga konto, order och laddhistorik på båda värdarna före en flytt. |
| Laddportalen `/auth/callback`, `/inbjudan`, `/kop`, `/payment-return`, `/payment-cancel`, `/terms/*` och fakturalänkar | Befintlig portalvärd äger inloggning, återställning, inbjudan, betalningsretur och historiska dokument. Prova gamla och nya värdar med sandboxkonto, stödda signerade appar och webbfallback. Jämför OAuth-returer, inbjudningsfragment, dokumentversioner och betalningsreferenser. |

Flexexas kontoingångar väljer fasta portaladresser. Laddportalen äger transaktionsvägarna även när marknadssidorna flyttas. Återgång är den verifierade befintliga vägen för respektive flöde. [Flexexas kontoingång](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/app/konto/route.ts) · [Produktvägen](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/app/produkter/route.ts) · [Portalens adresser](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/lib/customer-portal-entry.ts)

## Verifierade Gridex Web-mål

`/laddning` provades lokalt vid 320, 390, 1 024 och 1 440 px. Laddningssidan visade katalogens publika priser och stängda köp. Länken till `/mina-sidor/laddning` exponeras med `GRIDEX_CHARGING_LINK_ENABLED=true`. Aktivera den med den separata kontolänkningsleveransen.

Kontaktlänken för täckning och kompatibilitet på `/laddning` verifierades i Chromium mot ett lokalt produktionsbygge vid 320, 390, 1 024 och 1 440 px. Rätt mejladress och tangentbordsfokus verifierades både med stängda köp och när testkatalogen svarade med HTTP 503. [Flexexas stöd före beställning](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/elbilsabonnemang/page.tsx#L22)

`/foretag/flottladdning` provades i Chromium mot ett lokalt produktionsbygge vid 320, 390, 1 024 och 1 440 px. Informationen för fastigheter och företag fanns i HTML-svaret. Kanonisk adress, mejllänk, adressen till planeringsinformationen och tangentbordsordningen verifierades. [Flexexas uppgifter om företagsåtkomst](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/energy-wizard/planering/page.tsx#L8)

Energiguidens och ladddemons länkar på `/laddning` verifierades i Chromium mot ett lokalt produktionsbygge vid 320, 390 och 1 440 px. Båda var synliga och hade rätt adresser och tangentbordsfokus. [Flexexas ladddemoingång](https://github.com/heke99/flexexa/blob/6d3c1870b573892cd0aabb2b0662badd0b54a629/src/app/ladda/page.tsx#L41)

`/energiguide` provades i Chromium mot ett lokalt produktionsbygge vid 320, 390 och 1 440 px. Fyra steg, tangentbordsfokus, utkast, validering och JSON-export fungerade. Guidens normaliserade profil, rekommendationer och saknade underlag överensstämde med Flexexa för 1 000 profiler. Skyddad energiplanering använder sin befintliga kundväg.

Kampanjflödet provades vid samma tre bredder. Tangentbordsnavigering, rabattvillkoret, den exakta portallänken och återgången till erbjudandena verifierades med lokala svar. Den vanliga guiden återkom efter navigering utan kampanjkod. Okända och dubbla kampanjvärden gav den vanliga guiden.

`/utvecklare` provades i Chromium mot ett lokalt produktionsbygge vid 320, 390 och 1 440 px. `#planering` fungerade vid direktbesök och med tangentbord. Länkarna till katalogen, de båda OpenAPI-filerna och Flexexas produktväg verifierades med isolerade svar. Företagsåtkomst återstår att verifiera i avsedd miljö. [Erbjudandekontrakt](https://www.flexexa.com/openapi/partner-offers-v1.json) · [Planeringskontrakt](https://www.flexexa.com/openapi/energy-planner-v1.json)

Publicera varje verifierad informationssida före omdirigeringsprovet. Kontrollera status, slutadress, kanonisk URL, viktiga ankare, kampanjlänkar och återgång. Kvalificera installerad PWA och transaktionslänkar var för sig före trafikändringar på respektive värd.
