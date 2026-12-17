# Isolerat energiprov för Android och iOS

Kör från Webs rot efter vanlig lokal installation i apps/mobile. Skriptet skapar en tillfällig Expo-app med paketnamnet `se.gridex.energytrial`. Den använder ordinarie EnergyAppShell, EnergyEditor, BatteryEditor och delad planlogik. Enbart lokala svar finns i source.ts. Trådlösa appuppdateringar och konto-API ingår inte. Använd en tom emulator eller simulator med Maestro.

```bash
root="$PWD"
app=$(bash scripts/mobile-integration/energy/prepare.sh)
cd "$app"
export EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL=true EXPO_OFFLINE=1
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/expo export --platform all
# Kör det kommando som hör till provmiljön.
./node_modules/.bin/expo run:android --variant release --no-bundler
# Alternativ på Mac med iOS-simulator
./node_modules/.bin/expo run:ios --configuration Release --no-bundler
maestro test "$root/scripts/mobile-integration/energy/journey.yaml"
```

Bygg båda plattformarna separat på maskiner med respektive SDK och förinstallerade byggberoenden. Testet nollställer endast provappens data. Det kräver platsval, avvisar för hög effekt för stugan, sparar i villan, delar och återkallar avresetid, byter till en frånkopplad bil och verifierar att tomma batterivärden stoppas. Resan provar även navigering bland 36 laddkvartar, fas och växelriktare, inmatning i sista decimalfältet, tangentbordsstängning och byte mellan alla sex flikar. Flikarna utanför Laddning har syntetiskt innehåll och extern kundservice är avstängd i provappen. Delning och sparande sker i minne. Testa även skärmläsare, tangentbord och små skärmar på enhet.

`tests/mobile-energy-journey.test.mjs` kör om samma knapptryck och kontrollerar tillstånd i komponenterna vid mobilverifiering. Pekytor, rullning, tangentbord och tillgänglighetsträd kräver fortfarande körning av Maestro. Export från Metro verifierar endast JS-paketen.

## Lokal körning på vald testenhet

Starta en tom emulator eller simulator med SDK och Maestro installerade. Från Webs rot används ett av följande kommandon. Ange emulatorns faktiska serienummer eller den startade iOS-simulatorns UDID.

```bash
bash scripts/mobile-integration/energy/run-device.sh android emulator-5554
bash scripts/mobile-integration/energy/run-device.sh ios "$SIMULATOR_UDID"
```

Skriptet avvisar fysiska enheter, bygger endast provappen och skriver ut sökvägen till JUnit-resultatet vid godkänt prov. Arbetskatalogen finns kvar under temporärkatalogen för granskning. Testet avser den lokala energiresan. En sammanhängande resa mellan flera enheter kräver dessutom en gemensam testserver.
