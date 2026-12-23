import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3140')
assert.ok(['localhost', '127.0.0.1'].includes(origin.hostname), 'use a local Gridex Web build')
const portal = process.argv[3] ?? 'https://ladda.flexexa.com'
assert.ok(['https://ladda.flexexa.com', 'https://ladda.gridex.se'].includes(portal), 'use an expected portal origin')
const portalReady = portal === 'https://ladda.gridex.se'
const campaignPath = '/energiguide?partner=gridex'
const existingOrders = portal + '/bestallningar?partner=gridex'
const campaignOrder = portalReady ? portal + '/elbilsabonnemang/laddabonnemang/orderoversikt?partner=gridex' : '/laddning'
const campaignNotice = 'Länken visar vilken kampanj du kommer från. Rabatt kräver verifierad elleverans.'
const draftKey = 'gridex.energy-guide.v1'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ['--disable-background-networking'],
})

async function expectPublicSkipLink(page) {
  await expect(page.getByRole('banner')).toHaveCount(1)
  await page.getByRole('link', { name: 'Hoppa till innehåll' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await page.keyboard.press('Tab')
  assert.ok(await page.evaluate(() => document.querySelector('main')?.contains(document.activeElement)))
}

try {
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' })
    const intercepted = []
    await context.route('**/*', route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin.origin) return route.continue()
      if (url.href === campaignOrder && request.isNavigationRequest()) {
        intercepted.push({ url: url.href, referer: request.headers().referer })
        return route.fulfill({ contentType: 'text/html', body: '<title>Portal fixture</title><h1>Portal fixture</h1>' })
      }
      return route.abort()
    })

    const page = await context.newPage()
    const notice = page.getByText(campaignNotice, { exact: true })
    const recommendation = page.getByRole('link', { name: 'Jämför laddabonnemangen' })
    const returnLink = page.getByRole('link', { name: 'Tillbaka till erbjudandena' })
    const resultHeading = page.getByRole('heading', { name: 'Ditt energiupplägg' })
    const continueButton = page.getByRole('button', { name: 'Fortsätt', exact: true })
    const resultButton = page.getByRole('button', { name: 'Visa mitt energiupplägg' })

    await page.goto(new URL('/laddning', origin).href)
    await page.getByRole('button', { name: 'Avvisa', exact: true }).click()
    await expectPublicSkipLink(page)
    await expect(page.getByRole('link', { name: 'Fråga Gridex om kompatibilitet och täckning' }))
      .toHaveAttribute('href', 'mailto:support@gridex.se?subject=Laddkompatibilitet')
    await expect(page.getByRole('link', { name: 'Energiguiden', exact: true })).toHaveAttribute('href', '/energiguide')
    await expect(page.getByRole('link', { name: 'Logga in på Mina sidor för att se om du har tillgång till laddplanering' }))
      .toHaveAttribute('href', '/mina-sidor/laddning#laddplan')
    await expect(page.getByRole('link', { name: 'Öppna frågeformuläret' })).toHaveAttribute('href', '/kundservice/laddning')
    await expect(page.locator('a[href="https://flexexa.com/app"]')).toHaveCount(0)
    if (portalReady) {
      await expect(page.getByRole('link', { name: 'Logga in i laddportalen' })).toHaveAttribute('href', portal + '/')
      await expect(page.getByRole('link', { name: 'Fortsätt en befintlig beställning' })).toHaveAttribute('href', portal + '/bestallningar')
    } else {
      await expect(page.getByText('Aktuella priser och villkor visas här när Gridex laddportal öppnar.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Kontakta Gridex om ditt laddabonnemang' }))
        .toHaveAttribute('href', 'mailto:support@gridex.se?subject=Laddabonnemang')
      await expect(page.getByRole('link', { name: 'Fortsätt en befintlig beställning' })).toHaveCount(0)
    }
    await expect(page.locator('a[href*="flexexa"]')).toHaveCount(0)
    if (process.env.CHARGING_CAMPAIGN_EXPECT_BRANDED_CATALOG === 'true') {
      await expect(page.getByText('Gridex har tillfälligt stängt nya köp.')).toBeVisible()
      await expect(page.getByText('Köp är tillfälligt stängt. Kontakta Gridex för mer information.')).toBeVisible()
      await expect(page.getByText('Flexexa har tillfälligt stängt nya köp.')).toHaveCount(0)
    }

    await page.goto(new URL('/foretag/flottladdning', origin).href)
    await expect(page.getByRole('link', { name: 'Kontakta Gridex om flottladdning' }))
      .toHaveAttribute('href', 'mailto:support@gridex.se?subject=Flottladdning')
    const planning = page.getByRole('link', { name: 'Läs om företagsåtkomst till energiplanering' })
    await expect(planning).toHaveAttribute('href', '/utvecklare#planering')
    await planning.focus()
    await planning.press('Enter')
    await expect(page).toHaveURL(new URL('/utvecklare#planering', origin).href)
    await expect(page.getByRole('heading', { name: 'Energiplanering för godkända företag' })).toBeVisible()

    await page.goto(new URL('/utvecklare', origin).href)
    await expect(page.getByRole('link', { name: 'OpenAPI för erbjudanden' }))
      .toHaveAttribute('href', '/openapi/partner-offers-v1.json')
    await expect(page.getByRole('link', { name: 'OpenAPI för energiplanering' }))
      .toHaveAttribute('href', '/openapi/energy-planner-v1.json')
    await expect(page.getByRole('main')).not.toContainText(/flexexa/i)
    await expect(page.getByRole('link', { name: 'Öppna Energiguiden' })).toHaveAttribute('href', campaignPath)
    await expect(page.getByRole('link', { name: 'Kontakta Gridex om integrationen' }))
      .toHaveAttribute('href', 'mailto:support@gridex.se?subject=Partnerintegration')
    if (portalReady) {
      await expect(page.getByRole('link', { name: 'Öppna katalogens JSON-svar' }))
        .toHaveAttribute('href', 'https://gridex.se/api/v1/partners/gridex/offers')
      await expect(page.getByRole('link', { name: 'Begär företagsåtkomst i laddportalen' }))
        .toHaveAttribute('href', 'https://ladda.gridex.se/produkter')
    } else {
      await expect(page.getByText('Katalogen öppnar när Gridex laddportal är klar.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Öppna katalogens JSON-svar' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Fråga Gridex om företagsåtkomst' }))
        .toHaveAttribute('href', 'mailto:support@gridex.se?subject=F%C3%B6retags%C3%A5tkomst')
    }
    await expect(page.locator('a[href*="flexexa"]')).toHaveCount(0)
    await page.goto(new URL('/partner/gridex', origin).href)
    if (process.env.CHARGING_CAMPAIGN_EXPECT_CATALOG_UNAVAILABLE === 'true') {
      await expect(page.getByRole('alert').filter({ hasText: 'Aktuella priser och villkor kan inte hämtas just nu. Försök igen senare.' })).toBeVisible()
    }
    const orders = page.getByRole('link', { name: 'Fortsätt en befintlig beställning' })
    if (portalReady) await expect(orders).toHaveAttribute('href', existingOrders)
    else await expect(orders).toHaveCount(0)
    await expect(page.locator('a[href*="flexexa"]')).toHaveCount(0)
    const guideLink = page.getByRole('link', { name: 'Kartlägg ditt hem' })
    await expect(guideLink).toHaveAttribute('href', campaignPath)
    await guideLink.focus()
    await guideLink.press('Enter')
    await expect(page).toHaveURL(new URL(campaignPath, origin).href)
    await expect(notice).toBeVisible()
    await expectPublicSkipLink(page)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://gridex.se/energiguide')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'guide form overflows horizontally')

    await page.getByLabel('Hur värms bostaden?').selectOption('heat_pump')
    await continueButton.click()
    await continueButton.click()
    await page.getByLabel('Har du elbil eller laddhybrid?').selectOption('yes')
    await continueButton.click()
    await page.getByRole('checkbox', { name: 'Bättre överblick' }).check()
    await resultButton.click()
    await expect(resultHeading).toBeFocused()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'guide result overflows horizontally')
    await expect(recommendation).toHaveAttribute('href', campaignOrder)
    await expect(recommendation).toHaveAttribute('referrerpolicy', 'no-referrer')
    await expect(page.getByRole('link', { name: 'Läs om energieffektivisering' })).toHaveAttribute('href', '/guider/energieffektivisera-hemmet')
    await expect(returnLink).toHaveAttribute('href', '/partner/gridex')

    const draft = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), draftKey)
    assert.deepEqual(Object.keys(draft).sort(), ['profile', 'step', 'time', 'version'])
    assert.equal(draft.profile.ev, 'yes')
    const exportUrl = await page.getByRole('link', { name: 'Spara min sammanfattning' }).getAttribute('href')
    const exportResult = JSON.parse(decodeURIComponent(exportUrl.split(',')[1]))
    assert.match(exportResult.version, /^gridex-energy-profile-/)
    assert.doesNotMatch(JSON.stringify(exportResult), /flexexa/i)
    assert.equal(exportResult.recommendations.find(item => item.id === 'ev').href, '/laddning')
    assert.equal(exportResult.profile.partner, undefined)

    await recommendation.focus()
    await recommendation.press('Enter')
    if (portalReady) await expect(page.getByRole('heading', { name: 'Portal fixture' })).toBeVisible()
    else await expect(page).toHaveURL(new URL('/laddning', origin).href)
    assert.deepEqual(intercepted, portalReady ? [{ url: campaignOrder, referer: undefined }] : [])

    await page.goto(new URL(campaignPath, origin).href)
    await resultButton.click()
    await returnLink.focus()
    await returnLink.press('Enter')
    await expect(page).toHaveURL(new URL('/partner/gridex', origin).href)
    await page.getByRole('link', { name: 'Energiguiden', exact: true }).click()
    await expect(page).toHaveURL(new URL('/energiguide', origin).href)
    await expect(notice).toHaveCount(0)
    await resultButton.click()
    await expect(recommendation).toHaveAttribute('href', '/laddning')
    await expect(returnLink).toHaveCount(0)

    for (const query of ['partner=Gridex', 'partner=gridex&partner=other', 'partner=gridex&partner=gridex']) {
      await page.goto(new URL(`/energiguide?${query}`, origin).href)
      await expect(notice).toHaveCount(0)
      await resultButton.click()
      await expect(recommendation).toHaveAttribute('href', '/laddning')
      await expect(returnLink).toHaveCount(0)
    }
    console.log(JSON.stringify({ width, portal, campaign: true, noHorizontalOverflow: true, keyboardLinks: true, defaultAfterCampaign: true,
      ambiguousRejected: 3, interceptedPortalRequests: intercepted.length, gridexExport: true }))
    await context.close()
  }
} finally {
  await browser.close()
}
