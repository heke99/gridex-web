import { publicTitle } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import MarketSeoPage from '@/components/seo/MarketSeoPage'
import { SITE_OG_IMAGE, SITE_URL, findPageByPath, marketPages } from '@/lib/seo/content'

export const dynamic = 'force-static'

const page = findPageByPath(marketPages, '/elbolag/byta-fran-annat-elbolag')

export const metadata: Metadata = {
  title: publicTitle(page?.title ?? 'Gridex'),
  description: page?.description ?? 'Information från Gridex.',
  alternates: { canonical: `${SITE_URL}/elbolag/byta-fran-annat-elbolag` },
  robots: { index: true, follow: true },
  openGraph: page
    ? {
        images: [SITE_OG_IMAGE],
        title: page.title,
        description: page.description,
        url: `${SITE_URL}/elbolag/byta-fran-annat-elbolag`,
        siteName: 'Gridex El AB',
        locale: 'sv_SE',
        type: 'website',
      }
    : undefined,
}

export default function Page() {
  return (
    <MarketSeoPage
      path="/elbolag/byta-fran-annat-elbolag"
      sectionLabel="Elbolag"
      sectionHref="/elbolag"
      schemaType="article"
    />
  )
}
