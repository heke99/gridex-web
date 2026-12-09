import { createPublicKey, verify } from 'node:crypto'
import {
  compareMobileVersions, compareVersionParts, mobileStoreUrl, parseMobileInstallation, validMobileOs,
  type MobileInstallation, type MobileUpdate, type MobileVersionPolicy,
} from '@/packages/mobile-foundation/src/mobileVersion'

type OtaRelease = {
  runtimeFingerprint: string
  updateGroup: string | null
  mode: 'rollout' | 'republished' | 'embedded_rollback'
  rolloutPercent: number
  verifiedAt: number
}
type Release = MobileInstallation & { maximumOs: string | null; storeUrl: string; availableAt: number; ota?: OtaRelease }
type Manifest = { validUntil: number; releases: Release[] }
const maximumManifestBytes = 32_768
const maximumGuidanceAgeMs = 120_000
const base64url = /^[A-Za-z0-9_-]+$/

function parseTime(value: unknown): number {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(value) ? Date.parse(value) : NaN
}

function parseOtaRelease(value: unknown, availableAt: number): OtaRelease | null {
  if (!value || typeof value !== 'object') return null
  const { runtimeFingerprint, updateGroup, mode, rolloutPercent, verifiedAt } = value as Record<string, unknown>
  const verified = parseTime(verifiedAt)
  const hasGroup = typeof updateGroup === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(updateGroup)
  if (typeof runtimeFingerprint !== 'string' || !/^[a-f0-9]{40}$/.test(runtimeFingerprint) ||
    (mode !== 'rollout' && mode !== 'republished' && mode !== 'embedded_rollback') ||
    (!hasGroup && !(updateGroup === null && mode === 'embedded_rollback')) ||
    typeof rolloutPercent !== 'number' || !Number.isInteger(rolloutPercent) || rolloutPercent < 1 || rolloutPercent > 100 ||
    !Number.isFinite(verified) || verified < availableAt) return null
  return { runtimeFingerprint, updateGroup: typeof updateGroup === 'string' ? updateGroup : null, mode, rolloutPercent, verifiedAt: verified }
}

function parseRelease(value: unknown): Release | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const keys = [row.platform, row.channel, row.applicationId, row.version, row.build, row.minimumOs]
  if (!keys.every(key => typeof key === 'string' && !key.includes('/'))) return null
  const installation = parseMobileInstallation(keys.join('/'))
  const availableAt = parseTime(row.availableAt)
  if (!installation || !Number.isFinite(availableAt) || row.allEligibleStorefronts !== true ||
    typeof row.artifactSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.artifactSha256)) return null
  const maximumOs = row.maximumOs
  if (maximumOs !== null && (!validMobileOs(maximumOs, installation.platform) || compareVersionParts(maximumOs, installation.os) < 0)) return null
  const storeUrl = mobileStoreUrl(row.storeUrl, installation.platform, installation.channel, installation.applicationId)
  if (!storeUrl) return null
  const ota = parseOtaRelease(row.ota, availableAt)
  if (row.ota !== undefined && !ota) return null
  return { ...installation, maximumOs, storeUrl, availableAt, ...(ota ? { ota } : {}) }
}

export function verifyMobileReleaseManifest(envelope: string | undefined, publicKey: string | undefined, now: number): Manifest | null {
  if (!envelope || envelope.length > maximumManifestBytes || !publicKey || publicKey.length > 128 || !base64url.test(publicKey)) return null
  try {
    const { payload, signature } = JSON.parse(envelope)
    if (typeof payload !== 'string' || !base64url.test(payload) || typeof signature !== 'string' ||
      signature.length !== 86 || !base64url.test(signature)) return null
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' })
    const bytes = Buffer.from(payload, 'base64url')
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, bytes, key, Buffer.from(signature, 'base64url'))) return null
    const document = JSON.parse(bytes.toString('utf8'))
    const issuedAt = parseTime(document.issuedAt), validUntil = parseTime(document.validUntil)
    if (document.schemaVersion !== 1 || !Number.isFinite(issuedAt) || !Number.isFinite(validUntil) ||
      issuedAt > now || validUntil <= now || !Array.isArray(document.releases) || document.releases.length > 40) return null
    const releases: Release[] = []
    for (const candidate of document.releases) {
      const release = parseRelease(candidate)
      if (!release || release.availableAt > issuedAt || (release.ota && release.ota.verifiedAt > issuedAt) || releases.some(previous => previous.platform === release.platform &&
        previous.channel === release.channel && previous.applicationId === release.applicationId && compareMobileVersions(previous, release) === 0)) return null
      releases.push(release)
    }
    return { validUntil, releases }
  } catch { return null }
}

function activeManifest(now: number): Manifest | null {
  return verifyMobileReleaseManifest(process.env.GRIDEX_MOBILE_RELEASE_MANIFEST, process.env.GRIDEX_MOBILE_RELEASE_PUBLIC_KEY, now)
}

export function verifiedMobileReleases(now = Date.now()) {
  return activeManifest(now)?.releases ?? []
}

export function publishableMobileVersionPolicies(policies: MobileVersionPolicy[], effectiveAt: number, now = Date.now()): boolean {
  if (!policies.length) return true
  const manifest = activeManifest(now)
  return Boolean(manifest && effectiveAt < manifest.validUntil && policies.every(policy => {
    const threshold = policy.recommended ?? policy.minimum
    return threshold && manifest.releases.some(release => release.platform === policy.platform && release.channel === policy.channel &&
      compareMobileVersions(release, threshold) >= 0)
  }))
}

export function mobileUpdateFor(installation: MobileInstallation | null, policies: MobileVersionPolicy[] | undefined,
  configExpiresAt: string | null, now = Date.now()): MobileUpdate | null {
  if (!installation || process.env.GRIDEX_MOBILE_VERSION_POLICY_ENABLED !== 'true') return null
  const policy = policies?.find(item => item.platform === installation.platform && item.channel === installation.channel)
  if (!policy) return null
  const required = policy.minimum && compareMobileVersions(installation, policy.minimum) < 0
  const recommended = policy.recommended && compareMobileVersions(installation, policy.recommended) < 0
  const threshold = required ? policy.minimum : recommended ? policy.recommended : null
  if (!threshold) return null
  const manifest = activeManifest(now)
  if (!manifest) return null
  const target = manifest.releases.filter(release => release.platform === installation.platform && release.channel === installation.channel &&
    release.applicationId === installation.applicationId && compareVersionParts(installation.os, release.os) >= 0 &&
    (release.maximumOs === null || compareVersionParts(installation.os, release.maximumOs) <= 0) &&
    compareMobileVersions(release, threshold) >= 0).sort((left, right) => compareMobileVersions(right, left))[0]
  if (!target) return null
  const expiresAt = Math.min(now + maximumGuidanceAgeMs, manifest.validUntil, configExpiresAt ? Date.parse(configExpiresAt) : Infinity)
  return expiresAt > now ? { status: required ? 'required' : 'recommended', target: { version: target.version, build: target.build },
    storeUrl: target.storeUrl, expiresAt: new Date(expiresAt).toISOString() } : null
}
