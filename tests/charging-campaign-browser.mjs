import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3140')
assert.ok(['localhost', '127.0.0.1'].includes(origin.hostname), 'use a local Gridex Web build')
const portal = process.argv[3] ?? 'https://ladda.flexexa.com'
assert.ok(['https://ladda.flexexa.com', 'https://ladda.gridex.se'].includes(portal), 'use an expected portal origin')
const campaignPath = '/energiguide?partner=gridex'
const existingOrders = portal + '/bestallningar?partner=gridex'
const campaignOrder = portal + '/elbilsabonnemang/flexexa/orderoversikt?partner=gridex'
const campaignNotice = 'Länken visar vilken kampanj du kommer från. Rabatt kräver verifierad elleverans.'
const draftKey = 'gridex.energy-guide.v1'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ['--disable-background-networking'],
})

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
    await expect(page.getByRole('link', { name: 'Logga in i laddportalen' })).toHaveAttribute('href', portal + '/')
    await expect(page.getByRole('link', { name: 'Fortsätt en befintlig beställning' })).toHaveAttribute('href', portal + '/bestallningar')
    await page.goto(new URL('/utvecklare', origin).href)
    await expect(page.getByRole('link', { name: 'Öppna Energiguiden' })).toHaveAttribute('href', campaignPath)
    await page.goto(new URL('/partner/gridex', origin).href)
    await page.getByRole('button', { name: 'Avvisa', exact: true }).click()
    if (process.env.CHARGING_CAMPAIGN_EXPECT_CATALOG_UNAVAILABLE === 'true') {
      await expect(page.getByText('Aktuella priser och villkor kan inte hämtas just nu. Försök igen senare.')).toBeVisible()
    }
    await expect(page.getByRole('link', { name: 'Fortsätt en befintlig beställning' })).toHaveAttribute('href', existingOrders)
    const guideLink = page.getByRole('link', { name: 'Kartlägg ditt hem' })
    await expect(guideLink).toHaveAttribute('href', campaignPath)
    await guideLink.focus()
    await guideLink.press('Enter')
    await expect(page).toHaveURL(new URL(campaignPath, origin).href)
    await expect(notice).toBeVisible()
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
    assert.equal(exportResult.recommendations.find(item => item.id === 'ev').href, '/laddning')
    assert.equal(exportResult.profile.partner, undefined)

    await recommendation.focus()
    await recommendation.press('Enter')
    await expect(page.getByRole('heading', { name: 'Portal fixture' })).toBeVisible()
    assert.deepEqual(intercepted, [{ url: campaignOrder, referer: undefined }])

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
      ambiguousRejected: 3, interceptedPortalRequests: intercepted.length, draftAndExportUnchanged: true }))
    await context.close()
  }
} finally {
  await browser.close()
}
