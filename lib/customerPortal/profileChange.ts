import { createHash } from 'node:crypto'
import { portalCustomerReferences } from '@/lib/customerPortal/identityReferences'
import { enqueuePortalWrite } from '@/lib/customerPortal/outbox'
import { repairCustomerProfileProjection } from '@/lib/customerPortal/profileProjection'
import { customerContactFields, type CustomerContactChange } from '@/lib/customerPortal/writeValidation'
import { submitOpsCustomerProfileUpdate, type OpsPortalIdentity } from '@/lib/ops/client'
import { scopedSupabaseService } from '@/lib/supabase/service'

const PROJECTION_DELAY_MS = 2 * 60_000
const OUTBOX = 'customer_portal_write_outbox'

export async function hasConfirmedProfileProjectionPending(userId: string): Promise<boolean> {
  try {
    const supabase = scopedSupabaseService(AbortSignal.timeout(2_000))
    const { data, error } = await supabase.from(OUTBOX).select('id')
      .eq('user_id', userId).eq('operation_type', 'profile_projection')
      .in('status', ['pending', 'processing', 'failed']).not('profile_write_receipt', 'is', null).limit(1).maybeSingle()
    return !error && Boolean(data)
  } catch {
    return false
  }
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.slice(0, 250) : null
}

export async function submitCustomerProfileChange(input: {
  identity: OpsPortalIdentity
  idempotencyKey: string
  profile: Record<string, unknown>
  metadata: Record<string, unknown>
}) {
  const expected: CustomerContactChange = {}
  for (const field of customerContactFields) {
    const value = input.profile[field]
    if (typeof value === 'string') expected[field] = value
  }
  const fields = Object.keys(expected)
  if (!fields.length) return { result: await submitOpsCustomerProfileUpdate(input), projectionPending: false }
  const userId = input.identity.userId
  const identity = { userId, ...portalCustomerReferences({
    customer_number: input.identity.customerNumber,
    external_customer_id: input.identity.externalCustomerId,
  }) }
  const operationType = 'profile_projection'
  const idempotencyKey = 'profile-projection:' + createHash('sha256')
    .update(JSON.stringify([userId, input.idempotencyKey])).digest('hex')
  const now = Date.now()
  const notBefore = new Date(now + PROJECTION_DELAY_MS).toISOString()
  const setupClient = scopedSupabaseService(AbortSignal.timeout(5_000))
  await enqueuePortalWrite({ userId, operationType, idempotencyKey, identity, payload: { fields }, notBefore }, setupClient)

  // Arm a read-only recovery even if a prior attempt ended before reaching OPS.
  // The worker may already have reconciled that attempt while the client was away.
  const armed = await setupClient.from(OUTBOX).update({
    status: 'pending', attempt_count: 0, next_attempt_at: notBefore,
    last_attempt_at: null, completed_at: null, dead_letter_at: null,
    last_error_code: null, last_error_message: null, updated_at: new Date(now).toISOString(),
  }).eq('user_id', userId).eq('idempotency_key', idempotencyKey).eq('operation_type', operationType)
    .select('id').maybeSingle<{ id: string }>()
  if (armed.error || !armed.data) throw new Error('Profilsynken kunde inte förberedas.')
  const jobId = armed.data.id

  const result = await submitOpsCustomerProfileUpdate(input)
  if (!result.ok || result.data?.profile_updated !== true) return { result, projectionPending: false }

  try {
    const signal = AbortSignal.timeout(5_000)
    const supabase = scopedSupabaseService(signal)
    const receipt = await supabase.from(OUTBOX).update({ profile_write_receipt: {
      completion_reference: optionalText(result.data.completion_reference),
      created_at: optionalText(result.data.created_at),
      status: optionalText(result.status),
      profile_updated: true,
    } }).eq('id', jobId).eq('next_attempt_at', notBefore).is('profile_write_receipt', null)
    if (receipt.error) throw new Error('Skrivkvittot kunde inte sparas.')
    await repairCustomerProfileProjection({ identity, fields, expected, signal })
    const completedAt = new Date().toISOString()
    const completion = await supabase.from(OUTBOX).update({
      status: 'completed', completed_at: completedAt, updated_at: completedAt,
    }).eq('id', jobId).eq('status', 'pending').eq('next_attempt_at', notBefore)
    if (completion.error) throw new Error('Profilsynkens köstatus kunde inte sparas.')
    return { result, projectionPending: false }
  } catch (error) {
    console.warn('[customer profile] projection pending', { jobId, type: error instanceof Error ? error.name : 'unknown' })
    return { result, projectionPending: true }
  }
}
