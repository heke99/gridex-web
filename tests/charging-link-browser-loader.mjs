import {readFile} from 'node:fs/promises';

const browserSession = new URL('./fixtures/gridex-link-browser-session.mjs', import.meta.url).href;
const chargingDetailPage = url => url?.endsWith('/app/mina-sidor/laddning/[kind]/[reference]/page.tsx');

export async function resolve(specifier, context, next) {
  const parent = decodeURI(context.parentURL ?? '');
  if ((parent.includes('/app/api/charging/link/') || chargingDetailPage(parent)) &&
      (specifier === '@/lib/customerPortal/service' || specifier === 'next/headers')) {
    return { url: browserSession, shortCircuit: true };
  }
  if (chargingDetailPage(parent)) {
    if (specifier === 'next/link') return {url:'data:text/javascript,export default "a"',shortCircuit:true};
    if (specifier === 'next/navigation') return next('next/navigation.js',context);
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (!chargingDetailPage(decodeURI(url))) return next(url,context);
  const {default:ts} = await import('typescript');
  const source = await readFile(new URL(url),'utf8');
  return {format:'module',shortCircuit:true,source:ts.transpileModule(source,{
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText};
}
