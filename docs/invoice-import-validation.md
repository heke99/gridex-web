# Validering av webbens fakturaimport

`POST /api/integrations/invoices` kräver den befintliga integrationsnyckeln före inläsning av body. Förfrågan ska ha `Content-Type: application/json`, vara ett JSON-objekt och rymmas inom 256 KiB. Den gemensamma läsgränsen har tolv sekunders deadline. Tjänsteanrop använder befintlig headerautentisering och kräver ingen webbläsar-origin.

`providerKey` och `externalInvoiceRef` är obligatoriska. Belopp anges som ändliga tal eller decimalsträngar med högst två decimaler och ett absolut värde under `1 000 000 000 000`. Strängar kan ha decimalpunkt eller decimalkomma och tusentalsgrupper separerade med mellanslag, hårt mellanslag eller smalt hårt mellanslag. Noll, negativa kreditbelopp och `1 234,56` är giltiga. En ny faktura kräver totalbelopp och får noll i moms om uppgiften utelämnas. En uppdatering behåller tidigare värden för utelämnade belopp.

Tillhandahållna datum valideras före kund-, faktura- och synkloggsskrivningar. Ogiltiga typer, oläsbara datum och omöjliga ISO-kalenderdatum som `2026-02-30` ger400. Valfria utelämnade datum förblir tomma. Giltiga skottdagar accepteras.

Importen svarar med `401` eller `403` vid felaktig integrationsautentisering, `400` vid ogiltiga indata, `413` vid för stor body, `415` vid fel innehållstyp och `408` när body överskrider tidsgränsen. Matchning mot befintlig kund, fakturauppdatering, eventuell väntande OPS-projektion och kvitto skrivs i en transaktion. Kundens kontaktuppgifter uppdateras via profilflödet.

Kör `npm run test:invoice-intake` för tester av den verkliga routen och importören med isolerad databasgräns. Proven gör inga externa skrivningar.
