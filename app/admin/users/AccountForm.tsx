'use client'

import { useActionState, useState, type ReactNode } from 'react'
import { PASSWORD_REQUIREMENT_TEXT } from '@/lib/auth/passwordPolicy'
import { accountAction, type Operation } from './actions'
import { roleLabel, staffRoles } from './roles'

type Scope = 'customer' | 'staff'
const input = 'mt-1 block w-full min-w-0 rounded-xl border border-white/25 bg-black px-3 py-3 text-white focus:border-cyan-300'
const label = 'block min-w-0 text-sm text-white/85'
const button = 'min-h-11 rounded-xl bg-cyan-300 px-4 py-2 text-sm font-semibold text-black hover:bg-cyan-200 disabled:opacity-50'

function Form({scope, operation, children, submit, danger}: {
  scope: Scope; operation: Operation; children: ReactNode; submit: string; danger?: boolean
}) {
  const [feedback, action, pending] = useActionState(accountAction.bind(null, scope, operation), null)
  return <form action={action} aria-busy={pending}>
    <fieldset disabled={pending} className="grid min-w-0 gap-3">
      {children}
      <div>
        <button type="submit" className={danger ? 'min-h-11 rounded-xl border border-rose-300/50 px-4 text-sm text-rose-200' : button}>
          {pending ? 'Sparar…' : submit}
        </button>
      </div>
    </fieldset>
    {feedback && !pending && <p className={'mt-3 text-sm ' + (feedback.ok ? 'text-emerald-300' : 'text-amber-200')}
      role={feedback.ok ? 'status' : 'alert'}>{feedback.message}</p>}
  </form>
}

function Password({initial = false}: {initial?: boolean}) {
  return <label className={label}>{initial ? 'Startlösenord' : 'Nytt lösenord'}
    <input className={input} name={initial ? 'temp_password' : 'new_password'} type="password"
      autoComplete="new-password" minLength={8} required />
    <span className="mt-1 block text-xs text-white/65">{PASSWORD_REQUIREMENT_TEXT}</span>
  </label>
}

function RoleSelect() {
  return <label className={label}>Personalroll
    <select name="role" required className={input} defaultValue="">
      <option value="" disabled>Välj roll</option>
      {staffRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
    </select>
  </label>
}

export function CreateAccount({scope}: {scope: Scope}) {
  const [method, setMethod] = useState('link')
  const customer = scope === 'customer'
  return <Form scope={scope} operation="create" submit={method === 'link' ? 'Skapa konto och skicka länk'
    : customer ? 'Skapa kundkonto' : 'Skapa personalkonto'}>
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <label className={label}>Namn
        <input className={input} required name="full_name" maxLength={120} autoComplete="off" placeholder="Förnamn Efternamn"/>
      </label>
      <label className={label}>E-post
        <input className={input} required type="email" name="email" maxLength={254} autoComplete="off"/>
      </label>
      {!customer && <RoleSelect />}
      <label className={label}>Första inloggningen
        <select className={input} name="method" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="link">Skicka länk för att välja lösenord</option>
          <option value="password">Ange startlösenord själv</option>
        </select>
      </label>
      {method === 'password' && <Password initial/>}
    </div>
    <p className="text-sm text-white/65">{method === 'link'
      ? 'Mottagaren väljer sitt lösenord via ett mejl om lösenordsåterställning.'
      : 'Inget mejl skickas. Lämna lösenordet till mottagaren via en säker kanal.'}
      {' '}Inloggning via {customer ? 'Mina sidor' : 'gridex.se/admin'}.</p>
  </Form>
}

export function ManageAccount({scope, userId, active, self}: {
  scope: Scope; userId: string; active: boolean; self?: boolean
}) {
  const id = <input type="hidden" name="user_id" value={userId}/>
  return <div className="mt-4 grid min-w-0 gap-5">
    {scope === 'staff' && !self && <Form scope={scope} operation="role" submit="Spara roll">
      {id}<RoleSelect/>
      <label className={label}>Åtgärd
        <select className={input} name="is_active">
          <option value="true">Aktivera roll</option>
          <option value="false">Inaktivera roll</option>
        </select>
      </label>
      <p className="text-xs text-white/65">Övriga roller påverkas inte.</p>
    </Form>}
    <details>
      <summary className="cursor-pointer py-2 text-sm text-cyan-200">Byt lösenord</summary>
      <Form scope={scope} operation="password" submit="Byt lösenord">{id}<Password/></Form>
    </details>
    {!self && <Form scope={scope} operation="status" danger={active} submit={active ? 'Inaktivera konto' : 'Aktivera konto'}>
      {id}<input type="hidden" name="is_active" value={String(!active)}/>
      <label className={label}><input type="checkbox" required className="mr-2"/>Bekräfta att kontot ska {active ? 'inaktiveras' : 'aktiveras'}.</label>
    </Form>}
  </div>
}
