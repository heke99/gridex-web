'use client'

import { useEffect, useRef, type ReactNode } from 'react'

export default function ChargingHistoryNavigation({ cursor, children }: { cursor: string | null; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null)
  const previousCursor = useRef<string | null | undefined>(undefined)

  // A retry can replace the server content without changing the URL.
  useEffect(() => {
    const previous = previousCursor.current
    previousCursor.current = cursor
    if (previous === undefined || (!previous && !cursor) || document.activeElement !== document.body) return

    content.current?.querySelector<HTMLElement>('[data-charging-history-focus]')?.focus()
  }, [children, cursor])

  return <div ref={content}>{children}</div>
}
