import { Platform } from 'react-native';
import { applicationId, nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { mobileInstallationHeader, parseMobileInstallation } from '../../../packages/mobile-foundation/src/mobileVersion';

const reported = [Platform.OS, process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL, applicationId,
  nativeApplicationVersion, nativeBuildVersion, Platform.Version].join('/');
export const mobileInstallation = parseMobileInstallation(reported);
export const mobileInstallationHeaders: Record<string, string> = mobileInstallation ? { [mobileInstallationHeader]: reported } : {};

const updateListeners = new Set<(origin: string) => void>();

export function onMobileUpdateRequired(listener: (origin: string) => void) {
  updateListeners.add(listener);
  return () => { updateListeners.delete(listener); };
}

export async function fetchMobileCustomer(url: string, init: RequestInit) {
  if (!mobileInstallation) return fetch(url, init);
  const headers = new Headers(init.headers);
  headers.set(mobileInstallationHeader, reported);
  const response = await fetch(url, { ...init, headers });
  if (response.status === 426) void response.clone().json().then(body => {
    if (body?.code === 'app_update_required' && !init.signal?.aborted) {
      for (const listener of updateListeners) listener(new URL(url).origin);
    }
  }).catch(() => undefined);
  return response;
}
