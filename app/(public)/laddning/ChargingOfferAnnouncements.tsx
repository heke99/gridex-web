'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

const Availability = createContext<((unavailable: boolean) => void) | null>(null)
const unavailableMessage = 'Aktuella priser och villkor kan inte hämtas just nu. Försök igen senare.'

export default function ChargingOfferAnnouncements({ children }: { children: ReactNode }) {
  const [unavailable, setUnavailable] = useState(false)

  return (
    <Availability.Provider value={setUnavailable}>
      <p role="alert" className="text-[var(--gx-text-muted)]">{unavailable ? unavailableMessage : ''}</p>
      {children}
    </Availability.Provider>
  )
}

export function ChargingOffersUnavailable() {
  const setUnavailable = useContext(Availability)

  useEffect(() => {
    setUnavailable?.(true)
    return () => setUnavailable?.(false)
  }, [setUnavailable])

  return <noscript><p className="text-[var(--gx-text-muted)]">{unavailableMessage}</p></noscript>
}
