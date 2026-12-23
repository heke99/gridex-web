import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { sendStaffInquiryAlert } from '../lib/support/staffAlert.ts'

let tickets, mail, reply, writeError
const row = (id, created, extra = {}) => ({
  id, user_id: null, status: 'open', created_at: created, updated_at: created,
  metadata: { source: 'public_kundservice_form', customer_name: 'Synthetic Person', customer_phone: '+46700000001', customer_email: 'person@example.invalid', ...extra },
})
const read = (ticket, column) => column.startsWith('metadata->>') ? ticket.metadata[column.slice(11)] ?? null : ticket[column] ?? null

beforeEach(() => {
  process.env.GRIDEX_SUPPORT_RECEIPT_RESEND_KEY = 'synthetic-key'
  process.env.GRIDEX_SUPPORT_RECEIPT_FROM = 'Gridex <from@example.invalid>'
  delete process.env.GRIDEX_SUPPORT_ALERT_TO
  tickets = []; mail = []; writeError = null
  reply = () => Response.json({ id: 'synthetic' })
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails')
    mail.push({ key: init.headers['Idempotency-Key'], ...JSON.parse(init.body) })
    return reply()
  }
  globalThis.__staffAlertDb = { from(table) {
    assert.equal(table, 'customer_support_tickets')
    const filters = []
    let patch, limit = Infinity
    const query = {
      select() { return query },
      update(value) { patch = value; return query },
      eq(column, value) { filters.push([column, value]); return query },
      is(column, value) { filters.push([column, value]); return query },
      order() { return query },
      limit(value) { limit = value; return query },
      abortSignal(signal) { assert.ok(signal instanceof AbortSignal); return query },
      then(resolve, reject) {
        const found = tickets.filter(ticket => filters.every(([column, value]) => read(ticket, column) === value))
          .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(0, limit)
        if (patch && writeError) return Promise.resolve({ error: writeError }).then(resolve, reject)
        if (patch) for (const ticket of found) Object.assign(ticket, structuredClone(patch))
        return Promise.resolve({ data: structuredClone(found), error: null }).then(resolve, reject)
      },
    }
    return query
  } }
})

test('one message covers every waiting request and contains no personal data', async () => {
  tickets = [row('b', '2026-12-15T09:00:00Z'), row('a', '2026-12-14T09:30:00Z')]
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 2 })
  assert.equal(mail.length, 1)
  assert.deepEqual(mail[0].to, ['support@gridex.se'])
  assert.equal(mail[0].subject, '2 nya kontaktförfrågningar väntar på svar')
  assert.match(mail[0].text, /14 december/)
  assert.match(mail[0].text, /https:\/\/support123\.gridex\.se\/contact-requests/)
  assert.doesNotMatch(JSON.stringify(mail), /Synthetic Person|46700000001|person@example/)
  assert.equal(tickets[0].metadata.customer_phone, '+46700000001', 'the request itself is kept')
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 0 })
  assert.equal(mail.length, 1)
  tickets.push(row('c', '2026-12-16T09:00:00Z'))
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 1 })
  assert.equal(mail[1].subject, '1 ny kontaktförfrågan väntar på svar')
})

test('handled requests, customer cases and other sources give no alert', async () => {
  tickets = [
    { ...row('a', '2026-12-14T09:00:00Z'), status: 'resolved' },
    { ...row('b', '2026-12-14T09:00:00Z'), user_id: 'customer' },
    row('c', '2026-12-14T09:00:00Z', { source: 'other' }),
  ]
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 0 })
  assert.equal(mail.length, 0)
})

test('a refused message is retried and an unrecorded one is retried with the same key', async () => {
  tickets = [row('a', '2026-12-14T09:00:00Z')]
  process.env.GRIDEX_SUPPORT_ALERT_TO = 'team@example.invalid'
  reply = () => new Response('{}', { status: 503 })
  await assert.rejects(sendStaffInquiryAlert(), /http_503/)
  assert.equal(tickets[0].metadata.staff_alert_at, undefined)
  reply = () => Response.json({ id: 'synthetic' })
  writeError = { message: 'Synthetic write failure' }
  await assert.rejects(sendStaffInquiryAlert(), /could not be recorded/)
  writeError = null
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 1 })
  assert.deepEqual(mail.map(item => item.to[0]), Array(3).fill('team@example.invalid'))
  assert.equal(new Set(mail.map(item => item.key)).size, 1)
})

test('a missing sender is an error only when somebody is waiting', async () => {
  delete process.env.GRIDEX_SUPPORT_RECEIPT_RESEND_KEY
  assert.deepEqual(await sendStaffInquiryAlert(), { alerted: 0 })
  tickets = [row('a', '2026-12-14T09:00:00Z')]
  await assert.rejects(sendStaffInquiryAlert(), /not configured/)
})

test('a late database read cannot start a staff alert after the send deadline', async () => {
  const deadline = new AbortController()
  tickets = [row('a', '2026-12-14T09:00:00Z')]
  const pending = sendStaffInquiryAlert(deadline.signal)
  deadline.abort()
  await assert.rejects(pending, {name:'AbortError'})
  assert.equal(mail.length,0)
  assert.equal(tickets[0].metadata.staff_alert_at,undefined)
})
