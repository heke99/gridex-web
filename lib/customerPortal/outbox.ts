import { createHash } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { syncFacilityData } from '@/lib/customerPortal/writeValidation'
import { moveOutProviderOutcome, type MoveOutReceipt } from '@/lib/customerPortal/writeResponse'
import { portalCustomerReferences } from '@/lib/customerPortal/identityReferences'
import { OpsError } from '@/lib/ops/errors'
import { fetchWithin, withAbort } from '@/lib/ops/httpSafety'
import {
  isOpsError,
  markOpsCustomerNotificationsRead,
  sendOpsCustomerEvent,
  submitOpsCustomerMoveOut,
  submitOpsCustomerPortalSync,
  submitOpsCustomerProfileUpdate,
  submitOpsCustomerSync,
  type OpsPortalIdentity,
} from '@/lib/ops/client'

export type PortalOutboxOperation =
  | 'customer_event'
  | 'notification_read'
  | 'profile_update'
  | 'profile_projection'
  | 'customer_sync'
  | 'customer_portal_sync'
  | 'move_out'
  | 'facility_data_update'
  | 'privacy_request'

export class PortalOutboxConflictError extends Error {
  readonly status = 409
  readonly code = 'idempotency_conflict'

  constructor() {
    super('Samma operation-ID har redan använts med ett annat innehåll.')
    this.name = 'PortalOutboxConflictError'
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>
    return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${stableJson(row[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function operationHash(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

type OutboxRow = {
  id: string
  user_id: string
  operation_type: PortalOutboxOperation
  idempotency_key: string
  identity: OpsPortalIdentity
  payload: Record<string, unknown>
  attempt_count: number
  max_attempts: number
}

function env(name: string): string | null {
  const value = process.env[name]?.trim()
  return value || null
}

function serviceClient(signal?: AbortSignal) {
  const url = env('NEXT_PUBLIC_SUPABASE_URL')
  const key = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('Customer portal outbox is not configured.')
  const workerFetch: typeof fetch | undefined = signal ? (input, init) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5_000)])
    return fetchWithin(deadline)(input, init)
  } : undefined
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(workerFetch ? { global: { fetch: workerFetch } } : {}),
  })
}


function outboxErrorCode(error: unknown): string {
  if (isOpsError(error)) {
    const body = error.details && typeof error.details === 'object' && !Array.isArray(error.details)
      ? error.details as Record<string, unknown>
      : null
    const nested = body?.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : null
    const code = nested?.code ?? body?.code
    if (typeof code === 'string' && code.trim()) return code.trim()
    return `ops_http_${error.status}`
  }
  if (error instanceof Error && error.name) return error.name
  return 'portal_outbox_dispatch_failed'
}

function backoffMinutes(attempt: number): number {
  return Math.min(12 * 60, Math.max(1, 2 ** Math.min(attempt, 9)))
}

function opsRetryAfterMilliseconds(error: unknown): number {
  if (!isOpsError(error)) return 0
  const details = recordPayload(error.details)
  const seconds = details?.retry_after_seconds ?? recordPayload(details?.error)?.retry_after_seconds
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? seconds * 1_000
    : 0
}

export async function enqueuePortalWrite(input: {
  userId: string
  operationType: PortalOutboxOperation
  idempotencyKey: string
  identity: OpsPortalIdentity
  payload: Record<string, unknown>
  notBefore?: string
}, supabase: SupabaseClient = serviceClient()): Promise<void> {
  const row = {
    user_id: input.userId,
    operation_type: input.operationType,
    idempotency_key: input.idempotencyKey,
    identity: input.identity,
    payload: input.payload,
    payload_hash: operationHash({ identity: input.identity, payload: input.payload }),
    status: 'pending',
    next_attempt_at: input.notBefore ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const { error } = await supabase.from('customer_portal_write_outbox').insert(row)
  if (!error) return
  const duplicate = error.code === '23505' || error.message.toLowerCase().includes('duplicate')
  if (!duplicate) throw new Error(error.message)

  const { data: existing, error: readError } = await supabase
    .from('customer_portal_write_outbox')
    .select('user_id,operation_type,identity,payload')
    .eq('idempotency_key', input.idempotencyKey)
    .maybeSingle<{ user_id: string; operation_type: string; identity: unknown; payload: unknown }>()
  if (readError || !existing) throw new Error(readError?.message ?? 'Outbox operation state unavailable.')
  const sameOperation =
    existing.user_id === input.userId &&
    existing.operation_type === input.operationType &&
    operationHash(existing.identity) === operationHash(input.identity) &&
    operationHash(existing.payload) === operationHash(input.payload)
  if (!sameOperation) throw new PortalOutboxConflictError()
}

async function dispatch(row: OutboxRow, supabase: ReturnType<typeof serviceClient>): Promise<string | MoveOutReceipt | void> {
  if (row.operation_type === 'privacy_request') {
    const { dispatchPrivacyRequest } = await import('./privacyDispatch')
    return dispatchPrivacyRequest(row, supabase)
  }
  const operationId = typeof row.payload.operation_id === 'string'
    ? row.payload.operation_id
    : row.idempotency_key

  if (row.operation_type === 'customer_event') {
    const eventType = typeof row.payload.event_type === 'string' ? row.payload.event_type : ''
    await sendOpsCustomerEvent(row.identity, {
      event_type: eventType,
      source: 'gridex_website',
      entity_type: typeof row.payload.entity_type === 'string' ? row.payload.entity_type : null,
      entity_id: typeof row.payload.entity_id === 'string' ? row.payload.entity_id : null,
      idempotency_key: operationId,
      metadata:
        row.payload.metadata && typeof row.payload.metadata === 'object' && !Array.isArray(row.payload.metadata)
          ? (row.payload.metadata as Record<string, unknown>)
          : {},
    })
    return
  }

  if (row.operation_type === 'profile_update') {
    const profile = row.payload.profile && typeof row.payload.profile === 'object' && !Array.isArray(row.payload.profile)
      ? (row.payload.profile as Record<string, unknown>)
      : null
    if (!profile) throw new Error('Queued profile update has no valid profile payload.')
    await submitOpsCustomerProfileUpdate({
      identity: row.identity,
      idempotencyKey: operationId,
      profile,
      metadata: recordPayload(row.payload.metadata) ?? { source: 'gridex_web_profile_outbox' },
    })
    return
  }

  if (row.operation_type === 'profile_projection') {
    if (row.identity.userId !== row.user_id) throw new OpsError('Kundkopplingen för profilsynk är ogiltig.', 409, {
      code: 'profile_projection_identity_conflict', retryable: false,
    })
    const { repairCustomerProfileProjection } = await import('./profileProjection')
    await repairCustomerProfileProjection({ identity: row.identity, fields: row.payload.fields })
    return
  }

  if (row.operation_type === 'customer_sync' || row.operation_type === 'facility_data_update') {
    const result = await submitOpsCustomerSync({
      identity: row.identity,
      idempotencyKey: operationId,
      powerOfAttorney: recordPayload(row.payload.power_of_attorney),
      legalAcceptances: recordArrayPayload(row.payload.legal_acceptances),
      documents: recordArrayPayload(row.payload.documents),
      facilityData: syncFacilityData(row.payload.facility_data),
      profile: recordPayload(row.payload.profile),
      metadata: recordPayload(row.payload.metadata) ?? { source: 'gridex_web_customer_sync_outbox' },
    })
    if (row.payload._consent_receipt_version === 1 && (!result.ok || result.status !== 'accepted')) {
      throw new OpsError('Fullmaktens kvitto inväntar bekräftelse.', 503, { code: 'consent_receipt_pending' })
    }
    return
  }

  if (row.operation_type === 'customer_portal_sync') {
    await submitOpsCustomerPortalSync({
      identity: row.identity,
      idempotencyKey: operationId,
      customerNumber: typeof row.payload.customer_number === 'string' ? row.payload.customer_number : null,
      externalCustomerId: typeof row.payload.external_customer_id === 'string' ? row.payload.external_customer_id : null,
      email: typeof row.payload.email === 'string' ? row.payload.email : null,
      metadata: recordPayload(row.payload.metadata) ?? { source: 'gridex_web_customer_portal_sync_outbox' },
    })
    return
  }

  if (row.operation_type === 'move_out') {
    const moveOut = recordPayload(row.payload.move_out)
    if (!moveOut) throw new Error('Queued move-out has no valid payload.')
    if (row.identity.userId !== row.user_id) throw new OpsError('Kundkopplingen för flyttanmälan är ogiltig.', 409, {
      code: 'move_out_identity_conflict', retryable: false,
    })
    if (operationId.startsWith('move-out-v2:') && (row.identity.customerNumber || row.identity.externalCustomerId)) {
      const { data, error } = await supabase.from('customer_profiles')
        .select('customer_number,external_customer_id,contract_customer_ref').eq('user_id', row.user_id).maybeSingle()
      if (error) throw new Error('Kundkopplingen för flyttanmälan kunde inte läsas.')
      const current = portalCustomerReferences(data)
      if ((row.identity.customerNumber && current.customerNumber !== row.identity.customerNumber) ||
        (row.identity.externalCustomerId && current.externalCustomerId !== row.identity.externalCustomerId)) {
        throw new OpsError('Kundkopplingen för flyttanmälan har ändrats.', 409, { code: 'move_out_identity_conflict', retryable: false })
      }
    }
    const result = await submitOpsCustomerMoveOut({
      identity: row.identity,
      idempotencyKey: operationId,
      moveOut,
      metadata: recordPayload(row.payload.metadata) ?? { source: 'gridex_web_move_out_outbox' },
    })
    const outcome = moveOutProviderOutcome(result, moveOut)
    if (outcome.status === 'rejected') throw new OpsError('Flyttanmälan avvisades.', 422, {
      code: 'move_out_rejected', retryable: false,
    })
    if (outcome.status === 'unknown') {
      throw new OpsError('Flyttanmälans kvitto kunde inte bekräftas.', 503, { code: 'move_out_receipt_unconfirmed' })
    }
    return outcome.receipt
  }

  const ids = Array.isArray(row.payload.notification_ids)
    ? row.payload.notification_ids.map(String).filter(Boolean)
    : []
  await markOpsCustomerNotificationsRead(row.identity, {
    notificationIds: ids,
    operationId,
  })
}

function recordPayload(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function recordArrayPayload(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(recordPayload(item)))
    : []
}

export async function processPortalWriteOutbox(limit = 50) {
  // Stop reserving rows before the next two-minute tick. Allow the last
  // reservation its full OPS timeout (up to 60s) and time to record the result.
  const deadline = AbortSignal.timeout(180_000)
  return withAbort(processBatch(limit, deadline), deadline)
}

async function processBatch(limit: number, signal: AbortSignal) {
  const stopClaimingAt = Date.now() + 90_000
  const supabase = serviceClient(signal)
  const now = new Date().toISOString()
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString()
  const eligible = `and(status.in.(pending,failed),next_attempt_at.lte.${now}),and(status.eq.processing,last_attempt_at.lt.${staleBefore})`
  const { data, error } = await supabase
    .from('customer_portal_write_outbox')
    .select('id,user_id,operation_type,idempotency_key,identity,payload,status,attempt_count,max_attempts,next_attempt_at')
    .or(eligible)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(Math.max(1, Math.min(limit, 100)))
    .returns<Array<OutboxRow & { status: string; next_attempt_at: string }>>()
  if (error) throw new Error(error.message)

  let processed = 0
  let completed = 0
  let failed = 0
  let retriesStarted = 0
  let maxRetryLagMs = 0
  for (const row of data ?? []) {
    signal.throwIfAborted()
    if (Date.now() >= stopClaimingAt) break
    processed++
    const attempt = row.attempt_count + 1
    const maxAttempts = Math.max(1, row.max_attempts)
    const exhausted = attempt > maxAttempts
    const claimed = await supabase
      .from('customer_portal_write_outbox')
      .update(exhausted ? {
        status: 'dead_letter',
        next_attempt_at: '9999-12-31T00:00:00.000Z',
        dead_letter_at: now,
        updated_at: now,
        last_error_code: 'outbox_attempts_exhausted',
        last_error_message: row.status === 'processing'
          ? 'Last attempt outcome is unknown. Reconcile before replaying this job.'
          : 'Configured attempt limit reached. Review before replaying this job.',
      } : { status: 'processing', attempt_count: attempt, last_attempt_at: now, updated_at: now })
      .eq('id', row.id)
      .eq('attempt_count', row.attempt_count)
      .eq('max_attempts', row.max_attempts)
      .eq('status', row.status)
      .or(eligible)
      .select('id')
      .maybeSingle()
    signal.throwIfAborted()
    if (claimed.error) {
      console.error('[customer portal outbox] reservation failed', { code: claimed.error.code })
      failed += 1
      continue
    }
    if (!claimed.data) continue
    if (exhausted) {
      failed += 1
      continue
    }

    if (attempt > 1) {
      const dueAt = Date.parse(row.status === 'processing' ? now : row.next_attempt_at)
      if (Number.isFinite(dueAt)) {
        retriesStarted += 1
        maxRetryLagMs = Math.max(maxRetryLagMs, Date.now() - dueAt)
      }
    }
    try {
      const receipt = await dispatch({ ...row, attempt_count: attempt }, supabase)
      signal.throwIfAborted()
      if (row.operation_type === 'privacy_request') {
        if (typeof receipt !== 'string') throw new Error('Privacy request receipt is missing.')
        const { data: completedReceipt, error: receiptError } = await supabase.rpc('gridex_complete_privacy_request_v1', {
          p_outbox_id: row.id, p_attempt: attempt, p_locked_at: now, p_case_reference: receipt,
        })
        if (receiptError || completedReceipt !== true) throw new Error('Privacy receipt lease or atomic completion was lost.')
      } else {
        const { data: completedRow, error: completeError } = await supabase
          .from('customer_portal_write_outbox')
          .update({
            status: 'completed',
            completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            last_error_code: null,
            last_error_message: null,
            ...(row.operation_type === 'move_out' && receipt && typeof receipt === 'object' ? { move_out_receipt: receipt } : {}),
          })
          .eq('id', row.id)
          .eq('status', 'processing')
          .eq('attempt_count', attempt)
          .eq('last_attempt_at', now)
          .select('id')
          .maybeSingle<{ id: string }>()
        if (completeError) throw new Error(completeError.message)
        if (!completedRow?.id) throw new Error('Outbox completion state was lost to a concurrent worker.')
      }
      completed += 1
    } catch (dispatchError) {
      signal.throwIfAborted()
      const errorCode = outboxErrorCode(dispatchError)
      const permanent = isOpsError(dispatchError) && !dispatchError.retryable
      const failureTime = Date.now()
      const providerWait = opsRetryAfterMilliseconds(dispatchError)
      const providerHold = Math.ceil(failureTime + providerWait)
      const maxQueueDate = '9999-12-31T00:00:00.000Z'
      const nextAttemptAt = Math.max(failureTime + backoffMinutes(attempt) * 60_000, providerHold)
      // A server hold that cannot be represented in the durable schedule must
      // require manual review, never an earlier retry or an invalid SQL date.
      const unschedulable = !Number.isSafeInteger(nextAttemptAt) || nextAttemptAt > Date.parse(maxQueueDate)
      const deadLetter = permanent || attempt >= maxAttempts || unschedulable
      const failedAt = new Date().toISOString()
      const { data: failedRow, error: failureStateError } = await supabase
        .from('customer_portal_write_outbox')
        .update({
          status: deadLetter ? 'dead_letter' : 'failed',
          next_attempt_at: deadLetter
            ? maxQueueDate
            : new Date(nextAttemptAt).toISOString(),
          provider_retry_not_before: providerWait > 0 ? unschedulable ? maxQueueDate : new Date(providerHold).toISOString() : null,
          dead_letter_at: deadLetter ? failedAt : null,
          updated_at: failedAt,
          last_http_status: isOpsError(dispatchError) ? dispatchError.status : null,
          last_error_code: errorCode,
          last_error_message: dispatchError instanceof Error ? dispatchError.message.slice(0, 1000) : String(dispatchError).slice(0, 1000),
        })
        .eq('id', row.id)
        .eq('status', 'processing')
        .eq('attempt_count', attempt)
        .eq('last_attempt_at', now)
        .select('id')
        .maybeSingle<{ id: string }>()
      if (failureStateError) throw new Error(failureStateError.message)
      if (!failedRow?.id) throw new Error('Outbox failure state was lost to a concurrent worker.')
      failed += 1
    }
  }

  if (retriesStarted) console.info('[customer portal outbox] retry delay', { retriesStarted, maxRetryLagMs })
  return { processed, completed, failed }
}

export async function replayPortalWriteOutbox(id: string, expectedUpdatedAt: string | undefined, actorId: string, reason?: string): Promise<void> {
  const { data, error } = await serviceClient().rpc('gridex_requeue_portal_write_v1', {
    p_outbox_id: id,
    p_expected_updated_at: expectedUpdatedAt ?? null,
    p_actor_id: actorId,
    p_reason: reason?.trim() || 'Operatören begärde ett nytt försök i kundportalkön.',
  })
  if (error) throw new Error(error.message)
  if (data === 'queued') return
  const messages = new Map([
    ['outbox_not_found', 'Köposten hittades inte.'],
    ['outbox_retry_in_progress', 'Åtgärden ligger redan i kön eller behandlas.'],
    ['outbox_row_changed', 'Köposten har ändrats. Kontrollera aktuell status.'],
    ['outbox_retry_not_due', 'Åtgärden väntar på nästa tillåtna försök.'],
    ['outbox_retry_requires_review', 'Kontrollera utfallet hos kundsystemet innan åtgärden går vidare.'],
  ])
  const message = typeof data === 'string' ? messages.get(data) : undefined
  if (message) throw new OpsError(message, data === 'outbox_not_found' ? 404 : 409, { code: data })
  throw new Error('Omförsöket kunde inte bekräftas.')
}
