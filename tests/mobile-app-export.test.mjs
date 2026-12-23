import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { companyOptimizerProfile, exportMobileApp } from '../scripts/export-mobile-app.mjs';
const source = new URL('../',import.meta.url).pathname;
const fixture={brand:{id:'other-energy',displayName:'Other Energy',supportUrl:'https://other.example/support',theme:{canvas:'#000000',surface:'#111111',text:'#ffffff',muted:'#aaaaaa',accent:'#22ccdd',accentText:'#000000'}},applicationId:'com.other.energy',scheme:'other-energy'};
async function temporary(fn){const base=await mkdtemp(join(tmpdir(),'mobile-app-export-'));try{await fn(base);}finally{await rm(base,{recursive:true,force:true});}}

test('native build profiles separate the simulator and centrally counted distribution builds', async t => {
 const projectRoot=join(source,'apps/mobile');
 const eas=JSON.parse(await readFile(join(projectRoot,'eas.json'),'utf8'));
 assert.equal(eas.cli.appVersionSource,'remote');
 assert.equal(eas.build.simulator.ios.simulator,true);
 assert.equal(eas.build.internal.autoIncrement,true);
 assert.equal(eas.build.store.autoIncrement,true);
 assert.equal(eas.build.store.distribution,'store');
 assert.equal(eas.build.internal.android.buildType,'apk');
 assert.equal(eas.build.store.android.buildType,'app-bundle');
 const configUrl=pathToFileURL(join(projectRoot,'app.config.ts')).href;
 const evaluate=(profile,vars={})=>spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
  `import config from ${JSON.stringify(configUrl)};const x=config({projectRoot:${JSON.stringify(projectRoot)}}); console.log(JSON.stringify({updates:x.updates,runtime:x.runtimeVersion,scheme:x.scheme,ios:x.ios,android:x.android,version:x.version,project:x.extra?.eas?.projectId}));`],
  { env: { PATH: process.env.PATH,...eas.build[profile].env,...vars }, encoding:'utf8' });
 const simulator=evaluate('simulator');assert.equal(simulator.status,0,simulator.stderr);
 assert.equal(JSON.parse(simulator.stdout).ios.bundleIdentifier,'se.gridex.el.dev');
 const unset=evaluate('store');assert.notEqual(unset.status,0);assert.match(unset.stderr,/Signed Gridex builds require/);
 const project='11111111-1111-4111-8111-111111111111';
 const dir=await mkdtemp(join(tmpdir(),'gridex-ota-test-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const cert=join(dir,'public.pem');
 const generated=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=fixture','-keyout','/dev/null','-out',cert]);
 assert.equal(generated.status,0);
 const fingerprint=new X509Certificate(await readFile(cert)).fingerprint256;
 const signed={GRIDEX_OTA_CERTIFICATE:cert,GRIDEX_OTA_CERT_SHA256:fingerprint,EXPO_PUBLIC_CUSTOMER_API_URL:'https://api.example.test',
  EXPO_PUBLIC_SUPABASE_URL:'https://auth.example.test',EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',GRIDEX_EAS_PROJECT_ID:project,GRIDEX_APP_VERSION:'2.5.1',GRIDEX_APP_SCHEME:'gridex-fixture',
  GRIDEX_IOS_BUNDLE_IDENTIFIER:'example.gridex.ios',GRIDEX_ANDROID_APPLICATION_ID:'example.gridex.android'};
 for (const profile of ['internal','store']) {
  const check=(fingerprint,overrides={})=>spawnSync(process.execPath,[join(source,'scripts/check-mobile-release.mjs'),profile],{
    env:{PATH:process.env.PATH,...signed,GRIDEX_OTA_CERT_SHA256:fingerprint,...overrides},encoding:'utf8',
  });
  assert.equal(eas.build[profile].credentialsSource,'remote');
  const verified=check(fingerprint);
  assert.equal(verified.status,0,verified.stderr);
  assert.equal(JSON.parse(verified.stdout).channel,eas.build[profile].channel);
  const mismatch=check('0'.repeat(64));
  assert.notEqual(mismatch.status,0);
  assert.match(mismatch.stderr,/Unexpected OTA certificate/);
  const result=evaluate(profile,signed);assert.equal(result.status,0,result.stderr);
  const status=JSON.parse(result.stdout);assert.equal(status.version,'2.5.1');assert.equal(status.project,project);
  assert.notEqual(evaluate(profile,{...signed,GRIDEX_OTA_CERTIFICATE:''}).status,0);
  for(const invalid of [{GRIDEX_OTA_ENABLED:'false'},{GRIDEX_OTA_CERT_SHA256:''},{GRIDEX_OTA_CERT_SHA256:'0'.repeat(64)},{EXPO_PUBLIC_CUSTOMER_API_URL:''},
    {EXPO_PUBLIC_SUPABASE_URL:'http://auth.example.test'},{EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'},
    {EXPO_PUBLIC_CUSTOMER_API_PATH:'//other.example.test'}]){
    assert.notEqual(evaluate(profile,{...signed,...invalid}).status,0);
  }
  assert.equal(status.updates.enabled,true);
  assert.equal(status.updates.requestHeaders['expo-channel-name'],profile==='store'?'gridex-production':'gridex-preview');
  assert.equal(status.runtime.policy,'fingerprint');
  assert.equal(status.updates.codeSigningMetadata.alg,'rsa-v1_5-sha256');
  assert.equal(status.scheme,'gridex-fixture');assert.equal(status.ios.bundleIdentifier,'example.gridex.ios');
  assert.equal(status.android.package,'example.gridex.android');
 }
 const push={...signed,EXPO_PUBLIC_GRIDEX_PUSH_PROJECT_ID:project};
 const androidRegistration=join(dir,'google-services.json');
 const androidPush={...push,GRIDEX_ANDROID_GOOGLE_SERVICES_JSON:androidRegistration};
 const writeRegistration=package_name=>writeFile(androidRegistration,JSON.stringify({
   project_info:{project_number:'1234567890'},
   client:[{client_info:{android_client_info:{package_name},mobilesdk_app_id:'1:1234567890:android:abc123'},
     api_key:[{current_key:'fixture-public-client-key'}]}],
 }));
 assert.equal(evaluate('store',{...push,EAS_BUILD_PLATFORM:'ios'}).status,0);
 assert.notEqual(evaluate('store',{...push,EAS_BUILD_PLATFORM:'android'}).status,0);
 await writeRegistration('example.foreign.android');
 const wrongPackage=evaluate('internal',androidPush);
 assert.notEqual(wrongPackage.status,0);
 assert.match(wrongPackage.stderr,/GRIDEX_ANDROID_GOOGLE_SERVICES_JSON/);
 assert.doesNotMatch(wrongPackage.stderr,/fixture-public-client-key/);
 await writeRegistration(signed.GRIDEX_ANDROID_APPLICATION_ID);
 for (const profile of ['internal','store']) {
   const native=spawnSync(process.execPath,['node_modules/expo/bin/cli','config','--type','introspect','--json'],{
     cwd:projectRoot,env:{PATH:process.env.PATH,...eas.build[profile].env,...androidPush,EXPO_NO_DOTENV:'1',EXPO_NO_TELEMETRY:'1'},encoding:'utf8',
   });
   assert.equal(native.status,0,native.stderr);
   const app=JSON.parse(native.stdout);
   assert.equal(app.android.googleServicesFile,androidRegistration);
   assert.equal(app._internal.modResults.ios.entitlements['aps-environment'],'production');
 }
 const chargingLinks={...signed,EXPO_PUBLIC_APP_LINK_ORIGIN:'https://existing.example.test',
  EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN:'https://charging.example.test',EXPO_PUBLIC_CUSTOMER_API_URL:'https://api.example.test'};
 for(const profile of ['internal','store']){
  for(const web of [undefined,'http://web.example.test','https://web.example.test/not-an-origin']){
   const invalid=evaluate(profile,{...chargingLinks,...(web ? {EXPO_PUBLIC_CONTRACT_WEB_ORIGIN:web} : {})});
   assert.notEqual(invalid.status,0);
   assert.match(invalid.stderr,/Signed charging app links require EXPO_PUBLIC_CONTRACT_WEB_ORIGIN/);
  }
 }
 const linking=evaluate('internal',{...chargingLinks,EXPO_PUBLIC_CONTRACT_WEB_ORIGIN:'https://web.example.test'});
 assert.equal(linking.status,0,linking.stderr);
 const association=JSON.parse(linking.stdout);
 assert.deepEqual(association.ios.associatedDomains,['applinks:existing.example.test','applinks:charging.example.test']);
 assert.deepEqual(association.android.intentFilters.map(filter=>[...new Set(filter.data.map(link=>link.host))]),
  [['existing.example.test'],['charging.example.test']]);
 assert.deepEqual(association.android.intentFilters[1].data.map(link=>link.pathPrefix),['/app-lank/laddsession/','/app-lank/laddorder/']);
 const sharedLinkHost=evaluate('internal',{...signed,EXPO_PUBLIC_APP_LINK_ORIGIN:'https://existing.example.test',
  EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN:'https://existing.example.test'});
 assert.notEqual(sharedLinkHost.status,0);
 const developmentId=evaluate('store',{...signed,GRIDEX_IOS_BUNDLE_IDENTIFIER:'se.gridex.el.dev'});
 assert.notEqual(developmentId.status,0);
 const wrongChannel=evaluate('internal',{...signed,EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL:'store'});
 assert.notEqual(wrongChannel.status,0);
});
test('whole native source exports with neutral branding and a verified source manifest',()=>temporary(async base=>{
 const target=await exportMobileApp(join(base,'app'));const manifest=JSON.parse(await readFile(join(target,'source-manifest.json'),'utf8'));
 assert.equal(manifest.backendIncluded,true);assert.equal(manifest.backendKind,'provider-neutral-adapter');assert.equal(manifest.customerDataIncluded,false);
 assert.ok(manifest.files.some(f=>f.path==='apps/mobile/src/useCustomerAccount.ts'));
 assert.ok(manifest.files.some(f=>f.path==='apps/mobile/package-lock.json'));
 const exported=new Set(manifest.files.map(f=>f.path));
 for(const entry of manifest.files.filter(f=>/\.(?:ts|tsx|mjs)$/.test(f.path))){
  const text=await readFile(join(target,entry.path),'utf8');
  const imports=[...text.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g),...text.matchAll(/\bimport\s*['"](\.[^'"]+)['"]/g)];
  for(const match of imports){
   const base=relative(target,resolve(dirname(join(target,entry.path)),match[1]));
   const candidates=[base,...['.ts','.tsx','.mjs','.d.ts','/index.ts','/index.tsx'].map(s=>base+s)];
   assert.ok(candidates.some(p=>exported.has(p)),`Exported relative dependency is missing: ${entry.path} -> ${match[1]}`);
  }
 }

 for(const entry of manifest.files){assert.ok(!/(^|\/)(node_modules|\.env[^/]*|dist[^/]*|\.git|supabase)(\/|$)/.test(entry.path));const bytes=await readFile(join(target,entry.path));assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);}
 const {activeBrand}=await import(pathToFileURL(join(target,'apps/mobile/brands/active.mjs')).href);
 assert.equal(activeBrand.id,'energy-demo');assert.ok(!(await readdir(join(target,'apps/mobile/brands'))).includes('gridex.mjs'));
 assert.equal(await readFile(join(target,'apps/mobile/package-lock.json'),'utf8'),await readFile(join(source,'apps/mobile/package-lock.json'),'utf8'));
}));
test('second customer branding changes native identity and does not mutate source brand',()=>temporary(async base=>{
 const target=await exportMobileApp(join(base,'other'),fixture);
 const {activeBrand}=await import(pathToFileURL(join(target,'apps/mobile/brands/active.mjs')).href);
 assert.equal(activeBrand.displayName,'Other Energy');
 const config=await readFile(join(target,'apps/mobile/app.config.ts'),'utf8');assert.match(config,/com.other.energy/);assert.match(config,/other-energy/);assert.ok(!config.includes('se.gridex'));
 const {gridexBrand}=await import('../apps/mobile/brands/gridex.mjs');assert.equal(gridexBrand.displayName,'Gridex El');
}));
test('export refuses existing destinations without changing their contents',()=>temporary(async base=>{
 const target=await exportMobileApp(join(base,'app'));await writeFile(join(target,'keep.txt'),'keep');await assert.rejects(exportMobileApp(target),{code:'EEXIST'});assert.equal(await readFile(join(target,'keep.txt'),'utf8'),'keep');
}));
test('export rejects repository destinations, including symlinked parents',()=>temporary(async base=>{
 await assert.rejects(exportMobileApp(join(source,'apps','never-export')),/outside/);
 await symlink(source,join(base,'repo'),'dir');await assert.rejects(exportMobileApp(join(base,'repo','never-export')),/outside/);
}));
test('invalid branding, secrets and application identifiers fail before creating output',()=>temporary(async base=>{
 for(const options of [{...fixture,applicationId:'../../escape'},{...fixture,scheme:'bad scheme'},{...fixture,serviceRole:'secret'},{...fixture,brand:{...fixture.brand,apiKey:'secret'}},{...fixture,brand:{...fixture.brand,supportUrl:'http://unsafe.test'}}])await assert.rejects(exportMobileApp(join(base,'invalid'),options));
 assert.deepEqual(await readdir(base),[]);
}));
test('export includes a runnable provider-neutral backend without OPS dependencies',()=>temporary(async base=>{
 const target=await exportMobileApp(join(base,'independent'));
 const {createDemoBackend}=await import(pathToFileURL(join(target,'packages/customer-backend/demo.mjs')).href);
 const response=await createDemoBackend()(new Request('https://buyer.test/customer/v1/profile',{headers:{authorization:'Bearer demo-customer-one-token'}}));
 assert.equal(response.status,200);assert.equal((await response.json()).data.profile[0].reference,'demo-one');
 const pkg=JSON.parse(await readFile(join(target,'packages/customer-backend/package.json'),'utf8'));assert.equal(pkg.dependencies,undefined);
}));

test('a dedicated partner optimizer exports its own entrypoint, configuration hook and API contract',()=>temporary(async base=>{
 const target=await exportMobileApp(join(base,'partner'),{...fixture,variant:'charging-optimizer'});
 const app=await readFile(join(target,'apps/mobile/App.tsx'),'utf8');
 assert.match(app,/ChargingOptimizerApp/);
 assert.doesNotMatch(app,/ContractActions|MarketPrices|gridex\.se/);
 const manifest=JSON.parse(await readFile(join(target,'source-manifest.json'),'utf8'));
 assert.equal(manifest.variant,'charging-optimizer');
 for (const path of ['apps/mobile/src/ChargingOptimizerApp.tsx','apps/mobile/src/useMobileConfig.ts',
   'packages/charging-optimizer/ChargingOptimizer.tsx','packages/charging-optimizer/VehiclePlan.tsx','charging.openapi.json']){
   assert.ok(manifest.files.some(f=>f.path===path),path);
 }
 await assert.rejects(exportMobileApp(join(base,'typo'),{...fixture,variant:'charging-optimiser'}),/variant/);
}));

test('company optimizer exports a distinct app, logo and fixed account with no admin data',()=>temporary(async base=>{
 const company={host:'norr.example',name:'Norr Energi',logoUrl:'https://norr.example/logo.png',accent:'#66E3BD',
   supportUrl:'https://norr.example/hjalp',privacyUrl:'https://norr.example/integritet',accountId:'11111111-1111-4111-8111-111111111111'};
 const options={variant:'charging-optimizer',company,applicationId:'se.norr.smartladdning',scheme:'norr-smart'};
 const companyIcon=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWNIe7w37fFeBggFADdaCBlXsAQQAAAAAElFTkSuQmCC','base64');
 const target=await exportMobileApp(join(base,'partner'),options,{companyIcon});
 const image='apps/mobile/assets/company-icon.png';
 assert.deepEqual(await readFile(join(target,image)),companyIcon);
 const manifest=JSON.parse(await readFile(join(target,'source-manifest.json'),'utf8'));
 assert.equal(manifest.files.find(entry=>entry.path===image).sha256,createHash('sha256').update(companyIcon).digest('hex'));
 const plain=await exportMobileApp(join(base,'no-artwork'),options);
 assert.doesNotMatch(await readFile(join(plain,'apps/mobile/app.config.ts'),'utf8'),/company-icon/);
 await assert.rejects(exportMobileApp(join(base,'invalid-icon'),options,{companyIcon:Buffer.from('wrong format')}),/square PNG/);
 const rectangular=Buffer.from(companyIcon);
 rectangular.writeUInt32BE(3,16);
 await assert.rejects(exportMobileApp(join(base,'wide-icon'),options,{companyIcon:rectangular}),/square PNG/);
 await assert.rejects(exportMobileApp(join(base,'default-icon'),{},{companyIcon}),/company optimizer/);
 await assert.rejects(exportMobileApp(join(base,'foreign-file'),{...options,companyIcon:'file.png'}),/Unknown export option/);
 const profiles=JSON.parse(await readFile(join(target,'apps/mobile/eas.json'),'utf8'));
 assert.equal(profiles.build.store.android.buildType,'app-bundle');
 assert.equal(profiles.build.store.credentialsSource,'remote');
 assert.equal(profiles.build.internal.environment,'preview');
 assert.equal(profiles.build.internal.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL,'preview');
 assert.equal(profiles.build.store.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL,'store');
 const config=pathToFileURL(join(target,'apps/mobile/app.config.ts')).href;
 const evaluate=(projectId)=>spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
   `import config from '${config}'; console.log(JSON.stringify(config));`],
   {env:{EAS_BUILD:'true',PARTNER_EAS_PROJECT_ID:projectId},encoding:'utf8'});
 assert.notEqual(evaluate('').status,0);
 const project='c77a9aeb-98c1-49f7-859b-2324d40354cb';
 const appConfig=JSON.parse(evaluate(project).stdout);
 assert.equal(appConfig.extra.eas.projectId,project);
 assert.equal(appConfig.icon,'./assets/company-icon.png');
 assert.equal(appConfig.name,company.name);
 assert.equal(appConfig.android.package,options.applicationId);
 assert.equal(appConfig.ios.bundleIdentifier,options.applicationId);
 assert.equal(appConfig.updates.enabled,false);
 const {activeBrand,activeCompany}=await import(pathToFileURL(join(target,'apps/mobile/brands/active.mjs')).href);
 assert.deepEqual(activeCompany,{accountId:company.accountId,webOrigin:'https://norr.example'});
 assert.equal(activeBrand.logoUrl,company.logoUrl);
 assert.equal(activeBrand.privacyUrl,company.privacyUrl);
 assert.equal(activeBrand.displayName,company.name);
 assert.equal(activeBrand.theme.accent,company.accent.toLowerCase());
 assert.notEqual(activeBrand.id,companyOptimizerProfile({...company,host:'syd.example'}).brand.id);
 assert.notEqual(activeBrand.id,companyOptimizerProfile({...company,accountId:'22222222-2222-4222-8222-222222222222'}).brand.id);
 assert.notEqual(companyOptimizerProfile({...company,accent:'#000000'}).brand.theme.accent,'#000000');
 const app=await readFile(join(target,'apps/mobile/App.tsx'),'utf8');
 assert.match(app,/company=\{activeCompany\}/);
 assert.doesNotMatch(app,/gridex/i);
 for(const profile of [{...company,host:'norr.example/x'},{...company,host:'user@norr.example'},{...company,accountId:''},
   {...company,accountId:'not-a-uuid'},{...company,logoUrl:''},{...company,role:'admin'}]) {
   await assert.rejects(exportMobileApp(join(base,'invalid'),{...options,company:profile}));
 }
 for(const override of [{brand:fixture.brand},{variant:undefined},{applicationId:undefined},{scheme:undefined}]){
   await assert.rejects(exportMobileApp(join(base,'invalid'),{...options,...override}));
 }
}));
