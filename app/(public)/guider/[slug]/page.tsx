import { publicTitle } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import SeoLandingPage from '@/components/seo/SeoLandingPage'
import { SITE_OG_IMAGE, SITE_URL, findPage, guidePages } from '@/lib/seo/content'

export const dynamic = 'force-static'

export function generateStaticParams() {
  return guidePages.map((page) => ({ slug: page.slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const page = findPage(guidePages, slug)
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

export default async function GuideSeoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const page = findPage(guidePages, slug)
  if (!page) notFound()

  return (
    <SeoLandingPage
      page={page}
      sectionLabel="Guider"
      sectionHref="/guider"
      schemaType="article"
    />
  )
}
