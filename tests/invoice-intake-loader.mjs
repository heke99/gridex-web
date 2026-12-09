import {resolve as priorResolve,load} from './typescript-alias-loader.mjs'
export {load}
export async function resolve(specifier,context,nextResolve){
 if(specifier==='@/lib/supabase/service')return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(`export const supabaseService=new Proxy({},{get(_,name){return (...args)=>globalThis.__invoiceRoute.client[name](...args)}})`)}
 if(specifier==='@/lib/ops/client' && context.parentURL?.endsWith('/app/webhooks/gridex/route.ts'))return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('export const getVerifiedOpsIntegrationContext=async()=>({organization_reference:"organization_synthetic_invoice_0001"})')}
 return priorResolve(specifier,context,nextResolve)
}
