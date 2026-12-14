export const referralUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const allowed = new Set(['code', 'operation', 'name', 'channel', 'contact', 'requested', 'website'])

export function parseCallback(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.has(key))) return { error: 'Ogiltig förfrågan.' } as const
  const { code, operation, name, channel, contact, requested, website } = value as Record<string, unknown>
  if (typeof code !== 'string' || !referralUUID.test(code) || typeof operation !== 'string' ||
      !referralUUID.test(operation) || requested !== true || (website !== '' && website !== undefined)) {
    return { error: 'Kontrollera formuläret och försök igen.' } as const
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || /[\p{Cc}]/u.test(name)) {
    return { error: 'Ange ditt namn.' } as const
  }
  const address = typeof contact === 'string' ? contact.trim() : ''
  const phone = channel === 'phone' ? address.replace(/[ ()-]/g, '') : null
  const email = channel === 'email' ? address.toLowerCase() : null
  if (phone !== null) {
    if (address.length > 40 || !/^\+?[0-9]{7,15}$/.test(phone) || /^\+?0+$/.test(phone)) {
      return { error: 'Ange ett giltigt telefonnummer med riktnummer eller landskod.' } as const
    }
  } else if (!email || email.length > 320 || !/^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u.test(email)) {
    return { error: 'Ange en giltig e-postadress.' } as const
  }
  return { params: { p_operation: operation, p_code: code, p_name: name.trim(), p_phone: phone, p_email: email } }
}
