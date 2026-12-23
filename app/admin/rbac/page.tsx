import { requireAdminPageAccess } from '@/lib/admin/guards'
import Navigation from './Navigation'

export const dynamic = 'force-dynamic'

export default async function RbacOverviewPage() {
  const {permissions} = await requireAdminPageAccess({anyOf:['rbac.read','rbac.write']})
  const write = permissions.includes('admin.access') && permissions.includes('rbac.write')
  return <div className="space-y-5">
    <Navigation current="/admin/rbac" write={write}/>
    <section className="rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6">
      <h1 className="text-3xl font-semibold">Roller och behörigheter</h1>
      <p className="my-3 text-sm text-white/70">En roll ger åtkomst till flera funktioner. En ändring i rollen gäller alla som har den.</p>
      <p className="text-sm text-cyan-200">{write
        ? 'Du kan ändra roller och tilldela behörigheter till personal.'
        : 'Du har läsbehörighet. Du kan granska roller och behörigheter.'}</p>
      <h2 className="mb-3 mt-6 text-lg font-semibold">Dina behörigheter</h2>
      <ul className="flex flex-wrap gap-2">{permissions.map(permission=>
        <li key={permission} className="break-all rounded-lg border border-white/10 px-3 py-2 text-sm">{permission}</li>)}</ul>
    </section>
  </div>
}
