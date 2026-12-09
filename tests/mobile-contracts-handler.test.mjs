import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContractsHandler } from '../lib/mobile/contractsHandler.ts';
const token = 'valid-token-123456789';
const req = (suffix = '', authorization = `Bearer ${token}`) => new Request(`https://tenant.test/api/mobile/customer/contracts${suffix}`, { headers: { authorization } });

test('disabled route never authenticates or calls OPS', async () => {
  const handler = createContractsHandler({ enabled: () => false, authenticate: () => { throw Error('unexpected'); } });
  assert.equal((await handler(req())).status, 404);
});
test('unverified or missing token never reaches customer data', async () => {
  let reads = 0;
  const handler = createContractsHandler({ enabled: () => true, authenticate: async () => null, contracts: async () => { reads++; return []; } });
  assert.equal((await handler(req('', ''))).status, 401);
  assert.equal((await handler(req())).status, 401);
  assert.equal(reads, 0);
});
test('customer overrides are rejected before identity lookup', async () => {
  const handler = createContractsHandler({ enabled: () => true, authenticate: () => { throw Error('unexpected'); } });
  assert.equal((await handler(req('?customerId=another-customer'))).status, 400);
});
test('only verified subject is forwarded and responses cannot be cached', async () => {
  const handler = createContractsHandler({ enabled: () => true, authenticate: async value => { assert.equal(value, token); return 'verified-subject'; },
    contracts: async (subject, value) => { assert.equal(subject, 'verified-subject'); assert.equal(value, token); return [{ reference: 'contract-one', name: null, status: null, startDate: null }]; } });
  const response = await handler(req());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await response.json()).data.contracts[0].reference, 'contract-one');
});
test('upstream errors never reveal tokens or customer details', async () => {
  const handler = createContractsHandler({ enabled: () => true, authenticate: async () => 'verified', contracts: async () => { throw Error(token); } });
  const response = await handler(req());
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes(token));
});

test('the same handler never reuses one customer response for another session', async () => {
  const handler = createContractsHandler({ enabled: () => true,
    authenticate: async value => value === token ? 'customer-one' : 'customer-two',
    contracts: async subject => [{ reference: `contract-for-${subject}`, name: null, status: null, startDate: null }],
  });
  const first = await (await handler(req())).json();
  const second = await (await handler(req('', 'Bearer another-valid-token-123456'))).json();
  assert.equal(first.data.contracts[0].reference, 'contract-for-customer-one');
  assert.equal(second.data.contracts[0].reference, 'contract-for-customer-two');
});

test('support cursor paging accepts only one bounded cursor and returns explicit continuation',async()=>{
 const handler=createContractsHandler({enabled:()=>true,authenticate:async()=> 'own',contracts:async(_subject,_token,cursor)=>{assert.equal(cursor,'opaque+/=');return{items:[],page:{hasMore:false,nextCursor:null}};}},'support',true);
 const response=await handler(req('?cursor=opaque%2B%2F%3D'));assert.equal(response.status,200);assert.deepEqual((await response.json()).page,{hasMore:false,nextCursor:null});
 for(const suffix of ['?cursor=a&cursor=b','?cursor=','?cursor=a&customerId=foreign'])assert.equal((await handler(req(suffix))).status,400);
});

test('a rejected support cursor is a sanitized 400 while provider outages remain unavailable', async () => {
  const { OpsError } = await import('../lib/ops/errors.ts');
  for (const resource of ['support', 'supportDetail']) {
    for (const status of [400, 503]) {
      const handler = createContractsHandler({ enabled: () => true, authenticate: async () => 'verified',
        contracts: async () => { throw new OpsError('private upstream detail ' + token, status, { code: 'invalid_cursor' }); },
      }, resource, true);
      const response = await handler(req('?cursor=wrong-customer'));
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(await response.json(), status === 400
        ? { code: 'invalid_cursor', error: 'Sidmarkören är ogiltig. Hämta listan igen.' }
        : { error: 'Kunduppgifterna kan inte hämtas just nu.' });
    }
  }
});

test('foreign invoice denial is a sanitized 404; other OPS failures stay unavailable', async () => {
  const { OpsError } = await import('../lib/ops/errors.ts');
  for (const status of [403, 404, 401, 500, 503]) {
    const notFound = [403, 404].includes(status);
    const handler = createContractsHandler({ enabled: () => true, authenticate: async () => 'verified',
      contracts: async () => { throw new OpsError('private upstream detail ' + token, status, { code: 'private_upstream_code' }); },
    }, 'invoiceDetail');
    const response = await handler(req());
    assert.equal(response.status, notFound ? 404 : 503);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), notFound
      ? { code: 'invoice_not_found', error: 'Fakturan hittades inte.' }
      : { error: 'Kunduppgifterna kan inte hämtas just nu.' });
  }
});
