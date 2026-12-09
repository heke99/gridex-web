'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

const messages = {
  queued: 'Omförsöket ligger i kön.',
  inProgress: 'Posten ligger redan i kön eller behandlas.',
  changed: 'Köposten har ändrats. Kontrollera aktuell status.',
  wait: 'Väntar på nästa tillåtna försök.',
  review: 'Kontrollera det tidigare utfallet hos kundsystemet.',
  error: 'Omförsöket kunde inte bekräftas.',
}

export default function PortalOutboxReplayButton({ outboxId, updatedAt }: { outboxId: string; updatedAt: string }) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'working' | keyof typeof messages>('idle')
  const needsRefresh = state === 'queued' || state === 'inProgress' || state === 'changed'

  async function replay() {
    setState('working')
    const response = await fetch('/api/admin/customer-portal/outbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: outboxId, updatedAt }),
      signal: AbortSignal.timeout(12_000),
    }).catch(() => null)
    const receipt = await response?.json().catch(() => null)
    if (response?.ok && receipt?.ok === true && receipt?.status === 'pending') {
      setState('queued')
      router.refresh()
    } else if (response?.status === 409 && ['outbox_retry_in_progress', 'outbox_row_changed'].includes(receipt?.code)) {
      setState(receipt.code === 'outbox_retry_in_progress' ? 'inProgress' : 'changed')
      router.refresh()
    } else {
      const conflict = response?.status === 409 ? receipt?.code : null
      setState(conflict === 'outbox_retry_not_due' ? 'wait' : conflict === 'outbox_retry_requires_review' ? 'review' : 'error')
    }
  }

  return <div className="space-y-2">
    <button type="button" onClick={needsRefresh ? () => router.refresh() : replay} disabled={state === 'working'}
      className="rounded-full border border-white/15 px-3 py-1.5 text-xs disabled:opacity-50">
      {state === 'working' ? 'Köar…' : needsRefresh ? 'Kontrollera köstatus' : state === 'error' ? 'Försök igen' : 'Kör om'}
    </button>
    {state !== 'idle' && state !== 'working' && <p role="status" className="text-xs text-white/75">{messages[state]}</p>}
  </div>
}
