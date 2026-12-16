import { publicTitle } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import SeoLandingPage from '@/components/seo/SeoLandingPage'
import { DEFAULT_LAST_MODIFIED, SITE_OG_IMAGE, SITE_URL, findPage, glossaryPages } from '@/lib/seo/content'

export const dynamic = 'force-static'

export function generateStaticParams() {
  return glossaryPages.map((page) => ({ slug: page.slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const page = findPage(glossaryPages, slug)
  if (!page) return {}

  return {
    title: publicTitle(page.title),
    description: page.description,
    alternates: { canonical: `${SITE_URL}${page.path}` },
    openGraph: {
    images: [SITE_OG_IMAGE],
      title: page.title,
      description: page.description,
      url: `${SITE_URL}${page.path}`,
      type: 'article',
      locale: 'sv_SE',
      siteName: 'Gridex El AB',
    },
    robots: { index: true, follow: true },
  }
}

export default async function GlossarySeoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const page = findPage(glossaryPages, slug)
  if (!page) notFound()

  page.lastModified = page.lastModified ?? DEFAULT_LAST_MODIFIED

  return (
    <SeoLandingPage
      page={page}
      sectionLabel="Ordlista"
      sectionHref="/ordlista"
      schemaType="article"
    />
  )
}
