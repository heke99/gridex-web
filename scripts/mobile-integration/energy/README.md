# Isolerat energiprov för Android och iOS

Kör från Webs rot efter vanlig lokal installation i apps/mobile. Skriptet skapar en tillfällig Expo-app med paketnamnet `se.gridex.energytrial`. Den använder ordinarie EnergyEditor, BatteryEditor och delad planlogik. Enbart lokala svar finns i source.ts. Trådlösa appuppdateringar och konto-API ingår inte. Använd en tom emulator eller simulator med Maestro.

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

Bygg båda plattformarna separat på maskiner med respektive SDK och förinstallerade byggberoenden. Testet nollställer endast provappens data. Det kräver platsval, avvisar för hög effekt för stugan, sparar i villan, delar och återkallar avresetid, byter till en frånkopplad bil och verifierar att tomma batterivärden stoppas. Delning och sparande sker i minne. Testa även skärmläsare, tangentbord och små skärmar på enhet.

`tests/mobile-energy-journey.test.mjs` kör om samma knapptryck och kontrollerar tillstånd i komponenterna vid mobilverifiering. Pekytor, rullning, tangentbord och tillgänglighetsträd kräver fortfarande körning av Maestro. Export från Metro verifierar endast JS-paketen.
