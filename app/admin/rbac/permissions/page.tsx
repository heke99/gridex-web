import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createPermission } from '../actions'
import ChangeForm from '../ChangeForm'
import Navigation from '../Navigation'
import { collect, field, panel, type CatalogItem } from '../catalog'

export const dynamic = 'force-dynamic'

export default async function PermissionsPage() {
  const ctx = await requireAdminPageAccess({anyOf:['rbac.read','rbac.write']})
  const write = ctx.permissions.includes('admin.access') && ctx.permissions.includes('rbac.write')
  const permissions = await collect<CatalogItem>((from,to)=>ctx.supabase.from('permissions')
    .select('id,name,description',{count:'exact'}).order('name').range(from,to).returns<CatalogItem[]>())
  return <div className="space-y-5">
    <Navigation current="/admin/rbac/permissions" write={write}/>
    <section className={panel}>
      <h1 className="text-3xl font-semibold">Behörigheter</h1>
      <p className="my-3 text-sm text-white/70">En behörighet ger åtkomst först när en funktion använder den och den tilldelas en roll eller person.</p>
      {write ? <details>
        <summary className="cursor-pointer py-3 font-semibold text-cyan-200">Ny behörighet</summary>
        <ChangeForm action={createPermission} label="Skapa behörighet">
          <label>Behörighetskod<input className={field} required name="name" placeholder="Exempelvis pricing.publish"/></label>
          <label>Beskrivning<input className={field} name="description"/></label>
        </ChangeForm>
      </details> : <p className="text-sm text-cyan-200">Du har läsbehörighet.</p>}
    </section>
    <section className={panel}>
      <h2 className="text-lg font-semibold">Registrerade behörigheter ({permissions.length})</h2>
      {!permissions.length && <p className="mt-3 text-sm">Inga behörigheter har registrerats.</p>}
      <dl className="mt-3 divide-y divide-white/10">{permissions.map(p=>
        <div key={p.id} className="grid gap-1 py-3 text-sm md:grid-cols-2">
          <dt className="break-all font-medium">{p.name}</dt>
          <dd className="break-words text-white/70">{p.description || 'Beskrivning saknas'}</dd>
        </div>)}</dl>
    </section>
  </div>
}
