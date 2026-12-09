import assert from 'node:assert/strict';
import test from 'node:test';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';

const { act } = Renderer;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const pendingCheck = { isAvailable: true, manifest: { runtimeVersion: 'runtime-a' } };
const incompatible = { isAvailable: true, manifest: { runtimeVersion: 'runtime-b' } };
let time = Date.parse('2026-12-08T12:00:00Z');
const listeners = new Set();
const appState = {
  currentState: 'active',
  addEventListener(_event, listener) { listeners.add(listener); return { remove: () => listeners.delete(listener) }; },
};
let checks = 0, downloads = 0;
let check, download;
globalThis.__gridexOtaFixture = {
  appState,
  check: async () => { checks++; return check(); },
  download: async () => { downloads++; return download(); },
};
const { useGridexOta } = await import('../apps/mobile/src/useGridexOta.ts');
function transition(state) {
  appState.currentState = state;
  listeners.forEach(listener => listener(state));
}

test('only an in-scope runtime is offered, and a ready native update never reloads the current session', async t => {
  t.mock.method(Date, 'now', () => time);
  check = () => incompatible;
  let release;
  download = () => new Promise(resolve => { release = resolve; });
  let state, view;
  function Probe() { state = useGridexOta(); return null; }
  await act(async () => { view = Renderer.create(React.createElement(Probe)); });
  t.after(async () => act(async () => view.unmount()));
  assert.equal(state.status, 'idle');
  assert.equal(checks, 1);
  await act(async () => { transition('background'); transition('active'); });
  assert.equal(checks, 1);
  await act(async () => state.prepare());
  assert.equal(downloads, 0);
  time += 16 * 60_000;
  check = () => pendingCheck;
  await act(async () => { transition('background'); transition('active'); });
  assert.equal(state.status, 'available');
  await act(async () => { transition('background'); await state.prepare(); });
  assert.equal(downloads, 0);
  await act(async () => {
    transition('active'); void state.prepare(); void state.prepare();
    transition('background'); transition('active');
  });
  assert.equal(state.status, 'downloading');
  assert.equal(downloads, 1);
  assert.equal(checks, 2);
  await act(async () => release({ isNew: true, manifest: { runtimeVersion: 'runtime-a' } }));
  assert.equal(state.status, 'ready');
  time += 16 * 60_000;
  await act(async () => { transition('background'); transition('active'); await state.retry(); });
  assert.equal(checks, 2);
  assert.equal(downloads, 1);
});

test('failed downloads keep the running bundle and a rollback can be staged on retry', async t => {
  let state, view;
  check = () => pendingCheck;
  download = () => { throw Error('Synthetic network failure'); };
  function Probe() { state = useGridexOta(); return null; }
  await act(async () => { view = Renderer.create(React.createElement(Probe)); });
  t.after(async () => act(async () => view.unmount()));
  await act(async () => state.prepare());
  assert.equal(state.status, 'error');
  check = () => ({ isAvailable: false, isRollBackToEmbedded: true });
  await act(async () => state.retry());
  assert.equal(state.status, 'available');
  download = () => ({ isNew: false, isRollBackToEmbedded: true });
  await act(async () => state.prepare());
  assert.equal(state.status, 'ready');
});
