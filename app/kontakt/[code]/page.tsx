import type { Metadata } from 'next'
import Link from 'next/link'
import GridexLogo from '@/components/brand/GridexLogo'
import { supabaseService } from '@/lib/supabase/service'
import { referralUUID } from '@/lib/support/callback'
import CallbackForm from './CallbackForm'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Bli kontaktad av Gridex',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}

async function lookup(code: string) {
  if (!referralUUID.test(code)) return null
  try {
    const { data, error } = await supabaseService.from('support_referral_codes')
      .select('company_name').eq('id', code).eq('active', true).maybeSingle()
    if (error) return undefined
    return typeof data?.company_name === 'string' ? data.company_name : null
  } catch {
    return undefined
  }
}

export default async function ContactPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const company = await lookup(code)
  return (
    <div className="mx-auto max-w-5xl px-5 pt-6 sm:px-8 sm:pt-12">
      <Link href="/" className="inline-flex items-center gap-2 text-2xl font-semibold tracking-tight">
        <GridexLogo priority className="size-10 rounded-xl" />
        <span aria-hidden="true">Gridex</span>
      </Link>
      {company ? (
        <div className="mt-7 grid items-center gap-6 md:mt-16 md:grid-cols-2 md:gap-16">
          <div className="min-w-0">
            <h1 className="text-[2.1rem] leading-[1.08] font-semibold tracking-[-0.045em] text-balance sm:text-5xl md:text-6xl">
              Vill du att vi hör av oss?
            </h1>
            <p className="mt-4 max-w-sm leading-relaxed text-[var(--gx-text-muted)] sm:text-lg">
              Vi svarar på dina frågor om elavtal och laddning. Du förbinder dig inte till något.
            </p>
            <p className="mt-4 text-sm text-[var(--gx-text-muted)]">
              Tips från <strong className="font-medium text-[var(--gx-accent)] [overflow-wrap:anywhere]">{company}</strong>
            </p>
          </div>
          <CallbackForm key={code} code={code} />
        </div>
      ) : (
        <section className="mt-12 max-w-lg">
          <h1 className="text-3xl font-semibold">
            {company === undefined ? 'Vi kunde inte öppna formuläret' : 'Länken är inte aktiv'}
          </h1>
          <p className="mt-4 text-[var(--gx-text-muted)]">
            {company === undefined ? 'Försök igen om en stund eller ' : 'Du kan fortfarande '}
            <Link href="/kundservice" className="text-[var(--gx-accent)] underline">kontakta Gridex kundservice</Link>.
          </p>
        </section>
      )}
    </div>
  )
}
