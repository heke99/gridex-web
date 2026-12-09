import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import type {
  WebsitePricingPreview,
  WebsitePricingQuoteContext,
} from '@/lib/website/publicApi'
import type { WebsiteCustomerType } from '@/lib/website/customerType'
import type { QuoteVerificationReceipt } from '@/lib/website/canonicalQuoteValidation'
import type { WebsiteConsumptionProfile } from '@/lib/website/consumptionEstimator'
import { websiteServerSigningKeyring } from '@/lib/website/serverTokenSecret'

export type WebsiteCheckoutContext = {
  customerType: WebsiteCustomerType
  selectedOffer: string
  pricingPreview: WebsitePricingPreview
  quoteContext: WebsitePricingQuoteContext
}

type StoredRow = { public_context: WebsiteCheckoutContext; expires_at: string }
type HandoffRow = StoredRow & { token_nonce: string; token_key_id: string; token_hash: string }
type IssuanceReceipt = { status: 'issued'; pricingSnapshotReference: string; quoteReference: string; issuedAt: string }

export type WebsiteCheckoutIntent = {
  customerType: WebsiteCustomerType
  selectedOffer: string
  quoteAttemptId: string
  consumptionProfile: WebsiteConsumptionProfile
  location: { postalCode: string; city: string; address: string }
  requestedStartMode: WebsitePricingQuoteContext['requested_start_mode']
  requestedStartDate: string | null
  resolutionToken: string
}

const CHECKOUT_HANDOFF_TTL_MS = 24 * 60 * 60_000

function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) throw new Error('Website checkout context storage is not configured.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function intentHash(intent: WebsiteCheckoutIntent): string {
  const { postalCode, city, address } = intent.location
  return tokenHash(JSON.stringify([intent.customerType, intent.selectedOffer, intent.quoteAttemptId.toLowerCase(),
    intent.consumptionProfile, postalCode, city, address, intent.requestedStartMode, intent.requestedStartDate, intent.resolutionToken]))
}

function handoffToken(attemptHash: string, nonce: string, key: string): string {
  return createHmac('sha256', key).update(`${attemptHash}:${nonce}`).digest('base64url')
}

function recoverHandoff(row: HandoffRow | null, digest: string, ring: NonNullable<ReturnType<typeof websiteServerSigningKeyring>>) {
  if (!row) return null
  const key = ring.verification.find(candidate => candidate.kid === row.token_key_id)
  if (!key) return null
  const token = handoffToken(digest, row.token_nonce, key.key)
  if (tokenHash(token) !== row.token_hash || !row.public_context?.pricingPreview) return null
  return { token, context: row.public_context }
}

export async function readWebsiteCheckoutHandoff(intent: WebsiteCheckoutIntent, signal: AbortSignal) {
  const ring = websiteServerSigningKeyring('checkout-handoff')
  if (!ring) return null
  const digest = intentHash(intent)
  const { data, error } = await serviceClient().from('website_checkout_contexts')
    .select('public_context,expires_at,token_nonce,token_key_id,token_hash')
    .eq('attempt_hash', digest).gt('expires_at', new Date().toISOString()).abortSignal(signal).maybeSingle<HandoffRow>()
  if (error?.code === '42703' || error?.code === 'PGRST204') return null
  if (error) throw new Error('Checkout handoff lookup failed')
  return recoverHandoff(data, digest, ring)
}

export async function prepareWebsiteCheckoutHandoff(intent: WebsiteCheckoutIntent, context: WebsiteCheckoutContext,
  verification: QuoteVerificationReceipt | IssuanceReceipt, signal: AbortSignal) {
  const ring = websiteServerSigningKeyring('checkout-handoff')
  if (!ring) return null
  const digest = intentHash(intent)
  const nonce = randomUUID()
  const { data, error } = await serviceClient().rpc('gridex_prepare_checkout_handoff', {
    p_attempt_hash: digest, p_token_nonce: nonce, p_token_key_id: ring.active.kid,
    p_token_hash: tokenHash(handoffToken(digest, nonce, ring.active.key)),
    p_context: { ...context, verification },
  }).abortSignal(signal).single<HandoffRow>()
  if (error?.code === '42883' || error?.code === 'PGRST202') return null
  if (error) throw new Error('Checkout handoff storage failed')
  const prepared = recoverHandoff(data, digest, ring)
  if (!prepared) throw new Error('Checkout handoff receipt could not be verified')
  return prepared
}

export async function createWebsiteCheckoutContext(
  context: WebsiteCheckoutContext,
  verification: QuoteVerificationReceipt,
): Promise<string> {
  const client = serviceClient()
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  // This is only a technical handoff-token retention window. It is deliberately
  // independent from quote validity; the canonical quote remains verifiable in OPS.
  const expiresAt = new Date(now + CHECKOUT_HANDOFF_TTL_MS).toISOString()

  const { error } = await client.from('website_checkout_contexts').insert({
    token_hash: tokenHash(token),
    public_context: { ...context, verification },
    expires_at: expiresAt,
  })
  if (error) throw new Error(`Website checkout context storage failed: ${error.message}`)
  return token
}

export async function cleanupExpiredWebsiteCheckoutContexts(): Promise<void> {
  const { error } = await serviceClient()
    .from('website_checkout_contexts')
    .delete()
    .lte('expires_at', new Date().toISOString())
  if (error) throw new Error('Website checkout context cleanup failed.')
}

export async function readWebsiteCheckoutContext(
  token: string | null | undefined,
): Promise<WebsiteCheckoutContext | null> {
  const normalized = token?.trim() ?? ''
  if (!/^[A-Za-z0-9_-]{32,160}$/.test(normalized)) return null
  const { data, error } = await serviceClient()
    .from('website_checkout_contexts')
    .select('public_context,expires_at')
    .eq('token_hash', tokenHash(normalized))
    .gt('expires_at', new Date().toISOString())
    .maybeSingle<StoredRow>()
  if (error) throw new Error(`Website checkout context read failed: ${error.message}`)
  if (!data?.public_context) return null
  const { customerType, selectedOffer, pricingPreview, quoteContext } = data.public_context
  return { customerType, selectedOffer, pricingPreview, quoteContext }
}
