import Link from 'next/link'
import { setUserPermissionOverride, setUserRoleActive, deactivateUser } from '@/app/admin/rbac/assignments/actions'
import { roleLabel } from '@/app/admin/users/roles'
import ChangeForm from '@/app/admin/rbac/ChangeForm'
import { field, panel } from '@/app/admin/rbac/catalog'

type Item={id:string;name:string}
type Props={
  users:{id:string;email:string|null;full_name:string|null}[]
  actorId:string
  roles:Item[]
  perms:Item[]
  userRoles:{user_id:string;role:string;is_active:boolean|null}[]
  userPerms:{user_id:string;permission_id:string}[]
}

export default function RBACUserTable({users,actorId,roles,perms,userRoles,userPerms}:Props) {
  if (!users.length) return <p role="status" className={panel}>Inga personalkonton matchar urvalet.</p>
  return <ul className="space-y-4">{users.map(user=>{
    const active=new Set(userRoles.filter(r=>r.user_id===user.id && (r.role==='super_admin' ? r.is_active===true : r.is_active!==false)).map(r=>r.role))
    const direct=new Set(userPerms.filter(r=>r.user_id===user.id).map(r=>r.permission_id))
    const id=<input type="hidden" name="user_id" value={user.id}/>
    return <li className={panel} key={user.id}>
      <h2 className="break-words text-lg font-semibold">{user.full_name || 'Namn saknas'}{user.id===actorId && ' · Du'}</h2>
      <p className="break-all text-sm text-white/65">{user.email ?? 'E-post saknas'}</p>
      <dl className="my-4 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-white/60">Aktiva roller</dt><dd className="break-words">{[...active].map(roleLabel).join(', ') || 'Inga'}</dd></div>
        <div><dt className="text-white/60">Individuella behörigheter</dt><dd className="break-all">{perms.filter(p=>direct.has(p.id)).map(p=>p.name).join(', ') || 'Inga'}</dd></div>
      </dl>
      {user.id===actorId ? <p className="text-sm text-white/60">Be en annan behörig administratör ändra din åtkomst.</p> :
        <details>
          <summary className="cursor-pointer py-3 font-semibold text-cyan-200">Ändra åtkomst</summary>
          <p className="mb-4 text-sm text-white/70">Att ta bort en individuell behörighet påverkar inte vad personens roller ger tillgång till.</p>
          <div className="grid gap-5 md:grid-cols-2">
            {[true,false].map(add=>{
              const options=roles.filter(r=>active.has(r.name)!==add)
              if(!options.length) return null
              return <ChangeForm key={'role'+add} action={setUserRoleActive} danger={!add} label={add?'Tilldela roll':'Ta bort roll'}>
                {id}<input type="hidden" name="active" value={String(add)}/>
                <label>{add?'Tillgängliga roller':'Tilldelade roller'}
                  <select className={field} name="role" required defaultValue="">
                    <option disabled value="">Välj roll</option>
                    {options.map(r=><option key={r.id} value={r.name}>{roleLabel(r.name)}</option>)}
                  </select>
                </label>
              </ChangeForm>
            })}
            {[true,false].map(add=>{
              const options=perms.filter(p=>direct.has(p.id)!==add)
              if(!options.length) return null
              return <ChangeForm key={'permission'+add} action={setUserPermissionOverride} danger={!add}
                  label={add?'Tilldela behörighet':'Ta bort behörighet'}>
                {id}<input type="hidden" name="enabled" value={String(add)}/>
                <label>{add?'Tillgängliga behörigheter':'Individuella behörigheter'}
                  <select className={field} name="permission_id" required defaultValue="">
                    <option disabled value="">Välj behörighet</option>
                    {options.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              </ChangeForm>
            })}
          </div>
          {active.size>0 && <div className="mt-5 border-t border-white/10 pt-4">
            <ChangeForm action={deactivateUser} danger label="Inaktivera personalroller">
              {id}<label><input type="checkbox" required className="mr-2"/>Inaktivera alla globala personalroller för den här personen.</label>
              <p className="text-white/70">Inloggning och individuella behörigheter finns kvar. Hantera själva kontot under <Link className="underline" href="/admin/users">Personal</Link>.</p>
            </ChangeForm>
          </div>}
        </details>}
    </li>
  })}</ul>
}
