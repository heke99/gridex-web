'use client'

import { useEffect, useRef, useState } from 'react'
import { readCustomerWriteResponse } from '@/lib/customerPortal/writeResponse'
import { withAbort } from '@/lib/ops/httpSafety'

export default function NotificationReadButton({ reference, userId, onRead }: {
  reference: string; userId?: string; onRead: (readAt: string) => void
}) {
  const operation = useRef<string | null>(null)
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => pending.current?.abort(), [])

  async function markRead() {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    try {
      const digest = userId ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference)) : null
      const hash = digest && Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      const key = hash && `gridex:notification-read:${userId}:${hash}`
      if (key && !operation.current) { try { operation.current = sessionStorage.getItem(key) } catch {} }
      const operationId = operation.current ?? `notification-read:${crypto.randomUUID()}`
      operation.current = operationId
      if (key) { try { sessionStorage.setItem(key, operationId) } catch {} }
      request.signal.throwIfAborted()
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
      const response = await withAbort(fetch('/api/web/customer/notifications/read', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ notification_ids: [reference], client_operation_id: operationId }),
      }), signal)
      const result = await withAbort(readCustomerWriteResponse(response), signal)
      const receipt = result.receipt
      if (result.ok !== true || result.queued || !receipt || !Array.isArray(receipt.notificationIds) || receipt.notificationIds.length !== 1 ||
        receipt.notificationIds[0] !== reference || typeof receipt.readAt !== 'string' || !Number.isFinite(Date.parse(receipt.readAt))) {
        throw new Error('Invalid notification receipt')
      }
      request.signal.throwIfAborted()
      if (key) { try { sessionStorage.removeItem(key) } catch {} }
      operation.current = null
      onRead(receipt.readAt)
    } catch {
      if (!request.signal.aborted) setError('Lässtatusen kunde inte bekräftas. Försök igen.')
    } finally {
      if (pending.current === request) pending.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }

  return <div>
    <button type="button" onClick={markRead} disabled={busy}
      className="min-h-11 rounded-xl border border-white/20 px-3 text-sm text-cyan-100 disabled:opacity-50">
      {busy ? 'Uppdaterar…' : 'Markera som läst'}
    </button>
    {error && <p className="mt-2 text-sm text-amber-100" role="status">{error}</p>}
  </div>
}
