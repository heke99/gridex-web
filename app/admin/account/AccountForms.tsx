'use client'

import { useActionState, type ReactNode } from 'react'
import { PASSWORD_REQUIREMENT_TEXT } from '@/lib/auth/passwordPolicy'
import { updateOwnAccount, type Field } from './actions'

const input = 'mt-2 min-h-11 w-full rounded-xl border border-white/25 bg-black/50 px-3 text-base'

function AccountField({ field, title, button, children }: { field: Field; title: string; button: string; children: ReactNode }) {
  const [result, action, pending] = useActionState(updateOwnAccount.bind(null, field), null)
  return <form action={action} aria-busy={pending}
    className="flex min-w-0 flex-col gap-4 rounded-2xl border border-white/10 bg-white/[.035] p-5 text-sm">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
    {result && <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-emerald-200' : 'text-amber-200'}>{result.message}</p>}
    <button disabled={pending} className="mt-auto min-h-11 self-start rounded-xl bg-cyan-300 px-5 font-semibold text-black hover:bg-cyan-200 disabled:opacity-50">
      {pending ? 'Sparar…' : button}
    </button>
  </form>
}

export default function AccountForms({ name, email }: { name: string; email: string }) {
  return <div className="grid gap-4 lg:grid-cols-3">
    <AccountField field="name" title="Profil" button="Spara namn">
      <label>För- och efternamn<input required name="name" maxLength={120} autoComplete="name" className={input} defaultValue={name} /></label>
    </AccountField>
    <AccountField field="email" title="E-post" button="Ändra e-postadress">
      <label>Ny e-postadress<input required type="email" name="email" autoComplete="email" maxLength={254} className={input} defaultValue={email} /></label>
      <p className="text-white/65">Du kan behöva bekräfta bytet på både den gamla och den nya adressen.</p>
    </AccountField>
    <AccountField field="password" title="Lösenord" button="Byt lösenord">
      <label>Nytt lösenord<input required minLength={8} name="password" type="password" autoComplete="new-password" className={input} /></label>
      <span className="text-xs text-white/70">{PASSWORD_REQUIREMENT_TEXT}</span>
      <label>Upprepa lösenordet<input required minLength={8} name="repeat" type="password" autoComplete="new-password" className={input} /></label>
    </AccountField>
  </div>
}
