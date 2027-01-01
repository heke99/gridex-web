import { mkdir, copyFile, lstat, realpath, rm, writeFile, readFile } from 'node:fs/promises';
import { resolve, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { defineMobileBrand } from '../packages/mobile-foundation/src/brand.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const native = ['index.ts','tsconfig.json','metro.config.mjs','package.json','package-lock.json',
 'src/accountClient.ts','src/accountFetch.ts','src/abortable.ts','src/CustomerAccess.tsx','src/ChargingPanel.tsx','src/EnergyEditor.tsx','src/RetailQuarter.tsx','src/ChargingDetailPanel.tsx','src/ChargingOrdersPanel.tsx','src/ChargingFleetPanels.tsx','src/useChargingPage.ts','src/useChargingLinkExpired.ts','src/useAndroidBack.ts','src/customerData.ts','src/CustomerDetailPanels.tsx',
 'src/archivePdf.ts','src/CustomerExtraPanel.tsx','src/CustomerInvoiceList.tsx','src/detailData.ts','src/EnergyAppShell.tsx','src/secureSessionStorage.ts',
 'src/SupportComposer.tsx','src/useCustomerAccount.ts','src/mobileInstallation.ts','src/mobileWriteAttempt.ts','src/supportDraftStorage.ts','src/customerEndpoint.ts','src/ContractActions.tsx','src/marketPriceData.ts','src/MarketPrices.tsx','src/PhoneEditor.tsx','src/listTools.ts','src/CustomerList.tsx','src/ConsumptionPanel.tsx'];
const backend = ['package.json','handler.mjs','projection.mjs','demo.mjs','README.md','consumption.mjs','consumption.d.mts'];
const foundation = ['package.json','README.md','src/brand.mjs','src/brand.d.ts','src/ports.d.ts','src/customerDetails.ts','src/invoiceAdjustments.ts', 'src/chargingOverview.ts','src/energyPlan.ts','src/useEnergyPlan.ts','src/retailPrices.ts', 'src/chargingInvoices.ts', 'src/customerDate.ts', 'src/contactPhone.ts', 'src/customerAppLink.ts', 'src/customerPush.ts', 'src/mobileConfig.ts', 'src/mobileVersion.ts', 'src/supportCategories.ts'];
const defaultBrand = {id:'energy-demo',displayName:'Energy Demo',supportUrl:'https://example.com/support',theme:{canvas:'#08090b',surface:'#0f1115',text:'#f4f6f7',muted:'#a7afb8',accent:'#35c9d7',accentText:'#041113'}};

// Keep the partner's logo unchanged. Lift only the text/button colour for dark app surfaces.
function readableAccent(hex) {
 const channels = hex.slice(1).match(/../g).map(pair=>Number.parseInt(pair,16));
 const linear = value => value<=10 ? value/3294.6 : ((value/255+0.055)/1.055)**2.4;
 while(channels.reduce((sum,c,i)=>sum+[0.2126,0.7152,0.0722][i]*linear(c),0)<0.21) {
  for(let i=0;i<3;i++)channels[i]+=Math.ceil((255-channels[i])/10);
 }
 return '#'+channels.map(n=>n.toString(16).padStart(2,'0')).join('');
}

/** Project the public registry record onto the app. No credentials or customer records are accepted. */
export function companyOptimizerProfile(company) {
 const fields=['host','name','logoUrl','supportUrl','privacyUrl','accent','accountId'];
 if(!company||typeof company!=='object'||Array.isArray(company)||Object.keys(company).length!==fields.length||
    fields.some(field=>!Object.hasOwn(company,field)||typeof company[field]!=='string'||!company[field])) {
  throw new Error('Invalid public company profile');
 }
 const {host,name,logoUrl,supportUrl,privacyUrl,accent,accountId}=company;
 if(host.length>253||!host.includes('.')||!host.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))||
    !/^#[a-f0-9]{6}$/i.test(accent)||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId)) {
  throw new Error('Invalid company host, accent or charging account');
 }
 const scope = {webOrigin:'https://'+host,accountId:accountId.toLowerCase()};
 const id='partner-'+createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0,24);
 const brand=defineMobileBrand({id,displayName:name,logoUrl,supportUrl,privacyUrl,theme:{...defaultBrand.theme,accent:readableAccent(accent)}});
 return {brand,scope};
}

/** Source-only transfer. A customer's database and backend are never exported. */
export async function exportMobileApp(destination, options = {}, {companyIcon} = {}) {
 if (!destination) throw new Error('A new destination directory is required');
 if (Object.keys(options).some(k=>!['brand','applicationId','scheme','variant','company'].includes(k))) throw new Error('Unknown export option');
 if (options.variant !== undefined && options.variant !== 'charging-optimizer') throw new Error('Invalid export variant');
 const optimizer = options.variant === 'charging-optimizer';
 if(options.company!==undefined && (!optimizer || options.brand!==undefined || !options.applicationId || !options.scheme)) {
  throw new Error('A company requires an optimizer build, explicit app identity and no separate brand');
 }
 const partner = options.company===undefined ? null : companyOptimizerProfile(options.company);
 // Artwork is an explicit input. A public company profile cannot select a local file.
 if(companyIcon!==undefined){
  if(!partner)throw new Error('An app icon requires a company optimizer export');
  if(!Buffer.isBuffer(companyIcon) || companyIcon.length<45 ||
     companyIcon.subarray(0,16).toString('hex')!=='89504e470d0a1a0a0000000d49484452' ||
     !companyIcon.readUInt32BE(16) || companyIcon.readUInt32BE(16)!==companyIcon.readUInt32BE(20) ||
     companyIcon.subarray(-12).toString('hex')!=='0000000049454e44ae426082'){
   throw new Error('Provide a square PNG for the company app icon');
  }
 }
 const sources = optimizer ? [...native, 'src/ChargingOptimizerApp.tsx', 'src/useMobileConfig.ts'] : native;
 const web = optimizer ? ['packages/charging-optimizer/ChargingOptimizer.tsx','packages/charging-optimizer/VehiclePlan.tsx'] : [];
 const brand=partner?.brand ?? defineMobileBrand(options.brand??defaultBrand);
 const applicationId=options.applicationId??'com.example.energyapp';
 const scheme=options.scheme??'energy-demo';
 if(typeof applicationId!=='string'||! /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){2,}$/.test(applicationId))throw new Error('Invalid application identifier');
 if(typeof scheme!=='string'||!/^[a-z][a-z0-9-]{1,47}$/.test(scheme))throw new Error('Invalid app scheme');
 const target=resolve(destination), canonical=join(await realpath(dirname(target)),target.slice(dirname(target).length+1));
 const rel=relative(root,canonical);
 if(rel===''||(!rel.startsWith(`..${sep}`)&&rel!=='..'))throw new Error('Destination must be outside the source repository');
 await mkdir(target);
 const copied=[];
 async function reviewedSource(file) {
  let component=root;
  for(const part of file.split('/')){component=join(component,part);if((await lstat(component)).isSymbolicLink())throw new Error('Source symlinks are not exportable');}
  if(!(await lstat(component)).isFile())throw new Error('Only regular files are exportable');
  return component;
 }
 try {
  for(const file of [...web,...sources.map(p=>`apps/mobile/${p}`),...foundation.map(p=>`packages/mobile-foundation/${p}`),...backend.map(p=>`packages/customer-backend/${p}`)]) {
   const component=await reviewedSource(file);
   await mkdir(dirname(join(target,file)),{recursive:true});await copyFile(component,join(target,file));copied.push(file);
  }
  const generated={
   ...(companyIcon ? {'apps/mobile/assets/company-icon.png':companyIcon} : {}),
   'apps/mobile/brands/active.mjs':`import { defineMobileBrand } from '../../../packages/mobile-foundation/src/brand.mjs';\nexport const activeBrand = defineMobileBrand(${JSON.stringify(brand,null,2)});\nexport const activeCompany = ${partner ? JSON.stringify(partner.scope) : 'undefined'};\n`,
   ...(optimizer ? {'charging.openapi.json':await readFile(await reviewedSource('docs/charging/mobile-v1.openapi.json'),'utf8')} : {}),
   'apps/mobile/App.tsx':optimizer ? `import React from 'react';
import { activeBrand, activeCompany } from './brands/active.mjs';
import { ChargingOptimizerApp } from './src/ChargingOptimizerApp';
export default function App() { return <ChargingOptimizerApp brand={activeBrand} company={activeCompany} />; }
` : "import React from 'react';\nimport { SafeAreaProvider } from 'react-native-safe-area-context';\nimport { activeBrand } from './brands/active.mjs';\nimport { EnergyAppShell } from './src/EnergyAppShell';\nimport { CustomerAccess } from './src/CustomerAccess';\nimport { ContractActions } from './src/ContractActions';\nimport { MarketPrices } from './src/MarketPrices';\nexport default function App(){return <SafeAreaProvider><EnergyAppShell brand={activeBrand} pricePanel={<MarketPrices origin={process.env.EXPO_PUBLIC_PRICES_ORIGIN} theme={activeBrand.theme}/>} contractPanel={<ContractActions origin={process.env.EXPO_PUBLIC_CONTRACT_WEB_ORIGIN} theme={activeBrand.theme}/>} customerPanel={tab=><CustomerAccess brand={activeBrand} consumption={tab==='Förbrukning'}/>} /></SafeAreaProvider>;}\n",
   'apps/mobile/app.config.ts':`import type { ExpoConfig } from 'expo/config';\nconst config: ExpoConfig = ${JSON.stringify({name:brand.displayName,slug:brand.id,...(companyIcon ? {icon:'./assets/company-icon.png'} : {}),version:'0.1.0',orientation:'portrait',userInterfaceStyle:'dark',scheme,ios:{bundleIdentifier:applicationId},android:{package:applicationId},updates:{enabled:false},plugins:[['expo-secure-store',{faceIDPermission:false}]]},null,2)};
${partner ? `const projectId = process.env.PARTNER_EAS_PROJECT_ID;
if (projectId || process.env.EAS_BUILD === 'true') {
  if (!projectId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(projectId)) {
    throw new Error('Set PARTNER_EAS_PROJECT_ID to the project for this company');
  }
  config.extra = { eas: { projectId } };
}
` : ''}export default config;\n`,
   ...(partner ? {'apps/mobile/eas.json':JSON.stringify({
     cli:{appVersionSource:'remote'},
     build:{
       internal:{distribution:'internal',environment:'preview',env:{EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL:'preview'},credentialsSource:'remote',autoIncrement:true,android:{buildType:'apk'}},
       store:{distribution:'store',environment:'production',env:{EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL:'store'},credentialsSource:'remote',autoIncrement:true,android:{buildType:'app-bundle'}},
     },
   },null,2)+'\n'} : {}),
   '.gitignore':'node_modules/\n.expo/\ndist-android/\ndist-ios/\n.env*\n*.tsbuildinfo\n',
   'README.md':await readFile(await reviewedSource(optimizer ? 'docs/mobile/portable-optimizer.md' : 'docs/mobile/portable-app.md'),'utf8'),
   'backend-contract.md':await readFile(await reviewedSource('docs/mobile/backend-contract.md'),'utf8'),
  };
  for(const [path,content]of Object.entries(generated)){await mkdir(dirname(join(target,path)),{recursive:true});await writeFile(join(target,path),content);copied.push(path);}
  const files=[];
  for(const path of copied.sort()){const bytes=await readFile(join(target,path));files.push({path,sha256:createHash('sha256').update(bytes).digest('hex')});}
  await writeFile(join(target,'source-manifest.json'),JSON.stringify({formatVersion:1,...(optimizer ? {variant:options.variant} : {}),kind:'native-source-template',backendIncluded:true,backendKind:'provider-neutral-adapter',customerDataIncluded:false,files},null,2)+'\n');
 }catch(error){await rm(target,{recursive:true,force:true});throw error;}
 return target;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 try {
  const [destination,profile,flag,iconPath,...rest]=process.argv.slice(2);
  if(flag!==undefined && (flag!=='--icon'||!iconPath||rest.length))throw new Error('Usage: destination [profile.json [--icon icon.png]]');
  const config=profile?JSON.parse(await readFile(profile,'utf8')):{};
  const companyIcon=iconPath?await readFile(iconPath):undefined;
  console.log(await exportMobileApp(destination,config,{companyIcon}));
 }
 catch(error){console.error(error.message);process.exitCode=1;}
}
