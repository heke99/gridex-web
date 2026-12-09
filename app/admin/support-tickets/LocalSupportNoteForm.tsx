'use client'

import { useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { saveLocalSupportNote } from './actions'

const messages = {
  saved: 'Anteckningen sparades.',
  invalid: 'Kontrollera anteckningen och försök igen.',
  conflict: 'Försöket avser en annan anteckning. Läs ärendehistoriken innan du skriver en ny.',
  missing: 'Ärendet kunde inte hittas.',
  unavailable: 'Sparningen kunde inte bekräftas. Försök igen med samma anteckning.',
}

export default function LocalSupportNoteForm({ ticketId, initialOperation }: { ticketId: string; initialOperation: string }) {
  const router = useRouter()
  const operation = useRef(initialOperation)
  const saving = useRef(false)
  const [body, setBody] = useState('')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<keyof typeof messages | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current) return
    saving.current = true
    setPending(true)
    setResult(null)
    const form = new FormData()
    form.set('ticket_id', ticketId)
    form.set('operation', operation.current)
    form.set('body', body)
    const outcome = await saveLocalSupportNote(form).catch(() => 'unavailable' as const)
    if (outcome === 'saved') {
      operation.current = crypto.randomUUID()
      setBody('')
      router.refresh()
    }
    setResult(outcome)
    setPending(false)
    saving.current = false
  }

  return <form onSubmit={submit} className="mt-5 space-y-3">
    <label className="block text-xs text-white/75">Intern anteckning
      <textarea value={body} onChange={event => setBody(event.target.value)} required maxLength={4000}
        readOnly={pending} className="mt-2 min-h-[120px] w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-3 text-sm" />
    </label>
    <button disabled={pending || !body.trim()} className="h-11 w-full rounded-xl bg-white px-4 text-sm font-semibold text-black transition hover:bg-white/90 disabled:opacity-50 sm:w-auto">
      {pending ? 'Sparar…' : 'Spara intern anteckning'}
    </button>
    {result && <p role="status" className="text-sm text-white/80">{messages[result]}</p>}
  </form>
}
