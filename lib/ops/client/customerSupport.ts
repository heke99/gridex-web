import { OpsError } from '@/lib/ops/errors'
import type { components, paths } from '@/lib/ops/generated/customer-portal-api'
import { opsCustomerFetch, opsCustomerFetchResponse, type OpsPortalIdentity } from './portal'
import { isSupportAttachmentType, MAX_SUPPORT_ATTACHMENT_BYTES } from '../../support/attachmentRules'

export type OpsCustomerSupportCase = components['schemas']['CustomerSupportCase']
export type OpsCustomerSupportCaseDetail = components['schemas']['CustomerSupportCaseDetail']
export type OpsCustomerSupportMessage = components['schemas']['CustomerSupportMessage']
export type OpsCustomerSupportCaseCreateInput = Pick<
  components['schemas']['CustomerSupportCaseCreateRequest'],
  'title' | 'message' | 'category'
>
export type OpsCustomerSupportMessageCreateInput = Pick<
  components['schemas']['CustomerSupportMessageCreateRequest'],
  'message'
>
export type OpsCustomerSupportCaseListResponse = paths['/api/v1/customer/support/cases']['get']['responses']['200']['content']['application/json']
export type OpsCustomerSupportCaseResponse = paths['/api/v1/customer/support/cases']['post']['responses']['201']['content']['application/json']
export type OpsCustomerSupportCaseDetailResponse = paths['/api/v1/customer/support/cases/{reference}']['get']['responses']['200']['content']['application/json']
export type OpsCustomerSupportMessageListResponse = paths['/api/v1/customer/support/cases/{reference}/messages']['get']['responses']['200']['content']['application/json']
export type OpsCustomerSupportMessageResponse = paths['/api/v1/customer/support/cases/{reference}/messages']['post']['responses']['201']['content']['application/json']

export type OpsCustomerSupportCaseListQuery = { limit?: number; cursor?: string }

const CASES_PATH = '/api/v1/customer/support/cases'
// Public references and retry keys use the frozen Customer Portal contract.
const PUBLIC_REFERENCE = /^[a-z][a-z0-9_]{1,31}_[A-Za-z0-9_-]{20,64}$/
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:+~-]{8,200}$/

export function validSupportReference(reference: unknown): reference is string {
  return typeof reference === 'string' && PUBLIC_REFERENCE.test(reference)
}

export type OpsCustomerSupportAttachment = components['schemas']['CustomerSupportAttachment']
type AttachmentListResponse = paths['/api/v1/customer/support/cases/{reference}/attachments']['get']['responses']['200']['content']['application/json']
type AttachmentResponse = paths['/api/v1/customer/support/cases/{reference}/attachments']['post']['responses']['201']['content']['application/json']

async function readSupportCasePage<T extends { data: unknown[] }>(
  identity: OpsPortalIdentity,
  reference: string,
  section: 'messages' | 'attachments',
  cursor?: string,
  signal?: AbortSignal,
): Promise<T & { nextCursor?: string }> {
  if (cursor !== undefined && (!cursor.trim() || cursor.length > 2048)) {
    throw supportInputError('invalid_customer_support_query', 'cursor')
  }
  const suffix = cursor ? `?${new URLSearchParams({ cursor })}` : ''
  const response = await opsCustomerFetchResponse(`${casePath(reference)}/${section}${suffix}`, identity, signal ? { signal } : undefined)
  return supportContinuation(response.payload as T, response.headers, cursor)
}

function supportContinuation<T extends object>(payload: T, headers: Headers, cursor?: string): T & { nextCursor?: string } {
  const nextCursor = headers.get('x-gridex-next-cursor')
  if (nextCursor !== null && (!nextCursor.trim() || nextCursor.length > 2048 || nextCursor === cursor)) {
    throw new OpsError('Kundärendets sidmarkör kunde inte verifieras.', 502, { code: 'invalid_support_continuation' })
  }
  return nextCursor === null ? payload : { ...payload, nextCursor }
}

export async function listOpsCustomerSupportAttachments(identity: OpsPortalIdentity, reference: string, cursor?: string, signal?: AbortSignal) {
  return readSupportCasePage<AttachmentListResponse>(identity, reference, 'attachments', cursor, signal)
}

export async function uploadOpsCustomerSupportAttachment(identity: OpsPortalIdentity, reference: string,
  bytes: Uint8Array, mimeType: string, fileName: string, key: string): Promise<AttachmentResponse> {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_SUPPORT_ATTACHMENT_BYTES
    || !isSupportAttachmentType(mimeType) || fileName.length > 200 || /[\u0000-\u001f\u007f]/.test(fileName)) {
    throw supportInputError('invalid_customer_support_attachment', 'file')
  }
  const headers = writeHeaders(key)
  headers.set('Content-Type', mimeType); headers.set('X-File-Name', fileName)
  return await opsCustomerFetch(`${casePath(reference)}/attachments`, identity,
    { method: 'POST', headers, body: Buffer.from(bytes) }, 'upload') as AttachmentResponse
}

export async function downloadOpsCustomerSupportAttachment(identity: OpsPortalIdentity, reference: string, attachmentReference: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!PUBLIC_REFERENCE.test(attachmentReference)) throw supportInputError('invalid_customer_support_reference', 'attachment_reference')
  return await opsCustomerFetch(`${casePath(reference)}/attachments/${encodeURIComponent(attachmentReference)}`, identity,
    signal ? { signal } : undefined, 'download') as { bytes: Uint8Array; mimeType: string }
}

function supportInputError(code: string, field: string): OpsError {
  return new OpsError('Ogiltig begäran för kundens supportärende.', 400, {
    code,
    field,
    endpoint: CASES_PATH,
    retryable: false,
  })
}

function requireClosedObject(value: unknown, allowed: readonly string[], code: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw supportInputError(code, 'body')
  }
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) throw supportInputError(code, field)
  }
}

function casePath(reference: string): string {
  if (!validSupportReference(reference)) {
    throw supportInputError('invalid_customer_support_reference', 'case_reference')
  }
  return `${CASES_PATH}/${encodeURIComponent(reference)}`
}

function writeHeaders(idempotencyKey: string): Headers {
  if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw supportInputError('invalid_customer_support_idempotency_key', 'Idempotency-Key')
  }
  return new Headers({ 'Idempotency-Key': idempotencyKey })
}

/** Identity comes from the tenant's verified Auth session, never from form data. */
export async function listOpsCustomerSupportCases(
  identity: OpsPortalIdentity,
  query: OpsCustomerSupportCaseListQuery = {},
  signal?: AbortSignal,
): Promise<OpsCustomerSupportCaseListResponse> {
  requireClosedObject(query, ['limit', 'cursor'], 'invalid_customer_support_query')
  const search = new URLSearchParams()
  if (query.limit !== undefined) {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
      throw supportInputError('invalid_customer_support_query', 'limit')
    }
    search.set('limit', String(query.limit))
  }
  if (query.cursor !== undefined) {
    if (typeof query.cursor !== 'string') throw supportInputError('invalid_customer_support_query', 'cursor')
    search.set('cursor', query.cursor)
  }
  const suffix = search.size ? `?${search}` : ''
  return await opsCustomerFetch(`${CASES_PATH}${suffix}`, identity, signal ? { signal } : undefined) as OpsCustomerSupportCaseListResponse
}

export async function fetchOpsCustomerSupportCase(
  identity: OpsPortalIdentity,
  caseReference: string,
  signal?: AbortSignal,
): Promise<OpsCustomerSupportCaseDetailResponse & { nextCursor?: string }> {
  const response = await opsCustomerFetchResponse(casePath(caseReference), identity, signal ? { signal } : undefined)
  const payload = response.payload as OpsCustomerSupportCaseDetailResponse
  if (payload?.data?.case_reference !== caseReference) {
    throw new OpsError('Kundärendets referens kunde inte verifieras.', 502, { code: 'support_case_reference_mismatch' })
  }
  return supportContinuation(payload, response.headers)
}

export async function listOpsCustomerSupportMessages(
  identity: OpsPortalIdentity,
  caseReference: string,
  cursor?: string,
  signal?: AbortSignal,
) {
  return readSupportCasePage<OpsCustomerSupportMessageListResponse>(identity, caseReference, 'messages', cursor, signal)
}

/** Reuse the same key for retries of the same submitted operation. */
export async function createOpsCustomerSupportCase(
  identity: OpsPortalIdentity,
  input: OpsCustomerSupportCaseCreateInput,
  idempotencyKey: string,
): Promise<OpsCustomerSupportCaseResponse> {
  const headers = writeHeaders(idempotencyKey)
  requireClosedObject(input, ['title', 'message', 'category'], 'invalid_customer_support_request')
  return await opsCustomerFetch(CASES_PATH, identity, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: input.title,
      message: input.message,
      ...(input.category !== undefined ? { category: input.category } : {}),
    }),
  }) as OpsCustomerSupportCaseResponse
}

export async function sendOpsCustomerSupportMessage(
  identity: OpsPortalIdentity,
  caseReference: string,
  input: OpsCustomerSupportMessageCreateInput,
  idempotencyKey: string,
): Promise<OpsCustomerSupportMessageResponse> {
  const path = `${casePath(caseReference)}/messages`
  const headers = writeHeaders(idempotencyKey)
  requireClosedObject(input, ['message'], 'invalid_customer_support_request')
  return await opsCustomerFetch(path, identity, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message: input.message }),
  }) as OpsCustomerSupportMessageResponse
}

export type TerminationReceipt =
  | {status:'available'|'confirmed'; end_date:string}
  | {status:'case'; case_reference:string}
  | {status:'needs_review'|'legacy'}

export async function customerTermination(identity: OpsPortalIdentity, contract: string, facility: string,
  intent: {action:'preview'|'review'} | {action:'confirm';expected_end_date:string}, key: string): Promise<TerminationReceipt> {
  const headers = writeHeaders(key)
  const payload = await opsCustomerFetch('/api/v1/customer/termination', identity, {
    method:'POST', headers, body: JSON.stringify({contract_reference:contract,facility_reference:facility,...intent}),
  }) as {data?:Record<string,unknown>}
  const row=payload?.data
  if (row?.status === 'case' && validSupportReference(row.case_reference) && row.case_reference.startsWith('support_case_')) {
    return {status:'case',case_reference:row.case_reference}
  }
  if (row?.status === 'needs_review' && intent.action === 'preview') return {status:'needs_review'}
  if ((row?.status === 'available' || row?.status === 'confirmed') && typeof row.end_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.end_date) && Number.isFinite(Date.parse(row.end_date)) &&
    new Date(row.end_date).toISOString().slice(0,10) === row.end_date) {
    return {status:row.status,end_date:row.end_date}
  }
  throw new OpsError('Slutdatumet kunde inte verifieras.',502)
}

export async function previewTermination(identity: OpsPortalIdentity, contract: string, facility: string, key: string): Promise<TerminationReceipt> {
  try {
    return await customerTermination(identity,contract,facility,{action:'preview'},key)
  } catch (error) {
    // Only clients without the optional grant may use the previous support workflow.
    if (!(error instanceof OpsError && error.status===403 && error.code==='api_scope_missing')) throw error
  }
  const seen = new Set<string>()
  let cursor: string|undefined
  do {
    const {data,page}=await listOpsCustomerSupportCases(identity,{limit:100,...(cursor?{cursor}:{})})
    const open=data.find(item=>item.status!=='closed' && item.status!=='resolved' &&
      item.title==='Begäran om uppsägning av elavtal' &&
      item.description?.startsWith(`Avtalsreferens ${contract}\nAnläggningsreferens ${facility}\n\n`))
    if(open && validSupportReference(open.case_reference)) return {status:'case',case_reference:open.case_reference}
    if(!page.has_more) return {status:'legacy'}
    if(!page.next_cursor || seen.has(page.next_cursor)) throw new OpsError('Ofullständig ärendehistorik.',502)
    cursor=page.next_cursor
    seen.add(cursor)
  } while(cursor)
  throw new OpsError('Ärendehistoriken kunde inte verifieras.',502)
}
