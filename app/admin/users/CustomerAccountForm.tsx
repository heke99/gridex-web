import { getAdminContext } from '@/lib/admin/getAdminContext'
import { canManageCustomers, loadCustomerAccountIds } from '@/lib/admin/accountAccess'
import { supabaseService } from '@/lib/supabase/service'
import { CreateAccount, ManageAccount } from './AccountForm'

async function canWriteCustomers() {
  const viewer = await getAdminContext()
  return viewer.permissions.includes('admin.access') && canManageCustomers(viewer)
}

export default async function CustomerAccountForm() {
  if (!await canWriteCustomers()) return null
  return <details className="rounded-3xl border border-white/10 bg-white/5 p-5">
    <summary className="cursor-pointer text-lg font-semibold text-cyan-200">Skapa kundkonto</summary>
    <p id="skapa-kund" className="scroll-mt-32 my-4 text-sm text-white/65">Kontot får tillgång till Mina sidor. Elavtal och laddabonnemang tecknas separat.</p>
    <CreateAccount scope="customer"/>
  </details>
}

export async function CustomerAccountControls({userId}: {userId:string}) {
  if (!await canWriteCustomers()) return null
  if (!(await loadCustomerAccountIds(supabaseService, userId)).has(userId)) return null
  const {data, error} = await supabaseService.from('user_profiles').select('user_status').eq('id',userId).maybeSingle()
  if (error) return <p role="alert">Kontostatus kunde inte hämtas.</p>
  const active = data?.user_status !== 'inactive'
  return <details className="rounded-3xl border border-white/10 bg-white/5 p-5">
    <summary className="cursor-pointer font-semibold">Hantera kundkonto · {active ? 'Aktivt' : 'Inaktivt'}</summary>
    <ManageAccount scope="customer" userId={userId} active={active}/>
  </details>
}
