import assert from 'node:assert/strict';
import test from 'node:test';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';

const { act } = Renderer;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const projectId = '77777777-7777-4777-8777-777777777777';
process.env.EXPO_PUBLIC_GRIDEX_PUSH_PROJECT_ID = projectId;
process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL = 'preview';
const expoToken = 'ExponentPushToken[synthetic-device-token-fixture]';
const fixture = { storage: new Map(), permitted: false, grant: true, prompts: 0, tokens: 0, cold: null, receive: null,
  permission: async () => ({ granted: fixture.permitted }),
  prompt: async () => { fixture.prompts++; return { granted: fixture.permitted = fixture.grant }; },
  token: async options => { assert.equal(options.projectId, projectId); fixture.tokens++; return { data: expoToken }; },
};
globalThis.__nativePushFixture = fixture;
const { updateGridexPush, usePushInbox } = await import('../apps/mobile/src/gridexPush.ts');

test('permission is prompted by opt-in and a change of customer revokes the previous installation generation', async () => {
  const updates = [];
  const update = async (account, registration) => { updates.push({ account, registration }); return true; };
  assert.equal(await updateGridexPush('account-a', update), false);
  assert.equal(fixture.prompts, 0);
  assert.equal(updates.length, 0);
  fixture.grant = false;
  assert.equal(await updateGridexPush('account-a', update, true), false);
  assert.equal(fixture.tokens, 0);
  fixture.grant = true;
  assert.equal(await updateGridexPush('account-a', update, true), true);
  assert.equal(await updateGridexPush('account-a', update), true);
  assert.deepEqual(updates[0], updates[1]);
  assert.equal(fixture.prompts, 2);
  assert.equal(await updateGridexPush('account-b', update), false);
  assert.deepEqual(updates[2], { account: 'account-b', registration: {
    installationId: updates[0].registration.installationId, generation: 2, token: null, channel: 'preview', platform: 'ios',
  } });
  assert.equal(await updateGridexPush('account-b', update, true), true);
  fixture.permitted = false;
  assert.equal(await updateGridexPush('account-b', update), false);
  assert.equal(updates.at(-1).registration.token, null);
  assert.equal(updates.at(-1).registration.generation, 4);
});

test('cold launch and a later tap only queue the verified inbox target', async () => {
  const response = (identifier, data, actionIdentifier = 'default') => ({ actionIdentifier, notification: { request: { identifier, content: { data } } } });
  const reference = 'notification_web_' + 'a'.repeat(32);
  const data = { kind: 'gridex_customer_inbox', schema: 1, reference };
  fixture.cold = response('cold', data);
  let state, view;
  function Probe() { state = usePushInbox(); return null; }
  await act(async () => { view = Renderer.create(React.createElement(Probe)); });
  try {
    assert.equal(state.pending, reference);
    assert.equal(fixture.cold, null);
    await act(async () => state.consume(reference));
    await act(async () => fixture.receive(response('cold', data)));
    assert.equal(state.pending, null);
    await act(async () => fixture.receive(response('ignored', { kind: 'open_url', url: 'https://other.invalid' })));
    assert.equal(state.pending, null);
    await act(async () => fixture.receive(response('warm', data)));
    assert.equal(state.pending, reference);
    await act(async () => state.bind(reference, 'account-a'));
    assert.equal(state.boundAccount, 'account-a');
    await act(async () => view.unmount());
    await act(async () => { view = Renderer.create(React.createElement(Probe)); });
    assert.equal(state.pending, reference);
    assert.equal(state.boundAccount, 'account-a');
    await act(async () => state.consume(reference));
    assert.equal(fixture.storage.has('gridex.push.pending-inbox'), false);
  } finally { await act(async () => view.unmount()); }
  assert.equal(fixture.receive, null);
});

test('a charging push waits for login, opens the resolved session and rechecks access after the tap', async t => {
  const account = '11111111-1111-4111-8111-111111111111';
  const vehicle = '22222222-2222-4222-8222-222222222222';
  const ownSession = '33333333-3333-4333-8333-333333333333';
  const revokedSession = '44444444-4444-4444-8444-444444444444';
  const injectedSession = '55555555-5555-4555-8555-555555555555';
  const owned = 'notification_web_' + 'b'.repeat(32);
  const revoked = 'notification_web_' + 'c'.repeat(32);
  const foreign = 'notification_web_' + 'd'.repeat(32);
  const bearer = 'Bearer verified-charging-push-fixture';
  const requestPaths = [], openedUrls = [];
  const linkStorage = new Map();
  const chargingLinkOrigin = 'https://charging-links.example.test';
  for (const [key, value] of Object.entries({ EXPO_PUBLIC_APP_LINK_ORIGIN: 'https://links.example.test',
    EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN: chargingLinkOrigin })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const pushResponse = reference => ({
    actionIdentifier: 'default', notification: { request: { identifier: reference, content: { data: {
      kind: 'gridex_customer_inbox', schema: 1, reference,
      target: { section: 'laddsession', reference: injectedSession },
      url: `https://other.invalid/app-lank/laddsession/${injectedSession}`,
    } } } },
  });
  const apiPath = suffix => '/api/mobile/customer/' + suffix;
  const originalFetch = globalThis.fetch;
  let session = null, view;

  globalThis.__customerAppLinkFixture = { storage: linkStorage, open: async url => openedUrls.push(url), linking: {
    getInitialURL: async () => null,
    addEventListener: () => ({ remove() {} }),
  } };
  globalThis.__mobileFixture = {
    appState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    client: { auth: {
      getSession: async () => ({ data: { session }, error: null }),
      refreshSession: async () => ({ data: { session }, error: null }),
      signInWithPassword: async () => {
        session = { user: { id: account }, access_token: bearer.slice('Bearer '.length) };
        return { data: { session }, error: null };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      startAutoRefresh() {}, stopAutoRefresh() {},
    } },
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://tenant.test');
    assert.equal(url.search, '');
    assert.equal(new Headers(init.headers).get('authorization'), bearer);
    requestPaths.push(url.pathname);
    if (url.pathname === apiPath(`push/message/${owned}`)) return Response.json({ target: { section: 'laddsession', reference: ownSession } });
    if (url.pathname === apiPath(`push/message/${revoked}`)) return Response.json({ target: { section: 'laddsession', reference: revokedSession } });
    if (url.pathname === apiPath(`push/message/${foreign}`)) return Response.json({ error: 'Meddelandet är inte tillgängligt.' }, { status: 404 });
    if (url.pathname === apiPath(`charging/sessions/${ownSession}`)) return Response.json({ data: { charging: {
      id: ownSession, accountId: account, vehicleId: vehicle, plate: 'OWN123', status: 'completed',
      createdAt: '2026-12-10T12:00:00.000Z', energyWh: 2400,
    } } });
    if (url.pathname === apiPath(`charging/sessions/${revokedSession}`)) {
      return Response.json({ code: 'charging_access_denied' }, { status: 403 });
    }
    if (url.pathname === apiPath('charging/overview')) {
      assert.equal(init.cache,'no-store');
      const alternateAccount = '99999999-9999-4999-8999-999999999999';
      return Response.json({data:{charging:{
        accountId:alternateAccount,accounts:[{id:alternateAccount,kind:'personal',name:'Mitt laddkonto'}],
        vehicles:[{id:vehicle,plate:'NYBIL1',verified:true}],subscriptions:[],sessions:[],page:{hasMore:false,nextCursor:null},
      }}});
    }
    if (url.pathname === apiPath('contracts')) return Response.json({ data: { contracts: [] } });
    if (url.pathname === apiPath('notifications')) return Response.json({ data: { notifications: [] } });
    assert.fail(`Unexpected synthetic customer path: ${url.pathname}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.__mobileFixture;
    delete globalThis.__customerAppLinkFixture;
  });

  const { default: App } = await import('../apps/mobile/App.tsx');
  const content = () => JSON.stringify(view.toJSON());
  const activeTab = () => view.root.findAllByType('Pressable')
    .find(node => node.props.accessibilityRole === 'tab' && node.props.accessibilityState.selected)
    ?.findByType('Text').props.children;
  const detailReads = () => requestPaths.filter(path => path.startsWith(apiPath('charging/sessions/')));
  fixture.storage.clear();
  fixture.cold = pushResponse(owned);
  try {
    await act(async () => { view = Renderer.create(React.createElement(App)); });
    assert.deepEqual(requestPaths, []);
    assert.equal(activeTab(), 'Hem');
    await act(async () => {
      const inputs = view.root.findAllByType('TextInput');
      inputs[0].props.onChangeText('customer@example.invalid');
      inputs[1].props.onChangeText('synthetic-password');
    });
    await act(async () => {
      view.root.findAllByType('Pressable').find(node => node.props.testID === 'customer-login-submit').props.onPress();
    });
    assert.equal(activeTab(), 'Laddning');
    assert.match(content(), /Laddsession.*OWN123/);
    const resolved = requestPaths.indexOf(apiPath(`push/message/${owned}`));
    assert.ok(resolved >= 0 && resolved < requestPaths.indexOf(apiPath(`charging/sessions/${ownSession}`)));
    assert.deepEqual(detailReads(), [apiPath(`charging/sessions/${ownSession}`)]);
    const savedLink = JSON.parse(linkStorage.get('gridex.app-link.links.example.test'));
    assert.equal(savedLink.account, account);
    assert.equal(savedLink.url, `${chargingLinkOrigin}/app-lank/laddsession/${ownSession}`);

    await act(async () => fixture.receive(pushResponse(revoked)));
    assert.equal(activeTab(), 'Laddning');
    assert.match(content(), /Uppgiften är inte tillgänglig för ditt laddkonto/);
    assert.doesNotMatch(content(), /OWN123/);
    assert.deepEqual(detailReads(), [apiPath(`charging/sessions/${ownSession}`), apiPath(`charging/sessions/${revokedSession}`)]);
    assert.equal(requestPaths.includes(apiPath('charging/overview')),false);
    const otherAccounts = view.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'button'
      && node.findAllByType('Text').some(text => text.props.children === 'Visa andra laddkonton'));
    assert.ok(otherAccounts);
    await act(async () => otherAccounts.props.onPress());
    assert.equal(activeTab(),'Laddning');
    assert.match(content(),/NYBIL1/);
    assert.doesNotMatch(content(),/Laddsession|OWN123/);
    assert.deepEqual(requestPaths.filter(path => path === apiPath('charging/overview')),[apiPath('charging/overview')]);
    assert.equal(linkStorage.has('gridex.app-link.links.example.test'),false);

    await act(async () => fixture.receive(pushResponse(foreign)));
    assert.ok(requestPaths.includes(apiPath(`push/message/${foreign}`)));
    assert.equal(activeTab(), 'Mer');
    assert.doesNotMatch(content(), /OWN123/);
    assert.equal(detailReads().length, 2);
    assert.deepEqual(openedUrls, []);
  } finally {
    if (view) await act(async () => view.unmount());
  }
});
