# Gridex Laddning i Mina sidor och kundappen

Kunden verifierar sitt befintliga laddkonto med laddportalens inloggning. Gridex använder sin etablerade kundsession. En engångskod går tillbaka till samma Gridex-session efter godkännande i laddportalen. Laddplattformen läser aktuell länk, medlemsroll och produktåtkomst vid varje förfrågan. Se laddplattformens kontrakt `contracts/gridex-customer-charging-v1.md` och dess OpenAPI.

Webbvyn är `/mina-sidor/laddning`. Den visar bil, abonnemang och laddhistorik, med kontoval om flera laddkonton är behöriga. Kunden kan ta bort kopplingen. Laddhistoriken pagineras. Översikten visar de första 100 bilarna och abonnemangen. Laddportalen har de fullständiga paginerade listorna.

Appfliken **Laddning** hämtar samma privata uppgifter från `/api/mobile/customer/charging/overview` på appens befintliga kund-API-värd. Koppling och hantering av länken öppnas i Mina sidor på webben. Laddning behöver ingen verifierad elidentitet. En otillgänglig laddplattform, saknad länk och återkallad behörighet har egna kundbesked. Den etablerade inloggningshanteringen används vid ogiltig session.

## Isolerad pilot

1. Använd en separat kundwebb, laddportal och ladddatabas i sandbox. Kör laddplattformens migration `166-gridex-customer-link.sql` före API och underhållsjobb. Ge ladd-API:t Gridex Auth-utfärdaren och ett nyckel-ID med en separat slumpad 256-bitars tjänstenyckel för miljön. Nyckeln hanteras server-till-server. Ange Gridex webb-origin i laddportalens `VITE_GRIDEX_CHARGING_RETURN_ORIGIN`.
2. På den isolerade kundwebben används `GRIDEX_CHARGING_WEB_ORIGIN`, `GRIDEX_CHARGING_PORTAL_ORIGIN` och `GRIDEX_CHARGING_API_ORIGIN` för de avsedda HTTPS-origins. Sätt tjänstenyckel och nyckel-ID från samma sandbox och slå på `GRIDEX_CHARGING_LINK_ENABLED` när migrations- och autentiseringsproven har passerat.
3. Verifiera den faktiska kund-API-värden i respektive signerad iOS- och Android-version. Tillåt en verifierad installation genom `GRIDEX_MOBILE_CHARGING_BUILDS` med `platform/channel/applicationId/version/build`. `GRIDEX_MOBILE_CHARGING_ENABLED` och den listan styr om den nya fliken erbjuds. Appens etablerade API-värd och appidentitet används. Versionskontrollen styr exponering av funktionen. Session, konto och produktbehörighet verifieras separat.
4. Prova konton för laddning och båda produkter, fel konto, återkallelse, upprepat försök, samma e-post på olika identiteter och tillfälligt avbrott i ladd-API. Spara appens signerade version och revision samt sandboxmiljöns identifierare. Verifiera app- och aviseringarnas länkar separat innan de får nya ladddestinationer.
