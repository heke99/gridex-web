import { fetchOpsWebsiteApplicationStatus, getVerifiedOpsIntegrationContext } from '@/lib/ops/client'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { syncWebsiteSubmissionStatus } from './submissionStore'

type Job = {
  id: string
  organization_reference: string
  checkout_readback_state: 'pending' | 'processing' | 'retry'
  checkout_readback_attempts: number
  checkout_readback_at: string
  payload: { aggregate: { reference: string }; data: { application_number: string; status: string } }
}

const runnable = ['pending', 'processing', 'retry']
const maxAttempts = 8

async function readApplication(job: Job, db: ReturnType<typeof scopedSupabaseService>, signal?: AbortSignal) {
  const { application_number: number, status: notified } = job.payload.data
  const reference = job.payload.aggregate.reference
  const { organization_reference: organization } = await getVerifiedOpsIntegrationContext()
  signal?.throwIfAborted()
  if (organization !== job.organization_reference) return { state: 'manual_review', result: 'organization_mismatch' }
  const { data, error } = await db.from('website_application_submissions')
    .select('submission_attempt_id,ops_application_reference,ops_customer_number')
    .eq('ops_application_number', number).limit(2)
  if (error) throw error
  if (!data.length) return { state: 'retry', result: 'local_application_missing' }
  if (data.length !== 1 || (data[0].ops_application_reference && data[0].ops_application_reference !== reference)) {
    return { state: 'manual_review', result: 'ambiguous_application_reference' }
  }
  const local = data[0]
  const status = await fetchOpsWebsiteApplicationStatus(number, { includeWebhookDiagnostics: false, signal })
  if (status.application_number !== number || (local.ops_customer_number && status.customer_number && local.ops_customer_number !== status.customer_number)) {
    return { state: 'manual_review', result: 'canonical_application_mismatch' }
  }
  if ((notified === 'completed' && !['accepted', 'completed'].includes(status.status)) ||
      (notified === 'failed' && !['rejected', 'failed', 'accepted', 'completed'].includes(status.status))) {
    return { state: 'retry', result: 'canonical_status_not_visible' }
  }
  const applied = await syncWebsiteSubmissionStatus({
    opsApplicationNumber: number, opsStatus: status.status, sourceUpdatedAt: status.updated_at,
    opsWorkflowState: status.stage, opsCustomerNumber: status.customer_number, contractStatus: status.contract_status,
    supplierSwitchStatus: status.supplier_switch_status, snapshot: status.raw,
  }, signal)
  if (applied === null) return { state: 'retry', result: 'canonical_status_revision_missing' }
  const { data: confirmed, error: finalizeError } = await db.rpc('gridex_confirm_checkout_status_readback', {
    p_attempt: local.submission_attempt_id, p_application_number: number, p_source_time: status.updated_at,
  })
  if (finalizeError) throw finalizeError
  if (!confirmed && ['accepted', 'completed'].includes(status.status)) {
    // A newer webhook or a concurrent receipt poll may have finalized the row.
    // Retry an incomplete signature even if its status revision was already saved.
    const { data: current, error: currentError } = await db.from('website_application_submissions')
      .select('status').eq('submission_attempt_id', local.submission_attempt_id)
      .eq('ops_application_number', number).limit(1).maybeSingle()
    if (currentError) throw currentError
    if (!current || current.status === 'submitting') return { state: 'retry', result: 'signature_pending' }
  }
  return { state: applied || confirmed ? 'status_applied' : 'superseded', result: confirmed ? 'signature_confirmed' : 'canonical_status_read' }
}

export async function processWebsiteStatusWebhookJobs(limit = 10, signal = AbortSignal.timeout(42_000)) {
  const db = scopedSupabaseService(signal)
  const selectedAt = new Date().toISOString()
  const { data, error } = await db.from('ops_webhook_events')
    .select('id,organization_reference,payload,checkout_readback_state,checkout_readback_at,checkout_readback_attempts')
    .in('checkout_readback_state', runnable).lte('checkout_readback_at', selectedAt).order('checkout_readback_at')
    .limit(Math.min(Math.max(1, limit), 25)).returns<Job[]>()
  if (error) throw error
  let completed = 0, failed = 0
  for (const job of data ?? []) {
    signal?.throwIfAborted()
    const attempt = job.checkout_readback_attempts + 1
    const lease = new Date(Date.now() + 5 * 60_000).toISOString()
    const { data: claim, error: claimError } = await db.from('ops_webhook_events')
      .update({ checkout_readback_state: 'processing', checkout_readback_attempts: attempt, checkout_readback_at: lease })
      .eq('id', job.id).eq('checkout_readback_attempts', job.checkout_readback_attempts)
      .eq('checkout_readback_state', job.checkout_readback_state).eq('checkout_readback_at', job.checkout_readback_at)
      .select('id').maybeSingle()
    if (claimError) { failed++; continue }
    if (!claim) continue
    const outcome = await readApplication(job, db, signal).catch(() => ({ state: 'retry', result: 'canonical_status_unavailable' }))
    signal?.throwIfAborted()
    const state = outcome.state === 'retry' && attempt >= maxAttempts ? 'manual_review' : outcome.state
    const { data: written, error: writeError } = await db.from('ops_webhook_events')
      .update({ checkout_readback_state: state, checkout_readback_result: outcome.result,
        checkout_readback_at: state === 'retry' ? new Date(Date.now() + Math.min(60, 5 * attempt) * 60_000).toISOString() : null })
      .eq('id', job.id).eq('checkout_readback_state', 'processing').eq('checkout_readback_attempts', attempt)
      .select('id').maybeSingle()
    if (writeError || !written || state === 'retry' || state === 'manual_review') failed++
    else completed++
  }
  const earliest = Date.parse(data?.[0]?.checkout_readback_at ?? '')
  return { processed: data?.length ?? 0, completed, failed,
    oldestRunnableAgeMs: Number.isFinite(earliest) ? Math.max(0, Date.parse(selectedAt) - earliest) : null }
}
