import { requireAdminPageAccess } from '@/lib/admin/guards'
import { roleLabel } from '../../users/roles'
import { createRole, toggleRolePermission } from '../actions'
import ChangeForm from '../ChangeForm'
import Navigation from '../Navigation'
import { collect, field, panel, type CatalogItem } from '../catalog'

export const dynamic = 'force-dynamic'
type Mapping = { role_id:string; permission_id:string }

export default async function RolesPage() {
  const ctx=await requireAdminPageAccess({anyOf:['rbac.read','rbac.write']})
  const write=ctx.permissions.includes('admin.access') && ctx.permissions.includes('rbac.write')
  const [roles,permissions,mappings]=await Promise.all([
    collect<CatalogItem>((from,to)=>ctx.supabase.from('roles').select('id,name,description',{count:'exact'})
      .order('name').range(from,to).returns<CatalogItem[]>()),
    collect<CatalogItem>((from,to)=>ctx.supabase.from('permissions').select('id,name,description',{count:'exact'})
      .order('name').range(from,to).returns<CatalogItem[]>()),
    collect<Mapping>((from,to)=>ctx.supabase.from('role_permissions').select('role_id,permission_id',{count:'exact'})
      .order('role_id').order('permission_id').range(from,to).returns<Mapping[]>()),
  ])
  const granted=new Set(mappings.map(item=>item.role_id+':'+item.permission_id))
  return <div className="space-y-5">
    <Navigation current="/admin/rbac/roles" write={write}/>
    <section className={panel}>
      <h1 className="text-3xl font-semibold">Roller</h1>
      <p className="my-3 text-sm text-white/70">Ändringar i en roll påverkar alla med den rollen. En ny roll saknar behörigheter tills du väljer dem.</p>
      {write ? <details>
        <summary className="cursor-pointer py-3 font-semibold text-cyan-200">Ny roll</summary>
        <ChangeForm action={createRole} label="Skapa roll">
          <label>Rollkod<input className={field} required name="name" placeholder="Exempelvis billing_admin"/></label>
          <label>Beskrivning<input className={field} name="description"/></label>
        </ChangeForm>
      </details> : <p className="text-sm text-cyan-200">Du har läsbehörighet.</p>}
    </section>
    {!roles.length && <p>Inga roller har registrerats.</p>}
    {roles.map(role=>{
      const enabled=(p:CatalogItem)=>granted.has(role.id+':'+p.id)
      const current=permissions.filter(enabled)
      return <section key={role.id} className={panel}>
        <h2 className="break-all text-lg font-semibold">{role.name==='customer' ? 'Kund' : roleLabel(role.name)}</h2>
        <p className="my-2 break-words text-sm text-white/70">{role.description || role.name}</p>
        <ul className="flex flex-wrap gap-2">{current.map(p=>
          <li key={p.id} title={p.description ?? p.name} className="break-all rounded-lg border border-emerald-300/25 px-2 py-1 text-sm text-emerald-200">{p.name}</li>)}</ul>
        {!current.length && <p className="text-sm">Inga behörigheter är tilldelade.</p>}
        {write && role.name!=='customer' && <details className="mt-2">
          <summary className="cursor-pointer py-3 text-sm font-semibold text-cyan-200">Ändra behörigheter</summary>
          <div className="grid gap-4 md:grid-cols-2">{[true,false].map(add=>{
            const options=permissions.filter(p=>enabled(p)!==add &&
              (add || role.name!=='super_admin' || !['rbac.write','admin.access'].includes(p.name)))
            return options.length ? <ChangeForm key={String(add)} action={toggleRolePermission}
              danger={!add} label={add?'Lägg till behörighet':'Ta bort behörighet'}>
              <input type="hidden" name="role_id" value={role.id}/>
              <input type="hidden" name="enabled" value={String(add)}/>
              <label>{add?'Tillgängliga behörigheter':'Tilldelade behörigheter'}
                <select className={field} name="permission_id" required defaultValue="">
                  <option value="" disabled>Välj behörighet</option>
                  {options.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            </ChangeForm> : null
          })}</div>
          {role.name==='super_admin' && <p className="mt-2 text-sm text-white/65">Superadmin behöver alltid admin.access och rbac.write.</p>}
        </details>}
      </section>
    })}
  </div>
}
