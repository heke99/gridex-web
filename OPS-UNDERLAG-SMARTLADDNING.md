# Separat underlag för Gridex Ops · 14 december 2026

Förslag för en kommande leverans. Inga ändringar i Ops ingår i laddpiloten.

1. Prova kundens befintliga läsgränssnitt med två bostäder i SE3, en med fastpris och en med kvartspris. Byt ordning i svaret. Vid saknad koppling ska priset visas som okänt. Ansökan, fullmakt, adress och elområde räcker inte för generell matchning.
2. Avtalsraden behöver samma publika facility_reference som anläggningslistan. Leverera också contract_reference, konsumtion eller produktion, bekräftad leveransperiod, exakt avtalstyp, prisområde, avtalsversion och prisrevision. Använd giltighet vid tidpunkten för varje kvart. Bevara historik vid flytt och avtalsbyte.
3. Verifiera om en befintlig tjänst kan lämna periodiserat elhandelspris för just detta avtal. Om det saknas, föreslås ett versionerat läsanrop för anläggning och tidsintervall. Uppge valuta, enhet, momsgrund, påslag, inkluderade rörliga delar, källa, preliminärt eller fastställt pris och tidsstämpel. Saknat pris får aldrig bli noll. Offert, publik spotserie och portföljhistorik är separata underlag.
4. Tillåt månadsvärden och fasta giltighetsintervall. Testa negativ kvart, rättad portföljmånad, solproduktion, överlappande avtal, uteblivet pris och 92/96/100 kvartar. Skilj på fast avgift, skatt, nät, laddkredit och elhandel. Stäm av mot stängd fakturaperiod.
5. Behåll företags- och kundavgränsning, publicera OpenAPI och kontraktstester med kompatibel version. Kontrollera även att Web tar emot och lagrar kopplingen, äldre webbversioner saknar fältet i visningen. Släpp per produkt efter godkänd avstämning.

Leveransbeviset ska visa rätt anläggning, avtal och pris före och efter en rättelse i båda klienterna. Inga bilkommandon, styrmandat, batteriprofiler, scheman eller nya Ediel-flöden hör till detta tillägg. Laddkunder utan Gridex-elavtal fortsätter med eget pris eller referens.

## Verifierad lokal mappning i Web

Avläst i Web, utan åtkomst till Ops. Kontraktets dokumentversion är 2026-12-10.1 och runtimeversionen 2026-10-09.1. `lib/customerPortal/service.ts` kräver i mapOpsContract en kanonisk contract_reference och bevarar projection.facilityReference. mapOpsSite kräver facility_reference och exponerar site_reference. Detaljläsningen filtrerar på referens. `lib/customerPortal/contractProjection.ts` bevarar begränsade prisfält. Den äldre uppgiften om en helt borttappad länk gäller alltså inte hela denna gren. Verklig täckning i leveransdata är obekräftad.

Föreslagen läsmodell för elhandel v2. Alla exempel är syntetiska. Ägare avser föreslaget sakansvar. Varje rad är ett separat kontraktsprov.

| Fält och exempel | Belägg och lucka i Web | Ägare och felprov |
|---|---|---|
| account A, facility_reference F1, contract_reference K1 | Laddkonto och elhandelskund är olika identiteter. Publika referenser finns i service.ts. Korsreferens per behörig kund är obekräftad. | Kunddata. Vid saknad länk eller två träffar blir priset okänt. Byt ordning på F1 och F2 i SE3. |
| direction consumption, area SE3, kind fixed | Projektionen tar energy_direction, price_area, contract_type. Historisk giltighet obekräftad. | Avtal. Produktion och områdesbyte mitt i perioden måste avgränsas. |
| validFrom 2026-12-01T00:00:00Z, validTo 2027-01-01T00:00:00Z | Start och slut finns som datum men exakt kvart och bekräftad leverans är obekräftade. | Avtal. Pröva avtalsslut, överlapp, flytt och båda tidsomställningarna. Ingen extrapolering. |
| contractVersion 3, priceRevision 2, priceStatus corrected | price_plan_version_id och contract_price_snapshot_id sätts till null i mapOpsContract. signature_snapshot_sha256 är inget prisbesked. | Prissättning. Behåll tidigare revision. Avvisa tvetydiga revisioner, visa rättelsen och dess tid. |
| priceSource synthetic, retrievedAt 2026-12-03T08:00:00Z | Projektionen saknar periodiserad källa och hämtningstid. | Prissättning. Prov med utebliven källa, preliminär månad och fastställd månad. |
| currency SEK, unit ore/kWh, microOre 112000000 | fixed_price_ore_per_kwh finns, ingen komplett serie per leveranskvart har verifierats. | Elhandel. Ge null med orsak vid fel valuta eller enhet. Prova −50, 0 och lucka separat. |
| vatIncluded true, vatRate 0.25, markup 2000000 mikroöre, includedComponents [energy,vat,markup] | markup_ore_per_kwh, variable_fee_ore_per_kwh och monthly_fee_sek finns. Momsgrund och redan ingående delar är obekräftade. | Ekonomi. Avvisa oklar moms, räkna påslag en gång. Håll nät, skatt, effekt, fasta avgifter, abonnemang och krediter utanför. |
| measuredWh 4500, measurementQuality validated, measurementRevision 4 | Hushållsmätning identifierar inte bilen. Boxens mätpunkt, epok, resurs och pass ägs av Laddning. | Mätning. Byt mätare och prova lokal sol. En sessionssumma räcker inte för uppmätt kvart eller nätkostnad. |
| plannedCost 5.04, measuredEnergyCost 5.04, invoiceAmount null | Klienterna har prognos. Fakturaregel och fakturarad per kvart är obekräftade. | Ekonomi. Stäm av stängd månad separat per produkt och prisrevision. Lämna fakturabelopp okänt tills dess. |

Föreslagen OpenAPI-operation är GET /v2/customer/facilities/{facility_reference}/retail-prices med from, to och cursor. Härled kund från verifierad session. Returnera endast kundens perioder med fälten ovan, priceStatus och reason per lucka. Använd halvöppna UTC-intervall. Leveransmånad följer Stockholm. Behåll v1 separat. Kontrollera 403 för fel kund, 400 för ogiltig period och oförändrad sida under paginering med bunden revision. Provdata för F1 fast och F2 kvart ligger i Laddnings test/energy-retail.test.mjs. Verifiera varje produkts fakturafacit innan köp, hemersättning eller krediter tillåts. Eget pris, spotreferens, veckomall, engångstid och manuella batteriförslag kräver ingen ny elhandelsläsning.
