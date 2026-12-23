import { requireAdminPageAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { CreateAccount, ManageAccount } from './AccountForm'
import { roleLabel } from './roles'

export const dynamic = 'force-dynamic'

type Role = { user_id:string; role:string; is_active:boolean|null }
type Account = { id:string; email:string|null; created_at:string }
type Profile = { id:string; full_name:string|null; user_status:string|null }
type Page<T> = PromiseLike<{data:T[]|null; error:{message:string}|null; count:number|null}>

async function collect<T>(read:(from:number,to:number)=>Page<T>) {
  const rows:T[] = []
  do {
    const {data,error,count} = await read(rows.length, rows.length + 499)
    if (error || !data) throw new Error('Personalregistret kunde inte läsas')
    rows.push(...data)
    if (!data.length || (count !== null && rows.length >= count)) return rows
  } while (true)
}

async function staffDirectory() {
  const [roles, legacy] = await Promise.all([
    collect<Role>((from,to)=>supabaseService.from('user_roles')
      .select('user_id,role,is_active',{count:'exact'}).is('company_id',null).neq('role','customer')
      .order('user_id').order('role').range(from,to).returns<Role[]>()),
    collect<Role>((from,to)=>supabaseService.from('admin_users')
      .select('user_id,role,is_active',{count:'exact'}).order('user_id').range(from,to).returns<Role[]>()),
  ])
  const assignments = new Map<string,Role[]>()
  for (const role of [...roles,...legacy]) {
    if (!role.user_id || !role.role || role.role === 'customer') continue
    const list = assignments.get(role.user_id) ?? []
    list.push(role)
    assignments.set(role.user_id,list)
  }
  // Restrict both the service-only Auth listing and profiles to personnel.
  const ids = [...assignments.keys()]
  const accounts:Account[] = []
  const profiles = new Map<string,Profile>()
  for (let i=0; i<ids.length; i+=80) {
    const batch = ids.slice(i,i+80)
    const [users,people] = await Promise.all([
      collect<Account>(async (from,to)=>{
        const {data,error,count} = await supabaseService.rpc('admin_list_auth_users',{},{count:'exact'})
          .in('id',batch).order('id').range(from,to)
        return {data: Array.isArray(data) ? data : null, error, count}
      }),
      collect<Profile>((from,to)=>supabaseService.from('user_profiles')
        .select('id,full_name,user_status',{count:'exact'}).in('id',batch).order('id')
        .range(from,to).returns<Profile[]>()),
    ])
    accounts.push(...users.filter(user => assignments.has(user.id)))
    for (const profile of people) profiles.set(profile.id,profile)
  }
  return accounts.map(user => {
    const profile = profiles.get(user.id)
    const roles = (assignments.get(user.id) ?? []).filter(r => r.role === 'super_admin' ? r.is_active === true : r.is_active !== false)
    return {
      ...user, name:profile?.full_name || 'Namn saknas', active:profile?.user_status !== 'inactive',
      roles: [...new Set(roles.map(role => roleLabel(role.role)))],
    }
  }).sort((a,b) => a.name.localeCompare(b.name,'sv'))
}

const panel = 'min-w-0 rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6'

export default async function AdminUsersPage({searchParams}: {
  searchParams?:Promise<{q?:string}>
} = {}) {
  const viewer = await requireAdminPageAccess({ allOf: ['admin.access', 'rbac.write'] })
  const params = await searchParams
  const query = typeof params?.q === 'string' ? params.q.trim().slice(0,120) : ''
  const people = await staffDirectory().catch(()=>null)
  const filtered = people?.filter(person =>
    [person.name,person.email,...person.roles].join(' ').toLocaleLowerCase('sv').includes(query.toLocaleLowerCase('sv')))
  return <div className="space-y-5">
    <header className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold">Personal</h1>
        <a className="rounded-xl bg-cyan-300 px-4 py-3 text-sm font-semibold text-black" href="#skapa-personal">Skapa personalkonto</a>
      </div>
      <p className="mt-3 text-sm text-white/70">Hantera personalens inloggning och globala roller i Gridex.</p>
    </header>
    <section id="skapa-personal" className={panel + " scroll-mt-32"}>
      <h2 className="text-xl font-semibold">Nytt personalkonto</h2>
      <p className="my-3 text-sm text-white/70">Båda rollerna loggar in på gridex.se/admin. Kundservice har tillgång till support och administratörer har bredare åtkomst.
        {' '}<a className="text-cyan-200 underline" href="/admin/rbac/roles">Kontrollera rollens behörigheter</a>
        {' '}innan du skapar kontot.</p>
      <CreateAccount scope="staff"/>
    </section>
    <section className={panel}>
      <h2 className="text-xl font-semibold">Personalkonton {people && '(' + people.length + ')'}</h2>
      {!people ? <p className="mt-3" role="alert">Personalregistret kunde inte hämtas. <a className="underline" href="/admin/users">Försök igen</a></p>
        : !people.length ? <p className="mt-3 text-white/65">Inga personalkonton har registrerats.</p>
        : <>
          <form action="/admin/users" className="my-4 flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 text-sm">Sök på namn, e-post eller roll
              <input name="q" type="search" defaultValue={query} maxLength={120} className="mt-1 block min-h-11 w-full rounded-xl border border-white/25 bg-black px-3"/>
            </label>
            <button type="submit" className="min-h-11 rounded-xl border border-cyan-300/50 px-4 text-sm text-cyan-200">Sök</button>
            {query && <a href="/admin/users" className="py-3 text-sm underline">Rensa</a>}
          </form>
          {!filtered?.length && <p role="status">Inga personalkonton matchar sökningen.</p>}
          <ul className="divide-y divide-white/10">
            {filtered?.map(person => <li className="min-w-0 py-4" key={person.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 break-words">
                  <h3 className="font-semibold">{person.name}{person.id === viewer.userId && ' · Du'}</h3>
                  <p className="text-sm text-white/70">{person.email ?? 'E-post saknas'}</p>
                  <p className="mt-1 text-xs text-white/55">Skapad {new Date(person.created_at).toLocaleDateString('sv-SE')}</p>
                </div>
                <span className={person.active ? 'text-sm text-emerald-300' : 'text-sm text-amber-200'}>{person.active ? 'Aktiv' : 'Inaktiv'}</span>
              </div>
              <p className="mt-2 text-sm">{person.roles.join(' · ') || 'Inga aktiva personalroller'}</p>
              <details className="mt-2">
                <summary className="cursor-pointer py-3 text-sm font-medium text-cyan-200">Hantera konto</summary>
                <ManageAccount scope="staff" userId={person.id} active={person.active} self={person.id === viewer.userId}/>
              </details>
            </li>)}
          </ul>
        </>}
    </section>
  </div>
}
