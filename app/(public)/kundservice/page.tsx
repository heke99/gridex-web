import { publicMetadata } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import FaqJsonLd from '@/components/seo/FaqJsonLd'
import KundserviceClient from './KundserviceClient'
import { customerServiceFaqItems } from '@/lib/content/faq'

export const metadata: Metadata = publicMetadata({
  title: 'Kundservice – kontakta Gridex',
  description:
    'Kontakta Gridex kundservice. Få hjälp med elavtal, teckning, faktura, flytt, Mina sidor och anläggningsuppgifter.',
  alternates: { canonical: 'https://gridex.se/kundservice' },
})

const enquiries = new Map<string, { subject: string; category: 'contract' | 'charging'; hint: string }>([
  ['foretag', {
    subject: 'Elavtal för företag',
    category: 'contract',
    hint: 'Ange gärna årsförbrukning, elområde och när nuvarande avtal löper ut.',
  }],
  ['fastighetsagare', {
    subject: 'Elavtal för fastighetsägare',
    category: 'contract',
    hint: 'Hur många fastigheter gäller det? Uppskatta gärna årsförbrukningen per anläggning.',
  }],
  ['flottladdning', {
    subject: 'Flottladdning för företag',
    category: 'charging',
    hint: 'Beskriv antal fordon, laddplatser och när bilarna behöver vara redo.',
  }],
])

export default async function KundservicePage({ searchParams }: {
  searchParams: Promise<{ arende?: string | string[] }>
}) {
  const { arende } = await searchParams
  const enquiry = typeof arende === 'string' ? enquiries.get(arende) : undefined
  return (
    <>
      <FaqJsonLd items={customerServiceFaqItems} />
      <KundserviceClient key={enquiry?.subject} enquiry={enquiry} faqItems={customerServiceFaqItems} />
    </>
  )
}
