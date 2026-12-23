/// <reference types="node" />
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

const nativeProfile = process.env.GRIDEX_NATIVE_BUILD_PROFILE ?? 'development';
if (!['development', 'simulator', 'internal', 'store'].includes(nativeProfile)) throw new Error('Unknown Gridex native build profile');
const signedBuild = nativeProfile === 'internal' || nativeProfile === 'store';
const platform = process.env.EAS_BUILD_PLATFORM;
const version = process.env.GRIDEX_APP_VERSION ?? '0.1.0';
const iosIdentifier = process.env.GRIDEX_IOS_BUNDLE_IDENTIFIER ?? 'se.gridex.el.dev';
const androidPackage = process.env.GRIDEX_ANDROID_APPLICATION_ID ?? 'se.gridex.el.dev';
const iosBuild = process.env.GRIDEX_IOS_BUILD_NUMBER ?? '1';
const androidBuild = process.env.GRIDEX_ANDROID_VERSION_CODE ?? '1';
const pushProjectId = process.env.EXPO_PUBLIC_GRIDEX_PUSH_PROJECT_ID;
const easProjectId = process.env.GRIDEX_EAS_PROJECT_ID ?? pushProjectId;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const scheme = process.env.GRIDEX_APP_SCHEME ?? 'gridex-el-dev';
if ((easProjectId && !uuid.test(easProjectId)) || (pushProjectId && !uuid.test(pushProjectId)) ||
  (easProjectId && pushProjectId && easProjectId.toLowerCase() !== pushProjectId.toLowerCase())) throw new Error('Invalid or inconsistent Expo project ID');
if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) throw new Error('Invalid Gridex app scheme');
if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[1-9]\d*(?:\.\d+){0,2}$/.test(iosBuild) ||
  !/^[1-9]\d*$/.test(androidBuild) || Number(androidBuild) > 2_100_000_000) throw new Error('Invalid Gridex native version');
if (!/^[\w-]+(?:\.[\w-]+)+$/.test(iosIdentifier) || !/^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/.test(androidPackage)) {
  throw new Error('Invalid Gridex native application identifier');
}
if (signedBuild) {
  const channel = nativeProfile === 'store' ? 'store' : 'preview';
  if (!process.env.GRIDEX_APP_VERSION || !easProjectId || !process.env.GRIDEX_APP_SCHEME || scheme === 'gridex-el-dev' ||
    process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL !== channel) throw new Error('Signed Gridex builds require an explicit version, EAS project, app scheme and distribution channel');
  if ((platform !== 'android' && (!process.env.GRIDEX_IOS_BUNDLE_IDENTIFIER || iosIdentifier === 'se.gridex.el.dev')) ||
    (platform !== 'ios' && (!process.env.GRIDEX_ANDROID_APPLICATION_ID || androidPackage === 'se.gridex.el.dev'))) {
    throw new Error('Signed Gridex builds require the distribution identifiers for the selected platform');
  }
}
function appLinkHost(value?: string) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value.replace(/\/$/, '') || url.port) {
    throw new Error('Invalid Gridex app link origin');
  }
  return url.host;
}
const linkHost = appLinkHost(process.env.EXPO_PUBLIC_APP_LINK_ORIGIN);
const chargingLinkHost = appLinkHost(process.env.EXPO_PUBLIC_CHARGING_APP_LINK_ORIGIN);
if (chargingLinkHost && chargingLinkHost === linkHost) {
  throw new Error('Charging app links require a different host from the existing app links');
}
if (signedBuild && chargingLinkHost) {
  try {
    if (!appLinkHost(process.env.EXPO_PUBLIC_CONTRACT_WEB_ORIGIN)) throw new Error('Missing customer website origin');
  } catch {
    throw new Error('Signed charging app links require EXPO_PUBLIC_CONTRACT_WEB_ORIGIN to be an explicit HTTPS website origin');
  }
}
function isPublicAuthKey(value = '') {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return false;
  try { return JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8')).role === 'anon'; }
  catch { return false; }
}

if (signedBuild) {
  if (process.env.GRIDEX_OTA_ENABLED !== 'true') throw new Error('Signed builds require signed OTA updates');
  if (!appLinkHost(process.env.EXPO_PUBLIC_CUSTOMER_API_URL) || !appLinkHost(process.env.EXPO_PUBLIC_SUPABASE_URL) ||
      !isPublicAuthKey(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('Signed builds require HTTPS customer and Auth origins and a public Supabase key');
  }
  if (process.env.EXPO_PUBLIC_CONTRACT_WEB_ORIGIN !== undefined && !appLinkHost(process.env.EXPO_PUBLIC_CONTRACT_WEB_ORIGIN)) {
    throw new Error('Invalid customer website origin');
  }
  const prefix = process.env.EXPO_PUBLIC_CUSTOMER_API_PATH;
  if (prefix !== undefined && !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(prefix)) {
    throw new Error('Invalid customer API prefix');
  }
}
const associatedDomains = [linkHost, chargingLinkHost].filter(Boolean).map(host => `applinks:${host}`);
const intentFilters: NonNullable<NonNullable<ExpoConfig['android']>['intentFilters']> = [];
if (linkHost) {
  intentFilters.push({ action:'VIEW', autoVerify:true, category:['BROWSABLE', 'DEFAULT'], data:[
    ...['faktura', 'avtal', 'support'].map(section => ({ scheme:'https', host:linkHost, pathPrefix:`/app-lank/${section}/` })),
    { scheme:'https', host:linkHost, path:'/app-lank/inkorg' },
  ] });
}
if (chargingLinkHost) {
  intentFilters.push({ action:'VIEW', autoVerify:true, category:['BROWSABLE', 'DEFAULT'], data:
    ['laddsession', 'laddorder'].map(section => ({ scheme:'https', host:chargingLinkHost, pathPrefix:`/app-lank/${section}/` })),
  });
}

function configuredUpdates(projectRoot: string): { projectId: string; updates: NonNullable<ExpoConfig['updates']> } | null {
  if (process.env.GRIDEX_OTA_ENABLED !== 'true') return null;
  const distribution = process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL;
  if (distribution !== 'preview' && distribution !== 'store') throw new Error('OTA requires an explicit Gridex distribution channel');
  const projectId = easProjectId;
  if (!projectId || !uuid.test(projectId) || (pushProjectId && pushProjectId.toLowerCase() !== projectId.toLowerCase())) {
    throw new Error('OTA requires the matching EAS project ID');
  }
  const certificatePath = process.env.GRIDEX_OTA_CERTIFICATE;
  const keyId = process.env.GRIDEX_OTA_KEY_ID ?? 'main';
  if (!certificatePath || !/^[a-zA-Z0-9_-]{1,60}$/.test(keyId)) throw new Error('OTA requires its public certificate and valid signing key ID');
  const certificateFile = resolve(projectRoot, certificatePath);
  const pem = readFileSync(certificateFile, 'utf8').trim();
  if (!/^-----BEGIN CERTIFICATE-----\r?\n[a-zA-Z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----$/.test(pem)) {
    throw new Error('OTA requires a PEM public certificate');
  }
  const certificate = new X509Certificate(pem);
  if (signedBuild) {
    // EAS can run this config independently of the local preflight.
    const fingerprint = process.env.GRIDEX_OTA_CERT_SHA256?.replaceAll(':', '').toUpperCase();
    if (!fingerprint || certificate.fingerprint256.replaceAll(':', '') !== fingerprint) {
      throw new Error('Unexpected OTA certificate. Set GRIDEX_OTA_CERT_SHA256 from the approved public certificate.');
    }
  }
  const key = certificate.publicKey;
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    Date.parse(certificate.validFrom) > Date.now() || Date.parse(certificate.validTo) <= Date.now()) {
    throw new Error('OTA requires a current RSA public certificate with at least 2048 bits');
  }
  return { projectId, updates: {
    enabled: true,
    url: `https://u.expo.dev/${projectId}`,
    requestHeaders: { 'expo-channel-name': distribution === 'store' ? 'gridex-production' : 'gridex-preview' },
    checkAutomatically: 'NEVER', fallbackToCacheTimeout: 0, useEmbeddedUpdate: true,
    codeSigningCertificate: relative(projectRoot, certificateFile), codeSigningMetadata: { keyid: keyId, alg: 'rsa-v1_5-sha256' },
  } };
}

function androidPushRegistration(projectRoot: string) {
  if (!pushProjectId || platform === 'ios') return {};
  const file = process.env.GRIDEX_ANDROID_GOOGLE_SERVICES_JSON;
  if (!file && !signedBuild) return {};
  try {
    if (!file) throw new Error();
    const registration = JSON.parse(readFileSync(resolve(projectRoot, file), 'utf8'));
    const number = registration.project_info?.project_number;
    const client = registration.client?.find((entry: { client_info?: { android_client_info?: { package_name?: string } } }) =>
      entry.client_info?.android_client_info?.package_name === androidPackage);
    if (!/^\d+$/.test(number) || !client?.client_info?.mobilesdk_app_id?.startsWith(`1:${number}:android:`) ||
        !client.api_key?.some((key: { current_key?: string }) => key.current_key?.trim())) throw new Error();
    return { googleServicesFile: file };
  } catch {
    // Firebase client configuration only. Keep the file contents out of build logs.
    throw new Error('Android push requires GRIDEX_ANDROID_GOOGLE_SERVICES_JSON for the selected application ID');
  }
}

export default function gridexConfig({ projectRoot }: ConfigContext): ExpoConfig {
  const ota = configuredUpdates(projectRoot);
  const projectId = ota?.projectId ?? easProjectId;
  return {
    name: 'Gridex El', slug: 'gridex-el', version,
    orientation: 'portrait', userInterfaceStyle: 'dark',
    scheme,
    ios: { bundleIdentifier: iosIdentifier, buildNumber: iosBuild, supportsTablet: false,
      ...(associatedDomains.length ? { associatedDomains } : {}),
      infoPlist: { ITSAppUsesNonExemptEncryption: false } },
    android: { package: androidPackage, versionCode: Number(androidBuild),
      ...androidPushRegistration(projectRoot),
      ...(intentFilters.length ? { intentFilters } : {}) },
    updates: ota?.updates ?? { enabled: false },
    ...(ota ? { runtimeVersion: { policy: 'fingerprint' } } : {}),
    ...(projectId ? { extra: { eas: { projectId } } } : {}),
    plugins: [
      ['expo-secure-store', { faceIDPermission: false }],
      ...(pushProjectId ? [['expo-notifications', {
        defaultChannel: 'gridex-meddelanden', mode: signedBuild ? 'production' : 'development',
      }] as [string, { defaultChannel: string; mode: string }]] : []),
    ],
  };
}
