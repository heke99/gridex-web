import { stat } from 'node:fs/promises';
const moduleUrl = source => `data:text/javascript,${encodeURIComponent(source)}`;
const chargingPushView = url => /\/apps\/mobile\/(?:App|src\/(?:ChargingOptimizerApp|EnergyAppShell|SupportComposer|CustomerAccess|CustomerMoveForm|CustomerInvoiceList|ChargingPanel|EnergyEditor|RetailQuarter|ChargingDetailPanel|ChargingFleetPanels))\.tsx$/.test(url ?? '');
const chargingPushStubs = {
  './src/ContractActions': 'export const ContractActions = () => null;',
  './src/MarketPrices': 'export const MarketPrices = () => null;',
  './src/PushSettings': 'export const PushSettings = () => null;',
  './src/useGridexOta': "export const useGridexOta = () => ({status:'idle'});",
  './src/useMobileConfig': "export const useMobileConfig = () => globalThis.__customerAppLinkFixture?.mobileConfig ?? ({config:{charging:'available',features:{contracts:'available',inbox:'available'}}});",
  './CustomerDetailPanels': 'export const InvoicePanel = () => null, SupportPanel = () => null;',
  './CustomerExtraPanel': 'export const CustomerExtraPanel = () => null;',
  './SupportComposer': 'export const SupportComposer = () => null;',
};

export async function resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/archivePdf.ts')) {
    if (specifier === 'expo-file-system') return { url: moduleUrl(`
      export const Paths = { cache:'file:///cache' };
      export class File {
        constructor(path, name) { this.uri = path + '/' + name; }
        create() { this.exists = true; }
        write(bytes) { globalThis.__mobileFixture.pdf = bytes; }
        delete() { this.exists = false; globalThis.__mobileFixture.pdf = null; }
      }`), shortCircuit: true };
    if (specifier === 'expo-sharing') return { url: moduleUrl(`
      export const isAvailableAsync = async () => true;
      export const shareAsync = (...args) => globalThis.__mobileFixture.share(...args);
    `), shortCircuit: true };
    if (specifier === 'expo-crypto') return { url: moduleUrl("export const randomUUID = () => 'synthetic';"), shortCircuit: true };
  }
  if (chargingPushView(context.parentURL)) {
    if (specifier === 'react-native') return { url: moduleUrl(`
      export const ActivityIndicator='ActivityIndicator', Image='Image', InputAccessoryView='InputAccessoryView', Pressable='Pressable',
        ScrollView='ScrollView', StatusBar='StatusBar', Text='Text', TextInput='TextInput', View='View';
      export const Alert={alert:(...args)=>globalThis.__energyAlert(...args)}, Keyboard={dismiss(){globalThis.__energyKeyboardDismiss?.()}}, Platform={OS:'ios'}, StyleSheet={create:styles=>styles};
      export const Linking={openURL:(url)=>globalThis.__customerAppLinkFixture.open(url)};
    `), shortCircuit: true };
    if (specifier === 'react-native-safe-area-context') return { url: moduleUrl(`
      export const SafeAreaProvider='SafeAreaProvider', SafeAreaView='SafeAreaView';
      export const useSafeAreaInsets=()=>({top:0,bottom:0,left:0,right:0});
    `), shortCircuit: true };
    if (specifier === './src/accountClient' || specifier === './accountClient') return { url: moduleUrl(`
      export const customerApi='https://tenant.test', customerWebOrigin='https://customer-web.test';
    `), shortCircuit: true };
    if (specifier === './useMobileConfig' && context.parentURL.endsWith('/ChargingOptimizerApp.tsx')) {
      return { url: moduleUrl(chargingPushStubs['./src/useMobileConfig']), shortCircuit: true };
    }
    if (Object.hasOwn(chargingPushStubs, specifier)) return { url: moduleUrl(chargingPushStubs[specifier]), shortCircuit: true };
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      const url = new URL(`${specifier}.tsx`, context.parentURL);
      try { await stat(url); return { url: url.href, shortCircuit: true }; } catch { /* use existing test resolver */ }
    }
  }
  if (context.parentURL?.endsWith('/useGridexOta.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl('export const AppState = globalThis.__gridexOtaFixture.appState;'), shortCircuit: true };
    if (specifier === 'expo-updates') return { url: moduleUrl(`
      export const isEnabled = true, isEmergencyLaunch = false, runtimeVersion = 'runtime-a', channel = 'gridex-preview';
      export const checkForUpdateAsync = () => globalThis.__gridexOtaFixture.check();
      export const fetchUpdateAsync = () => globalThis.__gridexOtaFixture.download();
      export const reloadAsync = () => { throw Error('Unexpected reload'); };
    `), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/gridexPush.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl("export const Platform = { OS: 'ios' };"), shortCircuit: true };
    if (specifier === 'expo-crypto') return { url: moduleUrl("export const randomUUID = () => '88888888-8888-4888-8888-888888888888';"), shortCircuit: true };
    if (specifier === 'expo-secure-store') return { url: moduleUrl(`
      export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
      export const getItemAsync = async key => globalThis.__nativePushFixture.storage.get(key) ?? null;
      export const setItemAsync = async (key, value) => { globalThis.__nativePushFixture.storage.set(key, value); };
      export const deleteItemAsync = async key => { globalThis.__nativePushFixture.storage.delete(key); };
    `), shortCircuit: true };
    if (specifier === 'expo-notifications') return { url: moduleUrl(`
      const fixture = globalThis.__nativePushFixture;
      export const DEFAULT_ACTION_IDENTIFIER = 'default';
      export const getPermissionsAsync = () => fixture.permission();
      export const requestPermissionsAsync = () => fixture.prompt();
      export const getExpoPushTokenAsync = options => fixture.token(options);
      export const setNotificationHandler = handler => fixture.handler = handler;
      export const addNotificationResponseReceivedListener = listener => { fixture.receive = listener; return {remove: () => { fixture.receive = null; }}; };
      export const clearLastNotificationResponseAsync = async () => { fixture.cold = null; };
      export const getLastNotificationResponseAsync = async () => fixture.cold;
    `), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/useCustomerAppLinks.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl('export const Linking = globalThis.__customerAppLinkFixture.linking;'), shortCircuit: true };
    if (specifier === 'expo-secure-store') return { url: moduleUrl('export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1; export const getItemAsync = async key => globalThis.__customerAppLinkFixture.storage.get(key) ?? null; export const setItemAsync = async (key, value) => { globalThis.__customerAppLinkFixture.storage.set(key, value); }; export const deleteItemAsync = async key => { globalThis.__customerAppLinkFixture.storage.delete(key); };'), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/mobileInstallation.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl("export const Platform = { OS: 'ios', Version: '18.2' };"), shortCircuit: true };
    if (specifier === 'expo-application') return { url: moduleUrl("export const applicationId = 'se.gridex.el.fixture', nativeApplicationVersion = '1.2.3', nativeBuildVersion = '45';"), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/useMobileConfig.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl('export const AppState = globalThis.__mobileVersionFixture.appState;'), shortCircuit: true };
    if (specifier === 'expo-secure-store') return { url: moduleUrl('export const getItemAsync = async key => globalThis.__mobileVersionFixture.storage.get(key) ?? null; export const setItemAsync = async (key, value) => { globalThis.__mobileVersionFixture.storage.set(key, value); };'), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/MobileUpdateNotice.tsx') && specifier === 'react-native') {
    return { url: moduleUrl("export const Pressable='Pressable', Text='Text', View='View', Platform={OS:'ios'}; export const Linking={openURL:(url)=>globalThis.__mobileVersionFixture.open(url)};"), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/mobileWriteAttempt.ts') && specifier === 'expo-secure-store') {
    return { url: moduleUrl("const store = new Map(); export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1; export const getItemAsync = async key => store.get(key) ?? null; export const setItemAsync = async (key,value) => { store.set(key,value); }; export const deleteItemAsync = async key => { store.delete(key); };"), shortCircuit: true };
  }
  if (context.parentURL?.endsWith('/supportDraftStorage.ts') && specifier === 'expo-secure-store') {
    return { url: moduleUrl(`
      const store = new Map();
      const local = () => globalThis.__supportDraftFixture?.storage ?? store;
      export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1;
      export const getItemAsync = async key => local().get(key) ?? null;
      export const setItemAsync = async (key, value) => { local().set(key, value); };
      export const deleteItemAsync = async key => { if (globalThis.__supportDraftFixture?.rejectDeletion) throw Error('Secure storage unavailable'); local().delete(key); };
    `), shortCircuit: true };
  }
  if (context.parentURL?.includes('/accountClient.ts')) {
    if (specifier === 'react-native-url-polyfill/auto') return { url: moduleUrl('export {};'), shortCircuit: true };
    if (specifier === '@supabase/supabase-js') return { url: moduleUrl('export const createClient = (...args) => globalThis.__mobileAdapterFixture.createClient(...args);'), shortCircuit: true };
    if (specifier === 'expo-secure-store') return { url: moduleUrl('export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 1; export const getItemAsync = (...a) => globalThis.__mobileAdapterFixture.get(...a); export const setItemAsync = (...a) => globalThis.__mobileAdapterFixture.set(...a); export const deleteItemAsync = (...a) => globalThis.__mobileAdapterFixture.remove(...a);'), shortCircuit: true };
  }
  if ((context.parentURL?.endsWith('/ConsumptionPanel.tsx') || context.parentURL?.endsWith('/ChargingOrdersPanel.tsx')) && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View', ActivityIndicator='ActivityIndicator';"),shortCircuit:true};
  if (context.parentURL?.endsWith('/CustomerList.tsx') && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View', TextInput='TextInput';"),shortCircuit:true};
  if (/\/Customer(?:Detail|Extra)Panels?\.tsx$/.test(context.parentURL ?? '') && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View';"),shortCircuit:true};
  if (context.parentURL?.endsWith('/PhoneEditor.tsx') && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View', TextInput='TextInput';"),shortCircuit:true};
  if (context.parentURL?.endsWith('/MarketPrices.tsx') && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View', ActivityIndicator='ActivityIndicator'; export const AppState=globalThis.__marketFixture;"),shortCircuit:true};
  if (context.parentURL?.endsWith('/ContractActions.tsx') && specifier === 'react-native') return {url:moduleUrl("export const Pressable='Pressable', Text='Text', View='View'; export const Linking={openURL:(...args)=>globalThis.__contractLinkFixture(...args)};"),shortCircuit:true};
  if (context.parentURL?.endsWith('/useAndroidBack.ts') && specifier === 'react-native') return {url:moduleUrl(`
    const listeners = globalThis.__androidBack ??= [];
    export const BackHandler = {addEventListener(_event, listener) { listeners.push(listener); return {remove: () => { listeners.splice(listeners.indexOf(listener), 1); }}; }};
  `),shortCircuit:true};
  if (context.parentURL?.endsWith('/useCustomerAccount.ts')) {
    if (specifier === 'react-native') return { url: moduleUrl('export const AppState = globalThis.__mobileFixture.appState;'), shortCircuit: true };
    if (specifier === './accountClient') return { url: moduleUrl("export const customerApi = 'https://tenant.test'; export function createAccountClient() { return globalThis.__mobileFixture.client; } export function cancelAccountAuth(client) {globalThis.__mobileFixture.cancelAccountAuth?.(client);} export const savedLogout = () => globalThis.__mobileFixture.savedLogout ?? {pending:async()=>false,begin:async()=>{},finish:async()=>{}};"), shortCircuit: true };
  }
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:') && !/\.[a-z]+$/i.test(specifier)) {
    const url = new URL(`${specifier}.ts`, context.parentURL);
    try { await stat(url); return { url: url.href, shortCircuit: true }; } catch { /* use standard resolver */ }
  }
  return next(specifier, context);
}

export async function load(url,context,next){
 if(url.endsWith('/RetailQuarter.tsx')||chargingPushView(url)||url.endsWith('/ConsumptionPanel.tsx')||url.endsWith('/ContractActions.tsx')||url.endsWith('/MarketPrices.tsx')||url.endsWith('/PhoneEditor.tsx')||/\/Customer(?:Detail|Extra)Panels?\.tsx$/.test(url)||url.endsWith('/CustomerList.tsx')||url.endsWith('/MobileUpdateNotice.tsx')||url.endsWith('/ChargingOrdersPanel.tsx')){
  const {readFile}=await import('node:fs/promises');
  const ts=(await import('../apps/mobile/node_modules/typescript/lib/typescript.js')).default;
  const result=ts.transpileModule(await readFile(new URL(url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  return {format:'module',source:result.outputText,shortCircuit:true};
 }
 return next(url,context);
}
