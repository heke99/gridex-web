import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { customerAppLinkPath, isChargingAppTarget, parseCustomerAppLink, type PendingCustomerAppLink } from '../../../packages/mobile-foundation/src/customerAppLink';

const lifetimeMs = 30 * 60_000;
const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export function useCustomerAppLinks(origin: string | null, chargingOrigin: string | null = null) {
  const [pending, setPending] = useState<PendingCustomerAppLink | null>(null);
  const live = useRef<PendingCustomerAppLink | null>(null);
  const sequence = useRef(0);
  const writes = useRef(Promise.resolve());
  const storageOrigin = origin ?? chargingOrigin;
  const storageKey = storageOrigin && `gridex.app-link.${new URL(storageOrigin).host.replace(/[^\w.-]/g, '_')}`;

  const commit = useCallback((link: PendingCustomerAppLink | null, persist: boolean) => {
    live.current = link;
    setPending(link);
    if (!persist || !storageKey) return;
    const targetOrigin = link && isChargingAppTarget(link.target) ? chargingOrigin : origin;
    writes.current = writes.current.then(() => link?.account && targetOrigin
      ? SecureStore.setItemAsync(storageKey, JSON.stringify({ account: link.account, expiresAt: link.expiresAt,
        url: `${targetOrigin}${customerAppLinkPath(link.target)}` }), storageOptions)
      : SecureStore.deleteItemAsync(storageKey, storageOptions)).catch(() => undefined);
  }, [chargingOrigin, origin, storageKey]);

  useEffect(() => {
    if (!storageKey) return;
    let active = true;
    let restored = false;
    let received: string | null = null;
    const accept = (url: string) => {
      const target = parseCustomerAppLink(url, origin, chargingOrigin);
      if (!active || !target) return false;
      const previous = live.current;
      if (previous && previous.expiresAt > Date.now() && customerAppLinkPath(previous.target) === customerAppLinkPath(target)) return true;
      commit({ target, sequence: ++sequence.current, expiresAt: Date.now() + lifetimeMs, account: null }, true);
      return true;
    };
    const notification = Linking.addEventListener('url', ({ url }) => {
      if (restored) accept(url);
      else if (parseCustomerAppLink(url, origin, chargingOrigin)) received = url;
    });
    void (async () => {
      const [initial, stored] = await Promise.all([
        Linking.getInitialURL().catch(() => null),
        writes.current.then(() => SecureStore.getItemAsync(storageKey, storageOptions)).catch(() => null),
      ]);
      if (!active) return;
      restored = true;
      const offered = received ?? initial;
      const incoming = offered && parseCustomerAppLink(offered, origin, chargingOrigin);
      try {
        const value = stored && JSON.parse(stored);
        const target = typeof value?.url === 'string' && parseCustomerAppLink(value.url, origin, chargingOrigin);
        if (target && typeof value.account === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.account) &&
          Number.isSafeInteger(value.expiresAt) && value.expiresAt <= Date.now() + lifetimeMs &&
          (!incoming || customerAppLinkPath(target) === customerAppLinkPath(incoming))) {
          commit({ target, sequence: ++sequence.current, expiresAt: value.expiresAt, account: value.account }, false);
          return;
        }
      } catch { /* Link delivery works without saved state. */ }
      if (offered && accept(offered)) return;
      if (stored) commit(null, true);
    })();
    return () => { active = false; notification.remove(); };
  }, [chargingOrigin, commit, origin, storageKey]);

  const bind = useCallback((id: number, account: string) => {
    const link = live.current;
    if (link?.sequence === id && !link.account && /^[A-Za-z0-9_-]{1,128}$/.test(account)) commit({ ...link, account }, true);
  }, [commit]);
  const resolve = useCallback((id: number) => {
    if (live.current?.sequence === id) commit(null, true);
  }, [commit]);
  const isCurrent = useCallback((id: number) => live.current?.sequence === id, []);
  const open = useCallback((target: PendingCustomerAppLink['target'], account: string) => {
    if (/^[A-Za-z0-9_-]{1,128}$/.test(account)) commit({ target, account, sequence: ++sequence.current, expiresAt: Date.now() + lifetimeMs }, true);
  }, [commit]);
  return { pending, bind, resolve, isCurrent, open };
}
