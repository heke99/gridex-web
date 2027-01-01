import { createHash } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { fetchWithin } from '@/lib/ops/httpSafety'

async function receiptScope(fresh: boolean) {
  const { getVerifiedOpsIntegrationContext, opsBaseUrl } = await import('@/lib/ops/client/core')
  const { organization_reference, api_client_reference, channel, environment } = await getVerifiedOpsIntegrationContext(fresh)
  if (channel !== 'website' || !organization_reference || !api_client_reference || !environment) return null
  // The integration response can omit environment. Bind the actual configured API target as well.
  return { organization_reference, api_client_reference, channel, environment, apiBase: opsBaseUrl() }
}

type ReceiptScope = NonNullable<Awaited<ReturnType<typeof receiptScope>>>

function sameReceiptScope(saved: ReceiptScope | undefined, current: ReceiptScope) {
  return saved?.organization_reference === current.organization_reference &&
    saved.api_client_reference === current.api_client_reference &&
    saved.channel === current.channel && saved.environment === current.environment && saved.apiBase === current.apiBase
}

type SubmissionRequestContext = {
  ipAddress: string | null
  ipHash: string | null
  userAgent: string | null
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
}

type PreparedSubmission = {
  user_id: string | null
  idempotency_key: string
  external_application_id: string
  external_customer_id: string
  offer_reference: string
  payload_hash: string
  accepted_at: string
  request_context: (SubmissionRequestContext & { receiptScope?: ReceiptScope }) | null
}

const PREPARED_FIELDS = 'user_id,idempotency_key,external_application_id,external_customer_id,offer_reference,payload_hash,accepted_at,request_context'

function env(name: string): string | null {
  const value = process.env[name]?.trim()
  return value || null
}

function serviceClient(signal?: AbortSignal) {
  const url = env('NEXT_PUBLIC_SUPABASE_URL')
  const key = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('Website submission storage is not configured.')
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(signal ? { global: { fetch: fetchWithin(signal) } } : {}),
  })
}

export function submissionPayloadHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function normalizeContext(value: SubmissionRequestContext | null | undefined): SubmissionRequestContext {
  return {
    ipAddress: value?.ipAddress ?? null,
    ipHash: value?.ipHash ?? null,
    userAgent: value?.userAgent ?? null,
    utmSource: value?.utmSource ?? null,
    utmMedium: value?.utmMedium ?? null,
    utmCampaign: value?.utmCampaign ?? null,
  }
}

async function readSubmission<Row extends Record<string, unknown>>(submissionAttemptId: string, columns: string, signal?: AbortSignal): Promise<Row | null> {
  const supabase = serviceClient(signal)
  const { data, error } = await supabase
    .from('website_application_submissions')
    .select(columns)
    .eq('submission_attempt_id', submissionAttemptId)
    .maybeSingle<Row>()
  if (error) throw new Error(`Submission storage read failed: ${error.message}`)
  return data
}

function verifyImmutableSubmission(existing: PreparedSubmission, scope: ReceiptScope, input: {
  userId: string | null
  idempotencyKey: string
  externalApplicationId: string
  externalCustomerId: string
  offerReference: string
  payloadHash: string
}) {
  if (existing.user_id !== input.userId || !sameReceiptScope(existing.request_context?.receiptScope, scope)) {
    throw new Error('Original submission context could not be confirmed.')
  }
  const mismatch =
    existing.idempotency_key !== input.idempotencyKey ||
    existing.external_application_id !== input.externalApplicationId ||
    existing.external_customer_id !== input.externalCustomerId ||
    existing.offer_reference !== input.offerReference ||
    existing.payload_hash !== input.payloadHash
  if (mismatch) throw new Error('Submission attempt payload changed after signing.')
}

// A stored receipt may be reopened only if its original submission is confirmed
// by this website installation. Never infer the producer for pre-binding rows.
export async function confirmedReceiptAttempt(attempt: string, userId: string) {
  const { data, error } = await serviceClient(AbortSignal.timeout(2500))
    .from('website_application_submissions')
    .select('submission_attempt_id,user_id,idempotency_key,request_context,status,ops_application_number,external_customer_id,offer_reference,ops_payload_hash')
    .eq('submission_attempt_id', attempt)
    .eq('user_id', userId)
    .maybeSingle<Pick<PreparedSubmission, 'user_id' | 'idempotency_key' | 'request_context' | 'external_customer_id' | 'offer_reference'> & {
      submission_attempt_id: string; status: string; ops_application_number: string | null; ops_payload_hash: string | null
    }>()
  if (error) throw new Error('Submission confirmation is unavailable.')
  if (!data || !userId || data.user_id !== userId || data.submission_attempt_id !== attempt ||
    data.idempotency_key !== `website-application:${attempt}` || !data.ops_payload_hash ||
    !data.external_customer_id || !data.offer_reference ||
    !['accepted', 'submitting'].includes(data.status) || !data.request_context?.receiptScope) return null
  const scope = await receiptScope(true)
  if (!scope || !sameReceiptScope(data.request_context.receiptScope, scope)) return null
  return {
    applicationNumber: data.ops_application_number,
    lookup: {
      submission_attempt_id: data.submission_attempt_id,
      external_customer_id: data.external_customer_id,
      offer_reference: data.offer_reference,
    },
  }
}

export async function prepareWebsiteSubmission(input: {
  submissionAttemptId: string
  userId: string | null
  idempotencyKey: string
  externalApplicationId: string
  externalCustomerId: string
  offerReference: string
  payloadHash: string
  requestContext: SubmissionRequestContext
  pricingQuoteSnapshot: Record<string, unknown>
  contractDisplaySnapshot: Record<string, unknown>
  legalEvidenceSnapshot: Record<string, unknown>
}): Promise<{ acceptedAt: string; requestContext: SubmissionRequestContext }> {
  const scope = await receiptScope(false)
  if (!scope) throw new Error('Website submission context is unavailable.')
  const existing = await readSubmission<PreparedSubmission>(input.submissionAttemptId, PREPARED_FIELDS)
  if (existing) {
    verifyImmutableSubmission(existing, scope, input)
    return {
      acceptedAt: existing.accepted_at,
      requestContext: normalizeContext(existing.request_context),
    }
  }

  const supabase = serviceClient()
  const acceptedAt = new Date().toISOString()
  const requestContext = normalizeContext(input.requestContext)
  const { error } = await supabase.from('website_application_submissions').insert({
    submission_attempt_id: input.submissionAttemptId,
    user_id: input.userId,
    idempotency_key: input.idempotencyKey,
    submission_idempotency_key: input.idempotencyKey,
    external_application_id: input.externalApplicationId,
    external_customer_id: input.externalCustomerId,
    accepted_at: acceptedAt,
    offer_reference: input.offerReference,
    payload_hash: input.payloadHash,
    // Keep producer evidence on the server. normalizeContext omits it from the OPS payload.
    request_context: { ...requestContext, receiptScope: scope },
    pricing_quote_snapshot: input.pricingQuoteSnapshot,
    contract_display_snapshot: input.contractDisplaySnapshot,
    legal_evidence_snapshot: input.legalEvidenceSnapshot,
    legal_evidence_sha256: submissionPayloadHash(input.legalEvidenceSnapshot),
    ops_quote_reference: typeof input.pricingQuoteSnapshot.ops_quote_reference === 'string'
      ? input.pricingQuoteSnapshot.ops_quote_reference
      : null,
    status: 'prepared',
  })

  if (error) {
    // Two concurrent requests may race on the same attempt. Re-read and accept
    // only when the persisted immutable values are identical.
    const raced = await readSubmission<PreparedSubmission>(input.submissionAttemptId, PREPARED_FIELDS)
    if (!raced) throw new Error(`Submission storage insert failed: ${error.message}`)
    verifyImmutableSubmission(raced, scope, input)
    return {
      acceptedAt: raced.accepted_at,
      requestContext: normalizeContext(raced.request_context),
    }
  }
  return { acceptedAt, requestContext }
}

export async function lockWebsiteSubmissionOpsPayload(input: {
  submissionAttemptId: string
  opsPayloadHash: string
}): Promise<'started' | 'pending' | 'accepted'> {
  const supabase = serviceClient()
  const statusPatch = {
    status: 'submitting',
    last_error_code: null,
    last_error_message: null,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await supabase
    .from('website_application_submissions')
    .update({
      ...statusPatch,
      ops_payload_hash: input.opsPayloadHash,
      normalized_ops_payload_sha256: input.opsPayloadHash,
      submission_payload_hash: input.opsPayloadHash,
      attempt_count: 1,
    })
    .eq('submission_attempt_id', input.submissionAttemptId)
    .is('ops_payload_hash', null)
    .neq('status', 'accepted')
    .select('submission_attempt_id')
    .maybeSingle()
  if (error) throw new Error(`Submission payload lock failed: ${error.message}`)
  if (data) return 'started'

  // Only a previously rejected attempt may restart. An in-flight attempt must
  // retain its original uncertainty marker through retries and page reloads.
  const retry = await supabase
    .from('website_application_submissions')
    .update(statusPatch)
    .eq('submission_attempt_id', input.submissionAttemptId)
    .eq('ops_payload_hash', input.opsPayloadHash)
    .eq('status', 'failed')
    .select('submission_attempt_id')
    .maybeSingle()
  if (retry.error) throw new Error(`Submission payload lock failed: ${retry.error.message}`)
  if (retry.data) return 'started'

  const existing = await readSubmission<{ ops_payload_hash: string | null; status: string }>(
    input.submissionAttemptId,
    'ops_payload_hash,status',
  )
  if (!existing) throw new Error('Submission attempt was not prepared.')
  if (existing.ops_payload_hash === input.opsPayloadHash) {
    if (existing.status === 'accepted') return 'accepted'
    if (existing.status === 'submitting') return 'pending'
  }
  throw new Error('OPS payload changed for an existing idempotency key.')
}

export type WebsiteSubmissionUpdateInput = {
  portalSeed?: Omit<import('@/lib/customerPortal/onboarding').PortalOnboardingInput, 'application'>
  submissionAttemptId: string
  status: 'submitting' | 'accepted' | 'failed'
  opsCustomerId?: string | null
  opsCustomerReference?: string | null
  opsApplicationNumber?: string | null
  opsApplicationReference?: string | null
  opsContractId?: string | null
  opsContractReference?: string | null
  opsFacilityReference?: string | null
  opsMeteringPointReference?: string | null
  opsCustomerNumber?: string | null
  opsSiteId?: string | null
  opsMeteringPointId?: string | null
  opsWorkflowId?: string | null
  opsContinuationJobId?: string | null
  opsWorkflowState?: string | null
  opsStatus?: string | null
  opsSupplierSwitchStatus?: string | null
  opsRequestId?: string | null
  opsCorrelationId?: string | null
  opsTraceId?: string | null
  opsContractSchemaVersion?: string | null
  apiContractVersionUsed?: string | null
  lastStatusSyncedAt?: string | null
  opsResultSnapshot?: Record<string, unknown> | null
  contractStatus?: string | null
  signedAt?: string | null
  withdrawalDeadlineAt?: string | null
  signatureSnapshotSha256?: string | null
  canSendAgreementConfirmation?: boolean | null
  canStartSwitch?: boolean | null
  communication?: Record<string, unknown> | null
  errorCode?: string | null
  errorMessage?: string | null
}

export async function updateWebsiteSubmission(input: WebsiteSubmissionUpdateInput, signal?: AbortSignal): Promise<void> {
  const existing = await readSubmission<{ status: string }>(input.submissionAttemptId, 'status', signal)
  if (!existing) throw new Error('Submission storage update failed: submission row not found.')

  // Once OPS has been durably recorded as accepted, a browser retry or a late
  // transport/response error must never downgrade the local source of truth.
  if (existing.status === 'accepted' && input.status !== 'accepted') return

  const patch: Record<string, unknown> = {
    status: input.status,
    updated_at: new Date().toISOString(),
  }
  const assign = (column: string, value: unknown) => {
    if (value !== undefined) patch[column] = value
  }

  if (input.status === 'submitting' && input.portalSeed) patch.portal_seed = input.portalSeed
  if (input.status === 'accepted') patch.portal_seed = null
  assign('ops_customer_id', input.opsCustomerId)
  assign('ops_customer_reference', input.opsCustomerReference)
  assign('ops_application_number', input.opsApplicationNumber)
  assign('ops_application_reference', input.opsApplicationReference)
  assign('ops_contract_id', input.opsContractId)
  assign('ops_contract_reference', input.opsContractReference)
  assign('ops_facility_reference', input.opsFacilityReference)
  assign('ops_metering_point_reference', input.opsMeteringPointReference)
  assign('ops_customer_number', input.opsCustomerNumber)
  assign('ops_site_id', input.opsSiteId)
  assign('ops_metering_point_id', input.opsMeteringPointId)
  assign('ops_workflow_id', input.opsWorkflowId)
  assign('ops_continuation_job_id', input.opsContinuationJobId)
  assign('ops_workflow_state', input.opsWorkflowState)
  assign('ops_status', input.opsStatus)
  assign('ops_supplier_switch_status', input.opsSupplierSwitchStatus)
  assign('ops_request_id', input.opsRequestId)
  assign('ops_correlation_id', input.opsCorrelationId)
  assign('ops_trace_id', input.opsTraceId)
  assign('ops_contract_schema_version', input.opsContractSchemaVersion)
  assign('api_contract_version_used', input.apiContractVersionUsed)
  assign('last_status_synced_at', input.lastStatusSyncedAt)
  assign('ops_result_snapshot', input.opsResultSnapshot)
  assign('contract_status', input.contractStatus)
  assign('signed_at', input.signedAt)
  assign('withdrawal_deadline_at', input.withdrawalDeadlineAt)
  assign('signature_snapshot_sha256', input.signatureSnapshotSha256)
  assign('can_send_agreement_confirmation', input.canSendAgreementConfirmation)
  assign('can_start_switch', input.canStartSwitch)
  assign('communication_snapshot', input.communication)
  assign('last_error_code', input.errorCode)
  assign(
    'last_error_message',
    input.errorMessage === undefined ? undefined : input.errorMessage?.slice(0, 1000) ?? null,
  )

  if ((input.status === 'submitting' || input.status === 'accepted') && input.errorCode === undefined) {
    patch.last_error_code = null
    patch.last_error_message = null
  }

  const supabase = serviceClient(signal)
  let query = supabase
    .from('website_application_submissions')
    .update(patch)
    .eq('submission_attempt_id', input.submissionAttemptId)

  // The pre-read is an early exit, but this database predicate is the actual
  // race guard: an accepted write that wins between read and update cannot be
  // overwritten by a late submitting/failed writer.
  if (input.status !== 'accepted') query = query.neq('status', 'accepted')

  const { data, error } = await query
    .select('submission_attempt_id')
    .maybeSingle<{ submission_attempt_id: string }>()
  if (error) throw new Error(`Submission storage update failed: ${error.message}`)
  if (data) return

  if (input.status !== 'accepted') {
    const raced = await readSubmission<{ status: string }>(input.submissionAttemptId, 'status', signal)
    if (raced?.status === 'accepted') return
  }
  throw new Error('Submission storage update failed: submission row not found.')
}

export async function syncWebsiteSubmissionStatus(input: {
  receiptAttemptId?: string
  opsApplicationNumber: string
  opsStatus: string
  sourceUpdatedAt: string | null
  opsWorkflowState?: string | null
  opsCustomerNumber?: string | null
  contractStatus?: string | null
  supplierSwitchStatus?: string | null
  snapshot: Record<string, unknown>
}, signal?: AbortSignal): Promise<boolean | null> {
  const applicationNumber = input.opsApplicationNumber.trim()
  if (!applicationNumber) throw new Error('OPS application number is required for status sync.')
  const sourceUpdatedAt = input.sourceUpdatedAt?.trim()
  // Keep the OPS timestamp's fractional precision for the PostgreSQL comparison.
  if (!sourceUpdatedAt || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(sourceUpdatedAt)
    || !Number.isFinite(Date.parse(sourceUpdatedAt))) return null

  const db = serviceClient(signal)
  const attempt = input.receiptAttemptId
  const confirm = attempt && ['accepted', 'completed'].includes(input.opsStatus)
  if (confirm) {
    const { data: local, error: lookupError } = await db.from('website_application_submissions')
      .select('submission_attempt_id,ops_customer_number').eq('ops_application_number', applicationNumber).limit(2)
    if (lookupError) throw new Error('Checkout attempt lookup failed.')
    if (local?.length !== 1 || local[0].submission_attempt_id !== attempt ||
        (local[0].ops_customer_number && local[0].ops_customer_number !== input.opsCustomerNumber)) {
      throw new Error('Checkout status does not match the verified attempt.')
    }
  }
  const { data, error } = await db.rpc('gridex_sync_website_submission_status', {
    p_application_number: applicationNumber,
    p_source_updated_at: sourceUpdatedAt,
    p_status: input.opsStatus,
    p_workflow_state: input.opsWorkflowState ?? null,
    p_customer_number: input.opsCustomerNumber ?? null,
    p_contract_status: input.contractStatus ?? null,
    p_switch_status: input.supplierSwitchStatus ?? null,
    p_snapshot: input.snapshot,
  })
  if (error) throw new Error(`Submission status sync failed: ${error.message}`)
  // A replay at the same revision can repair an interrupted confirmation.
  // The SQL function checks the attempt, revision and canonical signature evidence.
  if (confirm) {
    const { error: confirmationError } = await db.rpc('gridex_confirm_checkout_status_readback', {
      p_attempt: attempt, p_application_number: applicationNumber, p_source_time: sourceUpdatedAt,
    })
    if (confirmationError) throw new Error('Checkout signature confirmation failed.')
  }
  return data === true
}

export async function recordWebsiteSubmissionFailure(input: {
  flow: string
  reason: string
  submissionAttemptId?: string | null
  email?: string | null
  metadata?: Record<string, unknown> | null
}): Promise<void> {
  const normalizedEmail = input.email?.trim().toLowerCase() || null
  const { error } = await serviceClient().from('website_submission_failures').insert({
    flow: input.flow,
    email_hash: normalizedEmail
      ? createHash('sha256').update(normalizedEmail).digest('hex')
      : null,
    reason: input.reason.slice(0, 1000),
    metadata: {
      submission_attempt_id: input.submissionAttemptId ?? null,
      ...(input.metadata ?? {}),
    },
  })
  if (error) throw new Error(`Submission failure audit insert failed: ${error.message}`)
}


type WebsiteSubmissionReconciliationJob = {
  id: string
  submission_attempt_id: string
  status: 'pending' | 'processing' | 'completed' | 'retryable_failure' | 'manual_review'
  payload: WebsiteSubmissionUpdateInput
  attempt_count: number
  max_attempts: number
  next_attempt_at: string | null
}

async function recoverStaleWebsiteSubmissionReconciliationJobs(signal?: AbortSignal): Promise<void> {
  const cutoff = new Date(Date.now() - 15 * 60_000).toISOString()
  const { error } = await serviceClient(signal)
    .from('website_submission_reconciliation_jobs')
    .update({
      status: 'retryable_failure',
      next_attempt_at: new Date().toISOString(),
      last_error: 'Recovered stale processing lock after worker interruption.',
      locked_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('status', 'processing')
    .lt('locked_at', cutoff)
  if (error) throw new Error(`Submission reconciliation stale-lock recovery failed: ${error.message}`)
}

export async function queueWebsiteSubmissionReconciliation(
  input: WebsiteSubmissionUpdateInput,
  reason: string,
): Promise<void> {
  const { error } = await serviceClient().rpc('gridex_enqueue_website_reconciliation_v1', {
    p_submission_attempt_id: input.submissionAttemptId,
    p_payload: input,
    p_reason: reason,
  })
  if (error) throw new Error(`Submission reconciliation queue failed: ${error.message}`)
}

async function claimWebsiteSubmissionReconciliationJob(
  job: WebsiteSubmissionReconciliationJob,
  signal?: AbortSignal,
): Promise<{ attempt: number; payload: WebsiteSubmissionUpdateInput } | null> {
  const attempt = job.attempt_count + 1
  const { data, error } = await serviceClient(signal)
    .from('website_submission_reconciliation_jobs')
    .update({
      status: 'processing',
      attempt_count: attempt,
      locked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', job.id)
    .eq('attempt_count', job.attempt_count)
    .in('status', ['pending', 'retryable_failure'])
    .lte('next_attempt_at', new Date().toISOString())
    .select('payload')
    .maybeSingle<{ payload: WebsiteSubmissionUpdateInput }>()
  if (error) throw new Error(`Submission reconciliation claim failed: ${error.message}`)
  return data ? { attempt, payload: data.payload } : null
}

export async function processWebsiteSubmissionReconciliationJobs(limit = 25, signal?: AbortSignal): Promise<{
  processed: number
  completed: number
  failed: number
  oldestRunnableAgeMs: number | null
}> {
  signal?.throwIfAborted()
  const supabase = serviceClient(signal)
  await recoverStaleWebsiteSubmissionReconciliationJobs(signal)
  const selectedAt = Date.now()
  const { data, error } = await supabase
    .from('website_submission_reconciliation_jobs')
    .select('id,submission_attempt_id,status,payload,attempt_count,max_attempts,next_attempt_at')
    .in('status', ['pending', 'retryable_failure'])
    .lte('next_attempt_at', new Date(selectedAt).toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(Math.max(1, Math.min(limit, 100)))
    .returns<WebsiteSubmissionReconciliationJob[]>()
  if (error) throw new Error(`Submission reconciliation load failed: ${error.message}`)

  let completed = 0
  let failed = 0
  for (const job of data ?? []) {
    signal?.throwIfAborted()
    const claim = await claimWebsiteSubmissionReconciliationJob(job, signal).catch(error => {
      signal?.throwIfAborted()
      console.error('[submission reconciliation] unable to claim job', { id: job.id, error })
      failed += 1
      return null
    })
    if (!claim) continue
    const { attempt } = claim
    try {
      await updateWebsiteSubmission(claim.payload, signal)
      const { data: completedJob, error: completeError } = await supabase
        .from('website_submission_reconciliation_jobs')
        .update({
          status: 'completed',
          last_error: null,
          next_attempt_at: null,
          locked_at: null,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id)
        .eq('status', 'processing')
        .eq('attempt_count', attempt)
        .eq('payload->>status', claim.payload.status)
        .select('id')
        .maybeSingle<{ id: string }>()
      if (completeError) throw new Error(completeError.message)
      if (!completedJob) throw new Error('Submission reconciliation completion lost its processing claim.')
      completed += 1
    } catch (jobError) {
      signal?.throwIfAborted()
      const message = jobError instanceof Error ? jobError.message : String(jobError)
      const exhausted = attempt >= job.max_attempts
      const delayMinutes = Math.min(12 * 60, Math.max(5, 2 ** Math.min(attempt, 8)))
      const { error: retryError } = await supabase
        .from('website_submission_reconciliation_jobs')
        .update({
          status: exhausted ? 'manual_review' : 'retryable_failure',
          last_error: message.slice(0, 2000),
          next_attempt_at: exhausted
            ? null
            : new Date(Date.now() + delayMinutes * 60_000).toISOString(),
          locked_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id)
        .eq('status', 'processing')
        .eq('attempt_count', attempt)
        .eq('payload->>status', claim.payload.status)
      if (retryError) console.error('[submission reconciliation] failed to persist retry state', retryError)
      failed += 1
    }
  }
  signal?.throwIfAborted()
  const earliest = Date.parse(data?.[0]?.next_attempt_at ?? '')
  const oldestRunnableAgeMs = Number.isFinite(earliest) ? Math.max(0, selectedAt - earliest) : null
  return { processed: (data ?? []).length, completed, failed, oldestRunnableAgeMs }
}
