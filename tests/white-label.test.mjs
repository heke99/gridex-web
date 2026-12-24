import assert from 'node:assert/strict'
import {test} from 'node:test'
import {asBrand,companyHost,publicBrand} from '../lib/admin/whiteLabel.ts'
import {defineMobileBrand} from '../packages/mobile-foundation/src/brand.mjs'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {monthlyOre,trialCompanies,trialCompany,trialPlan,trialReceipt} from '../lib/admin/companyTrial.ts'

const company={name:'Norrdal Energi',host:'norrdal.example.test',accent:'#007750',
  logoUrl:'https://norrdal.example.test/logo.png',supportUrl:'https://norrdal.example.test/support',
  privacyUrl:'https://norrdal.example.test/privacy',accountId:'12345678-1000-4000-8000-0123456789ab'}
test('the public profile requires publication, the exact company host, and a linked account',()=>{
 const row={...company,account_id:company.accountId,logo_url:company.logoUrl,support_url:company.supportUrl,
  privacy_url:company.privacyUrl,published:true,version:3,updated_by:'admin'}
 assert.deepEqual(publicBrand(row,company.host),company)
 assert.equal(publicBrand({...row,published:false},company.host),null)
 assert.equal(publicBrand({...row,account_id:null},company.host),null)
 assert.equal(publicBrand(row,'sjovik.example.test'),null)
 assert.equal(asBrand({...company,accountId:'invalid'}),null)
})
test('white label configuration uses external HTTPS assets and customer branding',()=>{
 assert.equal(companyHost(' Norrdal.Example.test '),company.host)
 for(const host of ['gridex.se','ladda.gridex.se','ladda.flexexa.com','localhost','localhost:443','123.4.5.6','test.example/path']){
  assert.equal(companyHost(host),null)
 }
 for(const change of [{name:'Gridex El'},{name:'Flexexa'},{supportUrl:'http://example.test'},
  {logoUrl:'https://user:password@example.test/logo'},{privacyUrl:'https://gridex.se/privacy'},{accent:'#ffe'}]){
  assert.equal(asBrand({...company,...change}),null)
 }
})
test('company names round trip from the admin directory into a mobile profile',()=>{
 const name='A'.repeat(120)
 const {name:displayName,supportUrl,logoUrl,privacyUrl}=asBrand({...company,name})
 const profile={displayName,supportUrl,logoUrl,privacyUrl,id:'norrdal',
  theme:{canvas:'#ffffff',surface:'#ffffff',text:'#222222',accent:'#007750',accentText:'#ffffff',muted:'#444444'}}
 assert.equal(defineMobileBrand(profile).displayName,name)
 assert.equal(asBrand({...company,name:name+'a'}),null)
 assert.throws(()=>defineMobileBrand({...profile,displayName:name+'a'}))
})

test('customer trials only select explicit fictional companies and match the portal logos',async()=>{
 for(const bad of [undefined, '', 'real.example.test', '__proto__', ['skogen'], company.accountId])
   assert.equal(trialCompany(bad),undefined)
 assert.deepEqual(trialCompanies.map(c=>c.id),['stjarna','skogen'])
 for(const fixture of trialCompanies){
   assert.equal(trialCompany(fixture.id),fixture)
   const png = await readFile(new URL('../public/testforetag/'+fixture.id+'.png',import.meta.url))
   assert.deepEqual([...png.subarray(0,4)],[137,80,78,71])
   if(process.env.CHARGING_FIXTURE_CHECKOUT){
     const dir=resolve(process.env.CHARGING_FIXTURE_CHECKOUT,'test/company-portal/companies',fixture.id)
     const {company:profile}=JSON.parse(await readFile(resolve(dir,'mobilprofil.json'),'utf8'))
     assert.equal(fixture.accent,profile.accent)
     assert.equal(fixture.name,profile.name)
     assert.deepEqual(png,await readFile(resolve(dir,'logo.png')))
   }
 }
})

test('trial receipts bill only delivered energy with an inclusive Swedish VAT and one example fee',()=>{
 for(const [id,energyOre,vatOre,firstKwh,firstOre] of [['stjarna',1749,1330,2.75,190],['skogen',2089,1398,1.85,150]]){
   const fixture=trialCompany(id)
   const result=trialPlan(fixture,'80','12')
   assert.equal(result.plan.execution,'not_dispatched')
   assert.ok(result.plan.ready)
   assert.ok(result.directOre>energyOre)
   assert.ok(result.slots.every((slot,i)=>slot.kwh>0 && (!i||slot.from>result.slots[i-1].from)))
   const first=trialReceipt(result,1)
   assert.equal(first.kwh,firstKwh)
   assert.equal(first.energyOre,firstOre)
   const receipt=trialReceipt(result,result.slots.length)
   assert.ok(Math.abs(receipt.kwh*0.9-33)<1e-8)
   assert.equal(receipt.totalOre,monthlyOre+energyOre)
   assert.equal(receipt.vatOre,vatOre)
   assert.equal(trialPlan(fixture,'100','1').plan.ready,null)
   assert.equal(trialPlan(fixture,'25','1'),null)
 }
})
