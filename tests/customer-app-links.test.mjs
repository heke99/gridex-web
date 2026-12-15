import assert from 'node:assert/strict';
import test from 'node:test';
import { GET as fallback } from '../app/app-lank/[...target]/route.ts';
import { GET as apple } from '../app/.well-known/apple-app-site-association/route.ts';
import { GET as appleRoot } from '../app/apple-app-site-association/route.ts';
import { GET as android } from '../app/.well-known/assetlinks.json/route.ts';
import { customerAppLinkOrigin, customerAppLinkPath, customerAppWebPath, parseCustomerAppLink } from '../packages/mobile-foundation/src/customerAppLink.ts';
import { chargingWebUrl, customerEndpoint } from '../apps/mobile/src/customerEndpoint.ts';

const origin = 'https://links.fixture.invalid';

test('one canonical HTTPS link maps to one private web destination', async () => {
  assert.equal(customerAppLinkOrigin(`${origin}/`), origin);
  const targets = [
    [{ section: 'faktura', reference: 'invoice-b_1' }, '/dashboard/invoices/invoice-b_1'],
    [{ section: 'avtal', reference: 'contract-b' }, '/dashboard/contracts?contract=contract-b'],
    [{ section: 'support', reference: 'case-b' }, '/dashboard/support?case=case-b'],
    [{ section: 'inkorg' }, '/dashboard/notifications'],
  ];
  for (const [target, expected] of targets) {
    const path = customerAppLinkPath(target);
    assert.deepEqual(parseCustomerAppLink(`${origin}${path}`, origin), target);
    assert.equal(customerAppWebPath(target), expected);
    const result = await fallback(new Request(`${origin}${path}`), { params: Promise.resolve({ target: path.split('/').slice(2) }) });
    assert.equal(result.status, 307);
    assert.equal(result.headers.get('Location'), expected);
    assert.equal(result.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
  }
  for (const path of ['/app-lank/faktura/../inkorg', '/app-lank/faktura/%2fref', '/app-lank/avtal/ref?token=sample',
    '/app-lank/inkorg#sample', '/app-lank/support/a/b', '/app-lank/inkorg/', '/auth/confirm?token_hash=sample']) {
    assert.equal(parseCustomerAppLink(`${origin}${path}`, origin), null);
  }
  assert.equal(parseCustomerAppLink('https://outside.invalid/app-lank/inkorg', origin), null);
  assert.equal(parseCustomerAppLink('gridex-el-dev://app-lank/inkorg', origin), null);
  assert.equal(parseCustomerAppLink(`${origin}/app-lank/inkorg`, null), null);
  const denied = await fallback(new Request(`${origin}/app-lank/support/ref?redirect=https://unsafe.invalid`), { params: Promise.resolve({ target: ['support', 'ref'] }) });
  assert.equal(denied.status, 404);
  assert.equal(denied.headers.get('Location'), null);
});

test('association responds for the configured domain, signed application identities and selected paths', async t => {
  const fingerprint = Array(32).fill('AB').join(':');
  const values = { GRIDEX_APP_LINK_ORIGIN: origin, GRIDEX_IOS_ASSOCIATED_APP_ID: 'EXAMPLE123.se.gridex.el.fixture',
    GRIDEX_ANDROID_APPLICATION_ID: 'se.gridex.el.fixture', GRIDEX_ANDROID_APP_LINK_SHA256: fingerprint };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const expectedApple = { applinks: { apps: [], details: [{ appID: 'EXAMPLE123.se.gridex.el.fixture',
    paths: ['/app-lank/faktura/*', '/app-lank/avtal/*', '/app-lank/support/*', '/app-lank/inkorg'] }] } };
  const association = apple(new Request(`${origin}/.well-known/apple-app-site-association`));
  assert.equal(association.status, 200);
  assert.match(association.headers.get('Content-Type'), /^application\/json/);
  assert.deepEqual(await association.json(), expectedApple);
  assert.deepEqual(await appleRoot(new Request(`${origin}/apple-app-site-association`)).json(), expectedApple);
  const proxied = apple(new Request('http://127.0.0.1:3000/.well-known/apple-app-site-association', { headers: { Host: 'links.fixture.invalid:443' } }));
  assert.deepEqual(await proxied.json(), expectedApple);
  const play = android(new Request(`${origin}/.well-known/assetlinks.json`));
  assert.equal(play.status, 200);
  assert.deepEqual(await play.json(), [{ relation: ['delegate_permission/common.handle_all_urls'], target: {
    namespace: 'android_app', package_name: 'se.gridex.el.fixture', sha256_cert_fingerprints: [fingerprint] } }]);
  assert.equal(apple(new Request('https://different.fixture.invalid/.well-known/apple-app-site-association')).status, 404);
  process.env.GRIDEX_ANDROID_APP_LINK_SHA256 = 'invalid';
  assert.equal(android(new Request(`${origin}/.well-known/assetlinks.json`)).status, 404);
});

test('charging links use the separate app association and return to the authenticated web host', async t => {
  const chargingOrigin = 'https://charging-links.fixture.invalid';
  const webOrigin = 'https://customer-web.fixture.invalid';
  const apiOrigin = 'https://customer-api.fixture.invalid';
  const accountItem = 'b7d75e29-bdb7-4423-a337-2e2795ca4a84';
  const values = {
    GRIDEX_APP_LINK_ORIGIN: origin,
    GRIDEX_CHARGING_APP_LINK_ORIGIN: chargingOrigin,
    GRIDEX_CHARGING_WEB_ORIGIN: webOrigin,
    GRIDEX_IOS_ASSOCIATED_APP_ID: 'EXAMPLE123.se.gridex.el.fixture',
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }

  assert.equal(customerEndpoint(apiOrigin, 'charging/overview'), apiOrigin + '/api/mobile/customer/charging/overview');
  assert.equal(chargingWebUrl(webOrigin), webOrigin + '/mina-sidor/laddning');
  assert.throws(() => chargingWebUrl('https://customer-web.fixture.invalid/path'), /Invalid customer origin/);
  for (const [section, resource] of [['laddsession','sessioner'],['laddorder','ordrar']]) {
    const target = {section,reference:accountItem};
    const path = customerAppLinkPath(target);
    assert.deepEqual(parseCustomerAppLink(chargingOrigin + path, origin, chargingOrigin), target);
    assert.equal(parseCustomerAppLink(origin + path, origin, chargingOrigin), null);
    assert.equal(parseCustomerAppLink(chargingOrigin + path, origin), null);
    assert.equal(parseCustomerAppLink(origin + path, origin, origin), null);
    const context = {params:Promise.resolve({target:[section,accountItem]})};
    const result = await fallback(new Request(chargingOrigin + path), context);
    assert.equal(result.status,307);
    assert.equal(result.headers.get('Location'), webOrigin + '/mina-sidor/laddning/' + resource + '/' + accountItem);
    assert.equal(chargingWebUrl(webOrigin, target), result.headers.get('Location'));
    assert.equal(result.headers.get('Cache-Control'),'private, no-store');
    assert.equal((await fallback(new Request(origin + path), context)).status,404);
  }
  assert.equal(parseCustomerAppLink(chargingOrigin + '/app-lank/faktura/old-ref', origin, chargingOrigin), null);
  assert.equal(parseCustomerAppLink(chargingOrigin + '/app-lank/laddsession/invalid', origin, chargingOrigin), null);
  const appleCharging = await apple(new Request(chargingOrigin + '/.well-known/apple-app-site-association')).json();
  assert.deepEqual(appleCharging.applinks.details[0].paths, ['/app-lank/laddsession/*','/app-lank/laddorder/*']);
  const appleExisting = await apple(new Request(origin + '/.well-known/apple-app-site-association')).json();
  assert.deepEqual(appleExisting.applinks.details[0].paths, ['/app-lank/faktura/*','/app-lank/avtal/*','/app-lank/support/*','/app-lank/inkorg']);
});
