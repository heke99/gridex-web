# Gridex Laddning på webben

Gridex Web använder samma mörka ytor, turkosa länkfärg och Geist-typografi som Flexexas omprofilering i [PR #89](https://github.com/heke99/flexexa/pull/89), med laddbilden från revisionen `6d3c187`. Kundnamnen är Gridex Laddning, Gridex Laddabonnemang och Gridex El + Laddning. Produkt-ID:n och historiska dokumentlänkar tillhör laddplattformen.

Priser, moms, köpstatus och villkorsversion hämtas från [partnerkatalogen](https://www.flexexa.com/api/v1/partners/gridex/offers). Laddvillkor länkas till exakt publicerad PDF. Avtalsparten för laddning är Trafexa Nordic AB. Gridex El AB fakturerar sitt elavtal separat. Vid saknad eller ogiltig publicering får kunden ett tillfälligt felbesked i erbjudandeavsnittet.

## Publika vägar

| Befintlig Flexexa-väg | Gridex-väg | Återstående innan omdirigering |
| --- | --- | --- |
| `/ladda`, `/elbilsabonnemang` | `/laddning` | Verifiera Gridex-sidan i avsedd webbmiljö inklusive katalog och portal. |
| `/partner/gridex` | `/laddning` | Verifiera kampanjparametrar och källmätning per länk. |
| `/energy-wizard` | `/energiguide` | Verifiera den flyttade kartläggningen i avsedd webbmiljö och dokumentera eventuell kampanjhantering. |
| `/energi`, `/energioptimering`, `/energy-wizard/planering` | Innehållsinventering pågår | Matcha publikt innehåll och bevara skyddade planeringsresor. |
| `/kontakt`, övriga `/partner/*`, `/utvecklare` | `/foretag/flottladdning` för flottkontakt. Övriga destinationer återstår. | Kontrollera kontaktväg och inventera varje partner- och utvecklarlänk. |
| `/app`, `/app/konto/*` | Befintlig origin används under övergången. | Prova redan installerad PWA, offlinevy och skyddade vägar. |
| `/cookies`, `/integritet`, `/villkor`, `/elbilsabonnemang/integritet` | Dokument från respektive ansvarigt bolag. | Verifiera policy och utställare per rutt. |

## Energiguiden

Den publika kartläggningen från [Flexexa PR #89](https://github.com/heke99/flexexa/pull/89), version `flexexa-energy-profile-2026-11-12-v1`, körs på `/energiguide`. Guiden använder samma profilfält och rekommendationsregler. Rekommendationslänkarna går till motsvarande publika Gridex-sidor. Svaren bearbetas i webbläsaren och sammanfattningen kan laddas ned som JSON. Skyddad energiplanering ligger på befintlig kundväg.

## Portalens länkar

Kontoinloggning och lösenordsåterställning, `/auth/callback`, `/inbjudan`, `/kop`, `/bestallningar`, `/payment-return`, `/payment-cancel`, `/terms/*` och fakturalänkar ligger kvar på befintlig portalvärd tills äldre länkar har kvalificerats. För kommande `ladda.gridex.se` provas länkarna på båda värdarna med sandboxkonto, stödda signerade appar och webbfallback. Jämför OAuth-returer, inbjudningsfragment, dokumentversioner, betalningsreferenser och redan installerade PWA:er. Återgång är den verifierade befintliga vägen för respektive flöde.
