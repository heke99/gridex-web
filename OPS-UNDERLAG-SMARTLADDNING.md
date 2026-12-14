# Separat underlag för Gridex Ops · 14 december 2026

Förslag för en kommande leverans. Inga ändringar i Ops ingår i laddpiloten.

1. Prova kundens befintliga läsgränssnitt med två bostäder i SE3, en med fastpris och en med kvartspris. Byt ordning i svaret. Vid saknad koppling ska priset visas som okänt. Ansökan, fullmakt, adress och elområde räcker inte för generell matchning.
2. Avtalsraden behöver samma publika facility_reference som anläggningslistan. Leverera också contract_reference, konsumtion eller produktion, bekräftad leveransperiod, exakt avtalstyp, prisområde, avtalsversion och prisrevision. Använd giltighet vid tidpunkten för varje kvart. Bevara historik vid flytt och avtalsbyte.
3. Verifiera om en befintlig tjänst kan lämna periodiserat elhandelspris för just detta avtal. Om det saknas, föreslås ett versionerat läsanrop för anläggning och tidsintervall. Uppge valuta, enhet, momsgrund, påslag, inkluderade rörliga delar, källa, preliminärt eller fastställt pris och tidsstämpel. Saknat pris får aldrig bli noll. Offert, publik spotserie och portföljhistorik är separata underlag.
4. Tillåt månadsvärden och fasta giltighetsintervall. Testa negativ kvart, rättad portföljmånad, solproduktion, överlappande avtal, uteblivet pris och 92/96/100 kvartar. Skilj på fast avgift, skatt, nät, laddkredit och elhandel. Stäm av mot stängd fakturaperiod.
5. Behåll företags- och kundavgränsning, publicera OpenAPI och kontraktstester med kompatibel version. Kontrollera även att Web tar emot och lagrar kopplingen, äldre webbversioner saknar fältet i visningen. Släpp per produkt efter godkänd avstämning.

Leveransbeviset ska visa rätt anläggning, avtal och pris före och efter en rättelse i båda klienterna. Inga bilkommandon, styrmandat, batteriprofiler, scheman eller nya Ediel-flöden hör till detta tillägg. Laddkunder utan Gridex-elavtal fortsätter med eget pris eller referens.
