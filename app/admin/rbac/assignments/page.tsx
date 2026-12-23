import Link from 'next/link'
import RBACUserTable from '@/components/admin/RBACUserTable'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { supabaseService as service } from '@/lib/supabase/service'
import { roleLabel } from '../../users/roles'
import Navigation from '../Navigation'
import { collect, field, panel, type CatalogItem } from '../catalog'

export const dynamic='force-dynamic'
type Params={q?:string;role?:string;active?:string;page?:string;per_page?:string}
type Profile={id:string;email:string|null;full_name:string|null}
type Role={user_id:string;role:string;is_active:boolean|null}
type Grant={user_id:string;permission_id:string}

export default async function AssignmentsPage({searchParams}: {searchParams?:Promise<Params>}) {
  const ctx=await requireAdminPageAccess({allOf:['admin.access','rbac.write']})
  const params=await searchParams ?? {}
  const q=typeof params.q==='string' ? params.q.trim().slice(0,120) : ''
  const role=typeof params.role==='string' ? params.role : ''
  const active=['true','false'].includes(params.active??'') ? params.active : ''
  const size=[25,50,100,200].includes(Number(params.per_page)) ? Number(params.per_page) : 25
  const [global,legacy,allRoles,perms]=await Promise.all([
    collect<Role>((a,b)=>service.from('user_roles').select('user_id,role,is_active',{count:'exact'})
      .is('company_id',null).neq('role','customer').order('user_id').order('role').range(a,b).returns<Role[]>()),
    collect<Role>((a,b)=>service.from('admin_users').select('user_id,role,is_active',{count:'exact'})
      .neq('role','customer').order('user_id').range(a,b).returns<Role[]>()),
    collect<CatalogItem>((a,b)=>service.from('roles').select('id,name,description',{count:'exact'})
      .order('name').range(a,b).returns<CatalogItem[]>()),
    collect<CatalogItem>((a,b)=>service.from('permissions').select('id,name,description',{count:'exact'})
      .order('name').range(a,b).returns<CatalogItem[]>()),
  ])
  const roles=allRoles.filter(r=>r.name!=='customer')
  const ids=[...new Set([...global,...legacy].map(row=>row.user_id))]
  const people:Profile[]=[]
  for(let i=0;i<ids.length;i+=75) {
    const batch=ids.slice(i,i+75)
    const rows=await collect<Profile>((a,b)=>service.from('user_profiles')
      .select('id,email,full_name',{count:'exact'}).in('id',batch).order('id').range(a,b).returns<Profile[]>())
    people.push(...rows)
  }
  const enabled=new Map<string,Set<string>>()
  for (const assignment of global) {
    if (assignment.role==='super_admin' ? assignment.is_active!==true : assignment.is_active===false) continue
    const names=enabled.get(assignment.user_id) ?? new Set<string>()
    names.add(assignment.role)
    enabled.set(assignment.user_id,names)
  }
  const term=q.toLowerCase()
  const matching=people.filter(user=>{
    const current=enabled.get(user.id)
    return (!term || [user.email,user.full_name].join(' ').toLowerCase().includes(term))
      && (!role || current?.has(role)) && (!active || (active==='true')===Boolean(current?.size))
  }).sort((a,b)=>(a.full_name||a.email||'').localeCompare(b.full_name||b.email||'','sv'))
  const last=Math.max(1,Math.ceil(matching.length/size))
  const page=Math.min(last,Math.max(1,Math.floor(Number(params.page)||1)))
  const users=matching.slice((page-1)*size,page*size)
  const selected=new Set(users.map(u=>u.id))
  const userPerms:Grant[]=[]
  for(let i=0;i<users.length;i+=75) {
    const batch=users.slice(i,i+75).map(u=>u.id)
    userPerms.push(...await collect<Grant>((a,b)=>service.from('user_permissions').select('user_id,permission_id',{count:'exact'})
      .in('user_id',batch).order('user_id').order('permission_id').range(a,b).returns<Grant[]>()))
  }
  const href=(n:number)=>'/admin/rbac/assignments?'+new URLSearchParams({q,role,active:active??'',page:String(n),per_page:String(size)})
  return <div className="space-y-5">
    <Navigation current="/admin/rbac/assignments" write/>
    <section className={panel}>
      <h1 className="text-3xl font-semibold">Tilldelning för personal</h1>
      <p className="my-3 text-sm text-white/70">Hantera globala roller och individuella behörigheter för befintlig personal. Företagsspecifika roller påverkas inte.</p>
      <div className="flex flex-wrap gap-3 text-sm text-cyan-200">
        <Link className="py-2 underline" href="/admin/users#skapa-personal">Skapa personalkonto</Link>
        <Link className="py-2 underline" href="/admin/customers#skapa-kund">Skapa kundkonto</Link>
      </div>
      <form className="mt-3 grid items-end gap-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
        <label>Namn eller e-post<input className={field} type="search" name="q" maxLength={120} defaultValue={q}/></label>
        <label>Aktiv roll<select name="role" className={field} defaultValue={role}>
          <option value="">Alla roller</option>{roles.map(r=><option key={r.id} value={r.name}>{roleLabel(r.name)}</option>)}
        </select></label>
        <label>Rollstatus<select name="active" className={field} defaultValue={active}>
          <option value="">Alla</option><option value="true">Med aktiv roll</option><option value="false">Utan aktiv roll</option>
        </select></label>
        <label>Antal per sida<select name="per_page" className={field} defaultValue={size}>
          {[25,50,100,200].map(n=><option key={n}>{n}</option>)}
        </select></label>
        <button className="min-h-11 rounded-xl bg-cyan-300 font-semibold text-black">Filtrera</button>
      </form>
      <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
        <span>{matching.length} träffar · Sida {page} av {last}</span>
        {(q||active||role) && <Link href="/admin/rbac/assignments" className="underline">Rensa filter</Link>}
        {page>1 && <Link className="underline" href={href(page-1)}>Föregående</Link>}
        {page<last && <Link className="underline" href={href(page+1)}>Nästa</Link>}
      </div>
    </section>
    <RBACUserTable users={users} actorId={ctx.userId} roles={roles} perms={perms}
      userRoles={global.filter(r=>selected.has(r.user_id))} userPerms={userPerms}/>
  </div>
}
