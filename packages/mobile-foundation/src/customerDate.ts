// Share formatters across rows. The formatters retain no customer data.
const numericDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
})
const writtenDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: 'long', day: 'numeric',
})
const dateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short',
})

/** Calendar dates retain their day; instants are displayed in Swedish time. */
export function formatCustomerDate(value: string | null | undefined, longMonth = false): string {
  if (!value) return '—'
  const calendar = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const date = new Date(calendar ? `${value}T12:00:00Z` : value)
  if (!Number.isFinite(date.getTime()) || (calendar && date.toISOString().slice(0, 10) !== value)) return '—'
  return (longMonth ? writtenDate : numericDate).format(date)
}

export function formatCustomerDateTime(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  return dateTime.format(date)
}

const sessionClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', hour:'2-digit', minute:'2-digit', timeZoneName:'shortOffset',
})

export function chargingSessionTime(value:string, id:string):string {
  const instant = new Date(value)
  if (!Number.isFinite(instant.getTime())) return '—'
  return formatCustomerDate(value)+' '+sessionClock.format(instant)+' · '+id.slice(-8)
}
