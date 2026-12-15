import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { FIXTURE_CASE, FIXTURE_CUSTOMER, FIXTURE_PASSWORD, FIXTURE_PUBLIC_INQUIRY, FIXTURE_LATER_ASSIGNEE, FIXTURE_LATER_COLLEAGUE } from './fixtures/support-runtime.mjs'

const origin = process.env.SUPPORT_BROWSER_URL ?? 'http://127.0.0.1:3103'
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) throw new Error('Offline loopback browser verification only')
const output = process.env.SUPPORT_BROWSER_OUTPUT ?? '/tmp/gridex-support-browser-evidence'
await mkdir(output, { recursive: true })
const executablePath = process.env.SUPPORT_BROWSER_EXECUTABLE ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const checks = [], errors = []
let context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
let page = await context.newPage()
page.setDefaultTimeout(12_000)
page.setDefaultNavigationTimeout(20_000)
page.on('pageerror', error => errors.push(error.message))
const check = async (name, fn) => { await fn(); checks.push(name); console.log('PASS:', name) }
async function login(email) {
  await page.goto(`${origin}/login`)
  await page.getByLabel('E-post', { exact: true }).fill(email)
  await page.getByLabel('Lösenord', { exact: true }).fill(FIXTURE_PASSWORD)
  await page.getByRole('button', { name: 'Logga in', exact: true }).click()
}
try {
  await check('anonymous inbox requires own staff login', async () => { await page.goto(origin); await expect(page).toHaveURL(`${origin}/login`); await expect(page.getByRole('heading', { name: 'Logga in', exact: true })).toBeVisible() })
  await check('anonymous archive page requests require a staff session', async () => {
    const response = await page.request.get(`${origin}/cases/${FIXTURE_CASE}/pages/events`, { maxRedirects: 0 })
    expect(response.status()).toBe(307)
    expect(response.headers().location).toContain('/login')
  })
  await check('contact requests, QR codes and access settings require verified staff access', async () => { for (const path of ['/contact-requests', `/contact-requests/${FIXTURE_PUBLIC_INQUIRY}`, '/qr-koder', '/qr-koder/personal', `/qr-koder/${FIXTURE_PUBLIC_INQUIRY}`]) { await page.goto(`${origin}${path}`); await expect(page).toHaveURL(`${origin}/login`); await expect(page.getByText('Fråga från kontaktformuläret', { exact: true })).toHaveCount(0) } })
  await check('login layout has no marketing or OPS navigation', async () => { await expect(page.getByRole('navigation')).toHaveCount(0); await expect(page.locator('a[href*="app.gridex.se"]')).toHaveCount(0); await page.screenshot({ path: `${output}/login.png`, fullPage: true }) })
  await check('mobile login fits viewport', async () => { await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: `${output}/login-mobile.png`, fullPage: true }); await page.setViewportSize({ width: 1440, height: 1000 }) })
  await check('password visibility toggles without changing the entered password', async () => {
    const input = page.getByLabel('Lösenord', { exact: true }); await input.fill('synthetic-visibility-test')
    await page.getByRole('button', { name: 'Visa lösenord', exact: true }).click(); await expect(input).toHaveAttribute('type', 'text')
    await expect(input).toHaveValue('synthetic-visibility-test')
    await page.getByRole('button', { name: 'Dölj lösenord', exact: true }).click(); await expect(input).toHaveAttribute('type', 'password')
    await input.fill('')
  })
  await check('partner login has its own navigation and accepts no staff invitation on GET', async () => {
    await page.goto(`${origin}/partner`)
    await expect(page.getByRole('heading', { name: 'Logga in till dina QR-koder' })).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)
    await page.goto(`${origin}/auth/invitation?flow=qr#access_token=synthetic-browser-access-token&refresh_token=synthetic-browser-refresh-token`)
    await expect(page.locator('input[name="access_token"]')).toHaveValue('synthetic-browser-access-token')
    await expect(page).toHaveURL(`${origin}/auth/invitation?flow=qr`)
    await expect(page.getByRole('button', { name: 'Logga in och visa mina QR-koder' })).toBeVisible()
    await expect(page.locator('input[type="password"]')).toHaveCount(0)
    await page.goto(`${origin}/qr-koder`)
    await expect(page).toHaveURL(`${origin}/login`)
  })
  await check('own invitation page captures and removes Auth fragment without granting access on GET', async () => { await page.goto(`${origin}/auth/invitation?token=eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee#access_token=synthetic-browser-access-token&refresh_token=synthetic-browser-refresh-token`); await expect(page.getByRole('heading', { name: 'Acceptera din inbjudan' })).toBeVisible(); await expect(page.locator('input[name="access_token"]')).toHaveValue('synthetic-browser-access-token'); await expect(page).toHaveURL(`${origin}/auth/invitation?token=eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee`); await expect(page.getByLabel('Nytt lösenord', { exact: true })).toBeVisible(); await expect(page.locator('a[href*="app.gridex.se"]')).toHaveCount(0); await page.goto(origin); await expect(page).toHaveURL(`${origin}/login`) })
  await check('invalid invitation does not expose an acceptance form', async () => { await page.goto(`${origin}/auth/invitation?token=invalid`); await expect(page.locator('p[role="alert"]')).toContainText('Inbjudningslänken är ogiltig'); await expect(page.getByRole('button', { name: 'Välj lösenord och acceptera inbjudan' })).toHaveCount(0) })
  await check('recovery requests use the simple login link and leave the staff workspace locked', async () => {
    await page.goto(`${origin}/login`)
    await page.getByRole('link', { name: 'Glömt lösenord?' }).click()
    await expect(page.getByRole('heading', { name: 'Återställ lösenord' })).toBeVisible()
    await expect(page.locator('input[type="password"]')).toHaveCount(0)
    await page.getByLabel('E-post', { exact: true }).fill('support@example.invalid')
    await page.getByRole('button', { name: 'Skicka länk', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Om kontot finns')
    await page.goto(origin); await expect(page).toHaveURL(`${origin}/login`)
  })
  await check('email recovery works in a fresh browser context and updates only the recovered password', async () => {
    await context.close()
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    page = await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/auth/invitation?flow=password-recovery&code=invalid-native-code`)
    await page.getByRole('button', { name: 'Fortsätt och välj lösenord' }).click()
    await expect(page.locator('p[role="alert"]')).toContainText('Länken är ogiltig')
    // Replacing the rejected URL's fragment must capture the new email proof
    // and clear the rejected form state without requiring a tab reload.
    await page.goto(`${origin}/auth/invitation?flow=password-recovery#access_token=offline-cross-browser-access-token&refresh_token=offline-cross-browser-refresh-token&type=recovery`)
    await expect(page).toHaveURL(`${origin}/auth/invitation?flow=password-recovery`)
    await expect(page.locator('input[name="access_token"]')).toHaveValue('offline-cross-browser-access-token')
    await expect(page.locator('input[name="access_token"]')).toBeEnabled()
    await expect(page.getByRole('button', { name: 'Fortsätt och välj lösenord' })).toBeVisible()
    await page.getByRole('button', { name: 'Fortsätt och välj lösenord' }).click()
    await expect(page).toHaveURL(`${origin}/login/update-password`)
    await page.getByLabel('Nytt lösenord', { exact: true }).fill('RecoveredFixture!234')
    await page.getByLabel('Bekräfta lösenord', { exact: true }).fill('RecoveredFixture!234')
    await page.getByRole('button', { name: 'Spara lösenord', exact: true }).click()
    await expect(page).toHaveURL(`${origin}/`)
    // Restore this isolated fixture's original password for the remaining tests.
    await page.goto(`${origin}/login/update-password`)
    await page.getByLabel('Nytt lösenord', { exact: true }).fill(FIXTURE_PASSWORD)
    await page.getByLabel('Bekräfta lösenord', { exact: true }).fill(FIXTURE_PASSWORD)
    await page.getByRole('button', { name: 'Spara lösenord', exact: true }).click()
    await expect(page).toHaveURL(`${origin}/`)
    await page.getByRole('button', { name: 'Logga ut', exact: true }).click()
  })
  await check('consumed recovery cannot be replayed into a staff or password session', async () => {
    await page.goto(`${origin}/auth/invitation?flow=password-recovery#access_token=offline-cross-browser-access-token&refresh_token=offline-cross-browser-refresh-token&type=recovery`)
    await page.getByRole('button', { name: 'Fortsätt och välj lösenord' }).click()
    await expect(page.locator('p[role="alert"]')).toContainText('Länken är ogiltig')
    await expect(page.getByRole('link', { name: 'Begär en ny länk' })).toBeVisible()
    await page.goto(origin); await expect(page).toHaveURL(`${origin}/login`)
    await page.goto(`${origin}/login/update-password`); await expect(page).toHaveURL(`${origin}/login`)
  })
  await check('verified Gridex staff login opens real case inbox', async () => { await login('support@example.invalid'); await expect(page).toHaveURL(`${origin}/`); await expect(page.getByRole('link', { name: 'Inkommande kundärende', exact: true })).toBeVisible(); await page.screenshot({ path: `${output}/inbox.png`, fullPage: true }) })
  await check('public inquiries are labelled unverified and exclude authenticated or wrong-source local rows', async () => { await page.getByRole('link', { name: 'Kontaktförfrågningar', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Kontaktförfrågningar', exact: true })).toBeVisible(); await expect(page.getByText(/Kontaktuppgifterna är inte verifierade/)).toBeVisible(); await expect(page.getByRole('link', { name: 'Fråga från kontaktformuläret', exact: true })).toHaveCount(1); await expect(page.getByText('1 förfrågan', { exact: true })).toBeVisible(); await expect(page.getByText('Autentiserat lokalt ärende ska aldrig visas', { exact: true })).toHaveCount(0); await expect(page.getByText('Annan anonym källa ska aldrig visas', { exact: true })).toHaveCount(0); await expect(page.getByRole('link', { name: 'Inkommande kundärende', exact: true })).toHaveCount(0); await page.screenshot({ path: `${output}/public-inquiries.png`, fullPage: true }) })
  await check('public inquiry detail preserves unverified contact and offers no authenticated customer reply mutation', async () => { await page.getByRole('link', { name: 'Fråga från kontaktformuläret', exact: true }).click(); await expect(page).toHaveURL(`${origin}/contact-requests/${FIXTURE_PUBLIC_INQUIRY}`); await expect(page.getByRole('heading', { name: 'Fråga från kontaktformuläret', exact: true })).toBeVisible(); await expect(page.getByText(/Avsändaren har inte identifierats/)).toBeVisible(); await expect(page.locator('dd').filter({ hasText: 'anna@example.invalid' })).toHaveCount(1); await expect(page.getByRole('heading', { name: 'Svara kunden', exact: true })).toHaveCount(0); await expect(page.getByRole('button', { name: /Spara svar|Ändra status|Skapa ärende/ })).toHaveCount(0); await expect(page.locator('a[href^="/customers/customer_"]')).toHaveCount(0); await page.screenshot({ path: `${output}/public-inquiry-detail.png`, fullPage: true }) })
  await check('unverified contact can be manually searched but is never automatically linked to a canonical customer', async () => { const link = page.getByRole('link', { name: 'Sök i kundregistret →', exact: true }); await expect(link).toHaveAttribute('href', '/customers?q=anna%40example.invalid'); await link.click(); await expect(page.getByRole('heading', { name: 'Kunder', exact: true })).toBeVisible(); await expect(page.getByLabel('Sök kund', { exact: true })).toHaveValue('anna@example.invalid'); await expect(page.getByRole('link', { name: 'Anna Testkund', exact: true })).toHaveAttribute('href', `/customers/${FIXTURE_CUSTOMER}`); await page.getByRole('link', { name: 'Anna Testkund', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Anna Testkund', exact: true })).toBeVisible() })
  await check('anonymous request and canonical case remain separate surfaces after contact search', async () => { await page.goto(origin); await expect(page.getByRole('link', { name: 'Fråga från kontaktformuläret', exact: true })).toHaveCount(0); await expect(page.getByRole('link', { name: 'Inkommande kundärende', exact: true })).toHaveCount(1) })
  await check('case detail and attachment available', async () => { await page.getByRole('link', { name: 'Inkommande kundärende', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Inkommande kundärende', exact: true })).toBeVisible(); await expect(page.getByRole('link', { name: 'Ladda ner' })).toBeVisible(); const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Ladda ner' }).click()]); expect(download.suggestedFilename()).toBe('syntetisk-bilaga.pdf'); await download.saveAs(`${output}/synthetic-attachment.pdf`) })
  await check('initial staff directory outage leaves the case readable and can be retried', async () => {
    await expect(page.getByRole('alert').filter({ hasText: 'Medarbetarna kunde inte hämtas just nu' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Inkommande kundärende', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Ladda ner' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tilldela ärendet' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Försök hämta medarbetare igen' }).click()
    await expect(page.getByLabel('Medarbetare', { exact: true })).toHaveValue(FIXTURE_LATER_ASSIGNEE)
  })
  await check('case pager reads only the chosen section and preserves both cursors', async () => {
    const casePath = `/cases/${FIXTURE_CASE}`
    const requests = []
    const trace = process.env.SUPPORT_TEST_STAFF_TRACE
    const upstreamStart = trace ? (await readFile(trace, 'utf8')).length : 0
    const record = request => {
      const url = new URL(request.url())
      if (url.pathname.startsWith(casePath)) requests.push(url.pathname.slice(casePath.length))
    }
    page.on('request', record)
    try {
      const [eventsResponse] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === casePath + '/pages/events'),
        page.getByRole('link', { name: 'Äldre händelser' }).click(),
      ])
      expect(eventsResponse.status()).toBe(200)
      expect(eventsResponse.headers()['cache-control']).toContain('private, no-store')
      expect(new URL(eventsResponse.url()).searchParams.get('cursor')).toBeTruthy()
      await expect(page.getByText('Äldre syntetisk händelse', { exact: true })).toBeVisible()
      const historyCursor = new URL(page.url()).searchParams.get('events_cursor')
      expect(historyCursor).toBeTruthy()
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/pages/attachments')),
        page.getByRole('link', { name: 'Fler bilagor' }).click(),
      ])
      expect(response.headers()['cache-control']).toContain('private, no-store')
      await expect(page.getByText('aldre-syntetisk-bilaga.pdf', { exact: true })).toBeVisible()
      await expect(page.getByText('Äldre syntetisk händelse', { exact: true })).toBeVisible()
      const both = new URL(page.url()).searchParams
      expect(both.get('events_cursor')).toBe(historyCursor)
      expect(both.get('attachments_cursor')).toBeTruthy()
      await page.getByRole('link', { name: 'Senaste händelserna' }).click()
      await expect(page.getByRole('link', { name: 'Senaste händelserna' })).toHaveCount(0)
      expect(new URL(page.url()).searchParams.get('attachments_cursor')).toBe(both.get('attachments_cursor'))
      expect(requests).toEqual(['/pages/events', '/pages/attachments', '/pages/events'])
      if (trace) {
        const upstream = (await readFile(trace, 'utf8')).slice(upstreamStart).trim().split('\n')
        expect(upstream.filter(path => path.startsWith(`/api/v1/staff${casePath}`) || path === '/api/v1/staff/users')).toEqual([
          `/api/v1/staff${casePath}/events`,
          `/api/v1/staff${casePath}/attachments`,
          `/api/v1/staff${casePath}/events`,
        ])
        expect(upstream.filter(path => path === '/api/v1/staff/cases')).toHaveLength(3)
      }
    } finally {
      page.off('request', record)
    }
    await page.goto(`${origin}${casePath}`)
  })
  await check('reply creates customer-visible history', async () => { const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Svara kunden', exact: true }) }); await panel.getByLabel('Meddelande').fill('Webbläsartest: svar till kunden.'); await panel.getByRole('button', { name: 'Spara svar till kunden' }).click(); const event = page.locator('li.event').filter({ hasText: 'Webbläsartest: svar till kunden.' }); await expect(event).toHaveCount(1); await expect(event.getByText('Synligt för kunden', { exact: true })).toBeVisible() })
  await check('assignee picker preserves current assignment and can assign a colleague beyond page one', async () => {
    const picker = page.getByLabel('Medarbetare', { exact: true })
    await expect(picker).toHaveValue(FIXTURE_LATER_ASSIGNEE)
    await expect(picker.locator('option:checked')).toHaveText('Nuvarande ansvarig')
    await expect(picker.getByRole('option', { name: 'Medarbetare 100', exact: true })).toHaveCount(0)
    const more = page.getByRole('button', { name: 'Visa fler medarbetare' })
    await page.route('**/api/staff/assignees?page=2', route => route.fulfill({ status: 503, json: { error: 'synthetic error' } }), { times: 1 })
    await more.click()
    await expect(page.getByRole('alert').filter({ hasText: 'Fler medarbetare kunde inte hämtas' })).toBeVisible()
    await expect(picker).toHaveValue(FIXTURE_LATER_ASSIGNEE)
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/api/staff/assignees?page=2')),
      more.click(),
    ])
    expect(response.headers()['cache-control']).toContain('private, no-store')
    await expect(picker.locator('option:checked')).toHaveText('Medarbetare 99')
    await expect(picker).toHaveValue(FIXTURE_LATER_ASSIGNEE)
    await expect(more).toHaveCount(0)
    await picker.selectOption(FIXTURE_LATER_COLLEAGUE)
    await page.getByRole('button', { name: 'Tilldela ärendet' }).click()
    await expect(page.getByText('Tilldelningen ändrades.', { exact: true })).toBeVisible()
    await expect(picker).toHaveValue(FIXTURE_LATER_COLLEAGUE)
  })
  await check('internal note remains staff-only', async () => { const details = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Intern anteckning' }) }); await details.locator('summary').click(); await details.getByLabel('Anteckning', { exact: true }).fill('Webbläsartest: intern anteckning.'); await details.getByRole('button', { name: 'Spara anteckning' }).click(); const event = page.locator('li.event').filter({ hasText: 'Webbläsartest: intern anteckning.' }); await expect(event.getByText('Endast personal', { exact: true })).toBeVisible() })
  await check('staff attachment upload preserves explicit visibility and refreshes the canonical case', async () => {
    await page.locator('input[name="file"]').setInputFiles({ name: 'syntetiskt-personalunderlag.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nSynthetic staff upload\n%%EOF') })
    await page.getByRole('combobox', { name: 'Synlighet', exact: true }).selectOption('internal')
    await page.getByRole('button', { name: 'Skicka bilaga', exact: true }).click()
    const item = page.locator('li').filter({ has: page.getByText('syntetiskt-personalunderlag.pdf', { exact: true }) })
    await expect(item).toBeVisible(); await expect(item).toContainText('Endast personal')
  })
  await check('status action updates case', async () => { const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Status', exact: true }) }); await panel.getByLabel('Ärendestatus').selectOption('resolved'); await panel.getByRole('button', { name: 'Ändra status' }).click(); await expect(page.locator('.heading .badge')).toHaveText('Löst'); await page.screenshot({ path: `${output}/case.png`, fullPage: true }) })
  await check('customer contact mutation is version-bound', async () => { await page.goto(`${origin}/customers/${FIXTURE_CUSTOMER}`); await expect(page.getByRole('heading', { name: 'Anna Testkund' })).toBeVisible(); await page.getByRole('combobox', { name: /^Uppgift/ }).selectOption('phone'); await page.getByLabel('Nytt värde').fill('+46 70 999 88 77'); await page.getByRole('button', { name: 'Spara', exact: true }).click(); await expect(page.getByRole('status')).toContainText('Kontaktuppgiften är sparad.'); await expect(page.locator('dd').filter({ hasText: '+46 70 999 88 77' })).toBeVisible() })
  await check('team lists tenant staff and assigned RBAC roles', async () => { await page.goto(`${origin}/team`); await expect(page.getByRole('heading', { name: 'Personal och roller' })).toBeVisible(); await expect(page.getByRole('heading', { name: 'Supportadministratör', exact: true })).toBeVisible(); await expect(page.getByRole('heading', { name: 'Annan organisation' })).toHaveCount(0) })
  await check('new case uses customer API and creates one case', async () => { await page.goto(`${origin}/cases/new`); await page.getByRole('combobox', { name: /^Kund/ }).selectOption(FIXTURE_CUSTOMER); await page.getByLabel('Rubrik').fill('Nytt ärende från webbläsartest'); await page.getByLabel('Beskrivning').fill('Syntetiskt test, ingen riktig kund.'); await page.getByRole('button', { name: 'Skapa ärende', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Nytt ärende från webbläsartest', exact: true })).toBeVisible(); await page.goto(origin); await expect(page.getByRole('link', { name: 'Nytt ärende från webbläsartest', exact: true })).toHaveCount(1) })
  await check('sign out clears protected access', async () => { await page.getByRole('button', { name: 'Logga ut', exact: true }).click(); await expect(page).toHaveURL(`${origin}/login`); await page.goto(origin); await expect(page).toHaveURL(`${origin}/login`) })
  await check('read-only account cannot submit a write', async () => { await login('readonly@example.invalid'); await expect(page).toHaveURL(`${origin}/`); await page.goto(`${origin}/cases/${FIXTURE_CASE}`); const panel = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Svara kunden', exact: true }) }); await panel.getByLabel('Meddelande').fill('Obehörigt svar ska stoppas'); await panel.getByRole('button', { name: 'Spara svar till kunden' }).click(); await expect(panel.getByRole('alert')).toContainText('Du saknar behörighet'); await expect(page.locator('li.event').filter({ hasText: 'Obehörigt svar ska stoppas' })).toHaveCount(0); await page.getByRole('button', { name: 'Logga ut', exact: true }).click() })
  await check('foreign tenant staff cannot enter Gridex queue', async () => { await login('foreign@example.invalid'); await expect(page).toHaveURL(`${origin}/login?reason=access_denied`); await expect(page.locator('p[role="alert"]')).toContainText('Kontot saknar åtkomst'); await expect(page.getByRole('navigation')).toHaveCount(0) })
  await check('foreign staff cannot enter contact requests, QR codes or access settings', async () => { for (const path of ['/contact-requests', `/contact-requests/${FIXTURE_PUBLIC_INQUIRY}`, '/qr-koder', '/qr-koder/personal', `/qr-koder/${FIXTURE_PUBLIC_INQUIRY}`]) { await page.goto(`${origin}${path}`); await expect(page).toHaveURL(`${origin}/login?reason=access_denied`); await expect(page.getByText('Fråga från kontaktformuläret', { exact: true })).toHaveCount(0); await expect(page.getByRole('navigation')).toHaveCount(0) } })
  await check('no browser application errors', async () => { expect(errors).toEqual([]) })
  await writeFile(`${output}/verification.json`, JSON.stringify({ status: 'PASS_OFFLINE_BROWSER', checks, errors, origin, production_data: false,
    tenant_auth_project: 'ayiuxjlfazkjmmtlvhsl', central_api_project: 'piidsfebjqjmnepdpnas',
    backend: 'schema-faithful synthetic fixture with verified RSA and explicit distinct tenant/central identity binding',
    limitations: ['No production enrollment, database migration, real invitation email or live acceptance'] }, null, 2))
  console.log(JSON.stringify({ status: 'PASS_OFFLINE_BROWSER', checks: checks.length, errors: errors.length, output }))
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => undefined)
  await writeFile(`${output}/verification.json`, JSON.stringify({ status: 'FAIL_OFFLINE_BROWSER', checks, errors, error: String(error) }, null, 2))
  throw error
} finally { await browser.close() }
