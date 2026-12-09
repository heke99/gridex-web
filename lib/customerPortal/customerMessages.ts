import { notificationTimestamp } from './notificationData'

const localReference = /^notification_web_([a-f0-9]{32})$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const localCursor = 'gridex-inbox-local:'
const upstreamStart = 'gridex-inbox-ops:start'
const pageSize = 20

export const customerMessagesEnabled = () => process.env.GRIDEX_CUSTOMER_MESSAGES_ENABLED === 'true'
export const isLocalCustomerMessage = (reference: string) => localReference.test(reference)
export function customerInboxRecipientId(reference: string): string | null {
  const compact = localReference.exec(reference)?.[1]
  return compact ? `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}` : null
}

export class CustomerMessageError extends Error {
  readonly status: 400 | 404 | 503
  readonly code: string

  constructor(message: string, status: 400 | 404 | 503, code: string) {
    super(message)
    this.status = status
    this.code = code
  }
  get retryable() { return this.status === 503 }
}

type LocalMessage = {
  id: string; title: string; message: string; created_at: string; read_at: string | null
  related_entity_type: string | null; related_entity_id: string | null
}

export async function customerNotificationPage(userId: string, cursor: string | null | undefined,
  readUpstream: (cursor: string | null | undefined) => Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
  const isLocalCursor = cursor?.startsWith(localCursor)
  async function firstUpstreamPage() {
    const payload = await readUpstream(null)
    if (payload && typeof payload === 'object' && !Array.isArray(payload) && !('page' in payload)) {
      return { ...payload, page: { has_more: false, next_cursor: null } }
    }
    return payload
  }
  if (cursor === upstreamStart || (isLocalCursor && !customerMessagesEnabled())) return firstUpstreamPage()
  if (!customerMessagesEnabled() || (cursor && !isLocalCursor)) return readUpstream(cursor)

  const [beforeId, beforeTime] = isLocalCursor ? cursor!.slice(localCursor.length).split('/', 2) : [undefined, undefined]
  if (isLocalCursor && (!beforeId || !uuid.test(beforeId) || !notificationTimestamp(beforeTime) ||
    cursor !== `${localCursor}${beforeId}/${beforeTime}`)) {
    throw new CustomerMessageError('Ogiltig sidmarkör.', 400, 'invalid_notification_cursor')
  }
  const { scopedSupabaseService, supabaseService } = await import('@/lib/supabase/service')
  const client = signal ? scopedSupabaseService(signal) : supabaseService
  const { data, error } = await client.rpc('gridex_customer_message_page', {
    p_user: userId, p_before: beforeTime ?? null, p_before_id: beforeId ?? null, p_limit: pageSize + 1,
  }).returns<LocalMessage[]>()
  signal?.throwIfAborted()
  if (error || !Array.isArray(data)) throw new CustomerMessageError('Inkorgen kunde inte hämtas just nu.', 503, 'customer_inbox_unavailable')
  if (!data.length) return firstUpstreamPage()

  const rows = data.slice(0, pageSize)
  const last = rows[rows.length - 1]
  const following = data.length > pageSize ? `${localCursor}${last.id}/${last.created_at}` : upstreamStart
  return {
    data: rows.map(({ id, ...row }) => ({ ...row, notification_reference: `notification_web_${id.replaceAll('-', '')}`,
      status: row.read_at ? 'read' : 'unread', category: 'customer_message' })),
    page: { has_more: true, next_cursor: following },
  }
}

export async function readLocalCustomerMessage(userId: string, reference: string): Promise<string> {
  const id = customerInboxRecipientId(reference)
  if (!id || !customerMessagesEnabled()) throw new CustomerMessageError('Meddelandet är inte tillgängligt.', 404, 'notification_not_found')
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.rpc('gridex_read_customer_message', { p_user: userId, p_recipient: id })
  if (error) throw new CustomerMessageError('Lässtatusen kunde inte bekräftas.', 503, 'customer_inbox_unavailable')
  if (!notificationTimestamp(data)) throw new CustomerMessageError('Meddelandet är inte tillgängligt.', 404, 'notification_not_found')
  return data
}
