import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Updates from 'expo-updates';

const checkIntervalMs = 15 * 60_000;
const checkRetryMs = 60_000;
type OtaStatus = 'idle' | 'available' | 'downloading' | 'ready' | 'error';

function matchesRuntime(manifest: object | undefined, runtime: string): boolean {
  return !!manifest && 'runtimeVersion' in manifest && manifest.runtimeVersion === runtime;
}

export function useGridexOta() {
  const runtime = Updates.runtimeVersion;
  const enabled = Updates.isEnabled && !Updates.isEmergencyLaunch && !!runtime &&
    (Updates.channel === 'gridex-preview' || Updates.channel === 'gridex-production');
  const [status, setStatus] = useState<OtaStatus>('idle');
  const operation = useRef<'check' | 'download' | null>(null);
  const available = useRef(false);
  const ready = useRef(false);
  const checkAgainAt = useRef(0);

  const check = useCallback(async (requested = false) => {
    if (!enabled || !runtime || operation.current || ready.current || AppState.currentState !== 'active' ||
      (!requested && Date.now() < checkAgainAt.current)) return;
    operation.current = 'check';
    try {
      const answer = await Updates.checkForUpdateAsync();
      available.current = answer.isRollBackToEmbedded || (answer.isAvailable && matchesRuntime(answer.manifest, runtime));
      checkAgainAt.current = Date.now() + checkIntervalMs;
      setStatus(available.current ? 'available' : 'idle');
    } catch {
      available.current = false;
      checkAgainAt.current = Date.now() + checkRetryMs;
      setStatus(previous => requested || previous !== 'idle' ? 'error' : 'idle');
    } finally {
      operation.current = null;
    }
  }, [enabled, runtime]);

  useEffect(() => {
    if (!enabled) return;
    void check();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => listener.remove();
  }, [check, enabled]);

  const prepare = useCallback(async () => {
    if (!enabled || !runtime || operation.current || !available.current || AppState.currentState !== 'active') return;
    operation.current = 'download';
    available.current = false;
    setStatus('downloading');
    try {
      const result = await Updates.fetchUpdateAsync();
      if (result.isRollBackToEmbedded || (result.isNew && matchesRuntime(result.manifest, runtime))) {
        ready.current = true;
        setStatus('ready');
      } else setStatus('error');
    } catch {
      setStatus('error');
    } finally {
      operation.current = null;
    }
  }, [enabled, runtime]);
  return { status, prepare, retry: () => check(true) };
}
