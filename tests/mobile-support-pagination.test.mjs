import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import { OpsError } from '../lib/ops/errors.ts';
import { caseId, supportPayload, messagesPayload } from '../tests/mobile-detail-fixtures.mjs';

const customerId = 'synthetic-support-customer';
const accessToken = 'synthetic-support-token';
const anotherCase = `support_case_${'s'.repeat(24)}`;
const refreshedCase = `support_case_${'r'.repeat(24)}`;
const message = messagesPayload().data[0];
const laterMessage = { ...message, message_reference: `support_message_${'m'.repeat(24)}`, created_at: '2026-11-03T10:00:00Z' };
const pagination = (data, next = null) => ({ data, page: { has_more: Boolean(next), next_cursor: next } });
const presented = [];
const auth = { user: { id: customerId }, access_token: accessToken };
const originalFetch = globalThis.fetch;
const { act } = Renderer;

process.env.GRIDEX_MOBILE_API_ENABLED = 'true';
process.env.GRIDEX_MOBILE_CONFIG_ENABLED = 'false';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://auth.example.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-fixture-key';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const appState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
globalThis.__mobileFixture = { appState, client: { auth: {
  getSession: async () => ({ data: { session: auth } }),
  refreshSession: async () => ({ data: { session: auth } }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  startAutoRefresh() {}, stopAutoRefresh() {},
} } };
function assertOwned(subject) {
  assert.deepEqual(subject, {
    userId: customerId, customerNumber: 'fixture-customer-number',
    externalCustomerId: 'fixture-external-customer',
  });
}
let provideCases;
let provideDetail;
let provideMessages;
globalThis.__mobileReadFixture = {
  createClient: (_url, _key, options) => ({
    auth: { getUser: async token => ({ data: { user: token === accessToken ? { id: customerId, email_confirmed_at: '2026-01-01' } : null } }) },
    from: table => {
      assert.equal(table, 'customer_profiles');
      assert.equal(options.global.headers.Authorization, `Bearer ${accessToken}`);
      return { select: () => ({ eq: (column, id) => {
        assert.equal(column, 'user_id');
        assert.equal(id, customerId);
        return { maybeSingle: async () => ({ data: { customer_number: 'fixture-customer-number', external_customer_id: 'fixture-external-customer' } }) };
      } }) };
    },
  }),
  cases: async (owner, paging) => { assertOwned(owner); return provideCases(paging.cursor ?? null); },
  caseDetail: async (owner, ref) => { assertOwned(owner); assert.equal(ref, caseId); return provideDetail(); },
  messages: async (owner, ref, cursor) => { assertOwned(owner); assert.equal(ref, caseId); return provideMessages(cursor); },
};
const { GET: list } = await import('../app/api/mobile/customer/support/route.ts');
const { GET: detail } = await import('../app/api/mobile/customer/support/[id]/route.ts');
const { useCustomerAccount } = await import('../apps/mobile/src/useCustomerAccount.ts');
let current;
function Probe() { current = useCustomerAccount('fixture-support'); return null; }

async function run(exercise) {
  presented.length = 0;
  provideCases = () => pagination([supportPayload().data]);
  provideDetail = () => ({ data: { ...supportPayload().data, messages: [message] }, nextCursor: 'thread-next' });
  provideMessages = () => ({ data: [laterMessage], nextCursor: null });
  globalThis.fetch = async (url, init) => {
    const request = new Request(url, init);
    const { pathname, searchParams, origin } = new URL(request.url);
    assert.equal(origin, 'https://tenant.test');
    assert.equal(request.method, 'GET');
    if (pathname === '/api/mobile/customer/contracts') return Response.json({ data: { contracts: [] } });
    const output = pathname === '/api/mobile/customer/support' ? await list(request)
      : await detail(request, { params: Promise.resolve({ id: pathname.split('/').at(-1) }) });
    const body = await output.clone().json().catch(() => null);
    presented.push({ pathname, cursor: searchParams.get('cursor'), status: output.status, code: body?.code });
    return output;
  };
  let view;
  await act(async () => { view = Renderer.create(React.createElement(Probe)); });
  try {
    assert.equal(current.authenticated, true);
    await exercise();
  } finally {
    await act(async () => view.unmount());
    globalThis.fetch = originalFetch;
  }
}
after(() => { delete globalThis.__mobileFixture; delete globalThis.__mobileReadFixture; });

const missing = () => new OpsError('Synthetic case removed upstream', 404, { code: 'support_case_not_found' });
const invalidCursor = () => new OpsError('Synthetic outdated continuation', 400, { code: 'invalid_cursor' });
const ownReferences = () => current.rows?.map(row => row.reference);
const threadReferences = () => current.support?.messages.map(row => row.reference);

test('support list keeps verified rows, retires invalid page and starts again from page one', () => run(async () => {
  let pageOneReads = 0;
  provideCases = cursor => {
    if (cursor === null) return ++pageOneReads === 1 ? pagination([supportPayload().data], 'list-page-2') : pagination([supportPayload(refreshedCase).data]);
    if (cursor === 'list-page-2') return pagination([supportPayload(anotherCase).data], 'expired-page');
    assert.equal(cursor, 'expired-page');
    throw invalidCursor();
  };
  await act(async () => current.select('support'));
  await act(async () => current.loadMore());
  assert.deepEqual(ownReferences(), [caseId, anotherCase]);
  await act(async () => current.loadMore());
  assert.equal(presented.at(-1).code, 'invalid_cursor');
  const rejected = { rows: ownReferences(), cursor: current.nextCursor, restartMessage: /ärendelistan.*igen/i.test(current.error) };
  await act(async () => current.retry());
  assert.deepEqual({ rejected, final: ownReferences(), cursors: presented.map(entry => entry.cursor) }, {
    rejected: { rows: [caseId, anotherCase], cursor: null, restartMessage: true },
    final: [refreshedCase], cursors: [null, 'list-page-2', 'expired-page', null],
  });
}));

test('message thread retires only invalid continuation and rereads the same case', () => run(async () => {
  let caseReads = 0;
  provideDetail = () => (++caseReads === 1
    ? { data: { ...supportPayload().data, messages: [message] }, nextCursor: 'expired-thread-page' }
    : { data: { ...supportPayload().data, messages: [message, laterMessage] }, nextCursor: null });
  provideMessages = () => { throw invalidCursor(); };
  await act(async () => current.select('supportDetail', caseId));
  await act(async () => current.loadMore());
  assert.equal(presented.at(-1).code, 'invalid_cursor');
  const rejected = { messages: threadReferences(), cursor: current.nextCursor, restartMessage: /ärendet.*igen/i.test(current.error) };
  await act(async () => current.retry());
  assert.ok(presented.every(entry => entry.pathname.endsWith(`/support/${caseId}`)));
  assert.deepEqual({ rejected, final: threadReferences(), cursors: presented.map(entry => entry.cursor) }, {
    rejected: { messages: [message.message_reference], cursor: null, restartMessage: true },
    final: [message.message_reference, laterMessage.message_reference], cursors: [null, 'expired-thread-page', null],
  });
}));

test('a removed case during message continuation closes the reply surface and makes the list recoverable', () => run(async () => {
  provideMessages = () => { throw missing(); };
  await act(async () => current.select('supportDetail', caseId));
  assert.equal(current.support.reference, caseId);
  await act(async () => current.loadMore());
  assert.equal(presented.at(-1).code, 'support_case_not_found');
  const rejected = { authenticated: current.authenticated, support: current.support?.reference ?? null, cursor: current.nextCursor, missingMessage: /ärendet hittades inte/i.test(current.error) };
  provideCases = () => pagination([supportPayload(refreshedCase).data]);
  await act(async () => current.retry());
  assert.deepEqual({ rejected, final: ownReferences(), resource: current.resource,
    lastPath: presented.at(-1).pathname }, {
    rejected: { authenticated: true, support: null, cursor: null, missingMessage: true },
    final: [refreshedCase], resource: 'support', lastPath: '/api/mobile/customer/support',
  });
}));

test('an unavailable message page keeps its continuation and generic retry behavior', () => run(async () => {
  let calls = 0;
  provideMessages = () => {
    if (++calls === 1) throw new OpsError('Synthetic provider outage', 503);
    return { data: [laterMessage], nextCursor: null };
  };
  await act(async () => current.select('supportDetail', caseId));
  await act(async () => current.loadMore());
  assert.equal(presented.at(-1).status, 503);
  assert.equal(presented.at(-1).code, undefined);
  assert.deepEqual(threadReferences(), [message.message_reference]);
  assert.equal(current.nextCursor, 'thread-next');
  assert.match(current.error, /kontrollera anslutningen/i);
  await act(async () => current.retry());
  assert.deepEqual(threadReferences(), [message.message_reference, laterMessage.message_reference]);
  assert.deepEqual(presented.map(entry => entry.cursor), [null, 'thread-next', 'thread-next']);
}));

test('the initial missing case already carries an explicit Web adapter 404 distinct from service outage', () => run(async () => {
  provideDetail = () => { throw missing(); };
  await act(async () => current.select('supportDetail', caseId));
  assert.deepEqual(presented, [{ pathname: `/api/mobile/customer/support/${caseId}`, cursor: null, status: 404, code: 'support_case_not_found' }]);
  assert.equal(current.support, null);
}));

test('opening a removed case from the list gives the same controlled recovery as a later removal', () => run(async () => {
  await act(async () => current.select('support'));
  assert.deepEqual(ownReferences(), [caseId]);
  provideDetail = () => { throw missing(); };
  await act(async () => current.select('supportDetail', caseId));
  assert.equal(presented.at(-1).code, 'support_case_not_found');
  const alert = current.error;
  provideCases = () => pagination([supportPayload(refreshedCase).data]);
  await act(async () => current.retry());
  assert.deepEqual({ alert: /ärendet hittades inte/i.test(alert), active: current.authenticated,
    support: current.support, ownReferences: ownReferences(), resource: current.resource }, {
    alert: true, active: true, support: null, ownReferences: [refreshedCase], resource: 'support',
  });
}));

test('an invalid cursor arriving after navigation cannot replace the current customer view', () => run(async () => {
  let release;
  let started;
  const inFlight = new Promise(resolve => { started = resolve; });
  provideCases = cursor => {
    if (cursor === null) return pagination([supportPayload().data], 'pending-page');
    return new Promise((_resolve, reject) => {
      release = () => reject(invalidCursor());
      started();
    });
  };
  await act(async () => current.select('support'));
  let loading;
  await act(async () => { loading = current.loadMore(); await inFlight; });
  await act(async () => current.switchView('contracts'));
  await act(async () => { release(); await loading; });
  assert.deepEqual({ currentView: current.resource, rows: current.rows, error: current.error, cursor: current.nextCursor },
    { currentView: 'contracts', rows: [], error: '', cursor: null });
}));

test('a temporary support list failure retains the page for a retry', () => run(async () => {
  let retried = false;
  provideCases = cursor => {
    if (cursor === null) return pagination([supportPayload().data], 'pending-page');
    assert.equal(cursor, 'pending-page');
    if (!retried) {
      retried = true;
      throw new OpsError('Synthetic catalogue outage', 503);
    }
    return pagination([supportPayload(anotherCase).data]);
  };
  await act(async () => current.select('support'));
  await act(async () => current.loadMore());
  assert.equal(presented.at(-1).status, 503);
  assert.deepEqual(ownReferences(), [caseId]);
  assert.equal(current.nextCursor, 'pending-page');
  await act(async () => current.retry());
  assert.deepEqual(ownReferences(), [caseId, anotherCase]);
  assert.deepEqual(presented.map(entry => entry.cursor), [null, 'pending-page', 'pending-page']);
}));
