import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import { isPushMessageReference, pushMessageReference, parsePushRegistration, pushChannelId, type PushRegistration } from '../../../packages/mobile-foundation/src/customerPush';
import { abortable } from './abortable';

const projectId = process.env.EXPO_PUBLIC_GRIDEX_PUSH_PROJECT_ID;
const channel = process.env.EXPO_PUBLIC_APP_DISTRIBUTION_CHANNEL;
export const pushConfigured = Boolean(projectId && (channel === 'preview' || channel === 'store') && (Platform.OS === 'ios' || Platform.OS === 'android'));
const key = 'gridex.push.installation';
const inboxKey = 'gridex.push.pending-inbox';
const inboxLifetimeMs = 30 * 60_000;
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
type Saved = PushRegistration & { account: string; synced: boolean };
export type UpdatePush = (account: string, registration: PushRegistration) => Promise<boolean>;
let pendingStorage = Promise.resolve();
let pendingInboxStorage = Promise.resolve();

export function updateGridexPush(account: string, update: UpdatePush, choice?: boolean): Promise<boolean> {
  const operation = pendingStorage.then(async () => {
    const platform = Platform.OS;
    if (!pushConfigured || !projectId || (channel !== 'preview' && channel !== 'store') || (platform !== 'ios' && platform !== 'android')) return false;
    const value = await SecureStore.getItemAsync(key, storageOptions);
    const parsed: unknown = value ? JSON.parse(value) : null;
    const stored = parsed as Saved | null;
    const previous = stored && typeof stored.account === 'string' && parsePushRegistration({ installationId: stored.installationId,
      generation: stored.generation, token: stored.token, channel: stored.channel, platform: stored.platform }) ? stored : null;
    const enable = choice ?? Boolean(previous?.account === account && previous?.token);
    if (!enable && (!previous || previous.account === account && !previous.token && previous.synced)) return false;

    let token: string | null = null;
    if (enable) {
      if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync(pushChannelId, {
        name: 'Kundmeddelanden', importance: Notifications.AndroidImportance.DEFAULT,
      });
      const permission = await Notifications.getPermissionsAsync();
      const allowed = permission.granted || (choice === true && (await Notifications.requestPermissionsAsync()).granted);
      if (allowed) {
        const request = new AbortController();
        const timer = setTimeout(() => request.abort(), 12_000);
        try { token = (await abortable(Notifications.getExpoPushTokenAsync({ projectId }), request.signal)).data; }
        finally { clearTimeout(timer); }
      }
    }
    if (!token && !previous) return false;
    const unchanged = choice !== true && previous?.account === account && previous.token === token && previous.channel === channel && previous.platform === platform;
    const registration: PushRegistration = { installationId: previous?.installationId ?? randomUUID(),
      generation: unchanged ? previous.generation : (previous?.generation ?? 0) + 1, token, channel, platform };
    await SecureStore.setItemAsync(key, JSON.stringify({ ...registration, account, synced: false }), storageOptions);
    if (!await update(account, registration)) throw new Error('Push registration unavailable');
    await SecureStore.setItemAsync(key, JSON.stringify({ ...registration, account, synced: true }), storageOptions);
    return Boolean(token);
  });
  pendingStorage = operation.then(() => undefined, () => undefined);
  return operation;
}

export function usePushInbox() {
  type Pending = { reference: string; account: string | null; expiresAt: number };
  const [notice, setNotice] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null);
  const commit = useCallback((next: Pending | null, store: boolean) => {
    current.current = next;
    setNotice(next);
    if (store) pendingInboxStorage = pendingInboxStorage.then(() => next?.account
      ? SecureStore.setItemAsync(inboxKey, JSON.stringify(next), storageOptions)
      : SecureStore.deleteItemAsync(inboxKey, storageOptions)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!pushConfigured) return;
    let active = true;
    let restoredFromStorage = false;
    let receivedDuringRestore: Notifications.NotificationResponse | null = null;
    let seen: string | null = null;
    const receive = (response: Notifications.NotificationResponse | null) => {
      if (!active || response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER || response.notification.request.identifier === seen) return;
      const reference = pushMessageReference(response.notification.request.content.data);
      if (!reference) return;
      seen = response.notification.request.identifier;
      if (current.current?.reference !== reference) commit({ reference, account: null, expiresAt: Date.now() + inboxLifetimeMs }, true);
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
    };
    Notifications.setNotificationHandler({ handleNotification: async notification => {
      const show = Boolean(pushMessageReference(notification.request.content.data));
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
    } });
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
      if (restoredFromStorage) receive(response);
      else if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER && pushMessageReference(response.notification.request.content.data)) {
        receivedDuringRestore = response;
      }
    });
    const restored = pendingInboxStorage.then(() => SecureStore.getItemAsync(inboxKey, storageOptions)).catch(() => null);
    void Promise.all([restored, Notifications.getLastNotificationResponseAsync().catch(() => null)]).then(([saved, recent]) => {
      if (!active || current.current) return;
      try {
        const candidate = saved && JSON.parse(saved);
        if (candidate && isPushMessageReference(candidate.reference) && typeof candidate.account === 'string' &&
          /^[A-Za-z0-9_-]{1,128}$/.test(candidate.account) && Number.isSafeInteger(candidate.expiresAt) && candidate.expiresAt > Date.now()) {
          commit(candidate, false);
        } else if (saved) commit(null, true);
      } catch { if (saved) commit(null, true); }
      restoredFromStorage = true;
      receive(receivedDuringRestore ?? recent);
    });
    return () => { active = false; subscription.remove(); Notifications.setNotificationHandler(null); };
  }, [commit]);
  const bind = useCallback((reference: string, account: string) => {
    const previous = current.current;
    if (previous?.reference === reference && !previous.account) commit({ ...previous, account }, true);
  }, [commit]);
  const consume = useCallback((reference: string) => { if (current.current?.reference === reference) commit(null, true); }, [commit]);
  return { pending: notice?.reference ?? null, boundAccount: notice?.account ?? null, expiresAt: notice?.expiresAt ?? null, bind, consume };
}
