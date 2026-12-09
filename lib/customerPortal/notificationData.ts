import { notificationAppTarget } from '../../packages/mobile-foundation/src/customerAppLink'

export function notificationTimestamp(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) &&
    Number.isFinite(Date.parse(value)) ? value : null
}

export function normalizeCustomerNotification(row: Record<string, unknown>) {
  const readAt = notificationTimestamp(row.read_at)
  const status: 'read' | 'unread' | null = readAt || row.status === 'read' || row.is_read === true ? 'read'
    : row.status === 'unread' || row.is_read === false ? 'unread' : null
  const target = notificationAppTarget(row.related_entity_type, row.related_entity_id)
  return {
    title: typeof row.title === 'string' && row.title.trim() ? row.title : 'Meddelande från Gridex',
    message: typeof row.message === 'string' ? row.message : typeof row.body === 'string' ? row.body : null,
    status,
    readAt,
    createdAt: notificationTimestamp(row.created_at),
    target,
    entityType: target ? row.related_entity_type as string : null,
    entityId: target && 'reference' in target ? target.reference : null,
  }
}
