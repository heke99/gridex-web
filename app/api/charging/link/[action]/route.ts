import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { CustomerPortalAccessError, getPortalSession } from '@/lib/customerPortal/service'
import {
  ChargingServiceError, bindChargingLinkSession, callChargingService, chargingHttpsOrigin,
  chargingLinkCookie, chargingLinkEnabled, chargingPrivateHeaders, isLinkCode,
} from '@/lib/charging/accountLink'

const chargingPage = '/mina-sidor/laddning'
const prefix = '/v1/gridex/customer-link/'
const callbackScript = `
(async function(){
 const values = new URLSearchParams(location.hash.slice(1)).getAll('code');
 history.replaceState(null,'',location.pathname);
 const back = '/mina-sidor/laddning';
 if(values.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(values[0])) {
   location.replace(back+'?feedback=invalid');
   return;
 }
 try {
   const result = await fetch('/api/charging/link/complete',{
     method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:values[0]}),
   });
   location.replace(result.ok ? back : back+'?feedback='+(result.status >= 500 ? 'unavailable' : 'invalid'));
 } catch { location.replace(back+'?feedback=unavailable'); }
})();
`

const callbackIntegrity = createHash('sha256').update(callbackScript).digest('base64')

function reply(status: number, code: string) {
  return NextResponse.json({code},{status,headers:chargingPrivateHeaders})
}

export async function GET(_request: Request, {params}: {params:Promise<{action:string}>}) {
  if (!chargingLinkEnabled() || (await params).action !== 'return') return reply(404,'not_found')
  return new Response(`<!doctype html><html lang="sv"><meta charset="utf-8"><title>Koppla laddkonto</title><p role="status">Verifierar kopplingen till ditt laddkonto …</p><noscript><a href="${chargingPage}">Återgå till Laddning</a></noscript><script>${callbackScript}</script></html>`,{
    headers:{
      ...chargingPrivateHeaders, 'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':`default-src 'none'; script-src 'sha256-${callbackIntegrity}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
      'X-Robots-Tag':'noindex, nofollow',
    },
  })
}

export async function POST(request: Request, {params}: {params:Promise<{action:string}>}) {
  const {action} = await params
  if (!chargingLinkEnabled() || !['begin','complete','revoke'].includes(action)) return reply(404,'not_found')
  let origin: string
  try {
    origin = chargingHttpsOrigin(process.env.GRIDEX_CHARGING_WEB_ORIGIN ?? 'https://gridex.se')
  } catch {
    return reply(503,'charging_unavailable')
  }
  if (request.headers.get('origin') !== origin) return reply(403,'origin_denied')

  function back(feedback?: string) {
    const url = new URL(chargingPage,origin)
    if (feedback) url.searchParams.set('feedback',feedback)
    return NextResponse.redirect(url, {status:303,headers:chargingPrivateHeaders})
  }

  try {
    const {supabase,user} = await getPortalSession()
    if (!user.email_confirmed_at || user.is_anonymous) throw new CustomerPortalAccessError()
    if (action === 'revoke') {
      await callChargingService(user.id,'link.revoke',prefix+'revoke',{})
      return back('removed')
    }

    const {data} = await supabase.auth.getClaims()
    const sessionBinding = bindChargingLinkSession(user.id,data?.claims)
    if (action === 'begin') {
      const portal = new URL('/koppla-gridex',chargingHttpsOrigin(process.env.GRIDEX_CHARGING_PORTAL_ORIGIN))
      const result = await callChargingService(user.id,'link.begin',prefix+'attempts',{sessionBinding})
      const attempt = (result as {attempt?:unknown} | null)?.attempt
      if (!isLinkCode(attempt)) throw new ChargingServiceError(503,'charging_unavailable')
      portal.hash = new URLSearchParams({attempt}).toString()
      const response = NextResponse.redirect(portal,{status:303,headers:{...chargingPrivateHeaders,'Referrer-Policy':'no-referrer'}})
      response.cookies.set(chargingLinkCookie,attempt,{
        secure:true,httpOnly:true,sameSite:'lax',path:'/api/charging/link',maxAge:600,
      })
      return response
    }

    const {cookies} = await import('next/headers')
    const attempt = (await cookies()).get(chargingLinkCookie)?.value
    if (!isLinkCode(attempt) || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return reply(409,'charging_link_attempt_unavailable')
    }
    const raw = await request.text()
    let body: {code?:unknown} | null = null
    if (raw.length <= 120) {
      try { body = JSON.parse(raw) as {code?:unknown} | null } catch {}
    }
    if (!isLinkCode(body?.code)) return reply(409,'charging_link_attempt_unavailable')
    await callChargingService(user.id,'link.finish',prefix+'complete',{attempt,code:body.code,sessionBinding})
    const response = new NextResponse(null,{status:204,headers:chargingPrivateHeaders})
    response.cookies.set(chargingLinkCookie,'',{secure:true,httpOnly:true,sameSite:'lax',path:'/api/charging/link',maxAge:0})
    return response
  } catch (error) {
    const status = error instanceof CustomerPortalAccessError ? 401 : error instanceof ChargingServiceError ? error.status : 503
    if (action === 'complete') return reply(status,status >= 500 ? 'charging_unavailable' : 'charging_link_attempt_unavailable')
    return back(status >= 500 ? 'unavailable' : 'invalid')
  }
}
