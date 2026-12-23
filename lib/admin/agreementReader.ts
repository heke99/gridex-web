import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import type { AdminContext } from './getAdminContext'
import { activeSuperAdmin } from './paymentEvents'
import { AGREEMENT_EXPORT_LIMIT } from './agreementExport'

// Callers must first run the page/action guard. This module never returns a
// database client or accepts caller-supplied tables or column projections.
async function source(ctx: AdminContext) {
  return await activeSuperAdmin(ctx) ? supabaseService : ctx.supabase
}

export const PAGE_SIZE = 25
export const CSV_COLUMNS = ['created_at', 'status', 'customer_number', 'agreement_reference', 'email'] as const
export type ExportRow = Record<(typeof CSV_COLUMNS)[number], string | null> & { id: string }
const listFields = [
  'user_id', 'first_name', 'last_name', 'contract_slug', 'sign_method', 'email_signed_at',
  'bankid_completed_at', 'activated_at', 'welcome_email_sent_at', 'contract_pdf_path',
] as const
const detailFields = ['phone', 'address', 'street', 'postal_code', 'city', 'personal_number_masked'] as const
const listColumns = ['id', ...CSV_COLUMNS, ...listFields].join(',')
export type AgreementRow = ExportRow & Record<(typeof listFields)[number], string | null>
type AgreementDetail = AgreementRow & Record<(typeof detailFields)[number], string | null>
type Acceptance = {
  id: string
  document_slug: string | null
  document_version: string | null
  accepted_at: string | null
  document_hash: string | null
}
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function listAgreements(ctx: AdminContext, search: string, page: number) {
  const db = await source(ctx)
  let query = db.from('contract_agreements').select(listColumns, { count: 'exact' })
    .order('created_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false })

  // Quote each term for PostgREST and escape LIKE wildcards. Separate terms
  // match across columns, so a first and last name can be searched together.
  const fields = ['first_name', 'last_name', 'email', 'customer_number', 'agreement_reference', 'contract_slug']
  for (const word of search.split(/\s+/).filter(Boolean)) {
    const term = word.replace(/[\\%_*]/g, '\\$&').replace(/["\\]/g, '\\$&')
    query = query.or(fields.map(field => `${field}.ilike."%${term}%"`).join(','))
  }
  const start = (page - 1) * PAGE_SIZE
  const { data, error, count } = await query.range(start, start + PAGE_SIZE - 1).returns<AgreementRow[]>()
  if (error || !data || count === null) throw new Error('Elavtalen kunde inte hämtas.')
  return { rows: data, total: count }
}

export async function readAgreement(ctx: AdminContext, id: string) {
  if (!uuid.test(id)) return null
  const db = await source(ctx)
  const { data: agreement, error } = await db.from('contract_agreements')
    .select([listColumns, ...detailFields].join(',')).eq('id', id).maybeSingle<AgreementDetail>()
  if (error) throw new Error('Elavtalet kunde inte hämtas.')
  if (!agreement) return null
  const legal = await db.from('legal_acceptances')
    .select('id,document_slug,document_version,accepted_at,document_hash')
    .eq('agreement_id', agreement.id).order('accepted_at', { ascending: false }).returns<Acceptance[]>()
  return { agreement, acceptances: legal.error ? null : legal.data }
}

// The local PDF generator writes exactly <agreement UUID>.pdf. Other paths
// belong to a different archive and must not be used for a storage lookup.
export function hasLocalPdf(agreement: { id: string; contract_pdf_path: string | null }) {
  return uuid.test(agreement.id) && agreement.contract_pdf_path === `${agreement.id}.pdf`
}

export async function readAgreementPdf(ctx: AdminContext, id: string) {
  if (!uuid.test(id) || !ctx.permissions.includes('admin.access')) return null
  const db = await source(ctx)
  const { data: agreement, error } = await db.from('contract_agreements')
    .select('id,contract_pdf_path').eq('id', id)
    .maybeSingle<{ id: string; contract_pdf_path: string | null }>()
  if (error) throw new Error('Elavtalet kunde inte hämtas.')
  if (!agreement || !hasLocalPdf(agreement)) return null
  const result = await db.storage.from(process.env.CONTRACTS_BUCKET || 'contract-docs').download(`${agreement.id}.pdf`)
  return result.error ? null : result.data
}

export async function readAgreementExport(ctx: AdminContext) {
  const db = await source(ctx)
  const rows: ExportRow[] = []
  let cursor: ExportRow | undefined
  while (rows.length <= AGREEMENT_EXPORT_LIMIT) {
    const limit = Math.min(500, AGREEMENT_EXPORT_LIMIT + 1 - rows.length)
    let query = db.from('contract_agreements')
      .select(`id,${CSV_COLUMNS.join(',')}`)
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .limit(limit)
    if (cursor) {
      query = cursor.created_at === null
        ? query.is('created_at', null).lt('id', cursor.id)
        : query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id}),created_at.is.null`)
    }
    const { data, error } = await query.returns<ExportRow[]>()
    if (error || !data) throw new Error('Exporten kunde inte hämtas.')
    if (!data.length) break
    rows.push(...data)
    cursor = data.at(-1)
  }
  return { rows: rows.slice(0, AGREEMENT_EXPORT_LIMIT), truncated: rows.length > AGREEMENT_EXPORT_LIMIT }
}
