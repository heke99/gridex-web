import type { AgreementRow } from '@/lib/admin/agreementReader'

const statusLabels: Record<string, string> = {
  draft: 'Utkast', pending_signature: 'Väntar på signering', email_sent: 'Signeringsmejl skickat',
  email_signed: 'Signerat via e-post', bankid_started: 'BankID påbörjat', bankid_signed: 'Signerat med BankID',
  signed: 'Signerat', finalized: 'Färdigställt', active: 'Aktivt', cancelled: 'Avbrutet',
  pending: 'Väntar', expired: 'Utgånget', rejected: 'Avvisat', terminated: 'Avslutat',
}
const dateFormatter = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm',
})
export const date = (value: string | null) =>
  value && Number.isFinite(Date.parse(value)) ? dateFormatter.format(new Date(value)) : '—'
export const fullName = (a: AgreementRow) =>
  [a.first_name, a.last_name].filter(Boolean).join(' ').trim() || 'Namn saknas'
export const signedAt = (a: AgreementRow) => a.bankid_completed_at ?? a.email_signed_at
export const method = (a: AgreementRow) =>
  a.bankid_completed_at || a.sign_method === 'bankid' ? 'BankID' :
    a.email_signed_at || a.sign_method === 'email' ? 'E-post' : '—'
export const status = (a: AgreementRow) =>
  a.status && Object.hasOwn(statusLabels, a.status) ? statusLabels[a.status] : 'Okänd status'
export const button = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300'
export const primary = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-cyan-300 px-4 py-2 text-sm font-semibold text-black hover:bg-cyan-200 focus-visible:outline-2 focus-visible:outline-white'
