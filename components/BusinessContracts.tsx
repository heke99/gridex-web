import Link from 'next/link'

const audiences = [
  {
    slug: 'foretag',
    title: 'Företag',
    description: 'Jämför elavtal för kontor, produktion och industri utifrån när ni använder el och vad den kostar per år.',
    action: 'Elavtal för företag',
    icon: 'M3 21V4h11v17M14 9h7v12M1 21h22M7 8h3M7 12h3M7 16h3M17 13h1M17 17h1',
  },
  {
    slug: 'fastighetsagare',
    title: 'Fastigheter',
    description: 'Se vad fastighetselen kostar i varje hyreshus och jämför påslag och fasta avgifter per anläggning.',
    action: 'Elavtal för fastighetsägare',
    icon: 'M2 10 12 2l10 8M4 9v12h16V9M10 21v-6h4v6M8 11h1M15 11h1',
  },
]

export default function BusinessContracts() {
  return (
    <section aria-labelledby="verksamhet-elavtal" className="space-y-5">
      <h2 id="verksamhet-elavtal" className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
        Elavtal för företag och fastighetsägare
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        {audiences.map(({ slug, title, description, action, icon }) => (
          <Link
            key={slug}
            href={`/elavtal/${slug}`}
            aria-labelledby={`avtal-${slug}`}
            className="group flex min-w-0 flex-col rounded-2xl border border-white/20 bg-[var(--gx-surface-raised)] p-5 transition-colors hover:border-[var(--gx-accent)] focus-visible:outline-offset-4 sm:p-7"
          >
            <h3 className="flex items-center gap-3 text-xl font-semibold sm:text-2xl">
              <svg aria-hidden="true" className="size-7 text-[var(--gx-accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
                <path d={icon} />
              </svg>
              {title}
            </h3>
            <p className="mb-6 mt-3 max-w-[46ch] leading-7 text-gray-300">{description}</p>
            <span id={`avtal-${slug}`} className="mt-auto inline-flex min-h-12 items-center justify-between gap-3 rounded-lg bg-[var(--gx-accent)] px-4 py-3 text-sm font-bold text-[var(--gx-accent-ink)] transition-colors group-hover:bg-[var(--gx-accent-hover)] sm:text-base">
              {action}
              <svg aria-hidden="true" className="size-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 12h16m-7-7 7 7-7 7" />
              </svg>
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}
