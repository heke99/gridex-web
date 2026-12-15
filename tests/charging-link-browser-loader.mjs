import {readFile} from 'node:fs/promises';

const browserSession = new URL('./fixtures/gridex-link-browser-session.mjs', import.meta.url).href;
const chargingOrderPage = url => url.endsWith('/app/mina-sidor/laddning/[kind]/[reference]/page.tsx') ||
  url.endsWith('/app/mina-sidor/laddning/bestallningar/page.tsx');

export async function resolve(specifier, context, next) {
  const parent = decodeURI(context.parentURL ?? '');
  if ((parent.includes('/app/api/charging/link/') || chargingOrderPage(parent)) &&
      (specifier === '@/lib/customerPortal/service' || specifier === 'next/headers')) {
    return { url: browserSession, shortCircuit: true };
  }
  if (chargingOrderPage(parent)) {
    if (specifier === 'next/link') {
      const {url:react} = await next('react',context);
      const source = `import {createElement} from ${JSON.stringify(react)};
        export default function Link({prefetch,...props}) { return createElement('a',props); }`;
      return {url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true};
    }
    if (specifier === 'next/navigation') return next('next/navigation.js',context);
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  const sourcePath = decodeURI(url);
  if (!chargingOrderPage(sourcePath) && !sourcePath.endsWith('/app/mina-sidor/laddning/ChargingHistoryNavigation.tsx')) {
    return next(url,context);
  }
  const {default:ts} = await import('typescript');
  const source = await readFile(new URL(url),'utf8');
  return {format:'module',shortCircuit:true,source:ts.transpileModule(source,{
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText};
}
