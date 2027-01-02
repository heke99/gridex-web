'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { createSupportTicketAction, submitSupportTicket } from '@/app/dashboard/support/actions'
import { supportCategories } from '@/packages/mobile-foundation/src/supportCategories'

export default function CreateSupportForm({ requestId, account, invoice, contract, notice, termination = false }: {
  notice?: import('@/lib/ops/client/customerSupport').TerminationReceipt | null
  termination?: boolean
  requestId: string
  account: string
  invoice?: { reference: string; number: string | null } | null
  contract?: { reference: string; name: string; facility: string; facilityReference: string } | null
}) {
  const direct = notice?.status === 'available' || notice?.status === 'needs_review'
  const router = useRouter()
  const categoryId = useId()
  const attempt = useRef<FormData | null>(null)
  const running = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (running.current) return
    running.current = true
    attempt.current ??= new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      const result = await submitSupportTicket(attempt.current)
      if (result.ok) {
        router.push(result.href)
        return
      }
      setError(result.error)
      setRetry(result.retrySame)
      if (!result.retrySame) attempt.current = null
    } catch {
      setRetry(true)
      setError('Vi kunde inte bekräfta att ärendet skickades. Försök skicka samma ärende igen.')
    }
    running.current = false
    setPending(false)
  }

  return <form action={createSupportTicketAction} onSubmit={submit} aria-busy={pending}
    className="space-y-4 rounded-3xl border border-white/10 bg-black/30 p-5 sm:p-6">
    <input type="hidden" name="client_request_id" value={requestId} />
    <input type="hidden" name="form_account" value={account} />
    {invoice && <input type="hidden" name="invoice_reference" value={invoice.reference} />}
    {contract && <>
      <input type="hidden" name="contract_reference" value={contract.reference} />
      <input type="hidden" name="facility_reference" value={contract.facilityReference} />
    </>}
    <div>
      <h2 className="text-lg font-semibold">{termination ? 'Begär uppsägning' : 'Skapa nytt ärende'}</h2>
      {direct && <input type="hidden" name="termination_action" value={notice.status === 'available' ? 'confirm' : 'review'} />}
      {notice?.status === 'available' && <>
        <input type="hidden" name="expected_end_date" value={notice.end_date} />
        <p className="mt-2 text-sm text-cyan-100">Avtalet upphör {notice.end_date} om du bekräftar uppsägningen.</p>
      </>}
      {termination && notice?.status !== 'available' && <p className="mt-2 text-sm text-cyan-100">
        Du skickar en begäran till kundservice. Ett mottaget ärende är ingen bekräftelse på att avtalet har upphört. Kundservice återkommer med besked om slutdatum.
      </p>}
      {invoice && <p className="mt-1 text-sm text-cyan-100">Gäller faktura {invoice.number ?? invoice.reference}</p>}
      {contract && <div className="mt-2 space-y-1 text-sm text-cyan-100">
        <p>Avtal {contract.name}</p>
        <p>Avtalsreferens {contract.reference}</p>
        <p>Anläggning {contract.facility}</p>
      </div>}
    </div>
    <fieldset disabled={pending || retry} className="space-y-4">
      {!direct && <>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="md:col-span-2">
          <span className="mb-2 block text-xs text-white/60">Ämne</span>
          <input name="subject" defaultValue={termination ? 'Begäran om uppsägning av elavtal' : undefined} maxLength={180} required className="h-11 w-full rounded-xl border border-white/10 bg-black/40 px-3" />
        </label>
        <div>
          <label htmlFor={categoryId} className="mb-2 block text-xs text-white/60">Kategori</label>
          <select id={categoryId} name="category" defaultValue={contract ? 'contract' : invoice ? 'invoice' : 'general'} disabled={Boolean(contract || invoice)}
            className="h-11 w-full rounded-xl border border-white/10 bg-black/40 px-3">
            {supportCategories.map(category => <option key={category.value} value={category.value}>{category.label}</option>)}
          </select>
        </div>
      </div>
      <label className="block">
        <span className="mb-2 block text-xs text-white/60">Beskrivning</span>
        <textarea name="description" defaultValue={termination ? 'Jag vill säga upp elavtalet ovan. Bekräfta vilket datum avtalet upphör.' : undefined}
          maxLength={contract ? 7400 : invoice ? 7700 : 8000} required
          className="min-h-[140px] w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-3" />
      </label>
      </>}
      {contract && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="confirm_contract" value="yes" required />
        {notice?.status === 'available' ? 'Jag bekräftar uppsägningen med slutdatum ' + notice.end_date + '.' : termination ? 'Jag vill begära uppsägning av avtalet för anläggningen ovan.' : 'Jag bekräftar att ärendet gäller avtalet och anläggningen ovan.'}
      </label>}
    </fieldset>
    {error && <p role="alert" className="text-sm text-amber-100">{error}</p>}
    <button disabled={pending} className="h-11 w-full rounded-xl bg-white px-4 text-sm font-semibold text-black disabled:opacity-50 sm:w-auto">
      {pending ? 'Skickar…' : retry ? 'Försök skicka igen' : notice?.status === 'available' ? 'Bekräfta uppsägning' : termination ? 'Skicka begäran' : 'Skapa ärende'}
    </button>
  </form>
}
