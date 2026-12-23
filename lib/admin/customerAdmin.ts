import { loadCustomerAccountIds } from '@/lib/admin/accountAccess'
import { supabaseService } from '@/lib/supabase/service'

export type CustomerAdminAgreement = {
  id: string
  user_id: string | null
  contract_slug: string | null
  customer_number?: string | null
  agreement_reference?: string | null
  portalOnly?: boolean
  signed_at?: string | null
  ends_at?: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  personal_number: string | null
  phone: string | null
  status: string | null
  sign_method: string | null
  created_at: string
  email_signed_at: string | null
  bankid_completed_at: string | null
  activated_at: string | null
}

export type CustomerAdminProfile = {
  user_id: string
  email: string | null
  first_name: string | null
  last_name: string | null
  full_name: string | null
  phone: string | null
  onboarding_state: string | null
  created_at: string | null
  customer_number: string | null
  company_name: string | null
}

export type CustomerAdminAcceptance = {
  id: string
  agreement_id: string
  type?: string | null
  acceptance_type?: string | null
  kind?: string | null
  category?: string | null
  version?: string | null
  document_hash?: string | null
  accepted_at: string
  ip_address?: string | null
  user_agent?: string | null
}

export type CustomerDocument = {
  id: string
  user_id: string
  agreement_id: string | null
  document_type: string
  title: string | null
  file_name: string | null
  created_at: string
}

export type CustomerActivityEvent = {
  id: string
  user_id: string
  agreement_id: string | null
  event_type: string
  event_at: string
  summary: string | null
}

export type CustomerAdminCard = {
  userId: string
  email: string | null
  fullName: string
  firstName: string | null
  lastName: string | null
  phone: string | null
  personalNumber: string | null
  onboardingState: string | null
  createdAt: string | null
  customerNumber: string | null
  companyName: string | null
  userStatus: string | null
  agreementsCount: number
  documentsCount: number
  activeAgreementsCount: number
  signedAgreementsCount: number
  latestAgreementCreatedAt: string | null
  latestAgreementId: string | null
  latestAgreementStatus: string | null
  latestContractSlug: string | null
  latestSignedAt: string | null
  latestActivatedAt: string | null
  latestAcceptedTermsAt: string | null
  latestAcceptedPrivacyAt: string | null
  latestAcceptedCookiesAt: string | null
}

export type CustomerAdminOverview = {
  cards: CustomerAdminCard[]
  totalCustomers: number
  activeCustomers: number
  signedCustomers: number
  customersWithDocuments: number
  matches: number
  page: number
  pages: number
}

export type CustomerAdminDetail = {
  card: CustomerAdminCard | null
  profile: CustomerAdminProfile | null
  agreements: CustomerAdminAgreement[]
  acceptancesByAgreementId: Record<string, CustomerAdminAcceptance[]>
  documents: CustomerDocument[]
  activity: CustomerActivityEvent[]
}

function toFullName(parts: Array<string | null | undefined>, fallback = 'Okänd kund') {
  const joined = parts.filter(Boolean).join(' ').trim()
  return joined || fallback
}

function acceptanceTypeOf(
  acceptance: Pick<CustomerAdminAcceptance, 'type' | 'acceptance_type' | 'kind' | 'category'>
) {
  return (
    acceptance.type ??
    acceptance.acceptance_type ??
    acceptance.kind ??
    acceptance.category ??
    'acceptance'
  )
}

function signedAtOf(agreement: CustomerAdminAgreement) {
  return agreement.signed_at ?? agreement.bankid_completed_at ?? agreement.email_signed_at ?? null
}

function cmpDesc(a: string | null | undefined, b: string | null | undefined) {
  const av = a ?? ''
  const bv = b ?? ''
  if (av === bv) return 0
  return av > bv ? -1 : 1
}

type UserProfile = { id: string; email: string | null; full_name: string | null; user_status: string | null; created_at: string }
type PortalContract = {
  id: string; user_id: string; agreement_id: string | null; contract_slug: string | null
  contract_name: string | null; contract_external_ref: string | null; status: string
  created_at: string; activated_at: string | null; signed_at: string | null; ends_at: string | null
}

// The service client bypasses RLS. Restrict every read to previously classified
// customer IDs, including accounts which have not yet finished registration.
async function scopedRows<T>(table: string, columns: string, ids: string[], key = 'user_id', optional = false, personalNumbers?: string[]): Promise<T[]> {
  const rows: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100)
    for (let offset = 0; ; ) {
      const request = supabaseService.from(table).select(columns,{count:'exact'}).in(key, batch)
      if (personalNumbers) request.in('personal_number',personalNumbers)
      const { data, error, count } = await request.order(table === 'customer_profiles' ? 'user_id' : 'id').range(offset, offset + 499).returns<T[]>()
      if (error) {
        // Some installations do not have the legacy document or event tables.
        if (optional && (error.code === '42P01' || error.code === 'PGRST205')) return []
        throw new Error('Kunde inte läsa kunduppgifter')
      }
      rows.push(...(data ?? []))
      if (!data?.length) break
      offset += data.length
      if (count !== null && offset >= count) break
    }
  }
  return rows
}

async function customerData(ids: string[], detail = false, query = '') {
  const phone = detail || /^[+0-9 ()-]+$/.test(query) ? ',phone' : ''
  const [profiles, users, legacy, links, documents] = await Promise.all([
    scopedRows<CustomerAdminProfile>('customer_profiles',
      'user_id,email,first_name,last_name,full_name,created_at,customer_number,company_name' + phone
      + (detail ? ',onboarding_state' : ''),ids),
    scopedRows<UserProfile>('user_profiles','id,email,full_name,user_status,created_at',ids,'id'),
    scopedRows<CustomerAdminAgreement>('contract_agreements',
      'id,user_id,contract_slug,first_name,last_name,email,status,created_at,email_signed_at,bankid_completed_at,activated_at,customer_number,agreement_reference'
      + phone + (detail ? ',sign_method,personal_number' : ''),ids,'user_id',true),
    scopedRows<PortalContract>('customer_contract_portal_links',
      'id,user_id,agreement_id,contract_name,contract_slug,contract_external_ref,status,created_at,signed_at,activated_at,ends_at',ids),
    scopedRows<CustomerDocument>('customer_documents',detail
      ? 'id,user_id,agreement_id,document_type,title,file_name,created_at' : 'id,user_id',ids,'user_id',true),
  ])
  const agreements = [...legacy]
  const local = new Map(legacy.map(item => [item.id, item]))
  for (const link of links) {
    const original = link.agreement_id && local.get(link.agreement_id)
    if (original && original.user_id === link.user_id) {
      original.status = link.status || original.status
      original.signed_at = link.signed_at
      original.activated_at = link.activated_at ?? original.activated_at
      original.ends_at = link.ends_at
      original.agreement_reference ??= link.contract_external_ref
      continue
    }
    // A portal projection is not a local agreement ID and must never link to an unrelated record.
    agreements.push({
      id: link.id, user_id: link.user_id, portalOnly: true, contract_slug: link.contract_name || link.contract_slug,
      status: link.status, signed_at: link.signed_at, activated_at: link.activated_at, ends_at: link.ends_at,
      agreement_reference: link.contract_external_ref, created_at: link.created_at, sign_method: null,
      email_signed_at: null, bankid_completed_at: null, first_name: null, last_name: null, email: null,
      personal_number: null, phone: null,
    })
  }
  agreements.sort((a,b) => cmpDesc(a.created_at,b.created_at))
  return { profiles, users, agreements, documents }
}

function latest(dates: (string | null | undefined)[]) {
  return dates.filter((value): value is string => !!value).sort(cmpDesc)[0] ?? null
}

function customerCard(userId: string, profile: CustomerAdminProfile | undefined, user: UserProfile | undefined,
  agreements: CustomerAdminAgreement[], documentsCount: number, acceptances: CustomerAdminAcceptance[] = []): CustomerAdminCard {
  const newest = agreements[0]
  const contact = agreements.find(item => item.first_name || item.last_name)
  const fullName = profile?.full_name?.trim() || toFullName([profile?.first_name, profile?.last_name], '')
    || user?.full_name?.trim() || toFullName([contact?.first_name, contact?.last_name], '')
    || profile?.company_name?.trim() || 'Kund utan namn'
  const accepted = (...keys: string[]) => latest(acceptances.filter(item => keys.includes(acceptanceTypeOf(item))).map(item => item.accepted_at))
  return {
    userId, fullName,
    customerNumber: profile?.customer_number || agreements.find(item => item.customer_number)?.customer_number || null,
    companyName: profile?.company_name ?? null,
    userStatus: user?.user_status ?? null,
    email: user?.email || profile?.email || agreements.find(item => item.email)?.email || null,
    firstName: profile?.first_name ?? contact?.first_name ?? null,
    lastName: profile?.last_name ?? contact?.last_name ?? null,
    phone: profile?.phone || agreements.find(item => item.phone)?.phone || null,
    personalNumber: agreements.find(item => item.personal_number)?.personal_number ?? null,
    onboardingState: profile?.onboarding_state ?? null,
    createdAt: profile?.created_at ?? user?.created_at ?? newest?.created_at ?? null,
    agreementsCount: agreements.length, documentsCount,
    activeAgreementsCount: agreements.filter(item => {
      if (item.ends_at && Date.parse(item.ends_at) <= Date.now()) return false
      if (['terminated','cancelled','expired','rejected_or_cancelled','ended','revoked'].includes(item.status ?? '')) return false
      return !!item.activated_at || ['active','active_customer'].includes(item.status ?? '')
    }).length,
    signedAgreementsCount: agreements.filter(item => signedAtOf(item)).length,
    latestAgreementCreatedAt: newest?.created_at ?? null,
    latestAgreementId: newest?.portalOnly ? null : newest?.id ?? null,
    latestAgreementStatus: newest?.status ?? null,
    latestContractSlug: newest?.contract_slug ?? null,
    latestSignedAt: latest(agreements.map(signedAtOf)),
    latestActivatedAt: latest(agreements.map(item => item.activated_at)),
    latestAcceptedTermsAt: accepted('terms','agreement_terms'),
    latestAcceptedPrivacyAt: accepted('privacy','privacy_policy'),
    latestAcceptedCookiesAt: accepted('cookies','cookie_policy'),
  }
}

function matchesCustomer(card: CustomerAdminCard, agreements: CustomerAdminAgreement[], query: string) {
  if (!query) return true
  const fields = [card.userId,card.fullName,card.companyName,card.customerNumber,card.email,card.phone,
    ...agreements.flatMap(a => [a.id,a.customer_number,a.agreement_reference,a.contract_slug,a.email,a.phone])]
  const digits = /^[+\d\s()-]+$/.test(query) ? query.replace(/\D/g,'') : ''
  return fields.some(field => field && (field.toLocaleLowerCase('sv-SE').includes(query)
    || (digits && /^[+\d\s()-]+$/.test(field) && field.replace(/\D/g,'').includes(digits))))
}

export const customerFilters = ['all','active','signed','documents'] as const
export type CustomerFilter = typeof customerFilters[number]
export const customerPageSize = 25

export async function getCustomerAdminOverview(query = '', requestedPage = 1, filter: CustomerFilter = 'all'): Promise<CustomerAdminOverview> {
  const ids = [...await loadCustomerAccountIds(supabaseService)]
  const normalized = query.trim().replace(/\s+/g,' ').toLocaleLowerCase('sv-SE')
  // Only an exact lookup of a full number is allowed. The list never reads the numbers themselves.
  const digits = normalized.replace(/\s/g,'').match(/^(\d{6}|\d{8})[-+]?(\d{4})$/)
  const [data, personalMatches] = await Promise.all([
    customerData(ids,false,normalized),
    digits ? scopedRows<{user_id:string}>('contract_agreements','user_id',ids,'user_id',true,
      ['','-','+'].map(separator => digits[1] + separator + digits[2])) : [],
  ])
  const matchedIds = new Set(personalMatches.map(item => item.user_id))
  const { profiles, users, agreements, documents } = data
  const byId = new Map(profiles.map(row => [row.user_id,row]))
  const byAccount = new Map(users.map(row => [row.id,row]))
  const contracts = new Map<string, CustomerAdminAgreement[]>()
  for (const item of agreements) {
    if (!item.user_id) continue
    const list = contracts.get(item.user_id) ?? []
    list.push(item)
    contracts.set(item.user_id,list)
  }
  const counts = new Map<string, number>()
  for (const doc of documents) counts.set(doc.user_id, (counts.get(doc.user_id) ?? 0) + 1)
  const customers = ids.map(id => customerCard(id,byId.get(id),byAccount.get(id),contracts.get(id) ?? [],counts.get(id) ?? 0))
    .filter(card => matchedIds.has(card.userId) || matchesCustomer(card,contracts.get(card.userId) ?? [],normalized))
  const selected = customers.filter(card => filter === 'all' || (filter === 'active' ? card.activeAgreementsCount
    : filter === 'signed' ? card.signedAgreementsCount : card.documentsCount))
  selected.sort((a,b) => cmpDesc(a.latestAgreementCreatedAt ?? a.createdAt,b.latestAgreementCreatedAt ?? b.createdAt)
    || a.userId.localeCompare(b.userId))
  const pages = Math.max(1,Math.ceil(selected.length/customerPageSize))
  const page = Math.max(1, Math.min(Number.isSafeInteger(requestedPage) ? requestedPage : 1,pages))
  return {
    cards:selected.slice((page-1)*customerPageSize,page*customerPageSize), matches: selected.length, page, pages,
    totalCustomers: customers.length,
    activeCustomers: customers.filter(item => item.activeAgreementsCount).length,
    signedCustomers: customers.filter(item => item.signedAgreementsCount).length,
    customersWithDocuments: customers.filter(item => item.documentsCount).length,
  }
}

export async function getCustomerAdminDetail(userId: string): Promise<CustomerAdminDetail> {
  const missing = {card:null,profile:null,agreements:[],acceptancesByAgreementId:{},documents:[],activity:[]}
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(userId)
    || !(await loadCustomerAccountIds(supabaseService,userId)).has(userId)) return missing
  const { profiles, users, agreements, documents } = await customerData([userId],true)
  const localIds = agreements.filter(item => !item.portalOnly).map(item => item.id)
  const [acceptances, activity] = await Promise.all([
    scopedRows<CustomerAdminAcceptance>('legal_acceptances','*',localIds,'agreement_id',true),
    scopedRows<CustomerActivityEvent>('customer_activity_events','id,user_id,agreement_id,event_type,event_at,summary',[userId],'user_id',true),
  ])
  const acceptancesByAgreementId: Record<string, CustomerAdminAcceptance[]> = {}
  for (const item of acceptances.sort((a,b) => cmpDesc(a.accepted_at,b.accepted_at))) {
    (acceptancesByAgreementId[item.agreement_id] ??= []).push(item)
  }
  return {
    card:customerCard(userId,profiles[0],users[0],agreements,documents.length,acceptances),
    profile:profiles[0] ?? null, agreements, acceptancesByAgreementId,
    documents:documents.sort((a,b) => cmpDesc(a.created_at,b.created_at)),
    activity:activity.sort((a,b) => cmpDesc(a.event_at,b.event_at)).slice(0,500),
  }
}
