'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

const quarter = 15 * 60_000

export default function RefreshPrices({ renderedAt }: { renderedAt:number }) {
  const router = useRouter()
  // A refresh can return the same server quarter when the client clock runs ahead.
  const last = useRef(Math.floor(renderedAt / quarter))
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const update = () => {
      clearTimeout(timer)
      if (document.hidden) return
      const now = Date.now()
      const current = Math.floor(now / quarter)
      if (current !== last.current) {
        last.current = current
        router.refresh()
      }
      timer = setTimeout(update, (current + 1) * quarter - now)
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('pageshow', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pageshow', update)
    }
  }, [router])
  return null
}
