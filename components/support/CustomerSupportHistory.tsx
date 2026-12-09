'use client'

import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { SupportHistoryPage, SupportSection } from '@/lib/support/customerHistory'

const labels = {
  messages: { next: 'Nästa sida med meddelanden', failure: 'Meddelandena kunde inte hämtas just nu.', empty: 'Inga meddelanden på den här sidan.' },
  attachments: { next: 'Nästa sida med bilagor', failure: 'Bilagorna kunde inte hämtas just nu.', empty: 'Inga godkända bilagor på den här sidan.' },
}
const dates = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const senders: Record<string, string> = { customer: 'Du', staff: 'Kundservice', system: 'System' }

function pageHref(href: string, section: SupportSection, cursor: string | null) {
  const url = new URL(href, 'https://gridex.invalid')
  const key = section === 'messages' ? 'message_cursor' : 'attachment_cursor'
  if (cursor === null) url.searchParams.delete(key)
  else url.searchParams.set(key, cursor)
  return `${url.pathname}${url.search}${url.hash}`
}

type Props = {
  section: SupportSection
  reference: string
  initial: SupportHistoryPage | null
  initialCursor: string | null
  fallbackHref: string
}

export default function CustomerSupportHistory({ section, reference, initial, initialCursor, fallbackHref }: Props) {
  const [navigation, setNavigation] = useState<{ initial: Props['initial']; cursor: string | null; page: SupportHistoryPage; visited: Set<string> } | null>(null)
  const [failure, setFailure] = useState<{ initial: Props['initial']; cursor: string | null } | null>(null)
  const [pendingFor, setPendingFor] = useState<{ initial: Props['initial'] } | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort(); request.current = null }, [initial])

  const current = navigation?.initial === initial ? navigation : null
  const page = current?.page ?? initial
  const shownCursor = current ? current.cursor : initialCursor
  const error = failure?.initial === initial ? failure : null
  const nextCursor = page?.nextCursor ?? null
  const loop = nextCursor !== null && (current?.visited.has(nextCursor) ?? nextCursor === initialCursor)
  const busy = pendingFor?.initial === initial
  const label = labels[section]

  async function changePage(event: MouseEvent<HTMLAnchorElement>, cursor: string | null) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return
    event.preventDefault()
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPendingFor({ initial })
    setFailure(null)
    try {
      const query = new URLSearchParams({ section })
      if (cursor !== null) query.set('cursor', cursor)
      const response = await fetch(`/api/customer-support/cases/${encodeURIComponent(reference)}/history?${query}`, {
        cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
      })
      if (!response.ok) throw new Error('Support history unavailable')
      const result = await response.json() as SupportHistoryPage
      if (controller.signal.aborted) return
      if (result.section !== section || !Array.isArray(result.items)) throw new Error('Unexpected support history section')
      const visited = cursor === null ? new Set<string>() : new Set([...(current?.visited ?? (initialCursor ? [initialCursor] : [])), cursor])
      setNavigation({ initial, cursor, page: result, visited })
    } catch {
      if (!controller.signal.aborted) setFailure({ initial, cursor })
    } finally {
      if (request.current === controller) {
        request.current = null
        setPendingFor(null)
      }
    }
  }

  const pageLink = (cursor: string | null, text: string) => <a className="underline" href={pageHref(fallbackHref, section, cursor)}
    aria-disabled={busy} onClick={event => void changePage(event, cursor)}>{text}</a>

  return <div className="space-y-3" aria-busy={busy}>
    {(!page || error) && <p role="status">{label.failure}{' '}{pageLink(error ? error.cursor : shownCursor, 'Försök igen')}.</p>}
    {page?.items.length === 0 && <p className="text-sm text-white/60">{label.empty}</p>}
    {page?.section === 'messages' && page.items.map(message => {
      const sender = senders[message.author] ?? 'Meddelande'
      const date = message.createdAt ? Date.parse(message.createdAt) : NaN
      return <div key={message.reference} className="rounded-2xl border border-white/10 bg-white/5 p-4">
        <div className="text-xs text-white/45">{sender}{Number.isFinite(date) ? ` • ${dates.format(date)}` : ''}</div>
        <div className="mt-2 whitespace-pre-wrap text-sm text-white/85">{message.body}</div>
      </div>
    })}
    {page?.section === 'attachments' && page.items.length > 0 && <ul>{page.items.map(file => <li key={file.reference}>
      <a className="underline" href={`/api/customer-support/cases/${encodeURIComponent(reference)}/attachments/${encodeURIComponent(file.reference)}`}>{file.name}</a>
      {' · '}{Math.ceil(file.bytes / 1024)} kB
    </li>)}</ul>}
    <div className="flex flex-wrap gap-3">
      {shownCursor !== null && pageLink(null, 'Första sidan')}
      {nextCursor && !loop && pageLink(nextCursor, label.next)}
      {loop && <p role="status">Det gick inte att verifiera en ny sida.</p>}
    </div>
  </div>
}
