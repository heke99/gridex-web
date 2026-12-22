import { useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';

/** While a detail view is open, Android back returns inside the app. The view opened last answers first. */
export function useAndroidBack(back: (() => void) | null) {
  const latest = useRef(back);
  useEffect(() => { latest.current = back; });
  const open = back !== null;
  useEffect(() => {
    if (!open) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      latest.current?.();
      return true;
    });
    return () => listener.remove();
  }, [open]);
}
