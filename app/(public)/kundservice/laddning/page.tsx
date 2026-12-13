import type { Metadata } from 'next'
import KundserviceClient from '../KundserviceClient'

export const metadata: Metadata = {
  title: 'Kundservice för laddning – Gridex',
  description: 'Kontakta Gridex om laddabonnemang, laddfakturor, laddinbjudningar och laddning hemma eller på vägen.',
  alternates: { canonical: 'https://gridex.se/kundservice/laddning' },
}

export default function ChargingSupportPage() {
  return <KundserviceClient charging />
}
