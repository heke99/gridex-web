# Prova en företagsprofil

Logga in med en aktiv superadministratör och välj **White label → Testföretag**. Öppna kundvyn för Stjärna El eller Skogen Kraft och välj **Logga in som testkund**. Direktlänkarna finns på `/admin/white-label?test=stjarna` och `/admin/white-label?test=skogen` i den miljö där versionen är installerad.

Knappen startar ett lokalt kundprov. Den ger ingen kundbehörighet, skapar inga poster i företagsregistret och ändrar inte administratörens konto. Allt i provet återställs vid omladdning. Inga betalningar, laddkommandon eller mejl skickas.

## Kontrollera flödet

1. Välj **Simulera nekad betalning** och därefter **Försök igen** eller aktivera testabonnemanget direkt.
2. Anslut bilen och laddboxen. Prova 100 % till kl. 20.00. Det ska inte gå att starta om tiden är för kort.
3. Välj 80 % till kl. 07.00. Jämför direktstart och optimerat pris. Öppna **Visa priser och laddmängd** för timvärden. Planen fördelas per kvart med samma beräkning som i laddtjänsten.
4. Starta laddningen och gå fram en laddkvart i taget. Prova paus och förtida avslut eller slutför laddningen. Ladda ner testkvittot.
5. Välj **Avsluta test** för att gå tillbaka till företagen.

| Profil | Bil | Effekt | Energi vid laddbox | Energikostnad | Summa med 49 kr i exempelavgift | Varav moms |
| --- | --- | --- | --- | --- | --- | --- |
| Stjärna El | ABC123 | 11 kW | 36,67 kWh | 17,49 kr | 66,49 kr | 13,30 kr |
| Skogen Kraft | SKO234 | 7,4 kW | 36,67 kWh | 20,89 kr | 69,89 kr | 13,98 kr |

Exemplet använder ett 60 kWh-batteri, 25 % startnivå och 90 % verkningsgrad. Priserna är fiktiva och inkluderar 25 % moms. Kostnaden avrundas en gång för hela sessionen. En avbruten laddning räknar bara den levererade energin och en månadsavgift.

## Testa inloggningen i företagsportalen

Kör `npm run demo:company-portal` från [laddtjänsten](https://github.com/heke99/charging-subscription/tree/main/test/company-portal) för två separata lokala inloggningar med tillfälliga konton. Adresserna som slutar på `.example.test` fungerar bara i det lokala testet. En publicerad företagsportal använder företagets egen domän och konfigurerade inloggning.

Kör `CHARGING_FIXTURE_CHECKOUT=../charging-subscription npm run test:admin-services` från webbprojektet för att även jämföra loggor, profilfärger, namn och beräkningskod mellan projekten.
