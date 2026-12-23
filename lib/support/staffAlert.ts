import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { SUPPORT_CONSOLE_URL } from '@/lib/support/console'

const DEFAULT_RECIPIENT = 'support@gridex.se'
const INBOX_URL = `${SUPPORT_CONSOLE_URL}/contact-requests`
const BATCH = 50

type Ticket = { id: string; created_at: string; updated_at: string; metadata: Record<string, unknown> }

const stockholmTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
})

/**
 * Tells customer service that visitors are waiting. One message covers every
 * new request, so a burst never becomes a burst of mail. It carries no personal
 * data: contact details stay behind the support login.
 */
export async function sendStaffInquiryAlert(sendDeadline?: AbortSignal): Promise<{ alerted: number }> {
  sendDeadline?.throwIfAborted()
  const { data, error } = await supabaseService
    .from('customer_support_tickets')
    .select('id,created_at,updated_at,metadata')
    .is('user_id', null)
    .eq('metadata->>source', 'public_kundservice_form')
    .eq('status', 'open')
    .is('metadata->>staff_alert_at', null)
    .order('created_at', { ascending: true })
    .limit(BATCH)
    .abortSignal(AbortSignal.timeout(5_000))
  if (error || !Array.isArray(data)) throw new Error('Public inquiries are unavailable.')
  const tickets = data as Ticket[]
  if (tickets.length === 0) return { alerted: 0 }

  const key = process.env.GRIDEX_SUPPORT_RECEIPT_RESEND_KEY?.trim()
  const from = process.env.GRIDEX_SUPPORT_RECEIPT_FROM?.trim()
  if (!key || !from) throw new Error('Staff alert sender is not configured.')
  const to = process.env.GRIDEX_SUPPORT_ALERT_TO?.trim() || DEFAULT_RECIPIENT

  const count = tickets.length === BATCH ? `Minst ${BATCH}` : String(tickets.length)
  const noun = tickets.length === 1 ? 'ny kontaktförfrågan' : 'nya kontaktförfrågningar'
  // The same waiting requests always give the same message and key, so a retry
  // after a lost answer is not delivered twice.
  const operation = createHash('sha256').update([from, to, ...tickets.map(ticket => ticket.id).sort()].join('\n')).digest('hex')
  sendDeadline?.throwIfAborted()
  const timeout = AbortSignal.timeout(12_000)
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `staff-inquiry-alert:${operation}` },
    body: JSON.stringify({
      from,
      to: [to],
      subject: `${count} ${noun} väntar på svar`,
      text: [
        `${count} ${noun} har kommit in via gridex.se.`,
        `Den äldsta kom in ${stockholmTime.format(new Date(tickets[0].created_at))}.`,
        '',
        `Öppna kontaktförfrågningarna: ${INBOX_URL}`,
        'Kontaktuppgifterna visas när du har loggat in.',
      ].join('\n'),
    }),
    signal: sendDeadline ? AbortSignal.any([sendDeadline, timeout]) : timeout,
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`Staff alert was not accepted (http_${response.status}).`)

  // A ticket changed meanwhile keeps its new data and is included next time.
  const alertedAt = new Date().toISOString()
  const markDeadline = AbortSignal.timeout(5_000)
  const marks = await Promise.all(tickets.map(ticket => supabaseService
    .from('customer_support_tickets')
    .update({ metadata: { ...ticket.metadata, staff_alert_at: alertedAt } })
    .eq('id', ticket.id)
    .eq('updated_at', ticket.updated_at)
    .abortSignal(markDeadline)))
  if (marks.some(mark => mark.error)) throw new Error('Staff alert was sent but could not be recorded.')
  return { alerted: tickets.length }
}
