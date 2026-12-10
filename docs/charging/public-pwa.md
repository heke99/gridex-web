# Installerbar Gridex Laddning

`GRIDEX_CHARGING_PWA_ENABLED=true` visar installationsmanifestet och registrerar service workern på `/laddning`. Flaggan är av som standard. På en kvalificerad HTTPS-värd använder kunden webbläsarens vanliga funktion för att installera eller lägga till på hemskärmen. App-ID och startadress är `/laddning` på samma ursprung. Ikonerna kommer från `public/brand/gridex-mark.svg`.

Service workern hämtar `/laddning` från nätet vid varje dokumentnavigering och använder en inbyggd offentlig reservsida vid nätfel. Reservsidan innehåller en länk för att försöka igen. Den svarar med HTTP 503 och `Cache-Control: no-store`. Andra vägar, URL:er med query, API, autentisering, resursanrop och betalportalen går över sitt vanliga nätverksflöde. Service workern använder inget Cache Storage. Befintliga installationer på den gamla Flexexa-värden behandlas i [ruttinventeringen](public-route-migration.md#installerad-pwa-och-kundportal).

## Kvalificering före aktivering

1. Kör den lokala produktionsbyggnaden på port 3140 med flaggan av. Kör `node tests/charging-pwa-browser.mjs http://127.0.0.1:3140 --disabled`. Starta samma bygge med flaggan på och kör kommandot utan `--disabled`. Sätt `CHARGING_PWA_CHROMIUM_PATH` för att välja en befintlig Chromium-installation.
2. Kontrollera installation, appikon, startadress, offlinevyn och återgång till aktuella priser på de plattformar som ska stödjas. Prova aktiv kundsession, betal- och kundportalnavigering, samt uppdaterad och gammal installerad Flexexa-PWA före eventuella ändringar av äldre adresser.
3. Vid återgång stänger du av flaggan på värden och behåller den befintliga workeradressen. När en tidigare installation tar emot uppdateringen avregistrerar den service workern. För en enhet utan nät kan den tidigare reservsidan visas tills enheten återansluter. Testa förloppet med en redan installerad app.
