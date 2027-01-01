# Fullmaktsarkiv i Mina sidor

Webben och appen använder det oberoende kontraktet [poa-archive-v1.json](openapi/poa-archive-v1.json),
version `2027-01-01.2`. [Godkänd SHA-256](openapi/supplements.json) kontrolleras
mot [publicerad specifikation](https://app.gridex.se/api/v1/openapi/poa-archive-v1.json)
av `npm run api:preflight` och `npm run api:sync`. Arkivet har en egen
versionskontroll utanför det gemensamma manifestet för de tre huvudspecifikationerna.

Mina dokument visar arkivets fullmakter med verifikationsnummer, en lokal
inloggningsskyddad nedladdningslänk och sidindelning om 20 poster. Metadata märks
inte som byteverifierad innan filen hämtats. Om arkivet är otillgängligt visas ett
uttryckligt meddelande medan den vanliga dokumentlistan behålls.

Arkivet visar avtal, anläggning och de befogenheter som ingick vid signering
när de finns i svaret. Webbens lokala läsvägar är

- `GET /api/web/customer/powers-of-attorney/evidence?limit=20&cursor=...`
- `GET /api/web/customer/powers-of-attorney/evidence/{verificationReference}?format=json|pdf`

Appen läser listan med `GET /api/mobile/customer/archive?cursor=...` och hämtar PDF
med `GET /api/mobile/customer/archive/{verificationReference}`. Appens server tar
identiteten från den verifierade mobilinloggningen. Appen kontrollerar även filens
innehåll mot listans SHA-256 före delning. Den tillfälliga filen tas bort när
delningen avslutas. Externa dokumentservrar används inte för denna fil.

På webben tas identiteten alltid från verifierad serversession. Kunden kan inte välja
användare, företag eller kund via query eller formulär. OPS kontrollerar både
`customer_power_of_attorney.read` och `customer_documents.read`, aktiv
portalkoppling och ett faktiskt verifierat signerat kundintyg. Den befintliga
transporten skapar ett nytt intyg/JTI för varje försök och behåller sin gemensamma
tidsgräns, begränsade återförsök, redirectspärr och Retry-After-hantering.

Begäran valideras mot det frysta kontraktet efter att intyget skapats. JSON-svar
valideras med slutna scheman. PDF-svaret kräver rätt MIME, identisk
verifikationsreferens, dokumentets SHA-256-header och identisk kontrollsumma på
de faktiska bytesen. Läsningen är hårt begränsad till 15 MiB även utan
Content-Length. Efter komplett verifiering strömmas svaret i högst 64 KiB per
chunk med privat no-store, nosniff och ett lokalt säkert filnamn. Befintliga
supportbilagors separata gräns på 4 MiB är oförändrad.

PDF-strukturen kvalificeras av OPS innan ett lyckat PDF-svar returneras.
Webben inför ingen andra syntaxparser som skulle neka ett original som OPS
godkänner, exempelvis PDF med tillåtna inledande eller avslutande bytes.
Både listans och detaljens lokala JSON-svar skriver om dokumentlänken till
den inloggningsskyddade webbproxyn efter validering av OPS originalschema.

JSON-detaljen stöder kontrollsummejämförelse med `sha256`. Ett falskt
`submitted_sha256_matches` behålls uttryckligt. Ursprunglig IP och tid kan saknas;
de ersätts inte med aktuella värden. Referens och kontrollsumma är inte en
kryptografisk PDF-signatur eller bevis om BankID.

Ingen GET skapar fullmakt, samtycke eller PDF, och inga OPS-lagringssökvägar eller
API-nycklar lämnas till webbläsaren. Installation av OPS arkiv-/databasberoenden,
publicering av båda sidorna och det tidigare godkända verkliga kundprovet krävs
innan hela flödet kan godkännas i drift.

## Befintliga API-kunder utan webbansökan

`/aktivera-kundkonto` använder den riktiga verifierade webbinloggningen och ett
uttryckligt kundnummer. E-postadressen hämtas från Auth och måste vara bekräftad.
Den befintliga portal-sync-vägen kontrollerar samma origin, en liten request-body
och delade gränser per användare och IP. Inga användar-ID:n eller roller tas från
formuläret. Ett befintligt stabilt kundnummer får inte bytas genom aktiveringen.

Först används OPS ordinarie kundsynk med kundnummer, verifierad mejl och färskt
kundintyg. Därefter används den kanoniska externreferensen i portal-sync; endast
`linked`, `access_granted: true` och ägarrollen godtas. Kundnummer, externreferens
och mejl läses tillbaka från `/customer/me` innan den lokala profilen skrivs med
befintligt skydd mot samtidiga identitetsändringar. Återförsök behåller samma
operationsnycklar och samma ursprungliga request-body även efter lokal skrivning.
Saknad kanonisk externreferens eller motstridigt underlag kräver kundservice.

Flödet skapar ingen Auth-användare/session, webbansökan, fullmakt eller personalroll.
Det gör det möjligt att använda en befintlig OPS-kund utan att fabricera historiska
onboardingjobb. Det tidigare npm-kommandot `backfill:portal-customer` togs bort
eftersom dess skript saknades. Aktiveringen sker genom den verifierade kundsessionen.
