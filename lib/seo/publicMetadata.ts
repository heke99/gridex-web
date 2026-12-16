import type { Metadata } from 'next'
import { SITE_OG_IMAGE } from './content'

export function publicTitle(title: string) {
  return { absolute: /\bGridex\b/i.test(title) ? title : `${title} | Gridex` }
}

export function publicMetadata(page: Metadata & {
  title: string
  description: string
  alternates: { canonical: string }
}): Metadata {
  const title = publicTitle(page.title)
  return {
    ...page,
    title,
    openGraph: {
      type: 'website',
      siteName: 'Gridex El AB',
      locale: 'sv_SE',
      url: page.alternates.canonical,
      title: title.absolute,
      description: page.description,
      images: [SITE_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title: title.absolute,
      description: page.description,
      images: [SITE_OG_IMAGE.url],
    },
  }
}
