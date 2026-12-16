import { publicMetadata } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import KundserviceClient from '../KundserviceClient'

export const metadata: Metadata = publicMetadata({
  title: 'Hjälp med laddabonnemang, fakturor och laddinbjudningar',
  description: 'Kontakta Gridex om laddabonnemang, laddfakturor, laddinbjudningar och laddning hemma eller på vägen.',
  alternates: { canonical: 'https://gridex.se/kundservice/laddning' },
})

export default function ChargingSupportPage() {
  return <KundserviceClient charging />
}
