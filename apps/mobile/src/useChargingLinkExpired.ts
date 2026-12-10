import { useCallback, useSyncExternalStore } from 'react';

export function useChargingLinkExpired(deadline: number | undefined) {
  const subscribe = useCallback((notify: () => void) => {
    if (deadline === undefined) return () => {};
    let timer: ReturnType<typeof setTimeout>;
    const checkDeadline = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) notify();
      else timer = setTimeout(checkDeadline, remaining);
    };
    checkDeadline();
    return () => clearTimeout(timer);
  }, [deadline]);

  const expired = useCallback(() => deadline !== undefined && deadline <= Date.now(), [deadline]);
  return useSyncExternalStore(subscribe, expired, () => deadline !== undefined);
}
