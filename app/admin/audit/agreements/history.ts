import type { AdminContext } from '@/lib/admin/getAdminContext'
import { canOperate } from '@/lib/admin/operationsAccess'
import { activeSuperAdmin } from '@/lib/admin/paymentEvents'
import { supabaseService } from '@/lib/supabase/service'

type Acceptance = {
  id: string
  agreement_id: string | null
  user_id: string | null
  document_slug: string | null
  document_version: string | null
  accepted_at: string | null
}

type Agreement = {
  id: string
  user_id: string | null
  first_name: string | null
  last_name: string | null
  sign_method: string | null
  status: string | null
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

// These tables have no database relationship. Match only a referenced agreement
// that is visible to this reader and, where both are known, has the same owner.
export async function readAgreementHistory(ctx: AdminContext) {
  if (!ctx.userId || !canOperate(ctx,'audit')) throw new Error('Forbidden')
  const db = await activeSuperAdmin(ctx) ? supabaseService : ctx.supabase
  const {data,error} = await db.from('legal_acceptances')
    .select('id,user_id,agreement_id,document_slug,document_version,accepted_at')
    .order('accepted_at',{ascending:false,nullsFirst:false}).order('id',{ascending:false})
    .limit(200).returns<Acceptance[]>()
  if (error || !data) return null

  const ids = [...new Set(data.flatMap(row => row.agreement_id && uuid.test(row.agreement_id) ? [row.agreement_id] : []))]
  const matches = new Map<string,Agreement>()
  let partial = false
  for (let i=0; i<ids.length; i+=80) {
    const agreements = await db.from('contract_agreements')
      .select('id,user_id,first_name,last_name,sign_method,status')
      .in('id',ids.slice(i,i+80)).returns<Agreement[]>()
    if (agreements.error || !agreements.data) {
      partial = true
      continue
    }
    for (const agreement of agreements.data) matches.set(agreement.id,agreement)
  }

  return {partial, rows:data.map(row => {
    const match = row.agreement_id ? matches.get(row.agreement_id) : undefined
    const agreement = match && (!row.user_id || !match.user_id || row.user_id === match.user_id) ? match : null
    return {row,agreement}
  })}
}
