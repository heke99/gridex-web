import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {chromium} from '@playwright/test'
import {paymentEvents,validFeed} from '../lib/admin/paymentEvents.ts'
import {fixtureSessionCookie,withBrowserSession} from './fixtures/gridex-link-browser-session.mjs'
import {chargingLinkCookie} from '../lib/charging/accountLink.ts'
import {GET as consent} from '../app/koppla-gridex/route.ts'
import {POST as approve} from '../app/api/charging/link/approve/route.ts'
import {POST as link, GET as callback} from '../app/api/charging/link/[action]/route.ts'

const feed = {asOf:new Date().toISOString(),pending:0,failed:0,done:1,linked:null,test:true,
  events:[{state:'done',kind:'invoice.paid',attempts:1,at:new Date().toISOString(),reason:null}]}
test('payment dashboard keeps environments, filters, empty and unavailable distinct',()=>{
  assert.equal(validFeed(feed,true,'all'),true)
  assert.equal(validFeed(feed,false,'all'),false)
  assert.equal(validFeed(feed,true,'failed'),false)
  assert.equal(validFeed({...feed,failed:null},true,'done'),false)
  assert.equal(validFeed(null,true,'all'),false)
  assert.equal(validFeed({...feed,done:0,events:[]},true,'failed'),true)
})
test('only an explicitly active superadmin can load the server feed',async t=>{
  const fake = {select(){return this},eq(){return this},limit:()=>({data:[]})}
  const ctx = {roles:['super_admin'],permissions:['admin.access'],userId:randomUUID(),supabase:{from:()=>fake}}
  const original = global.fetch
  t.after(()=>{global.fetch=original})
  let calls = 0
  global.fetch = async (_,init)=>{
    calls++
    assert.deepEqual(JSON.parse(init.body),{test_mode:true,event_status:'all'})
    return Response.json(feed)
  }
  Object.assign(process.env,{GRIDEX_CHARGING_AUTH_URL:'https://fixture.supabase.co',GRIDEX_CHARGING_READER:'fixture',
    GRIDEX_CHARGING_PUBLISHABLE_KEY:'sb_publishable_fixture'})
  for (const context of [ctx,{...ctx,roles:['admin']},{...ctx,permissions:[]}]) {
    assert.equal((await paymentEvents(context,true,'all')).allowed,false)
  }
  assert.equal(calls,0)
  fake.limit=()=>({data:[{role:'super_admin'}]})
  assert.deepEqual((await paymentEvents(ctx,true,'all')).feed,feed)
  assert.equal(calls,1)
})

test('portal login, MFA, consent, cookie-bound approval and signed return in Chromium', {timeout:60000},async t=>{
  const web='https://gridex.fixture.invalid', auth='https://charging.fixture.invalid', api='https://api.fixture.invalid'
  const original = global.fetch
  t.after(()=>{global.fetch=original})
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true})
  t.after(()=>browser.close())
  const id=randomUUID(), issuer='https://gridex-auth.fixture.invalid'
  Object.assign(process.env,{GRIDEX_CHARGING_AUTH_URL:auth,GRIDEX_CHARGING_PUBLISHABLE_KEY:'sb_publishable_fixture',
    GRIDEX_CHARGING_LINK_ENABLED:'true',GRIDEX_CHARGING_WEB_ORIGIN:web,GRIDEX_CHARGING_PORTAL_ORIGIN:web,
    GRIDEX_CHARGING_API_ORIGIN:api,GRIDEX_CHARGING_SERVICE_KEY_ID:'fixture',
    GRIDEX_CHARGING_SERVICE_KEY:randomBytes(32).toString('base64url'),NEXT_PUBLIC_SUPABASE_URL:issuer})
  const session={user:{id,email_confirmed_at:'2026-01-01'},claims:{sub:id,session_id:randomUUID(),iss:issuer+'/auth/v1'}}
  const sessions=new Map([['customer',session]])
  const js=await readFile(new URL('../public/gridex-consent-v1.js',import.meta.url),'utf8')
  for(const width of [390,1440]){
    const context=await browser.newContext({viewport:{width,height:900}})
    await context.addCookies([{name:fixtureSessionCookie,value:'customer',url:web,secure:true,httpOnly:true}])
    const page=await context.newPage()
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const attempt=randomBytes(32).toString('base64url'),code=randomBytes(32).toString('base64url')
    let binding,done=false,approved=0
    const base=api+'/v1/gridex/customer-link/'
    global.fetch=async (url,init)=>{
      const body=JSON.parse(init.body)
      if(url===base+'attempts'){binding=body.sessionBinding;return Response.json({attempt},{status:201})}
      if(url===base+'approve'){
        approved++
        assert.equal(body.attempt,attempt)
        assert.equal(init.headers.authorization,'Bearer '+(width===390?'m':'a').repeat(40))
        return Response.json({code})
      }
      assert.equal(url,base+'complete')
      assert.deepEqual(body,{attempt,code,sessionBinding:binding})
      done=true
      return Response.json({linked:true})
    }
    const identity={email_confirmed_at:'2026-01-01',email:'sim@example.invalid',
      factors:width===390?[{factor_type:'totp',status:'verified',id:'fixture'}]:[]}
    await page.route('**/*',async route=>{
      const r=route.request(), url=new URL(r.url()),path=url.pathname
      if(url.origin===auth){
        const headers={'access-control-allow-origin':web,'access-control-allow-headers':'apikey,authorization,content-type',
          'access-control-allow-methods':'POST, OPTIONS'}
        if(r.method()==='OPTIONS')return route.fulfill({status:204,headers})
        if(path.endsWith('/challenge'))return route.fulfill({headers,json:{id:'challenge'}})
        return route.fulfill({headers,json:{access_token:(path.endsWith('/verify')?'m':'a').repeat(40),user:identity}})
      }
      if(url.origin!==web)return route.abort()
      if(path==='/gridex-consent-v1.js')return route.fulfill({contentType:'text/javascript',body:js})
      if(path==='/mina-sidor/laddning')return route.fulfill({contentType:'text/html',body:done?'Kopplat':'<form method="post" action="/api/charging/link/begin"><button>Koppla</button></form>'})
      const request=new Request(r.url(),{method:r.method(),headers:await r.allHeaders(),body:r.postData()??undefined})
      const action=path.split('/').pop()
      const op=action==='koppla-gridex'?consent:action==='approve'?approve:action==='return'?callback:link
      const response=await withBrowserSession(request,sessions,()=>op(request,{params:Promise.resolve({action})}))
      return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
    })
    await page.goto(web+'/mina-sidor/laddning')
    await page.getByText('Koppla',{exact:true}).click()
    await page.locator('#email').fill(identity.email)
    assert.equal(page.url(),web+'/koppla-gridex')
    await page.locator('#password').fill('synthetic')
    await page.locator('#login button').click()
    if(width===390){
      await page.locator('#otp').fill('123456')
      await page.locator('#mfa button').click()
    }
    await page.locator('#approve').waitFor()
    assert.equal(approved,0)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    if(process.env.PORTAL_EVIDENCE)await page.screenshot({path:process.env.PORTAL_EVIDENCE+'/consent-'+width+'.png'})
    await page.locator('#approve').click()
    await page.getByText('Kopplat',{exact:true}).waitFor()
    assert.equal(page.url(),web+'/mina-sidor/laddning')
    assert.equal(approved,1)
    assert.ok(!(await context.cookies()).some(c=>c.name===chargingLinkCookie))
    assert.deepEqual(errors,[])
    await context.close()
  }
})
