import assert from 'node:assert/strict'
import {test} from 'node:test'
import {asBrand,companyHost,publicBrand} from '../lib/admin/whiteLabel.ts'
import {defineMobileBrand} from '../packages/mobile-foundation/src/brand.mjs'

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
