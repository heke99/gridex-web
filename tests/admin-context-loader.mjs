import {readFile} from 'node:fs/promises'
import {resolve as priorResolve,load as priorLoad} from './typescript-alias-loader.mjs'

export async function load(url,context,nextLoad) {
 if (!url.endsWith('.tsx')) return priorLoad(url,context,nextLoad)
 const {default:ts}=await import('typescript')
 const source=await readFile(new URL(url),'utf8')
 const {outputText}=ts.transpileModule(source,{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
 })
 return {format:'module',shortCircuit:true,source:outputText}
}
export async function resolve(specifier,context,nextResolve){
 if(specifier==='next/link')return nextResolve('next/link.js',context)
 const source=specifier==='@/lib/supabase/server'?`export const createSupabaseServerClient=async()=>globalThis.__adminBoundary.client;`:
 specifier==='@/lib/customerPortal/outbox'?`export const replayPortalWriteOutbox=async(...args)=>{
  globalThis.__adminBoundary.privilegedWrites++;
  return globalThis.__adminBoundary.replay?.(...args);
 };`:
 specifier==='@/lib/integrations/cisActions'?`export const runCisActionOperation=async()=>{globalThis.__adminBoundary.privilegedWrites++;return {ok:true}};`:
 specifier==='@/lib/supabase/service'?`export const supabaseService={};`:
 specifier==='next/cache'?`export const revalidatePath=path=>globalThis.__adminBoundary.refreshed=path;`:
 specifier==='next/navigation'?`export const redirect=path=>{throw new Error('REDIRECT:'+path)}; export const useRouter=()=>({});`:null
 if(source)return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)}
 return priorResolve(specifier,context,nextResolve)
}
