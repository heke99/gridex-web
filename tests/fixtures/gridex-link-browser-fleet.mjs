import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const fleetSize = 105;
const latestMonth = '2026-10';
const previousMonth = '2026-09';
const unsealedMonth = '2026-11';

async function seedBusiness(stack, label) {
  const owner = await stack.customer(label, { business: true, licensed: false });
  await stack.pg.query(`INSERT INTO charging_subscription.product_access
    (account_id,product_key,status,version,approved_by,reason) VALUES ($1,'charging_subscription','active',1,$2,'Local fleet fixture')`,
  [owner.account, owner.claim.subject]);
  return owner;
}

async function addMember(stack, account, role) {
  const person = await stack.customer(`fleet ${role}`, { business: false, licensed: false });
  const { rows: [identity] } = await stack.pg.query(`SELECT principal_id FROM charging_subscription.identities
    WHERE issuer=$1 AND subject=$2`, [person.claim.issuer, person.claim.subject]);
  await stack.pg.query('INSERT INTO charging_subscription.memberships(account_id,principal_id,role) VALUES ($1,$2,$3)',
    [account, identity.principal_id, role]);
  return { ...person, account, principal: identity.principal_id };
}

export async function seedFleetBrowserFixture(stack, { importChargingEvidence, closeRoamingCosts }) {
  const owner = await seedBusiness(stack, 'Gridex fleet');
  const other = await seedBusiness(stack, 'Separate fleet');
  const account = owner.account;
  const billing = await addMember(stack, account, 'billing');
  const driver = await addMember(stack, account, 'driver');
  const { rows: seeded } = await stack.pg.query(`INSERT INTO charging_subscription.vehicles
    (id,account_id,country,plate,verified_at,verification_ref)
    SELECT gen_random_uuid(),$1,'SE','FLE'||lpad(n::text,3,'0'),
      CASE WHEN n%2=1 THEN now() END, CASE WHEN n%2=1 THEN 'fleet-browser-fixture' END
    FROM generate_series(1,$2::integer) n
    RETURNING id,plate,(verified_at IS NOT NULL) AS verified`, [account, fleetSize]);
  const vehicles = seeded.sort((left, right) => left.plate.localeCompare(right.plate));
  assert.equal(vehicles.length, fleetSize);
  const driverVehicle = vehicles.at(-1);
  const subscription = randomUUID();
  await stack.pg.query(`INSERT INTO charging_subscription.subscriptions(id,account_id,vehicle_id,contract,billing,starts_at,ends_at)
    VALUES ($1,$2,$3,'active','paid','2026-12-01','2027-01-01')`, [subscription, account, driverVehicle.id]);
  await stack.pg.query('INSERT INTO charging_subscription.driver_grants(account_id,principal_id,subscription_id) VALUES ($1,$2,$3)',
    [account, driver.principal, subscription]);

  function cdr(accountId, month, externalReference, cost, energy) {
    const startsAt = Date.parse(`${month}-15T10:00:00Z`);
    return { accountId, channel:'public', source:'isolated:fleet-browser', externalReference,
      sourceRevisionReference:'initial-fixture', expectedRevision:0, verificationReference:'internal-fixture-proof',
      startsAt, endsAt:startsAt + 3_600_000, energyWh:energy, publicCostExcludingVatMinor:cost, currency:'SEK' };
  }
  const first = cdr(account, latestMonth, 'fleet-private-cdr-one', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  const second = cdr(account, latestMonth, 'fleet-private-cdr-two', 7, 9);
  for (const input of [first, second, cdr(account, previousMonth, 'fleet-private-credit', -50, 2500),
    cdr(account, unsealedMonth, 'fleet-unsealed-cdr', 100, 3500), cdr(other.account, latestMonth, 'other-fleet-cdr', 500, 4500)]) {
    await importChargingEvidence(stack.db, input);
  }
  const cleanPeriod = async (accountId, month) => {
    const result = await closeRoamingCosts(stack.db, { accountId, month, closeReference:`internal-${month}-${accountId}` });
    return { month, closedAt:new Date(result.close.closedAt).toISOString() };
  };
  const firstClosed = await cleanPeriod(account, latestMonth);
  const previousClosed = await cleanPeriod(account, previousMonth);
  const foreignClosed = await cleanPeriod(other.account, latestMonth);
  await importChargingEvidence(stack.db, { ...first, sourceRevisionReference:'corrected-after-close',
    expectedRevision:1, energyWh:100, publicCostExcludingVatMinor:100 });

  return {
    owner, billing, driver, other, vehicles, driverVehicle,
    periods: [
      { ...firstClosed, documentCount:'2', publicEnergyWh:'9007199254741000', publicCostExcludingVatMinor:'9007199254740998', currency:'SEK' },
      { ...previousClosed, documentCount:'1', publicEnergyWh:'2500', publicCostExcludingVatMinor:'-50', currency:'SEK' },
    ],
    foreignPeriods: [{ ...foreignClosed, documentCount:'1', publicEnergyWh:'4500', publicCostExcludingVatMinor:'500', currency:'SEK' }],
  };
}

export async function verifyFleetBrowserFixture(fleet, { connect, browserRequest }) {
  const { owner, billing, driver, other, vehicles, driverVehicle, periods, foreignPeriods } = fleet;
  const account = owner.account;

  const readBoth = async ({ page, webSession }, resource, options, status = 200) => {
    const query = '?' + new URLSearchParams(options);
    const web = await browserRequest(page, '/fixture/web/' + resource + query);
    const mobile = await browserRequest(page, '/api/mobile/customer/charging/' + resource + query, webSession);
    for (const response of [web, mobile]) {
      assert.equal(response.status, status);
      assert.equal(response.cache, 'private, no-store');
    }
    if (status === 200) assert.deepEqual(mobile.data.data.charging, web.data);
    else {
      assert.deepEqual(web.data, { code:'charging_access_denied' });
      assert.deepEqual(mobile.data, { code:'charging_access_denied' });
    }
    return web.data;
  };

  for (const person of [owner, billing]) {
    const browser = await connect(person);
    const overview = await readBoth(browser, 'overview', { account });
    assert.equal(overview.accountId, account);
    assert.equal(overview.accounts.find(item => item.id === account)?.canReadRoamingCostPeriods, true);
    assert.equal(overview.vehiclesHasMore, true);
    assert.deepEqual(overview.vehicles, vehicles.slice(0, 100));

    const listed = [], visited = new Set();
    let cursor = null;
    do {
      assert.ok(!visited.has(cursor), 'each vehicle cursor advances');
      visited.add(cursor);
      const page = await readBoth(browser, 'vehicles', cursor ? { account, cursor } : { account });
      assert.equal(page.accountId, account);
      assert.ok(page.items.length <= 25);
      listed.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    assert.deepEqual(listed, vehicles);

    assert.deepEqual(await readBoth(browser, 'roaming-cost-periods', { account }), { accountId:account, items:periods, nextCursor:null });
    assert.deepEqual(await readBoth(browser, 'roaming-cost-periods', { account, cursor:periods[0].month }),
      { accountId:account, items:[periods[1]], nextCursor:null });
    await readBoth(browser, 'vehicles', { account:other.account }, 403);
    await readBoth(browser, 'roaming-cost-periods', { account:other.account }, 403);
  }

  const driverBrowser = await connect(driver);
  const driverOverview = await readBoth(driverBrowser, 'overview', { account });
  assert.equal(driverOverview.accounts.find(item => item.id === account)?.canReadRoamingCostPeriods, false);
  assert.equal(driverOverview.vehiclesHasMore, false);
  assert.deepEqual(await readBoth(driverBrowser, 'vehicles', { account }), { accountId:account, items:[driverVehicle], nextCursor:null });
  await readBoth(driverBrowser, 'roaming-cost-periods', { account }, 403);

  const otherBrowser = await connect(other);
  assert.deepEqual(await readBoth(otherBrowser, 'roaming-cost-periods', { account:other.account }),
    { accountId:other.account, items:foreignPeriods, nextCursor:null });
  await readBoth(otherBrowser, 'roaming-cost-periods', { account }, 403);
  await readBoth(otherBrowser, 'vehicles', { account }, 403);
}
