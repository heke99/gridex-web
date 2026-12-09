'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'

export default function AuthSessionSync({ userId }: { userId: string }) {
  const router = useRouter()

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()
    let subject: string | null = userId
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION' && !session) return
      const current = session?.user.id ?? null
      if (current === subject && event !== 'USER_UPDATED') return
      subject = current
      router.refresh()
    })

    return () => {
      data.subscription.unsubscribe()
    }
  }, [router, userId])

  return null
}
