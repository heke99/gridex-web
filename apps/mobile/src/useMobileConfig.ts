import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { offlineConfig, mobileConfigIsActive, parseMobileConfig, type MobileConfig } from '../../../packages/mobile-foundation/src/mobileConfig';
import { parseMobileUpdate, type MobileUpdate } from '../../../packages/mobile-foundation/src/mobileVersion';
import { customerEndpoint } from './customerEndpoint';
import { mobileInstallation, mobileInstallationHeaders, onMobileUpdateRequired } from './mobileInstallation';

export function useMobileConfig(origin: string) {
  const [config, setConfig] = useState<MobileConfig | null>(null);
  const [guidance, setGuidance] = useState<{ origin: string; update: MobileUpdate } | null>(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [retry, setRetry] = useState(0);
  const etag = useRef<string | null>(null);
  const verified = useRef<MobileConfig | null>(null);
  const previousOrigin = useRef(origin);

  useEffect(() => {
    if (previousOrigin.current !== origin) {
      previousOrigin.current = origin;
      verified.current = null;
      etag.current = null;
      setConfig(null);
      setGuidance(null);
    }
    let alive = true;
    let pending: AbortController | null = null;
    const accept = (candidate: MobileConfig, reset = false) => {
      if (!alive || !mobileConfigIsActive(candidate, Date.now()) || (!reset && candidate.revision < (verified.current?.revision ?? 0))) return false;
      verified.current = candidate;
      setConfig(candidate);
      setNow(Date.now());
      return true;
    };
    let configUrl: string;
    try { configUrl = customerEndpoint(origin, 'config', undefined, '/api/mobile'); }
    catch { setFailed(true); return; }
    const configOrigin = new URL(configUrl).origin;
    const key = `gridex.config.${new URL(configUrl).host.replace(/[^\w.-]/g, '_')}`;
    const stored = SecureStore.getItemAsync(key).then(raw => {
      const config = raw && parseMobileConfig(JSON.parse(raw));
      if (config && !verified.current) accept(offlineConfig(config));
    }).catch(() => undefined);

    const refresh = async () => {
      await stored;
      if (!alive || pending || AppState.currentState !== 'active') return;
      const controller = new AbortController();
      pending = controller;
      setChecking(true);
      const timeout = setTimeout(() => controller.abort(), 8_000);
      try {
        const response = await fetch(configUrl, { signal: controller.signal, redirect: 'error', cache: 'no-store', headers: {
          ...mobileInstallationHeaders,
          ...(!mobileInstallation && etag.current && verified.current && mobileConfigIsActive(verified.current, Date.now())
            ? { 'If-None-Match': etag.current } : {}), },
        });
        if (response.status === 304 && !mobileInstallation && verified.current && mobileConfigIsActive(verified.current, Date.now())) {
          if (alive && !controller.signal.aborted) setFailed(false);
          return;
        }
        if (!response.ok) throw new Error('Configuration unavailable');
        const body = await response.json();
        const candidate = parseMobileConfig(body);
        const update = parseMobileUpdate(body?.update, mobileInstallation, Date.now());
        // The server marks its default only when remote configuration is switched off.
        const reset = body?.remoteConfig === 'off' && candidate?.revision === 0;
        if (!alive || controller.signal.aborted || !candidate || (body?.update != null && !update) || !accept(candidate, reset)) {
          throw new Error('Configuration unavailable');
        }
        etag.current = response.headers.get('etag');
        setGuidance(update ? { origin, update } : null);
        setFailed(false);
        await SecureStore.setItemAsync(key, JSON.stringify(offlineConfig(candidate))).catch(() => undefined);
      } catch {
        if (alive && pending === controller) setFailed(true);
      } finally {
        clearTimeout(timeout);
        if (pending === controller) {
          pending = null;
          if (alive) setChecking(false);
        }
      }
    };
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setNow(Date.now());
        void refresh();
      } else {
        pending?.abort();
        pending = null;
        setChecking(false);
        setConfig(current => current?.charging ? offlineConfig(current) : current);
      }
    });
    const unsubscribe = onMobileUpdateRequired(apiOrigin => {
      if (apiOrigin === configOrigin) void refresh();
    });
    const poll = setInterval(() => { setNow(Date.now()); void refresh(); }, 60_000);
    void refresh();
    return () => { alive = false; clearInterval(poll); listener.remove(); unsubscribe(); pending?.abort(); };
  }, [origin, retry]);

  useEffect(() => {
    if (!config) return;
    const next = [config.expiresAt, config.banner?.expiresAt, config.chargingModules?.product?.expiresAt, guidance?.update.expiresAt]
      .flatMap(value => value ? [Date.parse(value)] : []).filter(expiry => expiry > now).sort((a, b) => a - b)[0];
    if (next === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(2_147_000_000, next - Date.now())));
    return () => clearTimeout(timer);
  }, [config, guidance, now]);

  const active = config && mobileConfigIsActive(config, now) && previousOrigin.current === origin ? config : null;
  const banner = active?.banner;
  const update = active && guidance?.origin === origin && Date.parse(guidance.update.expiresAt) > now ? guidance.update : null;
  const modules = active?.chargingModules;
  const visible = modules?.product && Date.parse(modules.product.expiresAt) <= now
    ? { ...active!, chargingModules: { ...modules, product: undefined } } : active;
  return { config: failed && active?.charging ? offlineConfig(active) : visible, banner: banner && (!banner.expiresAt || Date.parse(banner.expiresAt) > now) ? banner : null,
    update, checking, verificationFailed: failed, unavailable: !active && (failed || Boolean(config)), refresh: () => setRetry(value => value + 1), };
}
