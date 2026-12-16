import { publicMetadata } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import Link from 'next/link'
import Breadcrumbs from '@/components/seo/Breadcrumbs'
import JsonLd, { breadcrumbJsonLd, itemListJsonLd, webPageJsonLd } from '@/components/seo/JsonLd'
import { SITE_URL, canonicalPublicRoutes, elavtalPages, elprisPages, guidePages, glossaryPages, marketPages } from '@/lib/seo/content'

export const dynamic = 'force-static'

export const metadata: Metadata = publicMetadata({
  title: 'Webbplatskarta för Gridex',
  description: 'Hitta elavtal, elpriser, laddning, kundservice, guider och villkor på Gridex.',
  alternates: { canonical: `${SITE_URL}/sitemap` },
  robots: { index: true, follow: true },
})

const labels = new Map<string, string>([
  ...[...elavtalPages, ...elprisPages, ...guidePages, ...glossaryPages, ...marketPages]
    .map(({ path, h1 }) => [path, h1] as [string, string]),
  ['/', 'Startsida'], ['/elavtal', 'Jämför elavtal'], ['/elpriser', 'Elpriser per elområde'],
  ['/elpriser/elpris-idag', 'Elpris idag'], ['/energiguide', 'Energiguiden'],
  ['/guider', 'Alla guider'], ['/ordlista', 'Ordlista för elavtal och elpris'],
  ['/laddning', 'Laddabonnemang för elbil'], ['/foretag/flottladdning', 'Flottladdning för företag'],
  ['/utvecklare', 'Partner-API för laddning'], ['/kundservice/laddning', 'Hjälp med laddning'],
  ['/teckna-avtal', 'Teckna elavtal'], ['/kundservice', 'Kundservice'], ['/vanliga-fragor', 'Vanliga frågor'],
  ['/integritetspolicy', 'Integritetspolicy'], ['/allmanna-villkor', 'Allmänna villkor'],
  ['/angerratt', 'Ångerrätt'], ['/prisvillkor', 'Prisvillkor'], ['/fullmakt', 'Fullmakt'],
  ['/cookies', 'Cookiepolicy'], ['/angerblankett', 'Ångerblankett'], ['/foretagsvillkor', 'Företagsvillkor'],
])

function labelFromPath(path: string) {
  return labels.get(path) ?? path
}

const groups = [
  { id: 'huvudsidor', title: 'Huvudsidor', match: (path: string) => ['/', '/energiguide', '/teckna-avtal', '/kundservice', '/vanliga-fragor'].includes(path) },
  { id: 'laddning', title: 'Laddning', match: (path: string) => ['/laddning', '/foretag/flottladdning', '/kundservice/laddning', '/utvecklare'].includes(path) },
  { id: 'elavtal', title: 'Elavtal', match: (path: string) => path.startsWith('/elavtal') },
  { id: 'elpriser', title: 'Elpriser', match: (path: string) => path.startsWith('/elpriser') },
  { id: 'guider', title: 'Guider', match: (path: string) => path.startsWith('/guider') },
  { id: 'ordlista', title: 'Ordlista', match: (path: string) => path.startsWith('/ordlista') },
  { id: 'elbolag', title: 'Elbolag och nätägare', match: (path: string) => path.startsWith('/elbolag') || path.startsWith('/elhandlare') || path.startsWith('/natagare') },
  { id: 'juridik', title: 'Juridik', match: (path: string) => ['/integritetspolicy', '/allmanna-villkor', '/angerratt', '/prisvillkor', '/fullmakt', '/cookies', '/angerblankett', '/foretagsvillkor'].includes(path) },
]

export default function HtmlSitemapPage() {
  const sections = groups.map(group => ({ ...group, paths: canonicalPublicRoutes.filter(group.match) }))
  const itemList = sections.flatMap(group => group.paths).map((path) => ({
    name: labelFromPath(path),
    url: `${SITE_URL}${path === '/' ? '' : path}`,
  }))

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 md:py-12">
      <JsonLd
        data={[
          breadcrumbJsonLd([
            { name: 'Start', url: SITE_URL },
            { name: 'Webbplatskarta', url: `${SITE_URL}/sitemap` },
          ]),
          webPageJsonLd({
            name: 'Webbplatskarta',
            description: 'Alla viktiga publika sidor på Gridex.',
            url: `${SITE_URL}/sitemap`,
          }),
          itemListJsonLd({ name: 'Gridex sitemap', items: itemList }),
        ]}
      />
      <Breadcrumbs items={[{ label: 'Start', href: '/' }, { label: 'Webbplatskarta', href: '/sitemap' }]} />

      <section className="rounded-3xl border border-white/10 bg-[#0B0F17] p-5 sm:p-8">
        <div className="inline-flex rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300">
          Webbplatskarta
        </div>
        <h1 className="mt-5 text-3xl font-bold tracking-tight text-white md:text-5xl">
          Alla viktiga sidor på Gridex
        </h1>
        <p className="mt-4 max-w-3xl text-lg leading-8 text-gray-300">
          Hitta elavtal, läs om laddning eller få hjälp med din faktura.
        </p>
        <nav aria-label="Gå till ett område" className="mt-6 flex flex-wrap gap-2">
          {sections.map(({ id, title }) => (
            <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center rounded-lg border border-cyan-300/50 bg-cyan-300/10 px-4 text-sm font-semibold text-cyan-100 hover:bg-cyan-300/20">
              {title}
            </a>
          ))}
        </nav>
      </section>

      <div className="space-y-6">
        {sections.map(({ id, title, paths }) => {
          if (paths.length === 0) return null

          return (
            <section key={id} id={id} className="scroll-mt-32 rounded-3xl border border-white/10 bg-gray-950 p-4 sm:p-6">
              <h2 className="text-xl font-bold text-white">{title}</h2>
              <div className="mt-4 grid gap-2 md:grid-cols-2">
                {paths.map((path) => (
                  <Link
                    key={path}
                    href={path}
                    prefetch={false}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-sm font-medium text-gray-100 transition hover:border-cyan-400 hover:text-cyan-200 [overflow-wrap:anywhere]"
                  >
                    {labelFromPath(path)}<span aria-hidden="true" className="text-cyan-300">→</span>
                  </Link>
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
