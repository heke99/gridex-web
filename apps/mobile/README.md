# Gridex customer mobile app

The native app lives in gridex-web alongside the existing website/support app.
Public branding is separate from portable types/layout and provider adapters.
Gridex reuses its existing Supabase project/accounts; canonical energy records
remain in OPS, reached only through the tenant backend. No second mobile
production database or customer copy is created.

## Local development

In apps/mobile run `npm ci --workspaces=false`, `npm run typecheck` and
`npm start`. Native dependencies are isolated from the website's React version.
A native development build is needed to exercise SecureStore on a real device;
Hermes exports alone are not installable signed apps. Local and simulator builds default to OTA disabled.

The shell uses SafeAreaProvider/insets and iOS keyboard insets. iOS text fields
share an explicit keyboard-dismiss accessory, including phone-pad and multiline
support input. SecureStore uses the unlocked-device-only keychain class; no app
biometric prompt is implemented, so no unused Face ID permission is requested.

Public build configuration:

- EXPO_PUBLIC_SUPABASE_URL: the existing Gridex tenant Auth project.
- EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishable/anon key only.
- EXPO_PUBLIC_CUSTOMER_API_URL: HTTPS tenant backend origin.
- EXPO_PUBLIC_CONTRACT_WEB_ORIGIN: optional HTTPS customer website origin for
  recovery/contracts/support handoffs when the API is hosted separately.
  Required in signed builds using `EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN`; set it
  to the customer website origin configured as `GRIDEX_CHARGING_WEB_ORIGIN`.
- EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL: `store` for the public store or
  `preview` for TestFlight or Play testing. Leave it empty for development.

Never embed OPS credentials, service-role keys, secrets or customer data. The
adapter rejects secret/service-role keys and shares one SDK instance per brand.

## Native build profiles

`eas.json` separates the iOS simulator, signed internal device testing and store
distribution. The `internal` profile uses the `preview` environment and OTA
channel. The `store` profile uses the `production` environment and can supply
the TestFlight candidate for the existing App Store Connect app. Both signed
profiles request centralized, incrementing build numbers from the linked EAS
project.

See the [physical device and signed build procedure](../../docs/mobile/device-release.md).
The Android internal package is an APK. Android store builds use an app bundle.
Both profiles use existing credentials managed by EAS.

Configure `GRIDEX_EAS_PROJECT_ID`, `GRIDEX_APP_VERSION`, `GRIDEX_APP_SCHEME` and
the existing store application's `GRIDEX_IOS_BUNDLE_IDENTIFIER` or
`GRIDEX_ANDROID_APPLICATION_ID` in the signed build environment. The profile
sets `EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL`. Keep the simulator's development
identity separate from signed distribution. The distribution identifier,
signing team and actual assigned build number must agree with App Store Connect
or Play Console and with the signed release manifest.

## Current customer features

- Login, SecureStore-backed sessions, foreground refresh and background privacy.
  Storage uses Unicode-safe chunks, a generation manifest and serialized writes;
  there is no plaintext fallback. Stored sessions alone never authorize reads.
- Password recovery handoff to the existing tenant website's verified flow.
- Independent contracts, sites and invoice lists, with explicit missing values.
- Invoice details, period/dates and line items from the actual OPS
  data.invoice/data.lines/data.documents envelope. No mobile recalculation of
  authoritative totals; credits and zero amounts are retained.
- Invoice document opening: every click rechecks Auth and rereads that customer's
  invoice. Only a document attached to that invoice can yield an existing approved
  HTTPS provider link. The app opens it externally without forwarding the API
  bearer token. Logout/background invalidates pending external navigation.
- Customer support list, case detail, public messages, new-case form and replies.
  Staff identity/internal notes are not forwarded. Case continuation uses OPS
  cursors, with deduplication when another page is loaded. Uncertain writes retain
  the same attempt key for the same user/content while this app process survives.

Retry and foreground restore preserve the selected invoice/case. Temporary Auth
refresh/network failures retain the encrypted session for recovery while customer
rows/details remain hidden. Definitive invalid/revoked sessions are cleared.
Logout removes the saved session even without network. It is recorded before it
starts, so an interrupted logout is completed at the next start before the session is read.
Resource failures are independent, so unavailable invoices do not block site/support views.

Profile phone edits, notification read status, customer documents, powers of
attorney and legal acceptances use the same verified customer boundary.
Consumption uses the published consumption contract. Without verified delivery
windows or current meter revisions the app shows an unavailable state.
The Gridex archive uses authenticated routes under `/api/mobile/customer/archive`.
It verifies the reference and SHA-256 before opening the native share sheet,
then removes the temporary file. This requires a new native build containing
`expo-file-system` and `expo-sharing`. Never roll these changes out to an older
binary through an incompatible OTA update.

## Server configuration and safety

All mobile routes default to disabled. `GRIDEX_MOBILE_API_ENABLED=true` is for a
qualified test environment first. They verify the bearer with the existing Auth,
read only the subject-filtered user-RLS profile, and call the canonical OPS
customer API with that verified identity. No cookie fallback or client-provided
customer-number override is accepted. Responses are private/no-store.

For document opening set `GRIDEX_MOBILE_DOCUMENT_ORIGINS` server-side to a
comma-separated list of explicitly approved HTTPS origins. The default is empty,
so links remain unavailable. Origin entries must have no path, query, fragment or
credentials. Verify the provider's real link access/expiry behavior in staging.
The backend does not fetch or proxy arbitrary URLs and never appends API tokens.

## Push delivery

Set `EXPO_PUBLIC_GRIDEX_PUSH_PROJECT_ID` to the Expo project UUID for the
signed build and set `EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL` to its distribution
channel. Android uses the `gridex-meddelanden` notification channel. Configure APNs
and FCM credentials for the same signed application identities. The app asks
for notification permission when the signed-in customer turns on notifications.
For Android push, point `GRIDEX_ANDROID_GOOGLE_SERVICES_JSON` to Firebase's
client configuration file for this application ID. Keep the FCM service account
on the sending service. The iOS plugin requests the production APNs entitlement
for ad hoc and store distributions.

On the web server, apply the push migration and set
`GRIDEX_CUSTOMER_PUSH_ENABLED=true` and `GRIDEX_CUSTOMER_MESSAGES_ENABLED=true`.
Match `GRIDEX_EXPO_PUSH_CHANNEL` to the build channel and keep
`GRIDEX_EXPO_PUSH_ACCESS_TOKEN` on the server. Admin chooses whether each
publication should request push after the recipient's inbox entry is confirmed.
Provider tickets and handoff receipts measure delivery attempts. The inbox
records reading separately. A send with an unknown outcome is recorded for
review. Receipt lookups and explicit provider rate limits can be retried.

Qualify signed preview builds on a physical iPhone and Android device with
test accounts. Check permission approval, foreground and cold-start navigation,
logout, account switching, revocation and an expired or withdrawn message. Check
the generic lock-screen text and the provider result alongside the same inbox
entry in the web and app. Keep the production flag disabled until those checks
have passed with the corresponding release configuration.

## Compatible OTA updates

Both internal and store profiles require signed OTA updates. The profiles set
`GRIDEX_OTA_ENABLED=true`. Supply the tenant’s `GRIDEX_EAS_PROJECT_ID` and
`GRIDEX_OTA_CERTIFICATE` pointing to the public RSA X.509 PEM certificate.
Set `GRIDEX_OTA_CERT_SHA256` in the EAS build environment as well as locally.
Signed builds compare the certificate to the approved fingerprint.
`GRIDEX_OTA_KEY_ID` defaults to `main`. When the build also enables push, both
project IDs must match. `EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL=preview` uses
`gridex-preview`. `store` uses `gridex-production`. Match the EAS build profile
channel to the selected value. Supply the same public certificate at the same
project-relative path in EAS Build and the update export environment. Keep the
matching private key in the authorized release environment and pass it to EAS
Update for signing. Use a new signing key ID when rotating the certificate.

The native client uses Expo's `fingerprint` runtime policy with the embedded
bundle available for recovery. It checks for compatible updates on startup and
foreground return. The download button is available when the signed-out state
has been confirmed and the login form and customer links are idle. Downloading
prepares the update for the next cold launch. Current account operations and
drafts continue in the running app. A failed download preserves the current
bundle. An embedded rollback directive is staged the same way.

Unsent support drafts are written to device-protected storage per verified
account and support context. The app restores them after sign-in. A confirmed
submission clears the stored draft before releasing its idempotency key so that
an interrupted local cleanup can still replay the same operation on restart.

Qualify a change on the installed signed build first. Export the proposed update
with the matching build environment. Run `npx --no-install expo-updates
fingerprint:generate --platform ios` or `--platform android` under the same
project settings and compare its hash with that build's recorded runtime. Publish the tested
JavaScript and assets to the preview channel through the release pipeline. Run
offline startup, account restore, an interrupted support submission with the same
operation ID, and a deliberate runtime mismatch. Prove an update and rollback on
the same signed build. Repeat on the selected store release before broad rollout.
Native dependency, entitlement, runtime or update-signing certificate changes
go through the signed native release process. Apply the store's rules before
publishing an OTA change, including Apple App Review Guideline 2.5.2.

Use EAS Update rollout controls to stage production delivery. To restore a prior
working bundle, republish the previous compatible signed group or stage an
embedded rollback for the affected runtime. Preserve API and stored-data
compatibility with the restored client. Record confirmed EAS results in the
signed release manifest using the build entry's optional `ota` object with
`runtimeFingerprint`, `updateGroup`, `mode`, `rolloutPercent` and `verifiedAt`.
Use `rollout`, `republished` or `embedded_rollback` for `mode`. An embedded
rollback can use `null` for `updateGroup` when EAS supplies no group ID. The admin
page displays this signed snapshot and its verification time. EAS manages actual
distribution and rollback.

## Version policies in the release chain

The app reports the signed binary's installed application ID, marketing version,
build number and current OS level alongside its build-time channel. The web
backend uses these values to match update guidance. Customer access uses the
separate verified customer identity in the API.

1. Set `GRIDEX_APP_VERSION`, `GRIDEX_IOS_BUNDLE_IDENTIFIER` and
   `GRIDEX_IOS_BUILD_NUMBER` for the iOS candidate. For Android use
   `GRIDEX_ANDROID_APPLICATION_ID` and `GRIDEX_ANDROID_VERSION_CODE` with
   `GRIDEX_APP_VERSION`. Build with the matching distribution channel.
2. Verify the signed replacement and its installation from the relevant store or
   testing channel. Record the public link, installed identity, supported OS
   range and signed artifact's SHA-256. Set `allEligibleStorefronts` to `true`
   once the release is available in every storefront eligible for those installs.
   For iOS `minimumOs` and `maximumOs` use the OS version. For Android they use
   the API level. `maximumOs` can be `null` when the replacement has no upper
   compatibility bound. Record `availableAt` in UTC.
3. Use a release signing key to generate the envelope. From the repository root,
   run `npm run --silent mobile:sign-release -- release.json /path/to/ed25519-private.pem`.
   Store the envelope from standard output as `GRIDEX_MOBILE_RELEASE_MANIFEST`
   and the public key from standard error as `GRIDEX_MOBILE_RELEASE_PUBLIC_KEY`
   on the web server. The release key stays in the signing environment.

An example manifest document is shown below. The dates, identifier, artifact
hash and store listing are synthetic.

```json
{
  "schemaVersion": 1,
  "issuedAt": "2026-12-08T12:00:00Z",
  "validUntil": "2026-12-15T12:00:00Z",
  "releases": [{
    "platform": "ios",
    "channel": "store",
    "applicationId": "se.gridex.el.fixture",
    "version": "1.2.3",
    "build": "48",
    "minimumOs": "18.1",
    "maximumOs": null,
    "availableAt": "2026-12-08T11:00:00Z",
    "allEligibleStorefronts": true,
    "artifactSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "storeUrl": "https://apps.apple.com/app/id12345678"
  }]
}
```

Use the existing **App och meddelanden** revision workflow to set minimum and
recommended versions per platform and channel. Use the store's canonical listing
or tester link. Server guidance evaluates current signed evidence before using
these levels. Web API enforcement uses `GRIDEX_MOBILE_CONFIG_ENABLED=true`,
`GRIDEX_MOBILE_VERSION_POLICY_ENABLED=true` and `GRIDEX_MOBILE_API_ENABLED=true`.
The first two flags enable the app's public configuration and update notice.
Publish a new revision with lower or empty levels to roll back a policy. The
client rechecks on foreground return, after `app_update_required`, and on retry.
An offline update notice expires after at most two minutes without verification.

When a revision passes its end date, the newest revision that is still valid
applies, otherwise the default configuration. The response keeps the highest
revision number, and a charging pause in an expired revision stays until a new
revision is published. Switching `GRIDEX_MOBILE_CONFIG_ENABLED` off sends an
uncached default marked `remoteConfig: "off"`, which is the only answer that
makes a phone drop a higher saved revision.

## Links to customer records

Set `EXPO_PUBLIC_APP_LINK_ORIGIN` in the signed native build to the website's
canonical HTTPS origin. Set `GRIDEX_APP_LINK_ORIGIN` to the same origin on Gridex
Web. The build declares iOS Associated Domains and verifies Android App Links
for `/app-lank/faktura/<reference>`, `/app-lank/avtal/<reference>`,
`/app-lank/support/<reference>` and `/app-lank/inkorg`.

On Gridex Web set `GRIDEX_IOS_ASSOCIATED_APP_ID` to the Apple Team ID followed by
the bundle identifier. Set `GRIDEX_ANDROID_APPLICATION_ID` and
`GRIDEX_ANDROID_APP_LINK_SHA256` to the published package and its SHA-256 signing
certificate fingerprint. The Android setting accepts comma-separated
fingerprints for active signing certificates. For Play distribution use the Play
App Signing certificate. Verify JSON directly on the canonical domain at
`/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`.

First verify an installed signed build against the final website association.
Exercise a cold launch, a running app, foreground return, expired session and
account switching. Test the HTTPS destination with the app uninstalled. Account
access is verified when the destination is read. An account-bound pending link
can resume through a restart for up to 30 minutes using SecureStore. An expired
or missing target opens the app inbox. The website fallback opens the inbox at
`/dashboard/notifications`, with all and unread views and continued paging.

## Remaining qualification and functionality

The core A/B customer flow and Android lifecycle passed against a real isolated
OPS/Auth stack in run42912180714 (OPS81e9e6a, Web2495703). This is version-bound
core evidence; it does not qualify every additional account resource or iOS.
The current cross-platform candidate and receipts are tracked in
quality/mobile-cross-platform/plan.md. The production API documentation uses
release `2026-12-10.1` and runtime version `2026-10-09.1`. The backend checks
the independent consumption and archive specifications during API preflight.

The consumption adapter requires verified delivery windows and current readings.
Multi-page readings without snapshot metadata are compared on two passes and
displayed as provisional. Missing intervals remain visible as gaps. See
[the backend contract](../../docs/mobile/backend-contract.md) for limits and
failure handling. Attachments, in-app PDF rendering and native contract
signing remain outside the implemented mobile feature set. Case lists/messages
are bounded API results and do not prove complete historical retrieval.

## Extraction proof

Run `node scripts/export-mobile-foundation.mjs /absolute/new/directory` from the
repo root, then `npm test` in the output. Only reviewed source/types are copied,
not .env files, provider keys, Gridex branding or customer data. This proves the
portable foundation only; complete app extraction remains to be demonstrated.
A buyer needs its own Auth/storage and OPS tenant or compatible adapter. App-owned
schema migrations will be versioned when needed in the same existing database.


Support writes use the existing tenant customer_support.write scope. Only title
and message (new case) or message (reply) cross the mobile boundary; identity,
author and visibility cannot be overridden. The body is bounded while streaming.
Attempt keys are not a durable queue: after process termination, check the
canonical case/message history before intentionally sending again. No test here
sends a real support message or email. Mobile/API activation remains gated.

The frozen local messages OpenAPI operation has no cursor parameter; native
message continuation waits for qualified contract synchronization rather than
adding an undocumented query. Cases already expose a documented cursor.

Customer account now includes five additional read views: profile, notifications,
documents, powers of attorney and legal acceptance history. They use existing
OPS resources through the same verified-user server adapter. General documents
are opened only after a fresh customer ownership check and HTTPS origin validation;
no bearer header is passed to the external reader. These views do not edit profiles,
mark notifications read or sign new agreements. Counts mean loaded rows; pagination
outside support cases is not yet qualified. Production activation requires applicable customer/device evidence and the OPS
manifest release gate; core-flow evidence does not qualify additional resources.

The complete native source can now be extracted from the repository root with
`npm run mobile:export -- /absolute/new-directory [brand-config.json]`.
See docs/mobile/portable-app.md and docs/mobile/backend-contract.md. Extraction
has been checked with isolated install, TypeScript and both Hermes platform exports.
It includes a neutral brand, optional customer identity/theme configuration and a
source hash manifest. It does not provision or migrate the server/database.

OPS is optional for purchasers: the exported packages/customer-backend adapter
accepts a buyer's own authentication verifier and data provider, with a synthetic
read-only standalone demo. EXPO_PUBLIC_CUSTOMER_API_PATH changes the endpoint
prefix (Gridex default /api/mobile/customer; reference server /customer/v1).
Native identity currently uses Supabase Auth independently of the data provider.
EXPO_PUBLIC_CONTRACT_WEB_ORIGIN optionally enables web signup/contracts/support
handoffs in the exported app. Gridex itself defaults these links to gridex.se.
Those handoffs do not implement native signing or automatic contract switching.

Elpriser now renders the native daily market view: SE1–SE4, current interval,
duration-weighted published average, source/disclaimer, retry and interval rows.
Gridex uses its existing public /api/elpris/day API. The exported template only
loads prices when EXPO_PUBLIC_PRICES_ORIGIN is configured; optional
EXPO_PUBLIC_PRICES_PATH defaults to /api/elpris. The provider must return priceArea,
date (Stockholm calendar date), sourceLabel, disclaimer and entries containing
sekPerKwh/timeStart/timeEnd. Explicit timezone offsets are required. Values are
spot prices; do not label them as an all-in customer tariff. No customer bearer
is sent to a public market-data provider.

Profile phone editing and notification read actions now use the authenticated
write pipeline. UI success requires explicit server confirmation; notification
rows require a valid returned readAt before changing local read state. Gridex's
adapter verifies accepted/profile_updated for phone and reads back the notification
under the same customer identity. Unknown outcomes retain the process-local retry
key. No login-email change or new signing flow is introduced. The neutral backend
adapter exposes equivalent optional provider writes without OPS.

## Charging release controls

Keep GRIDEX_MOBILE_CHARGING_ENABLED off until approval. For a test build, require
GRIDEX_MOBILE_CONFIG_ENABLED=true, the existing service and account-link checks
and the exact platform/channel/applicationId/version/build allowlist. Before
adding any build, publish a paused revision in /admin/mobile-config and confirm
that the app receives no charging module and authenticated reads return 503.
Use the normal option only for approved builds. It never grants access by itself.

Publishing a pause invalidates the configuration cache and blocks subsequent
authorized mobile charging requests. The app polls every minute while active
and checks on resume. A pause does not cancel in-flight requests, stop an
existing charge, affect the web portal or disable a provider. If remote config
is disabled, use the master environment flag and redeploy. Verify both the
config response and a private read after any change.

The optional chargingModules version 1 field follows the existing server gates
GRIDEX_PLAN_PILOT, GRIDEX_PLAN_EXCEPTIONS, GRIDEX_FAMILY_DEPARTURES,
GRIDEX_BATTERY_PREVIEW and GRIDEX_INDEPENDENT_BATTERY. Older clients may ignore
the field. Server authorization remains mandatory. Missing or unknown modules
hide the related editors in new clients. Charging permissions and price
previews are never restored from the offline config cache.

GRIDEX_MOBILE_PRODUCT_JSON is optional, public, read-only information. Supply
only approved content. Use a single JSON object with name, monthlyOre (positive
integer including VAT), terms (e.g. privat-v7), termsText (plain text) and
expiresAt (ISO timestamp with timezone). Leave it unset to hide the preview.
This cannot create an order, change a signed contract, initiate payment or
dispatch a charger command. The displayed terms are not proof of acceptance.

Before distributing the first native build, test signed preview delivery and
rollback on installed iOS and Android apps with the actual EAS project and
trusted public certificate. Verify an incompatible fingerprint is excluded.
A different native runtime, new permissions or a new trust root require an
appropriate native release.

## Local release preflight

From the repository root, load the intended EAS environment into the shell
and set GRIDEX_OTA_CERT_SHA256 from an independently trusted record of the
approved public certificate fingerprint. Run the matching command.

```sh
node scripts/check-mobile-release.mjs internal
node scripts/check-mobile-release.mjs store
```

Each command evaluates its EAS profile with both platform identifiers required.
Local dotenv loading is disabled. Compare the printed identifiers and version
with the intended app listing. The check never uploads a build or reads a
private signing key. It cannot verify the settings stored remotely on EAS.

## White-label charging optimizer

See [the charging optimizer guide](../../docs/mobile/portable-optimizer.md) and [example profile](../../docs/mobile/optimizer.example.json) for the optional native and web planning interface.
