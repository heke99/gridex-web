import { chargingHttpsOrigin, chargingLinkEnabled, chargingPrivateHeaders } from '@/lib/charging/accountLink'

export const dynamic = 'force-dynamic'

// Standalone consent screen. No site analytics, third-party scripts or persistent auth storage.
export function GET() {
  const key = process.env.GRIDEX_CHARGING_PUBLISHABLE_KEY ?? ''
  if (!chargingLinkEnabled() || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) return new Response(null,{status:404})
  const auth = chargingHttpsOrigin(process.env.GRIDEX_CHARGING_AUTH_URL)
  return new Response(`<!doctype html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Koppla laddkonto · Gridex</title>
<style>
*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;min-height:100svh;background:#071317;color:#f5fbfb;font:16px/1.5 system-ui,sans-serif}
main{width:min(92vw,460px);padding:clamp(20px,5vw,36px);border:1px solid #284348;border-radius:26px;background:#10232a;margin:24px auto}
h1{font-size:clamp(25px,6vw,32px);line-height:1.15;letter-spacing:-.03em}strong{color:#64efcf;font-size:13px;letter-spacing:.11em}
p{color:#bfd1d4;overflow-wrap:anywhere}input,button{width:100%;margin:6px 0 16px;padding:13px;font:inherit;border:1px solid #527079;border-radius:12px;background:#071317;color:inherit}
button{color:#052521;background:#67efd0;font-weight:650;cursor:pointer;border:none}button:disabled{opacity:.55}
a{display:block;color:#9bead8;text-align:center;padding:10px}#message{color:#ffcb98}#message:empty{display:none}
</style></head>
<body><main data-auth="${auth}" data-public-key="${key}">
<strong>GRIDEX &nbsp; / &nbsp; LADDNING</strong><h1>Koppla ditt laddkonto</h1>
<p id="info" role="status">Öppna kopplingen från Laddning på Mina sidor.</p>
<form id="login" hidden method="post">
<label>E-post för laddkontot<input id="email" type="email" autocomplete="username" required></label>
<label>Lösenord<input id="password" type="password" autocomplete="current-password" required></label>
<button>Logga in på laddkontot</button></form>
<form id="mfa" hidden method="post"><label>Kod från din autentiseringsapp<input type="text" id="otp" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label><button>Verifiera kod</button></form>
<section id="consent" hidden><p>Gridex får visa dina bilar, abonnemang, laddningar och fakturor på Mina sidor. Du kan ta bort kopplingen när du vill utan att avsluta abonnemanget.</p>
<button id="approve" type="button">Godkänn kopplingen</button></section>
<p id="message" role="alert"></p>
<a id="back" href="/mina-sidor/laddning">Tillbaka till Mina sidor</a>
</main><script src="/gridex-consent-v1.js"></script></body></html>`,{headers:{
    ...chargingPrivateHeaders,'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':`default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' ${auth}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
  }})
}
