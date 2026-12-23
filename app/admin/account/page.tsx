import { requireAdminPageAccess } from '@/lib/admin/guards'
import { roleLabel } from '../users/roles'
import AccountForms from './AccountForms'

export const dynamic = 'force-dynamic'

export default async function AdminAccountPage() {
  const ctx = await requireAdminPageAccess({ anyOf: ['admin.access'] })
  const { data: profile, error } = await ctx.supabase.from('user_profiles')
    .select('full_name').eq('id', ctx.userId).maybeSingle<{ full_name: string | null }>()

  return <div className="space-y-6 [overflow-wrap:anywhere]">
    <div>
      <h1 className="text-3xl font-semibold tracking-tight">Mitt konto</h1>
      <p className="mt-2 text-sm text-white/70">{ctx.email} · {ctx.roles.map(roleLabel).join(', ')}</p>
    </div>
    {error && <p role="alert" className="text-amber-200">Det gick inte att läsa ditt namn. Läs in sidan igen.</p>}
    <AccountForms name={profile?.full_name ?? ''} email={ctx.email ?? ''} />
    <details className="rounded-2xl border border-white/10 bg-white/[.035] p-5">
      <summary className="cursor-pointer font-medium">Mina behörigheter ({ctx.permissions.length})</summary>
      <ul className="mt-4 grid gap-2 text-sm text-white/75 sm:grid-cols-2 lg:grid-cols-3">
        {[...ctx.permissions].sort().map(permission => <li key={permission}>{permission}</li>)}
      </ul>
    </details>
  </div>
}
