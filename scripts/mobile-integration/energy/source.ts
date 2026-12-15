// Only copied into the offline qualification build. No API client or credentials.
export const cars=[{id:'one',plate:'BIL111'},{id:'two',plate:'BIL222'}]
const villa={id:'11111111-1111-4111-8111-111111111111',label:'Villa',maxKw:8,revision:'a'.repeat(64)}
const cabin={id:'22222222-2222-4222-8222-222222222222',label:'Stuga',maxKw:4,revision:'b'.repeat(64)}
const code='33333333-3333-4333-8333-333333333333'
const rule={days:[1],departure:'07:00',kw:8,goal:{amount:4.5,unit:'kWh'},tariff:{kind:'fixed',ore:112}}
let saved=false,shared=false
export async function call(input:object,signal:AbortSignal){
 const {apiVersion,account,vehicle,action,id,version,siteId,siteRevision}=input as Record<string,unknown>
 if(signal.aborted||account!=='trial'||apiVersion!==2||vehicle!=='one')throw Error('offline')
 if(action==='familyGrant'||action==='familyRevoke'||action==='familyList'){
  if(action!=='familyList'){
   if(id!==code)throw Error('code')
   shared=action==='familyGrant'
  }
  return {account,vehicle,shares:shared?[{id:code,until:Date.now()+3600000}]:[]}
 }
 if(action==='rules'){
   if(version!==1||saved||siteId!==villa.id||siteRevision!==villa.revision)throw Error('site')
   saved=true
 }else if(action!=='load')throw Error('unsupported')
 return {account,vehicle,rule,sites:saved?[villa,cabin]:[cabin,villa],siteUnavailable:false,
   siteId:saved?villa.id:null,version:saved?2:1,extra:null,priority:2,exception:null}
}
