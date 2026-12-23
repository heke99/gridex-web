# Signerad Gridex El-app och prov på telefon

Kör kommandona med Node 22 från projektroten. Använd en ren arbetskopia, EAS CLI
och en behörig inloggning i rätt EAS-projekt. Byggprofilerna gäller Gridex El.
En [fristående partnerapp](portable-optimizer.md) behöver sitt eget projekt,
app-id och egen signering. Startprovet nedan fungerar med dess egna app-id.

## Byggförberedelser

* Använd `preview` för `internal` och `production` för `store`. Ange
  [appens publika inställningar](../../apps/mobile/README.md#native-build-profiles)
  både lokalt och i motsvarande EAS-miljö. Kontrollera kund-API, Auth, webblänkar,
  version, app-id och uppdateringskanal mot releasen.
* `GRIDEX_OTA_CERTIFICATE` pekar på ett **publikt** X.509-certifikat i PEM-format.
  `GRIDEX_OTA_CERT_SHA256` kommer från den godkända certifikatposten. Använd
  exempelvis ett spårat publikt certifikat med filändelsen `.crt` eftersom
  projektet ignorerar `.pem`. Låt den privata signeringsnyckeln stanna i
  signeringstjänsten.
* Om push används behöver Android `GRIDEX_ANDROID_GOOGLE_SERVICES_JSON` med
  sökväg till Firebase-appens klientfil för rätt paketnamn. Tillhandahåll
  filen lokalt och som EAS-filvariabel i respektive miljö. Kontrollera att
  filerna finns vid utvärderingen av appkonfigurationen. FCM-serverns
  tjänstekonto ska aldrig ingå i klientbygget. Verifiera APNs, FCM och
  Expo-projektets kopplingar i avsändartjänsten.
* Kontrollera att EAS har rätt befintliga Android-nyckel, Apple-team,
  distributionscertifikat och profiler. Vid ad hoc-distribution ska iPhone
  finnas i profilen. Kontrollera rätt app i App Store Connect och Play Console.

Kör lokalt med miljön för respektive profil. Den första raden kontrollerar
båda plattformarna utan uppladdning. Den andra skickar ett byggjobb till EAS
som kan förbruka byggkrediter. Kommandot publicerar ingenting i butikerna.

```sh
node scripts/check-mobile-release.mjs internal
(cd apps/mobile && eas build --profile internal --platform all --non-interactive --freeze-credentials)
```

Byt miljö till produktion när testbygget har kvalificerats.

```sh
node scripts/check-mobile-release.mjs store
(cd apps/mobile && eas build --profile store --platform all --non-interactive --freeze-credentials)
```

Spara EAS-bygg-id, källrevision, version, tilldelade byggnummer, signeringsidentitet
och runtime per plattform. Verifiera den exporterade IPA-filens signatur, Apple-team,
profil och rättigheter på Mac. Kontrollera Android-paketets signatur och
app-id. Prova butikskandidaterna via TestFlight respektive Plays interna testspår.
En AAB är avsedd för Play. En lokalt genererad Expo-utvecklingsapp med
`se.gridex.el.dev` kan inte användas som distributionsbevis.

## Startprov på dedikerad testtelefon

Installera avsedd version i förväg. Lås upp telefonen och håll den i förgrunden.
Ange `GRIDEX_APP_VERSION` och `GRIDEX_TEST_DEVICE_ID` i skalet för varje prov.
Använd det byggnummer som EAS tilldelade. Startprovet öppnar den installerade
appen, som därför kan kontakta sitt konfigurerade API. Det skriver inga testdata,
installerar ingenting och återställer inte telefonen.

* **Android** kräver USB-anslutning, godkänd USB-felsökning, `adb` och
  `apksigner` i PATH. Använd serienumret från `adb devices -l`,
  `GRIDEX_ANDROID_APPLICATION_ID`, `GRIDEX_ANDROID_VERSION_CODE` och
  `GRIDEX_ANDROID_SIGNER_SHA256`. För en installation från Play gäller Play App
  Signing-certifikatet. För en intern APK gäller dess faktiska distributionscertifikat.
  Provet hämtar baspaketet till en tillfällig katalog, verifierar signaturen,
  startar appen och kontrollerar att den visas efter fem sekunder.
* **iPhone** kräver Mac med Xcode och en parkopplad iPhone med utvecklarläge.
  Använd identifieraren från `xcrun devicectl list devices` samt
  `GRIDEX_IOS_BUNDLE_IDENTIFIER` och `GRIDEX_IOS_BUILD_NUMBER`. Provet kontrollerar
  den installerade versionen och att processen lever efter fem sekunder.
  Apples signeringsidentitet måste kontrolleras separat.

```sh
node scripts/mobile-device-smoke.mjs android
node scripts/mobile-device-smoke.mjs ios
```

Spara endast JSON-resultatet från respektive körning i releaseunderlaget.
Vid saknade verktyg eller oväntade enhetssvar avbryts provet. Kontrollera då
verktygsversion och anslutning. Regressionstesterna i
`node --test tests/mobile-device-smoke.test.mjs` använder simulerade verktygssvar.

## Kundresa på varje kvalificerad version

Använd fiktiva kunder, simulerade bilar och laddboxar och endast Stripe Test.
Dokumentera utfall per plattform, OS-version, bygge och företag utan personuppgifter.

1. Öppna appen från startsidan och via verifierade länkar. Kontrollera namn,
   logga, kundservice, integritet och lösenordsåterställning för rätt företag.
2. Logga in, gå till bakgrunden, återgå, bryt nätet och återanslut. Verifiera
   att utloggning och byte av testkonto stänger tidigare kundvyer.
3. Prova respektive produkts tillgängliga funktioner. Jämför laddplan,
   mätvärden, pris, moms och faktura mot simulerade underlag. Bekräfta att
   ett annat företags konto och bil aldrig visas.
4. Kontrollera aviseringar, nekad behörighet, återkallelse, uppdatering och
   återgång på samma bygge enligt [appens provplan](../../apps/mobile/README.md#compatible-ota-updates).
5. Spärra utrullning vid avvikelse eller saknat prov. Ett lyckat startprov
   lämnar `customerJourneyVerified` som `false`.
