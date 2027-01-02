# 86. Mina sidor och mobilappen

Kunden kan nu öppna **Begär uppsägning** från ett elavtal i Mina sidor eller appen. På webben kontrolleras avtalet och anläggningen mot det inloggade kundkontot. Kunden kan ändra den föreslagna texten och behöver bekräfta vilket avtal och vilken anläggning ärendet gäller. Ett mottaget ärende ger en ärendereferens. Slutdatumet behöver fortfarande bekräftas av kundservice.

## Lokalt prov

[Det sammanhängande provet](../../tests/portal-customer-flow.test.mjs) kör webbens serverfunktioner och båda kanalernas API-hanterare i samma process. Det läser mobilens svar med appens egna funktioner och renderar avtalsvyn och ärendeformuläret på servern. Alla provuppgifter är fiktiva.

| Moment | Utfall |
| --- | --- |
| Inloggning | Webben nekar läsning före inloggning. Webbens inloggningsfunktion och mobilens klientbibliotek med appens nätverksfunktion får samma kundidentitet. |
| Avtal och förbrukning | Båda kanalerna visar samma avtal och 2,5 kWh för samma anläggning och period. Mobilen läser 14 dagars uppsägningstid. |
| Faktura | Samma fakturareferens och 125 kr inklusive 25 kr moms. Rader och tillgängliga bilagor stämmer överens. Öppning ger en ny tillfällig länk för samma fil i varje kanal. |
| Ärende | Ett ärende från mobilen återfinns i listan. Ett avtalsärende från webben kan sedan läsas i mobilen med rätt avtals- och anläggningsreferenser. |
| Flytt | Appens webblänk väljer anläggning. Två försök med samma uppgifter ger ett anrop vidare och samma kvitto. Ett obekräftat svar ligger kvar som väntande även efter ett nytt försök. |
| Uppsägning | Före ändringen saknades länken. Efteråt kräver formuläret bekräftelse, upprepad inlämning av samma försök ger ett ärende och avtalets status är fortfarande aktiv. Ingen förifylld begäran visas vid saknad anläggning eller avslutat avtal. |

I `npm run test:customer-journey` godkändes 48 befintliga och tre nya prov. Ytterligare 63 mobilprov godkändes i `mobile-gridex-consumption`, `mobile-detail-routes`, `mobile-support-writes` och `mobile-customer-resources`. Totalt godkändes 114 prov.

## API och avgränsning

- OPS har en egen väg för flyttanmälan. Mobilens API saknar en motsvarande skrivväg och kvittohistorik. Appen öppnar därför det befintliga webbflödet, där kunden måste vara inloggad.
- I det granskade kund-API:t saknas en särskild åtgärd för uppsägning av elavtal med bindande slutdatum och eget kvitto. Begäran går via kundservice i kategorin avtal. Den ändrar inte avtalet och startar ingen flytt.
- Inloggningstjänsten, lagringen och OPS-svaren är simulerade lokalt. Provet omfattar varken drift, ett separat OPS-system, verklig filhämtning, utskick eller en mobil enhet. Appens länkar och svarstolkning provas utan enhetens webbläsare eller tangentbord.
