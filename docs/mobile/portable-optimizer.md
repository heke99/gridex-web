# Smartladdning för partner

Varianten `charging-optimizer` innehåller en Expo-app och en React-komponent för en inloggad webbplats. Båda delar formulärlogik, beräkningssvar och visning av laddpass. Förslaget skickar inga kommandon. Partnern ansvarar för sin kundtjänst, inloggning, koppling till laddtjänsten och publicering.

## Byggprofiler för företagsappen

En export med `company` innehåller ett separat `apps/mobile/eas.json`. Profilen `internal` gäller interna prov och `store` butikspaket. Appen hämtar inga trådlösa koduppdateringar. Koppla ett eget EAS-projekt per app och ange dess publika UUID i `PARTNER_EAS_PROJECT_ID` lokalt och i motsvarande byggmiljö. Kontrollera projekt, företagskonto, app-id, inloggning och API före bygge. Använd företagets rättigheter och befintliga distributionsnycklar i EAS. Inga nycklar eller produktionskonton följer med exporten.

## Skapa ett eget paket

För ett företag i white label-registret använder du mallen `docs/mobile/optimizer.company.example.json`.
Kopiera fälten i `company` från företagets profil och välj ett eget app-id och URL-schema.
Använd en offentlig, beständig PNG- eller JPEG-logga över HTTPS. Om bilden inte kan hämtas visas namnet.
Mörka accentfärger anpassas för läsbarhet i appens mörka tema. Loggan ändras inte.
Varje företag får en separat appkonfiguration och lokal sessionslagring. Efter en profiländring behöver mobilpaketet byggas om.

```sh
node scripts/export-mobile-app.mjs ../partnerapp docs/mobile/optimizer.company.example.json --icon ./foretagsikon.png
```

Välj företagets godkända, kvadratiska PNG för ikonen på telefonens hemskärm. Använd helst 1 024 × 1 024 pixlar med heltäckande bakgrund. Exporten lägger bilden i appen och tar med dess kontrollsumma i filförteckningen. Profilens `logoUrl` gäller loggan inne i appen. Utelämna `--icon` för en källkodsmall utan ikon. Kontrollera ikonen på båda plattformarna inför distribution.

`host` är företagets domän utan protokoll eller sökväg. Företagsportalen använder `/auth/recovery` för återställning med `VITE_PASSWORD_RECOVERY_ENABLED=true`. Sidan `/konto` visar medlemskapet. Saknat medlemskap hanteras via företagets kundservice.
`accountId` är företagets laddkonto. Mobilappen frågar efter just det kontot och erbjuder ingen växling till andra konton. Ett personligt laddkonto kan inte användas som företagskonto.
Servern kontrollerar kundens medlemskap och varje begäran om åtkomst. Den exporterade konfigurationen innehåller endast publika uppgifter.

Kopiera `docs/mobile/optimizer.example.json` i Gridex Web och byt namn, färger, supportadress, varumärkes-id, app-id och URL-schema. Ge varje installation en egen identitet och en egen konfiguration. Kör från källprojektet med Node 22.

```sh
node scripts/export-mobile-app.mjs ../partnerapp docs/mobile/optimizer.example.json
cd ../partnerapp/apps/mobile
npm ci --workspaces=false
npm run typecheck
npm run export:android
npx expo export --platform ios --output-dir dist-ios
```

Varje export kräver en ny katalog utanför källprojektet. Utan variant behålls den vanliga kundappen. Paketets `source-manifest.json` listar filerna. Exempelprofilen använder en reserverad exempeldomän. Ersätt den före distribution.

## Mobil

Ange egna publika värden för `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` och `EXPO_PUBLIC_CUSTOMER_API_URL`. För en fristående profil utan `company` används `EXPO_PUBLIC_CONTRACT_WEB_ORIGIN` för återställning av lösenord och koppling av laddkonto via webbplatsens `/login/forgot-password` och `/mina-sidor/laddning`. Adresserna ska vara HTTPS-ursprung utan sökväg. Kund-API har som standard prefixet `/api/mobile/customer`. Det kan bytas med `EXPO_PUBLIC_CUSTOMER_API_PATH`. Det separata konfigurationsanropet använder alltid `/api/mobile/config`.

Appen behöver en aktiv konfiguration enligt `packages/mobile-foundation/src/mobileConfig.ts`, med `charging: "available"` och `chargingModules: { version: 1, planning: true }`. Den döljer redigeraren vid paus, konfigurationsfel eller obligatorisk uppdatering. Utloggning är fortfarande tillgänglig. Övriga kundvyer, abonnemangsköp, fakturor, familjedelning och batteriprov ingår inte i den här vyn. Delade källfiler innehåller även andra kundfunktioner. Paketet är avsett för intern integration och kräver en genomgång före extern källkodsdistribution.

Vid anslutning till Gridex måste bygget ange `EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL=preview` eller `store`. Ange även egna byggnummer i appkonfigurationen inför distribution. Den installerade appen skickar automatiskt `X-Gridex-App` med plattform, kanal, app-id, version, byggnummer och OS-version. Servern behöver godkänna kombinationen av de första fem fälten i `GRIDEX_MOBILE_CHARGING_BUILDS` och ha `GRIDEX_MOBILE_CHARGING_ENABLED=true`. Svar på konfigurationsanrop för registrerade installationer ska vara privata och inte cachelagras. Ett anonymt anrop utan installationsuppgifter kan inte visa om laddning är aktiverad för ett specifikt bygge.

## Webb

Använd React 19 och Tailwind CSS 4. Inkludera `packages/charging-optimizer` i Tailwinds källor. Behåll mappstrukturen för `packages/mobile-foundation`. Importera komponenten i en klientkomponent. Använd en validerad profil från `defineMobileBrand` eller samma `activeBrand` som mobilappen.

```tsx
import { ChargingOptimizer } from './packages/charging-optimizer/ChargingOptimizer'
import { activeBrand, activeCompany } from './apps/mobile/brands/active.mjs'

<ChargingOptimizer brand={activeBrand} company={activeCompany} account={account.id} cars={cars}
  access={account.energyAccess ?? 'none'} call={requestPlan} />
```

Värdappen tillhandahåller inloggning, kontoväljare, sidindelad lista med bilar och `requestPlan(input, signal)` som returnerar själva värdet av `data.charging`. Avmontera komponenten vid utloggning, byte av användare eller spärr. Låt servern verifiera åtkomst till konto och bil på varje anrop.

## Tjänstekontrakt

Exempelservern i `packages/customer-backend` visar hur vanliga kunduppgifter läses. Laddning kräver en riktig anslutning till en partneranpassad laddtjänst. Kunddata, produktbehörigheter, driftsmiljö och nycklar följer inte med. Ett varumärkes-id styr enbart presentationen och avgränsar lokal lagring.

* Hämta konton och bilar med `GET /charging/overview` under kundprefixet enligt `charging.openapi.json`. Kontots `energyAccess` måste vara `plan` för redigering eller `next` för att enbart läsa en tilldelad avresa. Okänt eller saknat läge stänger planeringen.
* Skicka `POST /charging/plan` som JSON, högst 2048 byte, med kundens verifierade session. Pilotoperationen beskrivs här separat från OpenAPI för läsanropen. Kroppen har `apiVersion: 2`, `account`, `vehicle` och `action`. Grunderna är `load`, `preview`, `save` och `clear`. `save` och `clear` ska kontrollera den senast lästa versionen och öka den exakt en gång. Vid konflikt måste kunden hämta om schemat. Förarrollen använder enbart `nextDeparture` med gällande tilldelning.
* Mobilen läser svar i `{data:{charging:...}}`. Följ `body`, `decode` och `Preview` i `packages/mobile-foundation/src/energyPlan.ts`. Skicka samma konto och bil i svaret. Prognoser har `execution: "not_dispatched"`. Tider anges i Unix-millisekunder, energi i kWh, effekt i kW, priser i öre/kWh och kostnad i kronor. Okänt pris ska vara null. Spot är en referens exklusive moms, nät och påslag.
* Vid Gridex-integration krävs godkänd kontokoppling, aktiv laddprodukt, laddplanering i båda tjänsterna och databasstöd för scheman. Aktivering av delade avresetider är separat. Signering och operatörsbehörigheter stannar på servern.
* Verifiera med två isolerade partnerkonton, återkallad länk, dubbla sparförsök, gammal version, återgång från bakgrundsläge, förlorad nätanslutning och utloggning på signerade enheter före lansering.

## Två fiktiva företag i samma prov

Testprofilerna för Stjärna El och Skogen Kraft finns i laddtjänstens katalog
[`test/company-portal/companies`](https://github.com/heke99/charging-subscription/tree/main/test/company-portal/companies).
Använd samma profil och ikon för webben och mobilappen. Med båda projekten i samma överordnade katalog kan du exportera de två apparna från Gridex Web.

```bash
output="$(mktemp -d)"
for org in stjarna skogen; do
  company="../charging-subscription/test/company-portal/companies/$org"
  node scripts/export-mobile-app.mjs "$output/$org" "$company/mobilprofil.json" --icon "$company/logo.png"
done
```

Varje export innehåller en egen appidentitet, logotyp, webbadress och ett fast laddkonto. Testprofilerna använder reserverade domännamn. Kör laddtjänstens lokala prov för att se inloggning och lösenordsbyte med båda medlemskapen. Inga företag publiceras i produktionsregistret.
