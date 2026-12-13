'use client'

import { useSelectedLayoutSegment } from 'next/navigation'
import PublicHeader from './PublicHeader'

export default function PublicSiteHeader() {
  return useSelectedLayoutSegment() === '(public)' ? <PublicHeader resolveAuthClientSide /> : null
}
