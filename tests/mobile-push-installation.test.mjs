import assert from 'node:assert/strict';
import test from 'node:test';
import { POST } from '../app/api/mobile/customer/push/installation/route.ts';
import { GET as messageTarget } from '../app/api/mobile/customer/push/message/[reference]/route.ts';

const account = '11111111-1111-4111-8111-111111111111';
const token = 'verified-synthetic-bearer-token';
const fixture = { installationId: '66666666-6666-4666-8666-666666666666', generation: 1,
  token: 'ExpoPushToken[synthetic-device-token-fixture]', channel: 'preview', platform: 'ios' };

test('installation resolves its account from the bearer; opt-out remains available during a push pause', async t => {
  const calls = [];
  let allowed = true;
  let destination = { target_type: 'invoice', target_reference: 'invoice-fixture' };
  globalThis.__mobileReadFixture = { createClient: (_url, key) => key === 'synthetic-service-key' ? {
    rpc: (method, args) => {
      calls.push([method, args]);
      return method === 'gridex_customer_push_target' ? { maybeSingle: async () => ({ data: destination, error: null }) }
        : Promise.resolve({ data: allowed, error: null });
    },
  } : { auth: { getUser: async bearer => ({ data: { user: bearer === token ? { id: account, email_confirmed_at: '2026-01-01' } : null } }) } } };
  for (const [key, value] of Object.entries({ GRIDEX_CUSTOMER_PUSH_ENABLED: 'true', GRIDEX_MOBILE_API_ENABLED: 'true',
    GRIDEX_MOBILE_CONFIG_ENABLED: 'false', GRIDEX_CUSTOMER_MESSAGES_ENABLED: 'true', GRIDEX_EXPO_PUSH_CHANNEL: 'preview',
    NEXT_PUBLIC_SUPABASE_URL: 'https://auth.fixture.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service-key', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key' })) {
    const previous = process.env[key]; process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const request = (body = fixture, auth = token) => new Request('https://gridex.fixture.invalid/api/mobile/customer/push/installation', {
    method: 'POST', headers: { authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await POST(request(fixture, 'invalid-synthetic-bearer-token'))).status, 401);
  assert.equal((await POST(request({ ...fixture, userId: 'requested-other-customer' }))).status, 400);
  assert.equal(calls.length, 0);
  const registered = await POST(request());
  assert.equal(registered.status, 200);
  assert.deepEqual(await registered.json(), { accepted: true });
  assert.deepEqual(calls, [['gridex_set_push_installation', { p_id: fixture.installationId, p_user: account,
    p_generation: 1, p_token: fixture.token, p_channel: 'preview', p_platform: 'ios' }]]);
  allowed = false;
  assert.equal((await POST(request())).status, 409);
  allowed = true;
  process.env.GRIDEX_CUSTOMER_PUSH_ENABLED = 'false';
  assert.equal((await POST(request())).status, 404);
  assert.equal((await POST(request({ ...fixture, generation: 2, token: null }))).status, 200);
  assert.equal(calls.at(-1)[1].p_token, null);
  const reference = 'notification_web_' + 'a'.repeat(32);
  const get = () => messageTarget(new Request(`https://gridex.fixture.invalid/api/mobile/customer/push/message/${reference}`,
    { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({ reference }) });
  assert.deepEqual(await (await get()).json(), { target: { section: 'faktura', reference: 'invoice-fixture' } });
  assert.deepEqual(calls.at(-1), ['gridex_customer_push_target', { p_user: account, p_recipient: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }]);
  destination = null;
  assert.equal((await get()).status, 404);
});
