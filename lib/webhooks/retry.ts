import { supabaseService } from '@/lib/supabase/service'
import {
  customerNotificationForEvent,
  isSupportedOpsWebhookEventType,
  parseOpsWebhookEnvelope,
} from '@/lib/webhooks/opsWebhook'

type RetryableWebhookRow = {
  id: string
  event_id: string
  event_type: string
  delivery_id: string | null
  organization_reference: string | null
  occurred_at: string | null
  payload_hash: string | null
  payload: Record<string, unknown> | null
  attempt_count: number
  max_attempts: number
  next_attempt_at: string
}

type RetryResult = {
  result?: string | null
  notification_created?: boolean | null
}

const DEFAULT_BATCH_SIZE = 25
const MAX_BATCH_SIZE = 100

function boundedBatchSize(value?: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BATCH_SIZE
  return Math.min(MAX_BATCH_SIZE, Math.max(1, Math.trunc(value as number)))
}

async function recordRetryOutcome(row: RetryableWebhookRow, malformed = false) {
  const now = Date.now()
  const attempt = malformed ? row.attempt_count : row.attempt_count + 1
  const exhausted = malformed || attempt >= Math.max(1, row.max_attempts)
  const timestamp = new Date(now).toISOString()
  const { data, error } = await supabaseService
    .from('ops_webhook_events')
    .update({
      status: exhausted ? 'permanent_failure' : 'retryable_failure',
      attempt_count: attempt,
      ...(malformed ? {} : { last_attempt_at: timestamp }),
      handling_note: malformed ? 'stored_webhook_payload_invalid'
        : exhausted ? 'webhook_retry_rpc_dead_lettered' : 'webhook_retry_rpc_failed',
      error_message: malformed ? 'Stored signed webhook payload cannot be safely replayed.'
        : 'Webhook projection did not return a confirmed result.',
      next_attempt_at: exhausted ? null : new Date(now + Math.min(60, 5 * attempt) * 60_000).toISOString(),
      ...(exhausted ? { dead_letter_at: timestamp, processed_at: timestamp } : {}),
    })
    .eq('id', row.id)
    .eq('status', 'retryable_failure')
    .eq('attempt_count', row.attempt_count)
    .eq('max_attempts', row.max_attempts)
    .eq('next_attempt_at', row.next_attempt_at)
    .select('id')
    .maybeSingle()
  if (error) throw new Error('Unable to persist webhook retry outcome.')
  if (!data) return 'duplicate'
  return exhausted ? 'permanent_failure' : 'retryable_failure'
}

export async function processOpsWebhookRetries(options?: { limit?: number }) {
  const limit = boundedBatchSize(options?.limit)
  const now = new Date().toISOString()
  const { data, error } = await supabaseService
    .from('ops_webhook_events')
    .select('id,event_id,event_type,delivery_id,organization_reference,occurred_at,payload_hash,payload,attempt_count,max_attempts,next_attempt_at')
    .eq('status', 'retryable_failure')
    .lte('next_attempt_at', now)
    .order('next_attempt_at', { ascending: true })
    .order('received_at', { ascending: true })
    .limit(limit)

  if (error) throw new Error(`Unable to load webhook retries: ${error.message}`)

  let applied = 0
  let duplicates = 0
  let retryableFailures = 0
  let permanentFailures = 0
  let identifierConflicts = 0
  let invoiceProjectionsWaiting = 0
  let invoiceProjectionsForReview = 0
  let superseded = 0
  let unrecorded = 0
  async function record(row: RetryableWebhookRow, malformed = false) {
    try {
      const result = await recordRetryOutcome(row, malformed)
      if (result === 'permanent_failure') permanentFailures++
      else if (result === 'duplicate') duplicates++
      else retryableFailures++
    } catch {
      unrecorded++
    }
  }

  for (const row of (data ?? []) as RetryableWebhookRow[]) {
    const payload = row.payload ?? {}
    const event = parseOpsWebhookEnvelope(payload)
    if (
      !event ||
      !isSupportedOpsWebhookEventType(event.event_type) ||
      event.event_id !== row.event_id ||
      event.event_type !== row.event_type ||
      !row.delivery_id ||
      !row.organization_reference ||
      !row.occurred_at ||
      !row.payload_hash
    ) {
      await record(row, true)
      continue
    }

    const notification = customerNotificationForEvent(event)
    const rpc = await Promise.resolve(supabaseService.rpc('apply_ops_domain_event_v2', {
      p_event_id: row.event_id,
      p_delivery_id: row.delivery_id,
      p_event_type: row.event_type,
      p_organization_reference: row.organization_reference,
      p_created_at: row.occurred_at,
      p_payload_hash: row.payload_hash,
      p_payload: payload,
      p_customer_id: event.customer_id,
      p_customer_number: event.customer_number,
      p_external_customer_id: event.external_customer_id,
      p_customer_email: event.customer_email,
      p_portal_user_id: event.portal_user_id,
      p_related_entity_type: event.related_entity_type,
      p_related_entity_id: event.related_entity_id,
      p_notification_category: notification?.category ?? null,
      p_notification_title: notification?.title ?? null,
      p_notification_body: notification?.body ?? null,
      p_notification_link_href: notification?.link_href ?? null,
    })).catch(() => null)

    if (!rpc || rpc.error) {
      await record(row)
      continue
    }

    const result = (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as RetryResult | null
    const outcome = result?.result
    if (outcome?.startsWith('duplicate:')) {
      duplicates += 1
      continue
    }
    switch (outcome) {
      case 'applied':
        applied += 1
        break
      case 'duplicate':
        duplicates += 1
        break
      case 'identifier_conflict':
        identifierConflicts += 1
        break
      case 'permanent_failure':
        permanentFailures += 1
        break
      case 'retryable_failure':
        retryableFailures += 1
        break
      case 'waiting_for_invoice':
        invoiceProjectionsWaiting += 1
        break
      case 'unresolved_customer':
      case 'invalid_invoice_reference':
      case 'ambiguous_invoice':
      case 'ordering_conflict':
        invoiceProjectionsForReview += 1
        break
      case 'superseded':
        superseded += 1
        break
      default:
        await record(row)
        break
    }
  }

  if (unrecorded) {
    console.error('[ops webhook retry] unable to persist batch outcomes', { unrecorded, applied, permanentFailures })
    throw new Error('Webhook retry results could not all be saved.')
  }

  return {
    selected: data?.length ?? 0,
    applied,
    duplicates,
    retryable_failures: retryableFailures,
    permanent_failures: permanentFailures,
    identifier_conflicts: identifierConflicts,
    invoice_projections_waiting: invoiceProjectionsWaiting,
    invoice_projections_for_review: invoiceProjectionsForReview,
    superseded,
  }
}
