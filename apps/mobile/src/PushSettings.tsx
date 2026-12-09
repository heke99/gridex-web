import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { updateGridexPush, type UpdatePush } from './gridexPush';

export function PushSettings({ account, update, theme }: { account: string; update: UpdatePush; theme: MobileBrand['theme'] }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () => { void updateGridexPush(account, update).then(value => {
      if (active) setEnabled(value);
    }).catch(() => { if (active) setNotice('Aviseringsinställningen kunde inte kontrolleras.'); })
      .finally(() => { if (active) setBusy(false); }); };
    refresh();
    const listener = Notifications.addPushTokenListener(refresh);
    return () => { active = false; listener.remove(); };
  }, [account, update]);

  async function toggle() {
    if (busy) return;
    const choice = !enabled;
    setBusy(true);
    setNotice('');
    try {
      const allowed = await updateGridexPush(account, update, choice);
      setEnabled(allowed);
      if (choice && !allowed) setNotice('Tillåt aviseringar i enhetens inställningar och försök igen.');
    } catch { setNotice('Aviseringsinställningen kunde inte sparas. Försök igen.'); }
    finally { setBusy(false); }
  }
  return <View style={{ gap: 8 }}>
    <Text style={{ color: theme.text }}>Aviseringar på den här enheten</Text>
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: enabled, disabled: busy }} disabled={busy}
      onPress={() => void toggle()} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.accent }}>{enabled ? 'Stäng av aviseringar' : 'Aktivera aviseringar'}</Text>
    </Pressable>
    {notice && <Text accessibilityRole="alert" style={{ color: theme.text }}>{notice}</Text>}
  </View>;
}
