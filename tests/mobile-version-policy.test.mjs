import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { GET as getMobileConfig } from '../app/api/mobile/config/route.ts';
import { currentMobileConfig, withMobileFeature } from '../lib/mobile/configRuntime.ts';
import { mobileUpdateFor, publishableMobileVersionPolicies, verifiedMobileReleases, verifyMobileReleaseManifest } from '../lib/mobile/releaseManifest.ts';
import { defaultMobileConfig, parseMobileConfig } from '../packages/mobile-foundation/src/mobileConfig.ts';
import { mobileInstallationHeader, parseMobileInstallation, parseMobileUpdate } from '../packages/mobile-foundation/src/mobileVersion.ts';

const now = Date.now();
const time = (offsetMs) => new Date(now + offsetMs).toISOString();
const signing = generateKeyPairSync('ed25519');
const publicKey = signing.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
const release = {
  platform: 'ios', channel: 'store', applicationId: 'se.gridex.el.fixture', version: '1.2.3', build: '48',
  minimumOs: '18.1', maximumOs: '19.9', availableAt: time(-60_000), allEligibleStorefronts: true,
  artifactSha256: 'a'.repeat(64), storeUrl: 'https://apps.apple.com/app/id12345678',
};
const android = {
  ...release, platform: 'android', channel: 'preview', build: '90', minimumOs: '32', maximumOs: null,
  storeUrl: 'https://play.google.com/apps/testing/se.gridex.el.fixture',
};
const policies = [
  { platform: 'ios', channel: 'store', minimum: { version: '1.2.3', build: '46' }, recommended: { version: '1.2.3', build: '48' } },
  { platform: 'android', channel: 'preview', minimum: null, recommended: { version: '1.2.3', build: '90' } },
];
const document = { schemaVersion: 1, issuedAt: time(-30_000), validUntil: time(900_000), releases: [release, android] };
const envelope = (data = document) => {
  const bytes = Buffer.from(JSON.stringify(data));
  return JSON.stringify({ payload: bytes.toString('base64url'), signature: sign(null, bytes, signing.privateKey).toString('base64url') });
};
const older = 'ios/store/se.gridex.el.fixture/1.2.3/45/18.2';

// The service client is created once, so each test swaps what it reads.
function useStoredRevisions(query) {
  globalThis.__mobileReadFixture = { from: () => query, createClient: () => ({ from: () => globalThis.__mobileReadFixture.from() }) };
}

test('OTA group evidence binds the signed build and runtime fingerprint', t => {
  const ota = { runtimeFingerprint: 'a'.repeat(40), updateGroup: '11111111-1111-4111-8111-111111111111', mode: 'rollout',
    rolloutPercent: 10, verifiedAt: time(-40_000) };
  const withOta = value => ({ ...document, releases: [{ ...release, ota: value }, android] });
  useManifest(t, envelope(withOta(ota)));
  const [ios, preview] = verifiedMobileReleases(now);
  assert.equal(ios.ota.updateGroup, ota.updateGroup);
  assert.equal(ios.ota.verifiedAt, Date.parse(ota.verifiedAt));
  assert.equal(ios.build, '48');
  assert.equal(preview.ota, undefined);
  const verify = value => verifyMobileReleaseManifest(envelope(withOta(value)), publicKey, now);
  for (const patch of [{ runtimeFingerprint: 'unexpected' }, { rolloutPercent: 125 }, { verifiedAt: time(0) }, { updateGroup: null }]) {
    assert.equal(verify({ ...ota, ...patch }), null);
  }
  assert.equal(verify({ ...ota, mode: 'embedded_rollback', updateGroup: null }).releases[0].ota.mode, 'embedded_rollback');
  assert.equal(verifiedMobileReleases(now + 900_000).length, 0);
});

test('version policies preserve old configuration and validate unique platform, channel and ordered thresholds', () => {
  assert.deepEqual(parseMobileConfig(defaultMobileConfig), defaultMobileConfig);
  assert.deepEqual(parseMobileConfig({ ...defaultMobileConfig, versionPolicies: policies }).versionPolicies, policies);
  assert.equal(parseMobileConfig({ ...defaultMobileConfig, versionPolicies: [policies[0], policies[0]] }), null);
  assert.equal(parseMobileConfig({ ...defaultMobileConfig, versionPolicies: [{ ...policies[0], minimum: { version: '1.3.0', build: '1' } }] }), null);
  assert.equal(parseMobileInstallation(`${older}, ${older}`), null);
  assert.equal(parseMobileInstallation('android/preview/se.gridex.el.fixture/1.2.3/90/33.1'), null);
});

test('only signed manifest bytes with current all-storefront coverage grant an update', t => {
  const permit = envelope();
  assert.ok(verifyMobileReleaseManifest(permit, publicKey, now));
  assert.equal(verifyMobileReleaseManifest(permit, publicKey, Date.parse(document.validUntil)), null);
  assert.equal(verifyMobileReleaseManifest(permit, generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), now), null);
  const replacementPayload = JSON.parse(envelope({ ...document, releases: [{ ...release, storeUrl: 'https://apps.apple.com/app/id87654321' }] })).payload;
  assert.equal(verifyMobileReleaseManifest(JSON.stringify({ ...JSON.parse(permit), payload: replacementPayload }), publicKey, now), null);
  for (const candidate of [
    { ...release, allEligibleStorefronts: false }, { ...release, storeUrl: 'https://apps.apple.com.evil.example/app/id12345678' },
    { ...release, availableAt: time(5_000) }, { ...release, maximumOs: '18.0' }, { ...release, artifactSha256: 'unknown' },
  ]) assert.equal(verifyMobileReleaseManifest(envelope({ ...document, releases: [candidate] }), publicKey, now), null);
  assert.equal(verifyMobileReleaseManifest(envelope({ ...document, releases: [release, release] }), publicKey, now), null);

  useManifest(t, permit);
  assert.equal(publishableMobileVersionPolicies(policies, now, now), true);
  assert.equal(publishableMobileVersionPolicies(policies, now + 900_000, now), false);
  assert.equal(publishableMobileVersionPolicies([{ ...policies[0], recommended: { version: '1.2.3', build: '50' } }], now, now), false);
  const apply = (id, expiry = null, at = now) => mobileUpdateFor(parseMobileInstallation(id), policies, expiry, at);
  const required = apply(older, time(10_000));
  assert.equal(required.status, 'required');
  assert.equal(required.expiresAt, time(10_000));
  assert.equal(apply(older.replace('/45/', '/46/')).status, 'recommended');
  assert.equal(apply(older.replace('/45/', '/48/')), null);
  assert.equal(apply(older.replace('/18.2', '/18.0')), null);
  assert.equal(apply(older.replace('/18.2', '/20.0')), null);
  assert.equal(apply(older.replace('/store/', '/preview/')), null);
  assert.equal(apply(older.replace('.fixture/', '.other/')), null);
  assert.equal(apply(older, null, now + 900_000), null);
  assert.equal(apply('android/preview/se.gridex.el.fixture/1.2.3/89/33').status, 'recommended');
  assert.equal(apply('android/preview/se.gridex.el.fixture/1.2.3/89/31'), null);
  assert.deepEqual(parseMobileUpdate(required, parseMobileInstallation(older), now), required);
  assert.equal(parseMobileUpdate({ ...required, storeUrl: 'https://apps.apple.com/se/app/id12345678' }, parseMobileInstallation(older), now), null);
  assert.equal(parseMobileUpdate(required, parseMobileInstallation(older), now + 10_000), null);
});

function useManifest(t, permit) {
  const inputs = {
    GRIDEX_MOBILE_RELEASE_MANIFEST: permit, GRIDEX_MOBILE_RELEASE_PUBLIC_KEY: publicKey, GRIDEX_MOBILE_VERSION_POLICY_ENABLED: 'true',
    GRIDEX_MOBILE_API_ENABLED: 'true', GRIDEX_MOBILE_CONFIG_ENABLED: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'https://release-fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key',
  };
  for (const [key, value] of Object.entries(inputs)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
}

test('live configuration and customer API agree, preserve older clients, and accept a rollback', async t => {
  useManifest(t, envelope());
  let document = { banner: null, features: defaultMobileConfig.features, versionPolicies: policies };
  let revision = 6;
  const query = {
    select() { return this; }, not() { return this; }, lte() { return this; }, order() { return this; }, limit() { return this; },
    returns: async () => ({ data: [{ document, revision, effective_at: time(-60_000), expires_at: null }], error: null }),
  };
  useStoredRevisions(query);
  const req = (identity, headers) => new Request('https://release-fixture.invalid/api/mobile/config', {
    headers: { ...(identity ? { [mobileInstallationHeader]: identity } : {}), ...headers },
  });
  const versioned = await getMobileConfig(req(older));
  assert.equal(versioned.status, 200);
  assert.equal(versioned.headers.get('cache-control'), 'private, no-store');
  assert.equal(versioned.headers.get('vary'), mobileInstallationHeader);
  assert.equal(versioned.headers.get('etag'), null);
  const config = await versioned.json();
  assert.equal(config.update.status, 'required');
  assert.equal(config.versionPolicies, undefined);
  assert.equal((await (await getMobileConfig(req(older.replace('/45/', '/46/')))).json()).update.status, 'recommended');
  let calls = 0;
  const customer = withMobileFeature('invoices', async () => { calls++; return Response.json({ accepted: true }); });
  const blocked = await customer(req(older));
  assert.equal(blocked.status, 426);
  assert.equal((await blocked.json()).code, 'app_update_required');
  assert.equal(calls, 0);
  assert.equal((await customer(req(older.replace('/45/', '/46/')))).status, 200);
  assert.equal((await customer(req())).status, 200);
  assert.equal((await customer(req('unknown'))).status, 200);
  const legacy = await getMobileConfig(req());
  assert.equal((await legacy.json()).update, undefined);
  assert.equal((await getMobileConfig(req(null, { 'If-None-Match': legacy.headers.get('etag') }))).status, 304);
  assert.equal((await (await getMobileConfig(req(older, { 'If-None-Match': legacy.headers.get('etag') }))).json()).update.status, 'required');
  document = { ...document, versionPolicies: [] };
  revision++;
  assert.equal((await (await getMobileConfig(req(older))).json()).update, null);
  assert.equal((await customer(req(older))).status, 200);
  document = { ...document, versionPolicies: policies };
  process.env.GRIDEX_MOBILE_RELEASE_MANIFEST = 'invalid';
  assert.equal((await customer(req(older))).status, 200);
});

test('an expired configuration keeps customer data available without lifting a charging pause', async t => {
  useManifest(t, 'invalid');
  const features = modes => ({ ...defaultMobileConfig.features, ...modes });
  const row = (revision, expires_at, document = {}) => ({ revision, effective_at: time(-60_000), expires_at,
    document: { banner: null, features: features(), ...document } });
  let rows = [row(9, time(-1000), { chargingPaused: true, features: features({ invoices: 'maintenance' }) }), row(8, null, { features: features({ support: 'disabled' }) })];
  const query = { select: () => query, not: () => query, lte: () => query, order: () => query, limit: () => query, returns: async () => ({ data: rows, error: null }) };
  useStoredRevisions(query);
  const request = () => new Request('https://release-fixture.invalid/api/mobile/config');
  const read = feature => withMobileFeature(feature, async () => Response.json({ accepted: true }))(request());
  const config = async () => { const response = await getMobileConfig(request()); assert.equal(response.status, 200); return response.json(); };

  assert.equal((await read('invoices')).status, 200);
  assert.equal((await read('support')).status, 403, 'The older revision still applies in full');
  const older = await config();
  assert.equal(older.revision, 9, 'Phones that hold revision 9 must accept the answer');
  assert.equal(older.chargingPaused, true);
  assert.equal(older.charging, undefined);

  rows = [row(9, time(-1000), { chargingPaused: true, features: features({ invoices: 'disabled' }) })];
  assert.equal((await read('invoices')).status, 200);
  const fallback = await config();
  assert.deepEqual([fallback.revision, fallback.chargingPaused, fallback.features], [9, true, defaultMobileConfig.features]);

  const paused = (...list) => currentMobileConfig(list, now).chargingPaused === true;
  assert.equal(paused(row(4, time(-1000)), row(3, time(-2000), { chargingPaused: true }), row(2, null)), true);
  assert.equal(paused(row(4, time(-1000)), row(3, null)), false);
  assert.equal(paused(row(4, null), row(3, null, { chargingPaused: true })), false, 'A valid newer revision may lift the pause');
  assert.equal(currentMobileConfig([], now).revision, 0);
  rows = null;
  query.returns = async () => ({ data: null, error: { message: 'offline' } });
  assert.equal((await read('invoices')).status, 503, 'Unreadable storage still fails closed');
});

test('only a switched-off remote configuration is marked as a reset, and is never cached', async t => {
  useManifest(t, 'invalid');
  const query = { select: () => query, not: () => query, lte: () => query, order: () => query, limit: () => query, returns: async () => ({ data: [], error: null }) };
  useStoredRevisions(query);
  for (const identity of [older, null]) {
    const request = () => new Request('https://release-fixture.invalid/api/mobile/config', { headers: identity ? { [mobileInstallationHeader]: identity } : {} });
    process.env.GRIDEX_MOBILE_CONFIG_ENABLED = 'false';
    const off = await getMobileConfig(request());
    assert.equal(off.headers.get('cache-control'), 'private, no-store');
    assert.equal(off.headers.get('etag'), null);
    const body = await off.json();
    assert.deepEqual([body.revision, body.remoteConfig], [0, 'off']);
    process.env.GRIDEX_MOBILE_CONFIG_ENABLED = 'true';
    assert.equal((await (await getMobileConfig(request())).json()).remoteConfig, undefined);
  }
});
