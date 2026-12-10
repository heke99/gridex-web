import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3140')
assert.ok(['localhost', '127.0.0.1'].includes(origin.hostname), 'use a local Gridex Web build')
const enabled = !process.argv.includes('--disabled')
const profile = await mkdtemp(join(tmpdir(), 'gridex-charging-pwa-'))
let context

try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHARGING_PWA_CHROMIUM_PATH,
    headless: true,
    args: ['--disable-background-networking'],
  })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort())
  const page = await context.newPage()
  const chargingUrl = new URL('/laddning', origin).href
  const manifestUrl = new URL('/laddning/manifest.webmanifest', origin).href
  const online = await page.goto(chargingUrl)
  assert.equal(online.status(), 200)
  const manifestResponse = await context.request.get(manifestUrl)

  if (!enabled) {
    assert.equal(manifestResponse.status(), 404)
    assert.equal(await page.locator('link[rel="manifest"]').count(), 0)
    assert.deepEqual(await page.evaluate(async () => await navigator.serviceWorker.getRegistrations()), [])
    console.log('PWA disabled by default')
  } else {
    assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'), '/laddning/manifest.webmanifest')
    assert.match(manifestResponse.headers()['content-type'], /^application\/manifest\+json/)
    const manifest = await manifestResponse.json()
    assert.equal(manifest.id, '/laddning')
    assert.equal(manifest.scope, '/laddning')
    assert.equal(manifest.start_url, '/laddning')
    assert.equal(manifest.display, 'standalone')
    assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512'])

    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    const registration = await page.evaluate(async () => {
      const active = await navigator.serviceWorker.ready
      return { scope: active.scope, script: active.active.scriptURL }
    })
    assert.deepEqual(registration, { scope: chargingUrl, script: new URL('/laddning/pwa-worker.js', origin).href })
    const cdp = await context.newCDPSession(page)
    assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, [])

    const reloaded = await page.reload()
    assert.equal(reloaded.status(), 200)
    assert.equal(reloaded.fromServiceWorker(), true)
    await context.setOffline(true)
    const offline = await page.reload()
    assert.equal(offline.status(), 503)
    assert.equal(offline.fromServiceWorker(), true)
    assert.equal(offline.headers()['cache-control'], 'no-store')
    assert.match(await page.locator('main').innerText(), /Du är offline/)
    assert.equal(await page.locator('main a').getAttribute('href'), '/laddning')
    assert.equal(await page.locator('[data-catalog-version]').count(), 0)
    assert.deepEqual(await page.evaluate(() => caches.keys()), [])

    for (const path of ['/laddning?code=synthetic', '/laddning-extra', '/mina-sidor', '/energiguide']) {
      const other = await context.newPage()
      await assert.rejects(other.goto(new URL(path, origin).href), /ERR_INTERNET_DISCONNECTED/)
      await other.close()
    }
    console.log('Scope, Chromium installability, offline document and network-only navigation verified')
  }
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true })
}
