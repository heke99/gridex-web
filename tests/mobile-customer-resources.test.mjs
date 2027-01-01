import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeResource } from '../lib/mobile/customerResources.ts';
import { createContractsHandler } from '../lib/mobile/contractsHandler.ts';
test('site projection excludes internal data and preserves missing address', () => {
  const [site] = normalizeResource('sites', { data: [{ facility_reference: 'site-1', address: { street: 'Testgatan', private: 'hidden' }, secret: 'hidden' }] });
  assert.equal(site.address, 'Testgatan'); assert.equal(site.city, null); assert.ok(!JSON.stringify(site).includes('hidden'));
});
test('invoice projection preserves zero/credit amounts and never invents missing amounts', () => {
  for (const amount of [0, -100, 143.25, null, undefined, NaN, '100']) {
    const [invoice] = normalizeResource('invoices', { data: { invoices: [{ invoice_reference: 'inv-1', amount_inc_vat: amount }] } });
    assert.equal(invoice.amount, typeof amount === 'number' && Number.isFinite(amount) ? amount : null);
  }
});
test('mobile invoices keep verified Stockholm period dates without changing older rows', async () => {
  const invoices = [
    { invoice_reference: 'calendar', period_start: '2028-02-29', period_end: '2028-02-29' },
    { invoice_reference: 'stockholm', period_start: '2026-03-29T22:30:00Z', period_end: '2026-04-30T23:15:00+02:00' },
    { invoice_reference: 'partial', period_start: '2026-10-01', period_end: '2026-10-31T23:59:59' },
    { invoice_reference: 'invalid', period_start: '2026-02-30', period_end: '2026-02-29T12:00:00+01:00' },
    { invoice_reference: 'reversed', period_start: '2026-02-02', period_end: '2026-02-01' },
    { invoice_reference: 'reversed-instants', period_start: '2026-02-02T18:00:00+01:00', period_end: '2026-02-02T16:00:00Z' },
    { invoice_reference: 'historical', periodStart: '1999-01-01', periodEnd: '1999-01-02' },
  ];
  const handler = createContractsHandler({
    enabled: () => true,
    authenticate: async () => 'verified-customer',
    contracts: async subject => {
      assert.equal(subject, 'verified-customer');
      return normalizeResource('invoices', { data: { invoices } });
    },
  }, 'invoices', true);
  const response = await handler(new Request('https://tenant.test/api/mobile/customer/invoices', {
    headers: { authorization: 'Bearer valid-token-12345678' },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const base = { number: null, status: null, amount: null, currency: null, dueDate: null, paidAt: null };
  assert.deepEqual((await response.json()).data.invoices, [
    { reference: 'calendar', ...base, periodStart: '2028-02-29', periodEnd: '2028-02-29' },
    { reference: 'stockholm', ...base, periodStart: '2026-03-30', periodEnd: '2026-04-30' },
    { reference: 'partial', ...base, periodStart: '2026-10-01' },
    { reference: 'invalid', ...base },
    { reference: 'reversed', ...base },
    { reference: 'reversed-instants', ...base },
    { reference: 'historical', ...base },
  ]);
});
test('resource envelope and reference omissions fail closed', () => {
  for (const resource of ['contracts', 'sites', 'invoices']) {
    assert.throws(() => normalizeResource(resource, { data: null }));
    assert.throws(() => normalizeResource(resource, { data: [{}] }));
  }
});
for (const resource of ['sites', 'invoices']) {
  test(`${resource} shares verified-subject authorization and denies identity overrides`, async () => {
    const handler = createContractsHandler({ enabled: () => true, authenticate: async () => 'verified-customer',
      contracts: async subject => { assert.equal(subject, 'verified-customer'); return []; } }, resource);
    const request = suffix => new Request(`https://tenant.test/api/mobile/customer/${resource}${suffix}`, { headers: { authorization: 'Bearer valid-token-12345678' } });
    assert.equal((await handler(request('?customerId=foreign'))).status, 400);
    const response = await handler(request('')); assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data[resource], []);
  });
}

test('notice in days is sent alone so installed apps never show zero months', () => {
  const contract = terms => normalizeResource('contracts', { data: [{ contract_reference: 'contract-1', status: 'active', ...terms }] })[0];
  const days = contract({ notice_days: 14, notice_months: 0 });
  assert.equal(days.noticeDays, 14); assert.equal(Object.hasOwn(days, 'noticeMonths'), false);
  for (const notice_months of [0, 1]) {
    const months = contract({ notice_months });
    assert.equal(months.noticeMonths, notice_months); assert.equal(Object.hasOwn(months, 'noticeDays'), false);
  }
});
