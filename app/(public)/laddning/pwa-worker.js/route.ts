import { chargingPwaEnabled, chargingPwaScope } from '@/lib/charging/publicPwa'

export const dynamic = 'force-dynamic'

const offlineHtml = `<!doctype html>
<html lang="sv">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gridex Laddning – utan anslutning</title>
<style>
  html { color-scheme: dark; font-family: system-ui, sans-serif; background: #0f1115; color: #f8fafc; }
  main { max-width: 34rem; margin: min(18vh, 8rem) auto; padding: 1.5rem; }
  h1 { font-size: clamp(2rem, 8vw, 3rem); }
  p { line-height: 1.6; }
  a { display: inline-flex; align-items: center; min-height: 44px; color: #35c9d7; }
</style>
<main>
  <h1>Gridex Laddning</h1>
  <p>Du är offline. Anslut till internet för att se aktuella priser och villkor eller öppna laddportalen.</p>
  <a href="${chargingPwaScope}">Försök igen</a>
</main>
</html>`

const install = `self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));`

const enabledWorker = `${install}
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.headers.has('authorization') ||
      url.origin !== self.location.origin || url.pathname !== ${JSON.stringify(chargingPwaScope)} || url.search) return;

  // The navigation always uses the network. The only offline response is this static public document.
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(${JSON.stringify(offlineHtml)}, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    },
  })));
});`

const disabledWorker = `${install}
self.addEventListener('activate', event => event.waitUntil(self.registration.unregister()));`

export function GET() {
  return new Response(chargingPwaEnabled() ? enabledWorker : disabledWorker, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'Service-Worker-Allowed': chargingPwaScope,
    },
  })
}
