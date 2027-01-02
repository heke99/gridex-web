import React, { useState } from 'react'
import { Linking, Pressable, Text, TextInput, View } from 'react-native'
import type { MobileTheme } from '../../../packages/mobile-foundation/src/brand'
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate'
import { customerWebOrigin } from './accountClient'
import { customerEndpoint } from './customerEndpoint'

type Props = {
  facility?: string
  theme: MobileTheme
  busy: boolean
  submit: (date: string, facility?: string) => Promise<string | null>
}

export function CustomerMoveForm({ facility, theme, busy, submit }: Props) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState('')
  const [message, setMessage] = useState('')
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && formatCustomerDate(date) === date
  const label = facility ? 'Utflyttningsdatum' : 'Inflyttningsdatum'
  const button = { minHeight: 48, justifyContent: 'center' as const }
  async function confirm() {
    if (!valid || busy) return
    setMessage('')
    const receipt = await submit(date, facility)
    if (!receipt) return
    if (facility) {
      setMessage(receipt)
      return
    }
    try {
      // Only a calendar date goes to the configured site. Never open a URL returned by a provider.
      const url = new URL('/teckna-avtal', customerEndpoint(customerWebOrigin, 'contracts'))
      url.searchParams.set('inflytt', date)
      await Linking.openURL(url.href)
    } catch { setMessage('Det gick inte att öppna teckningen. Försök igen.') }
  }
  return <View style={{ gap: 6 }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={busy} onPress={() => setOpen(!open)} style={button}>
      <Text style={{ color: theme.accent }}>{open ? 'Stäng flyttformuläret' : facility ? 'Anmäl utflyttning' : 'Flytta in på en ny adress'}</Text>
    </Pressable>
    {open && <>
      <Text style={{ color: theme.text }}>{facility ? 'Kontrollera att det är rätt anläggning. En utflyttning gäller bara den här adressen.' :
        'Ange önskat datum. På webben fyller du i den nya adressen, granskar pris och villkor och tecknar avtalet. Anmäl utflyttning separat.'}</Text>
      <Text style={{ color: theme.text }}>{label} (ÅÅÅÅ-MM-DD)</Text>
      <TextInput accessibilityLabel={label} value={date} inputAccessoryViewID="gridex-keyboard-tools" maxLength={10}
        editable={!busy} autoCorrect={false} onChangeText={value => { setMessage(''); setDate(value) }}
        style={{ borderColor: theme.muted, borderWidth: 1, borderRadius: 10, padding: 14, color: theme.text }} />
      {date.length === 10 && !valid && <Text accessibilityRole="alert" style={{ color: theme.text }}>Kontrollera datumet.</Text>}
      <Pressable accessibilityRole="button" disabled={!valid || busy} style={button} onPress={confirm}>
        <Text style={{ color: valid ? theme.accent : theme.muted }}>{facility ? 'Bekräfta och skicka utflyttning' : 'Fortsätt till pris och villkor'}</Text>
      </Pressable>
      {message && <Text selectable accessibilityRole="alert" style={{ color: theme.text }}>{message}</Text>}
    </>}
  </View>
}
