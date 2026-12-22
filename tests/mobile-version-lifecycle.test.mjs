import assert from 'node:assert/strict';
import test from 'node:test';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import { gridexBrand } from '../apps/mobile/brands/gridex.mjs';
import { defaultMobileConfig } from '../packages/mobile-foundation/src/mobileConfig.ts';

const { act } = Renderer;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const origin = 'https://mobile.example.invalid';
const webOrigin = 'https://web.example.invalid';
const storeUrl = 'https://apps.apple.com/app/id12345678';
const listeners = new Set();
const appState = {
  currentState: 'active',
  addEventListener(_event, listener) { listeners.add(listener); return { remove: () => listeners.delete(listener) }; },
};
const opened = [];
const storage = new Map();
globalThis.__mobileVersionFixture = { appState, storage, open: async url => opened.push(url) };
process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL = 'store';
const { useMobileConfig } = await import('../apps/mobile/src/useMobileConfig.ts');
const { MobileUpdateNotice } = await import('../apps/mobile/src/MobileUpdateNotice.tsx');
const { fetchMobileCustomer } = await import('../apps/mobile/src/mobileInstallation.ts');

test('native version recovery handles API refusal, store return, offline expiry and refreshed configuration', { timeout: 8000 }, async t => {
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const start = realNow();
  let time = start;
  Date.now = () => time;
  const timer = { start: globalThis.setInterval, clear: globalThis.clearInterval, id: Symbol('refresh') };
  let refreshTick;
  globalThis.setInterval = (callback, delay, ...args) => {
    if (delay !== 60_000) return timer.start(callback, delay, ...args);
    refreshTick = callback;
    return timer.id;
  };
  globalThis.clearInterval = id => { if (id !== timer.id) timer.clear(id); };
  let state, view, response, requested;
  let configCalls = 0;
  t.after(async () => {
    if (view) await act(async () => view.unmount());
    globalThis.fetch = realFetch;
    Date.now = realNow;
    globalThis.setInterval = timer.start;
    globalThis.clearInterval = timer.clear;
  });
  const release = (status) => ({ status, target: { version: '1.2.3', build: '48' }, storeUrl, expiresAt: new Date(start + 90_000).toISOString() });
  response = () => Response.json({ ...defaultMobileConfig, revision: 3, update: release('recommended') });
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    const headers = new Headers(options.headers);
    assert.equal(headers.get('X-Gridex-App'), 'ios/store/se.gridex.el.fixture/1.2.3/45/18.2');
    if (url.pathname === '/api/mobile/config') {
      assert.equal(headers.has('Authorization'), false);
      configCalls++;
      requested?.();
      return response();
    }
    assert.equal(headers.get('Authorization'), 'Bearer synthetic-session');
    return Response.json({ code: 'app_update_required' }, { status: 426 });
  };
  function Harness() {
    state = useMobileConfig(origin);
    return state.update
      ? React.createElement(MobileUpdateNotice, { ...state, retry: state.refresh, theme: gridexBrand.theme, webOrigin })
      : React.createElement('Text', null, 'Kundinnehåll');
  }
  const text = () => JSON.stringify(view.toJSON());
  const press = async index => act(async () => { view.root.findAllByType('Pressable')[index].props.onPress(); });
  const notifyState = state => { appState.currentState = state; for (const listener of listeners) listener(state); };
  await act(async () => { view = Renderer.create(React.createElement(Harness)); });
  assert.equal(state.update.status, 'recommended');
  assert.ok(text().includes('En ny version av appen finns'));
  assert.equal(configCalls, 1);

  response = () => Response.json({ ...defaultMobileConfig, revision: 4, update: release('required') });
  await act(async () => {
    const refreshed = new Promise((resolve) => { requested = resolve; });
    const result = await fetchMobileCustomer(`${origin}/api/mobile/customer/invoices`, { headers: { Authorization: 'Bearer synthetic-session' } });
    assert.equal(result.status, 426);
    await refreshed;
  });
  requested = undefined;
  assert.equal(state.update.status, 'required');
  assert.ok(text().includes('Uppdatera Gridex-appen'));
  await press(0);
  await press(2);
  await press(3);
  assert.deepEqual(opened, [storeUrl, `${webOrigin}/mina-sidor`, `${webOrigin}/kundservice`]);
  assert.equal([...storage.values()].some(value => value.includes('required') || value.includes('apps.apple.com')), false);

  response = () => new Response(null, { status: 503 });
  await press(1);
  assert.equal(state.verificationFailed, true);
  assert.equal(state.update.status, 'required');
  time += 91_000;
  await act(async () => refreshTick());
  assert.equal(state.update, null);
  assert.ok(text().includes('Kundinnehåll'));

  time = start;
  response = () => Response.json({ ...defaultMobileConfig, revision: 4, update: release('required') });
  await act(async () => state.refresh());
  assert.equal(state.update.status, 'required');
  response = () => Response.json({ ...defaultMobileConfig, revision: 5, update: null });
  await act(async () => notifyState('background'));
  await act(async () => notifyState('active'));
  assert.equal(state.update, null);
  assert.equal(state.config.revision, 5);
  response = () => Response.json({ ...defaultMobileConfig, revision: 4, update: release('required') });
  await act(async () => state.refresh());
  assert.equal(state.update, null);
  assert.equal(state.config.revision, 5);
});

test('switching remote configuration off clears a saved revision, but an unmarked older answer does not', async t => {
  const realFetch = globalThis.fetch;
  let state, view, answer, cache;
  t.after(async () => { if (view) await act(async () => view.unmount()); globalThis.fetch = realFetch; });
  storage.clear();
  appState.currentState = 'active';
  globalThis.fetch = async (_url, options) => { cache = options.cache; return Response.json({ ...defaultMobileConfig, update: null, ...answer }); };
  function Harness() { state = useMobileConfig(origin); return null; }
  const start = async () => {
    if (view) await act(async () => view.unmount());
    await act(async () => { view = Renderer.create(React.createElement(Harness)); });
  };
  const maintenance = { ...defaultMobileConfig.features, support: 'maintenance' };
  answer = { revision: 7, features: maintenance };
  await start();
  assert.equal(state.config.features.support, 'maintenance');

  answer = {};
  await start();
  assert.deepEqual([state.config.revision, state.config.features.support, state.verificationFailed], [7, 'maintenance', true]);
  answer = { revision: 6, remoteConfig: 'off' };
  await act(async () => state.refresh());
  assert.equal(state.config.revision, 7);

  answer = { remoteConfig: 'off' };
  await act(async () => state.refresh());
  assert.deepEqual([state.config.revision, state.config.features.support, state.verificationFailed], [0, 'available', false]);
  assert.equal(cache, 'no-store');
  answer = { revision: 8, features: maintenance };
  await start();
  assert.deepEqual([state.config.revision, state.config.features.support], [8, 'maintenance']);
});
