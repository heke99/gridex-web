import { canonicalSha256 } from '@/lib/ops/canonicalJson'
import { submitOpsCustomerMoveOut, type OpsPortalIdentity } from '@/lib/ops/client'
import { isOpsError, OpsError, opsRetryAfterHeaders } from '@/lib/ops/errors'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { moveOutDateBounds } from '@/lib/website/businessDate'
import { moveOutProviderOutcome, readMoveOutReceipt, type MoveOutReceipt } from './writeResponse'

const OUTBOX = 'customer_portal_write_outbox'
const SOURCE = 'gridex_web_move_out_route'
const HOLD_MS = 2 * 60_000
const COLUMNS = 'id,user_id,identity,payload,payload_hash,status,last_error_code,move_out_receipt,created_at'

type Attempt = {
  id: string
  user_id: string
  identity: OpsPortalIdentity
  payload: { move_out: Record<string, unknown>; operation_id: string; metadata: { source: string } }
  payload_hash: string
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'dead_letter'
  last_error_code: string | null
  move_out_receipt: unknown
  created_at: string
}

function rejectedMoveOut(): OpsError {
  return new OpsError('Flyttanmälan avvisades. Kontrollera uppgifterna.', 422, { code: 'move_out_rejected', retryable: false })
}

function publicAttempt(row: Attempt) {
  const moveOut = row.payload.move_out
  const receipt = readMoveOutReceipt(row.move_out_receipt, moveOut.facility_reference,
    moveOut.requested_move_out_date, moveOut.customer_contract_reference)
  return {
    id: row.id,
    facilityReference: moveOut.facility_reference,
    requestedDate: moveOut.requested_move_out_date,
    contractReference: moveOut.customer_contract_reference ?? null,
    status: receipt ? 'submitted' : row.last_error_code === 'move_out_rejected' ? 'rejected' :
      row.status === 'dead_letter' || row.status === 'completed' ? 'review' : 'pending',
    receipt,
  }
}

function sameCustomer(stored: OpsPortalIdentity, current: OpsPortalIdentity) {
  return stored.userId === current.userId &&
    (!stored.customerNumber || stored.customerNumber === current.customerNumber) &&
    (!stored.externalCustomerId || stored.externalCustomerId === current.externalCustomerId)
}

export async function recentMoveOutAttempts(identity: OpsPortalIdentity) {
  const supabase = scopedSupabaseService(AbortSignal.timeout(5_000))
  const { data, error } = await supabase.from(OUTBOX).select(COLUMNS).eq('user_id', identity.userId)
    .eq('operation_type', 'move_out').not('payload->>operation_id', 'is', null)
    .order('created_at', { ascending: false }).limit(12).returns<Attempt[]>()
  if (error) throw new Error('Flyttanmälningarna kunde inte hämtas.')
  return (data ?? []).filter(row => sameCustomer(row.identity, identity) && row.payload.metadata?.source === SOURCE &&
    row.payload_hash === canonicalSha256({ identity: row.identity, payload: row.payload })).map(publicAttempt)
}

export async function submitMoveOutAttempt(input: {
  identity: OpsPortalIdentity
  moveOut: Record<string, unknown>
  verifyNewAttempt: () => Promise<void>
}): Promise<{ receipt: MoveOutReceipt | null; pending: boolean }> {
  const { identity, moveOut } = input
  const operationId = `move-out-v2:${canonicalSha256({ userId: identity.userId, moveOut })}`
  const payload = { move_out: moveOut, operation_id: operationId, metadata: { source: SOURCE } }
  const scopedClient = () => scopedSupabaseService(AbortSignal.timeout(5_000))
  const lookup = async () => {
    const { data, error } = await scopedClient().from(OUTBOX).select(COLUMNS).eq('user_id', identity.userId)
      .eq('idempotency_key', operationId).eq('operation_type', 'move_out').maybeSingle<Attempt>()
    if (error) throw new Error('Flyttanmälan kunde inte läsas.')
    return data
  }
  let attempt = await lookup()
  if (!attempt) {
    if (String(moveOut.requested_move_out_date) < moveOutDateBounds().min) {
      throw new OpsError('Välj ett utflyttningsdatum från idag.', 400, { code: 'move_out_date_in_past', retryable: false })
    }
    await input.verifyNewAttempt()
    const now = Date.now()
    const { data, error } = await scopedClient().from(OUTBOX).insert({
      user_id: identity.userId, operation_type: 'move_out', idempotency_key: operationId,
      identity, payload, payload_hash: canonicalSha256({ identity, payload }), status: 'processing',
      attempt_count: 1, last_attempt_at: new Date(now).toISOString(), next_attempt_at: new Date(now + HOLD_MS).toISOString(),
    }).select(COLUMNS).maybeSingle<Attempt>()
    if (error?.code === '23505') attempt = await lookup()
    else if (error || !data) throw new Error('Flyttförsöket kunde inte sparas.')
    else return dispatchNewMoveOut(data, scopedClient)
  }

  if (!attempt || !sameCustomer(attempt.identity, identity) ||
    canonicalSha256(attempt.payload) !== canonicalSha256(payload) ||
    attempt.payload_hash !== canonicalSha256({ identity: attempt.identity, payload: attempt.payload })) {
    throw new OpsError('Flyttförsöket kunde inte verifieras.', 409, { code: 'move_out_attempt_conflict', retryable: false })
  }
  const existing = publicAttempt(attempt)
  if (existing.receipt) return { receipt: existing.receipt, pending: false }
  if (existing.status === 'rejected') throw rejectedMoveOut()
  if (existing.status === 'review') throw new OpsError('Flyttanmälan behöver granskas av kundservice.', 409, {
    code: 'move_out_requires_review', retryable: false,
  })
  return { receipt: null, pending: true }
}

async function dispatchNewMoveOut(attempt: Attempt, scopedClient: () => ReturnType<typeof scopedSupabaseService>) {
  const moveOut = attempt.payload.move_out
  let receipt: MoveOutReceipt
  try {
    const result = await submitOpsCustomerMoveOut({
      identity: attempt.identity, idempotencyKey: attempt.payload.operation_id, moveOut, metadata: attempt.payload.metadata,
    })
    const outcome = moveOutProviderOutcome(result, moveOut)
    if (outcome.status === 'rejected') throw rejectedMoveOut()
    if (outcome.status === 'unknown') throw new OpsError('Flyttanmälans kvitto inväntar bekräftelse.', 503)
    receipt = outcome.receipt
  } catch (error) {
    const declined = isOpsError(error) && error.code === 'move_out_rejected'
    const failedAt = Date.now()
    const now = new Date(failedAt).toISOString()
    const maxDate = '9999-12-31T00:00:00.000Z'
    const providerWait = Number(opsRetryAfterHeaders(error)['Retry-After'] ?? 0) * 1_000
    const next = failedAt + Math.max(HOLD_MS, providerWait)
    const needsReview = declined || next > Date.parse(maxDate)
    const hold = providerWait > 0 ? next > Date.parse(maxDate) ? maxDate : new Date(failedAt + providerWait).toISOString() : null
    const { error: saveError } = await scopedClient().from(OUTBOX).update(needsReview ? {
      status: 'dead_letter', last_error_code: declined ? 'move_out_rejected' : 'move_out_retry_unschedulable',
      last_http_status: isOpsError(error) ? error.status : null, next_attempt_at: maxDate,
      provider_retry_not_before: hold, dead_letter_at: now, updated_at: now,
    } : { status: 'pending', next_attempt_at: new Date(next).toISOString(), provider_retry_not_before: hold, updated_at: now }).eq('id', attempt.id).eq('user_id', attempt.user_id)
      .eq('status', 'processing').eq('attempt_count', 1)
    if (saveError) console.warn('[customer move out] outcome requires reconciliation', { attemptId: attempt.id })
    if (declined) throw error
    return { receipt: null, pending: true }
  }
  const now = new Date().toISOString()
  const { error } = await scopedClient().from(OUTBOX).update({
    status: 'completed', move_out_receipt: receipt, completed_at: now, updated_at: now,
  }).eq('id', attempt.id).eq('user_id', attempt.user_id).eq('status', 'processing').eq('attempt_count', 1)
  if (error) console.warn('[customer move out] receipt requires reconciliation', { attemptId: attempt.id })
  return { receipt, pending: false }
}
