import { createHash } from 'node:crypto'
import { getGridexWebsiteSigningConfiguration } from '@/lib/ops/config'

type Purpose = 'pricing-quote' | 'energy-area' | 'checkout-handoff' | 'application-result'

export type WebsiteSigningKey = {
  kid: string
  key: string
}

function validSourceSecret(value: string | undefined): string | null {
  const normalized = value?.trim()
  if (!normalized) return null
  let byteLength = Buffer.byteLength(normalized)
  try {
    const decoded = Buffer.from(normalized, 'base64url')
    if (decoded.length >= 32) byteLength = decoded.length
  } catch {
    // Plain random strings are allowed when they contain at least 32 bytes.
  }
  return byteLength >= 32 ? normalized : null
}

function derive(source: string, purpose: Purpose): string {
  return createHash('sha256')
    .update(`gridex-web-state:${purpose}:v2:${source}`)
    .digest('base64url')
}

export function websiteServerSigningKeyring(purpose: Purpose): {
  active: WebsiteSigningKey
  verification: WebsiteSigningKey[]
} | null {
  const configuration = getGridexWebsiteSigningConfiguration()
  const activeSource = validSourceSecret(configuration.activeSecret)
  if (!activeSource) return null
  const active = {
    kid: configuration.activeKid,
    key: derive(activeSource, purpose),
  }
  const previousSource = validSourceSecret(configuration.previousSecret)
  const previous = previousSource
    ? {
        kid: configuration.previousKid,
        key: derive(previousSource, purpose),
      }
    : null
  if (previous?.kid === active.kid) return null
  return {
    active,
    verification: previous ? [active, previous] : [active],
  }
}

export function websiteServerSigningSecret(purpose: Purpose): string | null {
  return websiteServerSigningKeyring(purpose)?.active.key ?? null
}

export function websiteServerSigningConfigured(): boolean {
  return Boolean(websiteServerSigningKeyring('pricing-quote'))
}
