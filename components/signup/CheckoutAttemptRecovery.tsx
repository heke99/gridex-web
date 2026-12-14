"use client"

import { useActionState, useEffect, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useFormStatus } from 'react-dom'
import {
  clearPendingCheckoutAttempt,
  readPendingCheckoutAttempt,
  subscribeToPendingCheckoutAttempt,
} from '@/lib/website/pendingCheckoutAttempt'

const noServerAttempt = () => null

export type CheckoutRecoveryState = { message?: string }

export function usePendingCheckoutAttempt() {
  return useSyncExternalStore(subscribeToPendingCheckoutAttempt, readPendingCheckoutAttempt, noServerAttempt)
}

export function ResolvedCheckoutAttempt({ attemptId }: { attemptId: string }) {
  useEffect(() => clearPendingCheckoutAttempt(attemptId), [attemptId])
  return null
}

function RecoverReceiptButton() {
  const { pending } = useFormStatus()
  return <button disabled={pending} className="mt-3 rounded-xl border border-white/20 px-4 py-2">
    {pending ? 'Hämtar kvitto…' : 'Hämta kvitto för teckningen'}
  </button>
}

type RecoveryProps = {
  action: (state: CheckoutRecoveryState, data: FormData) => Promise<CheckoutRecoveryState>
}

export default function CheckoutAttemptRecovery({ action }: RecoveryProps) {
  const previousAttempt = usePendingCheckoutAttempt()
  return previousAttempt ? <ReceiptCheck key={previousAttempt} action={action} previousAttempt={previousAttempt} /> : null
}

function ReceiptCheck({ action, previousAttempt }: RecoveryProps & { previousAttempt: string }) {
  const [state, recover] = useActionState(action, {})
  return (
    <section aria-label="Tidigare teckningsförsök" className="rounded-2xl border border-amber-500/30 p-4 text-sm text-white">
      <p>Ett teckningsförsök har påbörjats i den här fliken. Kontrollera om ett kvitto finns innan du tecknar igen.</p>
      <form action={recover}>
        <input type="hidden" name="submission_attempt_id" value={previousAttempt} />
        <RecoverReceiptButton />
      </form>
      {state.message ? <p className="mt-3" role="status">{state.message}</p> : null}
      <p className="mt-3"><Link className="underline" href="/kundservice">Kontakta kundservice</Link> om du behöver hjälp med försöket.</p>
    </section>
  )
}
