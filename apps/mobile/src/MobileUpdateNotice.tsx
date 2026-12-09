import React, { useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import type { MobileUpdate } from '../../../packages/mobile-foundation/src/mobileVersion';
import { customerEndpoint } from './customerEndpoint';

export function MobileUpdateNotice({ update, theme, webOrigin, retry, onDismiss, checking, verificationFailed }: {
  update: MobileUpdate; theme: MobileBrand['theme']; webOrigin: string; retry: () => void;
  onDismiss?: () => void; checking: boolean; verificationFailed: boolean;
}) {
  const [linkError, setLinkError] = useState(false);
  const required = update.status === 'required';
  async function open(path?: '/mina-sidor' | '/kundservice') {
    setLinkError(false);
    try { await Linking.openURL(path ? new URL(path, customerEndpoint(webOrigin, 'contracts')).href : update.storeUrl); }
    catch { setLinkError(true); }
  }
  const store = Platform.OS === 'ios' ? update.storeUrl.startsWith('https://testflight.apple.com/') ? 'TestFlight' : 'App Store' : 'Google Play';
  return <View style={{ backgroundColor: theme.surface, padding: 18, gap: 8, borderRadius: 12 }}>
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 20, fontWeight: '700' }}>
      {required ? 'Uppdatera Gridex-appen' : 'En ny version av appen finns'}
    </Text>
    <Text style={{ color: theme.muted }}>
      {required ? 'Du behöver uppdatera appen för att fortsätta använda den.' : `Version ${update.target.version} finns tillgänglig.`}
    </Text>
    <Pressable accessibilityRole="link" onPress={() => void open()} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.accent }}>Öppna {store}</Text>
    </Pressable>
    {required && <>
      <Pressable accessibilityRole="button" disabled={checking} accessibilityState={{ disabled: checking }} onPress={retry}
        style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ color: theme.text }}>{checking ? 'Kontrollerar appversionen…' : 'Försök igen'}</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => void open('/mina-sidor')} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ color: theme.text }}>Öppna Mina sidor på webben</Text>
      </Pressable>
      <Pressable accessibilityRole="link" onPress={() => void open('/kundservice')} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ color: theme.text }}>Kontakta kundservice</Text>
      </Pressable>
      {verificationFailed && <Text accessibilityRole="alert" style={{ color: theme.text }}>Appversionen kunde inte kontrolleras. Försök igen.</Text>}
    </>}
    {onDismiss && <Pressable accessibilityRole="button" onPress={onDismiss} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ color: theme.muted }}>Senare</Text>
    </Pressable>}
    {linkError && <Text accessibilityRole="alert" style={{ color: theme.text }}>Länken kunde inte öppnas.</Text>}
  </View>;
}
