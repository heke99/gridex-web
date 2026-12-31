import { createHash } from 'node:crypto'
import { fetchOpsWebsiteLegalBundle, type OpsWebsiteLegalBundle } from '@/lib/ops/client'
import { needsOrderReview, publicTerms, type OrderConfirmation, type OrderReview } from './orderTerms'

export function reviewForBundle(bundle: Pick<OpsWebsiteLegalBundle, 'raw' | 'complete' | 'offer_reference'>): OrderReview | null {
  if (!bundle.complete) throw new Error('Ofullständiga avtalsvillkor')
  if (!Object.hasOwn(bundle.raw, 'order_terms')) return null
  const terms = publicTerms.parse(bundle.raw.order_terms)
  const buttonValue = createHash('sha256').update(JSON.stringify([bundle.offer_reference, terms])).digest('hex')
  return { ...terms, buttonValue }
}

export async function readOrderConfirmation(
  customer: string, direction: string, reference: string, form: FormData,
  load = fetchOpsWebsiteLegalBundle,
): Promise<{ order_confirmation?: OrderConfirmation } | null> {
  if (!needsOrderReview(customer, direction)) return {}
  const review = reviewForBundle(await load(reference))
  const buttons = form.getAll('payment_obligation')
  const choices = form.getAll('optional_payment')
  if (!review) return buttons.length || choices.length ? null : {}
  if (buttons.length !== 1 || buttons[0] !== review.buttonValue) return null
  const receipt = review.production_receipt_terms
  if (choices.length && (!receipt?.optional_payment || choices.length !== 1 || choices[0] !== receipt.sha256)) return null
  return {
    order_confirmation: {
      payment_obligation: { version: review.payment_obligation.version, accepted: true },
      ...(receipt && { production_receipt_terms: { sha256: receipt.sha256, accepted: choices.length === 1 } }),
    },
  }
}
