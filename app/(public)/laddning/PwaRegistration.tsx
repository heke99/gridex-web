'use client'

import { useEffect } from 'react'

export default function PwaRegistration({ script, scope }: { script: string; scope: string }) {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register(script, { scope, updateViaCache: 'none' }).catch(() => {
        // The public page remains usable in browsers where installation is unavailable.
      })
    }
  }, [script, scope])

  return null
}
