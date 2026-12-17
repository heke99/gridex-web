import React, { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { MobileTheme } from '../../../packages/mobile-foundation/src/brand';
import { supportCategories, type SupportCategory } from '../../../packages/mobile-foundation/src/supportCategories';
import type { SupportDraft } from './useCustomerAccount';

export function SupportComposer({ theme: t, busy, reply = false, invoice = false, draft, changeDraft, submit }: {
  theme: MobileTheme; busy: boolean; reply?: boolean; invoice?: boolean; draft?: SupportDraft;
  changeDraft: (draft: SupportDraft) => void; submit: (title: string, message: string, category: SupportCategory) => Promise<boolean>;
}) {
 const empty: SupportDraft = { title: '', message: '', category: invoice ? 'invoice' : 'general' };
 const current = draft ?? empty;
 const { title, message, category } = current;
 const [sent, setSent] = useState(false);
 const maxLength = invoice ? 7700 : 8000;
 const input = { color: t.text, borderWidth: 1, borderColor: t.muted, borderRadius: 10, padding: 14 };
 return <View style={{ gap: 12 }}>
  <Text style={{ color: t.text, fontSize: 18 }}>{reply ? 'Svara i ärendet' : invoice ? 'Fråga om fakturan' : 'Nytt ärende'}</Text>
  {!reply && <TextInput inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel="Ärendets rubrik" placeholder="Rubrik" placeholderTextColor={t.muted} maxLength={180} value={title} onChangeText={value => { changeDraft({ ...current, title: value }); setSent(false); }} editable={!busy} style={input} />}
  {!reply && !invoice && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
    {supportCategories.map(item => <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: item.value === category }} disabled={busy}
      onPress={() => changeDraft({ ...current, category: item.value })} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={{ textDecorationLine: item.value === category ? 'underline' : 'none', color: item.value === category ? t.accent : t.muted }}>{item.label}</Text>
    </Pressable>)}
  </View>}
  <TextInput inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel="Meddelande till kundservice" placeholder="Ditt meddelande" placeholderTextColor={t.muted} multiline maxLength={maxLength} value={message} onChangeText={value => { changeDraft({ ...current, message: value }); setSent(false); }} editable={!busy} style={[input, { minHeight: 100 }]} />
  <Text style={{ color: t.muted }}>{message.length.toLocaleString('sv-SE')} / {maxLength.toLocaleString('sv-SE')} tecken</Text>
  <Pressable accessibilityRole="button" disabled={busy || !message.trim() || (!reply && !title.trim())} onPress={() => { setSent(false); void submit(title, message, category).then(ok => { if (ok) { changeDraft(empty); setSent(true); } }); }} style={{ minHeight: 48, padding: 14, backgroundColor: t.accent, borderRadius: 10 }}><Text style={{ color: t.accentText }}>{reply ? 'Skicka svar' : 'Skapa ärende'}</Text></Pressable>
  {sent && <Text accessibilityRole="alert" style={{ color: t.text }}>Meddelandet har sparats. Hämta igen för att se senaste uppgifterna.</Text>}
 </View>;
}
