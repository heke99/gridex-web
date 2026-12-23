import React, { useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { customerApi } from './accountClient';
import { CustomerAccess } from './CustomerAccess';
import { KeyboardTools } from './EnergyAppShell';
import { useMobileConfig } from './useMobileConfig';

/** Partner builds use their own API origin. The brand grants no product access. */
export function ChargingOptimizerApp({ brand }: { brand: MobileBrand }) {
  const { config, update, checking, refresh, verificationFailed } = useMobileConfig(customerApi ?? '');
  const [linkFailed, setLinkFailed] = useState(false);
  const theme = brand.theme;
  const required = update?.status === 'required';
  const enabled = !required && !verificationFailed && config?.charging === 'available' &&
    config.chargingModules?.planning === true;
  const openSupport = async () => {
    setLinkFailed(false);
    try { await Linking.openURL(brand.supportUrl); }
    catch { setLinkFailed(true); }
  };
  return <SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: theme.canvas }}>
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 16 }}>
      <Text style={{ color: theme.accent, fontSize: 22, fontWeight: '700' }}>{brand.displayName}</Text>
      <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 32, fontWeight: '700' }}>Smartladdning</Text>
      <Text style={{ color: theme.muted }}>Planera efter pris, laddbehov och avresa. Du startar och stoppar laddningen själv.</Text>
      {!enabled && customerApi && <View>
        <Text accessibilityRole="alert" style={{ color: theme.text }}>{required ? 'Uppdatera appen för att använda laddplaneringen.'
          : checking ? 'Kontrollerar laddplaneringen…' : 'Laddplaneringen är inte tillgänglig just nu.'}</Text>
        {!checking && !required && <Pressable accessibilityRole="button" onPress={refresh} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: theme.accent }}>Kontrollera igen</Text>
        </Pressable>}
      </View>}
      <CustomerAccess brand={brand} charging="optimizer" config={enabled ? config : null} />
      <Pressable accessibilityRole="link" onPress={openSupport} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ color: theme.accent, textDecorationLine: 'underline' }}>Kundservice</Text>
      </Pressable>
      {linkFailed && <Text selectable accessibilityRole="alert" style={{ color: theme.text }}>Öppna i webbläsaren. {brand.supportUrl}</Text>}
    </ScrollView>
    <KeyboardTools theme={theme} />
  </SafeAreaView></SafeAreaProvider>;
}
