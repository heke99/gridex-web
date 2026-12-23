'use client'

import { useActionState, type ReactNode } from 'react'

export default function ChangeForm({action,children,label,danger=false}: {
  action:(form:FormData)=>Promise<void>; children:ReactNode; label:string; danger?:boolean
}) {
  const [result,send,pending] = useActionState(async (_:string|null,form:FormData)=>{
    try {
      await action(form)
      return 'saved'
    } catch {
      return 'failed'
    }
  },null)
  return <form action={send} aria-busy={pending}>
    <fieldset disabled={pending} className="grid min-w-0 gap-3 text-sm">
      {children}
      <div>
        <button type="submit" className={'min-h-11 rounded-xl px-4 py-2 font-semibold disabled:opacity-50 ' +
          (danger ? 'border border-rose-300/50 text-rose-200' : 'bg-cyan-300 text-black hover:bg-cyan-200')}>
          {pending ? 'Sparar…' : label}
        </button>
      </div>
    </fieldset>
    {!pending && result === 'saved' && <p className="mt-2 text-sm text-emerald-300" role="status">Ändringen är sparad.</p>}
    {!pending && result === 'failed' && <p className="mt-2 text-sm text-amber-200" role="alert">Ändringen kunde inte bekräftas. Kontrollera uppgifterna och din behörighet.</p>}
  </form>
}
