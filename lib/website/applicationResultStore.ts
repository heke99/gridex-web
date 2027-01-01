import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { signedCheckout } from './checkoutReceipt'
import type { OpsCustomerApplicationResult } from '@/lib/ops/client/types'
import { scopedSupabaseService } from '@/lib/supabase/service'
import { websiteServerSigningKeyring } from '@/lib/website/serverTokenSecret'
import type { WebsitePriceEvidence } from '@/lib/website/priceEvidence'
const checkoutAttemptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type WebsiteCommunicationItem = {
  event_type?: string
  code?: string
  status?: string
  message?: string
  occurred_at?: string
}

export type WebsiteApplicationPublicResult = {
  checkout?: OpsCustomerApplicationResult['checkout']
  workflowId: string | null
  workflowState: string | null
  continuationJobId?: string | null
  signatureSnapshotSha256: string
  priceEvidence?: WebsitePriceEvidence | null
  status: string
  energyDirection: 'consumption' | 'production'
  portalStatus: string
  portalMessage: string | null
  customerNumber: string | null
  contractNumber: string | null
  applicationNumber: string | null
  nextStep: string | null
  nextActionMessage: string | null
  caseReference: string | null
  powerOfAttorneySigned: boolean
  missingFields: string[]
  contractStatus: string | null
  signedAt: string | null
  withdrawalDeadlineAt: string | null
  canSendAgreementConfirmation: boolean | null
  canStartSwitch: boolean | null
  canCreateSupplierSwitchRequest: boolean | null
  canDispatchSupplierSwitch: boolean | null
  supplierSwitchStatus: string | null
  blockingReasons: string[]
  warnings: string[]
  communicationQueued: WebsiteCommunicationItem[]
  communicationSent: WebsiteCommunicationItem[]
  communicationFailed: WebsiteCommunicationItem[]
}

type StoredResultRow = {
  submission_attempt_id: string | null
  user_id: string | null
  public_result: WebsiteApplicationPublicResult
  expires_at: string
}

type StatelessResultPayload = {
  version: 1
  issuedAt: string
  expiresAt: string
  submissionAttemptId: string
  userId: string | null
  result: WebsiteApplicationPublicResult
}

export type WebsiteApplicationResultReadState =
  | {
      status: 'verified'
      result: WebsiteApplicationPublicResult
      source: 'database' | 'stateless'
      expiresAt: string
      submissionAttemptId?: string
      userId?: string | null
    }
  | { status: 'missing' | 'invalid' | 'expired' | 'storage_error'; result: null; source: null; expiresAt: string | null }

const TOKEN_VERSION = 'wr1'
const CHECKOUT_KEY_TOKEN_VERSION = 'wr2'
const RESULT_TTL_MS = 24 * 60 * 60_000
/** Use the initial POST receipt until the first refresh. Older links refresh immediately. */
export function receiptRefreshDelay(expiresAt: string, now = Date.now()) {
  const age = now - (Date.parse(expiresAt) - RESULT_TTL_MS)
  return Number.isFinite(age) && age >= 0 ? Math.max(0, 15_000 - age) : 0
}
const RECEIPT_STORAGE_TIMEOUT_MS = 2_500
const MAX_TOKEN_LENGTH = 12_000
type ResultTokenVersion = typeof TOKEN_VERSION | typeof CHECKOUT_KEY_TOKEN_VERSION
type ResultTokenCipher = { version: ResultTokenVersion; key: Buffer }

function env(name: string): string | null {
  const value = process.env[name]?.trim()
  return value || null
}

function serviceClient() {
  return scopedSupabaseService(AbortSignal.timeout(RECEIPT_STORAGE_TIMEOUT_MS))
}

function configuredResultTokenSecret(): string | null {
  const secret = env('WEBSITE_RESULT_TOKEN_SECRET')
  return secret && secret.length >= 32 ? secret : null
}

function legacyResultKey(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest()
}

function activeResultCipher(): ResultTokenCipher | null {
  const legacy = configuredResultTokenSecret()
  if (legacy) return { version: TOKEN_VERSION, key: legacyResultKey(legacy) }
  const checkoutKey = websiteServerSigningKeyring('application-result')?.active.key
  return checkoutKey ? { version: CHECKOUT_KEY_TOKEN_VERSION, key: Buffer.from(checkoutKey, 'base64url') } : null
}

function resultTokenAad(version: ResultTokenVersion): Buffer {
  return Buffer.from(`gridex.website-application-result.${version === TOKEN_VERSION ? 'v1' : 'v2'}`, 'utf8')
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function createOpaqueResultToken(): string {
  return randomBytes(32).toString('base64url')
}

function validPublicResult(value: unknown): value is WebsiteApplicationPublicResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Partial<WebsiteApplicationPublicResult>
  return (
    typeof row.applicationNumber === 'string' &&
    row.applicationNumber.trim().length > 0 &&
    (row.energyDirection === 'consumption' || row.energyDirection === 'production') &&
    (!row.checkout || row.checkout.application?.application_number === row.applicationNumber) &&
    ((row.checkout?.thank_you_ready === false && ['processing', 'action_required'].includes(row.checkout.page_state)) || (
    row.status === 'accepted' &&
    typeof row.customerNumber === 'string' &&
    row.customerNumber.trim().length > 0 &&
    row.contractStatus === 'signed' &&
    (row.checkout ? signedCheckout(row.checkout) &&
      row.checkout.application.status === 'accepted' &&
      Date.parse(row.checkout.agreement.signed_at ?? '') === Date.parse(row.signedAt ?? '') &&
      row.checkout.agreement.signature_snapshot_sha256 === row.signatureSnapshotSha256 &&
      (row.workflowState == null || ['canonical_data_committed', 'accepted'].includes(row.workflowState))
      : row.workflowState === 'canonical_data_committed') &&
    typeof row.signatureSnapshotSha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(row.signatureSnapshotSha256) &&
    typeof row.signedAt === 'string' &&
    !Number.isNaN(Date.parse(row.signedAt)) &&
    (row.energyDirection === 'consumption' || row.energyDirection === 'production')
    ))
  )
}

function encodeStatelessResult(payload: StatelessResultPayload, encryption: ResultTokenCipher): string {
  const serialized = Buffer.from(JSON.stringify(payload), 'utf8')
  // Deterministic per immutable checkout result: retries for the same attempt
  // return the same token instead of creating multiple active result links.
  // The IV is HMAC-derived from the full payload, so different plaintexts do
  // not reuse an IV under the same key.
  const iv = createHmac('sha256', encryption.key)
    .update(encryption.version === TOKEN_VERSION ? 'gridex.website-result.iv.v1\0' : 'gridex.website-result.iv.v2\0')
    .update(serialized)
    .digest()
    .subarray(0, 12)
  const cipher = createCipheriv('aes-256-gcm', encryption.key, iv)
  cipher.setAAD(resultTokenAad(encryption.version))
  const compressed = deflateRawSync(serialized)
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    encryption.version,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.')
}

function decodeStatelessResult(parts: string[], version: ResultTokenVersion, key: Buffer): WebsiteApplicationResultReadState {
  try {
    const iv = Buffer.from(parts[1], 'base64url')
    const ciphertext = Buffer.from(parts[2], 'base64url')
    const tag = Buffer.from(parts[3], 'base64url')
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
      return { status: 'invalid', result: null, source: null, expiresAt: null }
    }

    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(resultTokenAad(version))
    decipher.setAuthTag(tag)
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    const parsed = JSON.parse(inflateRawSync(compressed).toString('utf8')) as Partial<StatelessResultPayload>
    const expiresAt = typeof parsed.expiresAt === 'string' ? parsed.expiresAt : null

    if (
      parsed.version !== 1 ||
      typeof parsed.issuedAt !== 'string' ||
      !expiresAt ||
      Number.isNaN(Date.parse(expiresAt)) ||
      typeof parsed.submissionAttemptId !== 'string' ||
      !(parsed.userId === null || typeof parsed.userId === 'string') ||
      !validPublicResult(parsed.result)
    ) {
      return { status: 'invalid', result: null, source: null, expiresAt }
    }

    if (Date.parse(expiresAt) <= Date.now()) {
      return { status: 'expired', result: null, source: null, expiresAt }
    }

    return {
      status: 'verified',
      result: parsed.result,
      source: 'stateless',
      expiresAt,
      submissionAttemptId: parsed.submissionAttemptId,
      userId: parsed.userId ?? null,
    }
  } catch {
    return { status: 'invalid', result: null, source: null, expiresAt: null }
  }
}

function readStatelessResult(token: string, version: ResultTokenVersion): WebsiteApplicationResultReadState {
  const legacy = version === TOKEN_VERSION ? configuredResultTokenSecret() : null
  const keys = version === TOKEN_VERSION
    ? legacy ? [legacyResultKey(legacy)] : []
    : (websiteServerSigningKeyring('application-result')?.verification ?? []).map(({ key }) => Buffer.from(key, 'base64url'))
  const parts = token.split('.')
  for (const key of keys) {
    const decoded = decodeStatelessResult(parts, version, key)
    if (decoded.status !== 'invalid') return decoded
  }
  return { status: 'invalid', result: null, source: null, expiresAt: null }
}

export function isWebsiteApplicationResultTokenShape(token: string | null | undefined): boolean {
  const normalized = token?.trim() ?? ''
  if (!normalized || normalized.length > MAX_TOKEN_LENGTH) return false
  if (normalized.startsWith(`${TOKEN_VERSION}.`) || normalized.startsWith(`${CHECKOUT_KEY_TOKEN_VERSION}.`)) {
    return /^wr[12]\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/.test(normalized)
  }
  return /^[A-Za-z0-9_-]{32,160}$/.test(normalized)
}

export async function createWebsiteApplicationResult(input: {
  submissionAttemptId: string
  userId: string | null
  receivedAt?: string
  result: WebsiteApplicationPublicResult
}): Promise<string> {
  if (!validPublicResult(input.result)) {
    throw new Error('Website result cannot be created from an unverified OPS application result.')
  }

  // Keep the original receipt's time on ordinary retries. A newly issued
  // link still needs time to be usable when the underlying evidence is older.
  const evidenceAt = input.result.signedAt ?? input.receivedAt
  if (!evidenceAt || Number.isNaN(Date.parse(evidenceAt))) {
    throw new Error('Website result requires a valid signed or received timestamp.')
  }
  const signedOrReceivedAt = Date.parse(evidenceAt)
  const now = Date.now()
  const issuedAt = new Date(signedOrReceivedAt + RESULT_TTL_MS > now ? signedOrReceivedAt : now)
  const expiresAt = new Date(issuedAt.getTime() + RESULT_TTL_MS).toISOString()
  const encryption = activeResultCipher()
  const token = encryption
    ? encodeStatelessResult({
        version: 1,
        issuedAt: issuedAt.toISOString(),
        expiresAt,
        submissionAttemptId: input.submissionAttemptId,
        userId: input.userId,
        result: input.result,
      }, encryption)
    : createOpaqueResultToken()

  try {
    const { error } = await serviceClient().from('website_application_results').upsert(
      [{
        token_hash: tokenHash(token),
        submission_attempt_id: input.submissionAttemptId,
        user_id: input.userId,
        public_result: input.result,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      }],
      { onConflict: 'submission_attempt_id', defaultToNull: false },
    )
    if (error) throw new Error(error.message)
  } catch (error) {
    if (encryption) {
      // OPS has already committed the business transaction. A configured
      // encrypted token remains independently verifiable, while reconciliation
      // can restore the database projection later.
      console.error('[website signup] durable result row upsert failed; using verified stateless result token', error)
      return token
    }

    console.error('[website signup] durable result row upsert failed and no receipt encryption key is configured', error)
    throw new Error('Website result storage is unavailable.')
  }

  return token
}

type ReceiptRecovery =
  | { kind: 'receipt'; token: string }
  | { kind: 'received'; applicationNumber: string }

// This endpoint only confirms receipt. It cannot issue a signed result or advance checkout.
async function lookupApplicationReceipt(attempt: NonNullable<Awaited<ReturnType<
  typeof import('./submissionStore').confirmedReceiptAttempt
>>>): Promise<ReceiptRecovery | null> {
  const { opsRequest, recordValue } = await import('@/lib/ops/client/core')
  const { isOpsError } = await import('@/lib/ops/errors')
  try {
    const { status, payload } = await opsRequest('/api/v1/website/application-receipts/lookup', {
      method: 'POST',
      body: JSON.stringify(attempt.lookup),
    })
    const envelope = recordValue(payload)
    const data = recordValue(envelope?.data)
    const number = data?.application_number
    if (status !== 200 || typeof envelope?.request_id !== 'string' || !envelope.request_id.trim() ||
        typeof number !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(number) ||
        (attempt.applicationNumber && number !== attempt.applicationNumber)) return null
    return { kind: 'received', applicationNumber: number }
  } catch (error) {
    if (isOpsError(error) && error.status === 404) return null
    throw error
  }
}

export async function recoverWebsiteApplicationReceipt(input: {
  submissionAttemptId: string
  userId: string
}): Promise<ReceiptRecovery | null> {
  if (!checkoutAttemptPattern.test(input.submissionAttemptId) || !input.userId) return null
  const { confirmedReceiptAttempt } = await import('./submissionStore')
  const attempt = await confirmedReceiptAttempt(input.submissionAttemptId, input.userId)
  if (!attempt) return null
  if (!attempt.applicationNumber) return lookupApplicationReceipt(attempt)
  const { data, error } = await serviceClient()
    .from('website_application_results')
    .select('submission_attempt_id,user_id,public_result,expires_at')
    .eq('submission_attempt_id', input.submissionAttemptId)
    .eq('user_id', input.userId)
    .maybeSingle<StoredResultRow>()
  if (error) throw new Error('Website result recovery storage is unavailable.')
  if (!data) return lookupApplicationReceipt(attempt)
  const encryption = activeResultCipher()
  if (!encryption || data.user_id !== input.userId || data.submission_attempt_id !== input.submissionAttemptId ||
      !validPublicResult(data.public_result) || data.public_result.applicationNumber !== attempt.applicationNumber) return null

  const expiresAt = Date.parse(data.expires_at)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
  const token = encodeStatelessResult({
    version: 1,
    issuedAt: new Date(expiresAt - RESULT_TTL_MS).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    submissionAttemptId: input.submissionAttemptId,
    userId: input.userId,
    result: data.public_result,
  }, encryption)
  return isWebsiteApplicationResultTokenShape(token) ? { kind: 'receipt', token } : null
}

export async function readWebsiteApplicationResultState(
  token: string | null | undefined,
): Promise<WebsiteApplicationResultReadState> {
  const normalized = token?.trim() ?? ''
  if (!normalized) return { status: 'missing', result: null, source: null, expiresAt: null }
  if (!isWebsiteApplicationResultTokenShape(normalized)) {
    return { status: 'invalid', result: null, source: null, expiresAt: null }
  }

  if (normalized.startsWith(`${TOKEN_VERSION}.`) || normalized.startsWith(`${CHECKOUT_KEY_TOKEN_VERSION}.`)) {
    const version = normalized.startsWith(`${TOKEN_VERSION}.`) ? TOKEN_VERSION : CHECKOUT_KEY_TOKEN_VERSION
    const decoded = readStatelessResult(normalized, version)
    if (decoded.status !== 'verified') return decoded

    // The signed token is the customer-facing source of truth after OPS success.
    // Recreate missing projections without changing an existing receipt.
    try {
      const { error } = await serviceClient().from('website_application_results').upsert(
        [{
          token_hash: tokenHash(normalized),
          submission_attempt_id: decoded.submissionAttemptId,
          user_id: decoded.userId ?? null,
          public_result: decoded.result,
          expires_at: decoded.expiresAt,
          updated_at: new Date().toISOString(),
        }],
        { onConflict: 'submission_attempt_id', ignoreDuplicates: true, defaultToNull: false },
      )
      if (error) throw new Error(error.message)
    } catch (error) {
      console.error('[website signup] stateless result projection repair failed', error)
    }

    return decoded
  }

  try {
    const { data, error } = await serviceClient()
      .from('website_application_result_links')
      .select('public_result,expires_at,submission_attempt_id,user_id')
      .eq('token_hash', tokenHash(normalized))
      .maybeSingle<StoredResultRow>()
    if (error) throw new Error(error.message)
    if (!data) return { status: 'invalid', result: null, source: null, expiresAt: null }
    if (Date.parse(data.expires_at) <= Date.now()) {
      return { status: 'expired', result: null, source: null, expiresAt: data.expires_at }
    }
    if (!validPublicResult(data.public_result)) {
      return { status: 'invalid', result: null, source: null, expiresAt: data.expires_at }
    }
    return {
      status: 'verified',
      result: data.public_result,
      source: 'database',
      expiresAt: data.expires_at,
      submissionAttemptId: data.submission_attempt_id ?? undefined,
      userId: data.user_id,
    }
  } catch (error) {
    console.error('[website signup] result token database read failed', error)
    return { status: 'storage_error', result: null, source: null, expiresAt: null }
  }
}

export async function readWebsiteApplicationResult(
  token: string | null | undefined,
): Promise<WebsiteApplicationPublicResult | null> {
  const state = await readWebsiteApplicationResultState(token)
  return state.status === 'verified' ? state.result : null
}
