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
