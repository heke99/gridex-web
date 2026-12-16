import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3219').origin
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  const requests = []
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/api/support/public' && request.method() === 'POST') {
      requests.push(request.postDataJSON())
      return route.fulfill({ json: { ok: true, ticketId: 'local-only', confirmation_status: 'queued' } })
    }
    return request.method() === 'GET' ? route.continue() : route.abort()
  })
  async function checkLayout() {
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 850 })
      // Chromium can report the new viewport with the previous breakpoint's padding until paint.
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      const overflow = await page.evaluate(() => [...document.querySelectorAll('html,main h1,main h2,main a,main button')]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el => el.innerText.slice(0, 40)))
      assert.deepEqual(overflow, [], page.url() + ' ' + width + ' ' + overflow)
    }
    await page.setViewportSize({ width: 375, height: 812 })
  }

  await page.goto(origin + '/elpriser')
  await page.getByRole('button', { name: 'Avvisa', exact: true }).click()
  await checkLayout()
  const areas = page.getByRole('navigation', { name: 'Elpris per elområde' })
  await expect(areas.getByRole('link', { name: /dagens spotpris/ })).toHaveAttribute('href', '/elpriser/elpris-idag#dagens-pris')
  for (const code of ['SE1', 'SE2', 'SE3', 'SE4']) {
    const href = '/elpriser/' + code.toLowerCase()
    await expect(areas.getByRole('link', { name: new RegExp(code) })).toHaveAttribute('href', href)
    await page.goto(origin + href)
    await expect(page.locator('main h1')).toContainText(code)
    await expect(page.locator('main').getByText('Se dagens spotpris för ' + code).first())
      .toHaveAttribute('href', '/elpriser/elpris-idag?area=' + code + '#dagens-pris')
    await checkLayout()
    await page.goto(origin + '/elpriser')
  }
  for (const route of ['/elavtal/jamfor-elavtal', '/elavtal/foretag']) {
    await page.goto(origin + route)
    await checkLayout()
    await expect(page.getByRole('region', { name: 'Jämför påslag och månadsavgift' })).toContainText(
      route.endsWith('foretag') ? 'exklusive moms' : 'inklusive moms',
    )
    const usage = page.getByLabel('Årsförbrukning (kWh)', { exact: true })
    for (const [value, result] of [['60 000', 'samma årsavgifter'], ['100000', 'avtal B blir avgifterna 800 kr'], ['20000', 'avtal A blir avgifterna 800 kr'], ['-1', 'Ange hela'], ['', 'Ange hela']]) {
      await usage.fill(value)
      await expect(page.locator('#fee-result')).toContainText(result)
    }
  }
  for (const [path, subject, category] of [
    ['/elavtal/foretag', 'Elavtal för företag', 'contract'],
    ['/elavtal/fastighetsagare', 'Elavtal för fastighetsägare', 'contract'],
    ['/foretag/flottladdning', 'Flottladdning för företag', 'charging'],
  ]) {
    await page.goto(origin + path)
    await checkLayout()
    if (category === 'charging') {
      await expect(page.getByRole('link', { name: 'Kontakta Gridex om flottladdning' }))
        .toHaveAttribute('href', 'mailto:support@gridex.se?subject=Flottladdning')
    }
    await page.locator('main a[href^="/kundservice?arende="]').first().click()
    await expect(page.locator('#subject')).toHaveValue(subject)
    await expect(page.locator('#category')).toHaveValue(category)
    await checkLayout()
    await page.locator('#name').fill('Test Testsson')
    await page.locator('#email').fill('test@example.invalid')
    await page.locator('#message').fill('Isolerat test utan leverans')
    await page.locator('main button[type="submit"]').click()
    await expect(page.getByText('Tack! Ditt ärende har skickats.')).toBeVisible()
    assert.equal(requests.at(-1).subject, subject)
    assert.equal(requests.at(-1).category, category)
  }
  assert.equal(requests.length, 3)
  for (const path of ['/kundservice', '/kundservice?arende=unknown', '/kundservice?arende=foretag&arende=flottladdning', '/kundservice/laddning']) {
    await page.goto(origin + path)
    await expect(page.locator('#subject')).toHaveValue('')
    await expect(page.locator('#category')).toHaveValue(path.endsWith('/laddning') ? 'charging' : 'general')
    await checkLayout()
  }
  console.log('Passed area links, fee comparison, mobile layouts and isolated contact flows.')
} finally {
  await browser.close()
}
