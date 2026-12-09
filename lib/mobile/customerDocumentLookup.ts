import { customerListPage } from '@/lib/customerPortal/invoicePagination'
import { fetchOpsCustomerResource, type OpsPortalIdentity } from '@/lib/ops/client'
import { OpsError } from '@/lib/ops/errors'
import { record } from './customerDetails'
import { customerDocumentLink } from './customerExtras'

export async function loadCustomerDocumentLink(identity: OpsPortalIdentity, reference: string, origins: readonly string[], version?: string, requestSignal?: AbortSignal, contractReference?: string) {
  const timeout = AbortSignal.timeout(8_000)
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout
  const candidates: Record<string, unknown>[] = []
  const visited = new Set<string>()
  let cursor: string | null = null
  do {
    signal.throwIfAborted()
    // The published document list accepts paging options. Match the requested
    // reference and version within the verified customer's results.
    const query = new URLSearchParams()
    if (cursor) query.set('cursor', cursor)
    const payload = await fetchOpsCustomerResource(identity, 'documents', undefined, query, signal)
    signal.throwIfAborted()
    const data = record(payload).data
    const rows = Array.isArray(data) ? data : record(data).documents
    if (!Array.isArray(rows)) throw new Error('Invalid documents')
    candidates.push(...rows.map(record).filter(row => row.document_reference === reference && (version === undefined || row.version === version)))
    cursor = customerListPage(payload, cursor, 'documents').nextCursor
    if (cursor) {
      if (visited.has(cursor) || visited.size >= 9) throw new OpsError('Dokumentuppslaget kunde inte slutföras.', 503, { code: 'document_lookup_incomplete' })
      visited.add(cursor)
    }
  } while (cursor)
  if (contractReference && (candidates.length !== 1 || candidates[0].contract_reference !== contractReference)) {
    throw new OpsError('Dokumentet kunde inte verifieras för avtalet.', 404, { code: 'customer_document_contract_mismatch' })
  }
  return customerDocumentLink({ data: candidates }, reference, origins, version)
}
