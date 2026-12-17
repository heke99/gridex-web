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

export async function seedFleetBrowserFixture(stack, { importChargingEvidence, closeRoamingCosts, reviewChargingAttribution }) {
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
  const previous = cdr(account, previousMonth, 'fleet-private-credit', -50, 2500);
  const negativeHalf = cdr(account, latestMonth, 'fleet-private-half-credit', -1, 2000);
  const positiveHalf = cdr(account, latestMonth, 'fleet-private-unassigned-half', 1, 2000);
  const importCdr = input => importChargingEvidence(stack.db, input);
  const bigEvidence = await importCdr(first);
  const smallEvidence = await importCdr(second);
  const previousEvidence = await importCdr(previous);
  await importCdr(cdr(account, unsealedMonth, 'fleet-unsealed-cdr', 100, 3500));
  await importCdr(cdr(other.account, latestMonth, 'other-fleet-cdr', 500, 4500));

  const attributed = vehicles[0];
  const credited = vehicles[2];
  const reassigned = vehicles[4];
  const assign = (evidence, vehicle, reference, expectedReview = 0) => reviewChargingAttribution(stack.db, {
    accountId:account, evidenceId:evidence.evidenceId, revision:evidence.revision, expectedReview,
    vehicleId:vehicle?.id ?? null, method:vehicle ? 'verified_meter_session' : 'shared_charger',
    reviewReference:`fixture-review-${reference}`, proofReference:`internal-${reference}`,
  });
  let creditEvidence, unassignedEvidence;
  if (reviewChargingAttribution) {
    creditEvidence = await importCdr(negativeHalf);
    unassignedEvidence = await importCdr(positiveHalf);
    await assign(bigEvidence, attributed, 'large');
    await assign(smallEvidence, attributed, 'small');
    await assign(creditEvidence, credited, 'half-credit');
    await assign(previousEvidence, credited, 'previous-credit');
  }
  const cleanPeriod = async (accountId, month) => {
    const result = await closeRoamingCosts(stack.db, { accountId, month, closeReference:`internal-${month}-${accountId}` });
    return { month, closedAt:new Date(result.close.closedAt).toISOString() };
  };
  const firstClosed = await cleanPeriod(account, latestMonth);
  const previousClosed = await cleanPeriod(account, previousMonth);
  const foreignClosed = await cleanPeriod(other.account, latestMonth);
  const corrected = await importCdr({ ...first, sourceRevisionReference:'corrected-after-close',
    expectedRevision:1, energyWh:100, publicCostExcludingVatMinor:100 });
  if (reviewChargingAttribution) {
    await assign(corrected, reassigned, 'late-large-correction');
    await assign(creditEvidence, null, 'late-unassign-credit', 1);
    await assign(unassignedEvidence, reassigned, 'late-assign');
  }

  const total = (documentCount, publicEnergyWh, publicCostExcludingVatMinor, weightedPublicCostExcludingVatMinorPerKwh) =>
    ({ documentCount, publicEnergyWh, publicCostExcludingVatMinor, weightedPublicCostExcludingVatMinorPerKwh });
  const byVehicle = (vehicle, amounts) => ({ vehicleId:vehicle.id, plate:vehicle.plate, ...amounts });
  const breakdowns = reviewChargingAttribution ? [
    { accountId:account, month:latestMonth,
      items:[byVehicle(attributed, total('2', '9007199254741000', '9007199254740998', '1000')),
        byVehicle(credited, total('1', '2000', '-1', '-1'))].sort((a, b) => a.vehicleId.localeCompare(b.vehicleId)),
      unassigned:total('1', '2000', '1', '1'), nextCursor:null },
    { accountId:account, month:previousMonth, items:[byVehicle(credited, total('1', '2500', '-50', '-20'))],
      unassigned:total('0', '0', '0', null), nextCursor:null },
  ] : null;

  return {
    owner, billing, driver, other, vehicles, driverVehicle, breakdowns, unsealedMonth,
    periods: [
      { ...firstClosed, documentCount:breakdowns ? '4' : '2', publicEnergyWh:breakdowns ? '9007199254745000' : '9007199254741000',
        publicCostExcludingVatMinor:'9007199254740998', currency:'SEK' },
      { ...previousClosed, documentCount:'1', publicEnergyWh:'2500', publicCostExcludingVatMinor:'-50', currency:'SEK' },
    ],
    foreignPeriods: [{ ...foreignClosed, documentCount:'1', publicEnergyWh:'4500', publicCostExcludingVatMinor:'500', currency:'SEK' }],
  };
}

export async function verifyFleetBrowserFixture(fleet, { connect, browserRequest, fleetExportEnabled, fleetExportOrigin }) {
  const { owner, billing, driver, other, vehicles, driverVehicle, periods, foreignPeriods, breakdowns, unsealedMonth } = fleet;
  const account = owner.account;
  const periodsPath = '/mina-sidor/laddning/flottkostnader';
  const vehicleCosts = month => 'roaming-cost-periods/' + month + '/vehicle-totals';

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
      const code = status === 404 ? 'charging_item_not_found' : 'charging_access_denied';
      assert.deepEqual(web.data, { code });
      assert.deepEqual(mobile.data, { code });
    }
    return web.data;
  };

  const assertPeriodList = (actual, accountId, expected) => {
    assert.deepEqual({ ...actual, items:actual.items.map(item => {
      if (breakdowns) return item;
      const snapshot = { ...item };
      delete snapshot.vehicleTotalsAvailable;
      return snapshot;
    }) }, { accountId, items:breakdowns ? expected.map(item => ({ ...item, vehicleTotalsAvailable:true })) : expected,
      nextCursor:null });
  };
  const directPath = (month, accountId) => `${periodsPath}/${month}?${new URLSearchParams({ account:accountId })}`;
  const visit = (page, path) => page.goto(new URL(path, page.url()).href);
  const exportLink = page => page.getByRole('link', { name:'Öppna CSV-export i laddportalen' });
  const verifyExportLink = async (page, month) => {
    const entry = exportLink(page);
    if (!fleetExportEnabled) {
      assert.equal(await entry.count(), 0);
      return;
    }
    const target = new URL('/foretag/ekonomi', fleetExportOrigin);
    target.search = new URLSearchParams({ account, month }).toString();
    assert.equal(await entry.getAttribute('href'), target.href);
    assert.equal(await entry.getAttribute('referrerpolicy'), 'no-referrer');
  };

  const verifyBreakdown = async (browser) => {
    const { page } = browser;
    const [latest, previous] = breakdowns;
    for (const expected of breakdowns) {
      assert.deepEqual(await readBoth(browser, vehicleCosts(expected.month), { account }),
        fleetExportEnabled ? { ...expected, portalExportAvailable:true,
          ...(expected.unassigned.documentCount === '0' ? {} : {unassignedItemsAvailable:true}) } : expected);
    }
    await visit(page, `${periodsPath}?account=${account}`);
    const entry = page.getByRole('link', { name:`Visa fordonskostnader för ${latest.month}` });
    assert.equal(await entry.getAttribute('href'), directPath(latest.month, account));
    await entry.click();
    await page.waitForURL(url => url.pathname + url.search === directPath(latest.month, account));
    assert.equal(await page.getByRole('heading', { name:`Flottkostnader per fordon ${latest.month}` }).count(), 1);
    await verifyExportLink(page, latest.month);
    const assigned = page.getByRole('list', { name:'Kostnader per fordon' });
    for (const item of latest.items) assert.equal(await assigned.getByRole('heading', { name:item.plate, exact:true }).count(), 1);
    assert.equal(await assigned.getByRole('heading', { name:'FLE005', exact:true }).count(), 0);
    const assignedText = (await assigned.innerText()).replace(/\s+/gu, ' ');
    assert.match(assignedText, /90 071 992 547 409,98 kr/);
    assert.match(assignedText, /−0,01 kr\/kWh/);
    const unassigned = page.getByRole('region', { name:'Utan fordonskoppling i perioden' });
    assert.match((await unassigned.innerText()).replace(/\s+/gu, ' '), /0,01 kr\/kWh/);

    await visit(page, directPath(previous.month, account));
    await verifyExportLink(page, previous.month);
    assert.match(await unassigned.innerText(), /Ej tillämpligt/);
    for (const month of [unsealedMonth, '2026-08']) {
      await readBoth(browser, vehicleCosts(month), { account }, 404);
      await visit(page, directPath(month, account));
      assert.match(await page.getByRole('status').innerText(), /Kostnadsperioden eller dess fordonsfördelning är inte tillgänglig/);
      assert.equal(await assigned.count(), 0);
      assert.equal(await exportLink(page).count(), 0);
    }
  };

  const verifyBreakdownDenied = async (browser, deniedAccount) => {
    await readBoth(browser, vehicleCosts(breakdowns[0].month), { account:deniedAccount }, 403);
    await visit(browser.page, directPath(breakdowns[0].month, deniedAccount));
    assert.match(await browser.page.getByRole('status').innerText(), /Du har inte åtkomst till uppgifterna/);
    assert.equal(await browser.page.getByRole('list', { name:'Kostnader per fordon' }).count(), 0);
    assert.equal(await exportLink(browser.page).count(), 0);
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

    assertPeriodList(await readBoth(browser, 'roaming-cost-periods', { account }), account, periods);
    assertPeriodList(await readBoth(browser, 'roaming-cost-periods', { account, cursor:periods[0].month }), account, [periods[1]]);
    await readBoth(browser, 'vehicles', { account:other.account }, 403);
    await readBoth(browser, 'roaming-cost-periods', { account:other.account }, 403);
    if (breakdowns) {
      await verifyBreakdown(browser);
      await verifyBreakdownDenied(browser, other.account);
    }
  }

  const driverBrowser = await connect(driver);
  const driverOverview = await readBoth(driverBrowser, 'overview', { account });
  assert.equal(driverOverview.accounts.find(item => item.id === account)?.canReadRoamingCostPeriods, false);
  assert.equal(driverOverview.vehiclesHasMore, false);
  assert.deepEqual(await readBoth(driverBrowser, 'vehicles', { account }), { accountId:account, items:[driverVehicle], nextCursor:null });
  await readBoth(driverBrowser, 'roaming-cost-periods', { account }, 403);
  if (breakdowns) await verifyBreakdownDenied(driverBrowser, account);

  const otherBrowser = await connect(other);
  assertPeriodList(await readBoth(otherBrowser, 'roaming-cost-periods', { account:other.account }), other.account, foreignPeriods);
  await readBoth(otherBrowser, 'roaming-cost-periods', { account }, 403);
  await readBoth(otherBrowser, 'vehicles', { account }, 403);
  if (breakdowns) await verifyBreakdownDenied(otherBrowser, account);
}
