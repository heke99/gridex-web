'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type MouseEvent } from 'react'

type CursorKey = 'document_cursor' | 'poa_cursor'

export function validDocumentCursor(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 2048
}

export function useDocumentSectionPage<Page>(options: {
  key: CursorKey
  endpoint: string
  initialPage: Page | null
  initialCursor?: string
  companionCursor?: string
  parsePage: (value: unknown) => Page
}) {
  const { key, endpoint, initialPage, initialCursor = null, companionCursor, parsePage } = options
  const query = useSearchParams()
  const router = useRouter()
  const [navigation, setNavigation] = useState<{ initialPage: Page | null; pages: Map<string | null, Page> }>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  const requestedCursor = query?.get(key)
  const cursor = query ? query.getAll(key).length === 1 && validDocumentCursor(requestedCursor) ? requestedCursor : null : initialCursor
  const pages = navigation && navigation.initialPage === initialPage ? navigation.pages : undefined
  const page = pages?.get(cursor) ?? (cursor === initialCursor ? initialPage : null)
  const waitingForPage = cursor !== initialCursor && !pages?.has(cursor)

  useEffect(() => () => request.current?.abort(), [])
  // A reload mid-history can leave an earlier URL without an in-memory page.
  // The server can load that page again using both cursors in the URL.
  useEffect(() => {
    if (waitingForPage) router.refresh()
  }, [router, waitingForPage])

  function href(next: string | null) {
    const params = new URLSearchParams(query?.toString())
    if (!query && companionCursor) params.set(key === 'document_cursor' ? 'poa_cursor' : 'document_cursor', companionCursor)
    if (next === null) params.delete(key)
    else params.set(key, next)
    return `/dashboard/documents${params.size ? `?${params}` : ''}`
  }

  async function load(event: MouseEvent<HTMLAnchorElement>, next: string | null) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.defaultPrevented) return
    event.preventDefault()
    if (request.current) return

    const startingUrl = new URL(window.location.href)
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailed(false)
    try {
      let nextPage = pages?.get(next) ?? (next === initialCursor ? initialPage : null)
      if (!nextPage) {
        const url = new URL(endpoint, startingUrl)
        if (next !== null) url.searchParams.set('cursor', next)
        const response = await fetch(url.href, { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
        if (!response.ok) throw new Error('Page request failed')
        nextPage = parsePage(await response.json())
      }

      const currentUrl = new URL(window.location.href)
      if (controller.signal.aborted || currentUrl.pathname !== startingUrl.pathname ||
        currentUrl.searchParams.get(key) !== startingUrl.searchParams.get(key)) return
      setNavigation({ initialPage, pages: new Map(pages).set(next, nextPage) })
      if (next === null) currentUrl.searchParams.delete(key)
      else currentUrl.searchParams.set(key, next)
      if (currentUrl.href !== window.location.href) window.history.pushState(null, '', currentUrl)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return { page, cursor, href, load, busy: busy || waitingForPage, failed }
}
