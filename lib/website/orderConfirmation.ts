import { createHash } from 'node:crypto'
import { fetchOpsWebsiteLegalBundle, type OpsWebsiteLegalBundle } from '@/lib/ops/client'
import { methodSchema, type MethodEvidence, needsOrderReview, publicTerms, type OrderConfirmation, type OrderReview } from './orderTerms'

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

type Bundle = Pick<OpsWebsiteLegalBundle, 'raw' | 'complete' | 'offer_reference'>
export function checkoutReview(bundle: Bundle) {
  const orderReview = reviewForBundle(bundle)
  const { metering_method: fixed, metering_method_options: options } = bundle.raw
  if (fixed !== undefined && options !== undefined) throw Error('Motstridiga mätvillkor')
  const rows = fixed !== undefined ? [methodSchema.parse(fixed)] :
    options === undefined ? [] : methodSchema.array().length(2).parse(options)
  if (new Set(rows.map(m => m.code)).size !== rows.length) throw Error('Dubbla mätvillkor')
  const methods = rows.map(row => ({
    ...row, buttonValue: createHash('sha256')
      .update(JSON.stringify([bundle.offer_reference, orderReview?.buttonValue, rows, row.code])).digest('hex'),
  }))
  return { orderReview, methods }
}

export async function readCheckout(
  customer: string, direction: string, reference: string, form: FormData,
  load = fetchOpsWebsiteLegalBundle,
): Promise<{ order: { order_confirmation?: OrderConfirmation }; metering?: MethodEvidence } | null> {
  const codes = form.getAll('requested_metering_method')
  const acknowledgements = form.getAll('metering_confirmation')
  if (direction !== 'consumption') return codes.length || acknowledgements.length ? null : { order: {} }
  const bundle = await load(reference)
  if (bundle.offer_reference !== reference) return null
  const { orderReview, methods } = checkoutReview(bundle)
  const payment = needsOrderReview(customer, direction) && orderReview
  let metering: MethodEvidence | undefined
  const verified = new FormData()
  for (const [k,v] of form) if (k === 'payment_obligation' || k === 'optional_payment') verified.append(k,v)
  if (methods.length) {
    const method = methods.find(m => m.code === codes[0])
    const clicked = payment ? verified.getAll('payment_obligation') : acknowledgements
    if (!method || codes.length !== 1 || clicked.length !== 1 || clicked[0] !== method.buttonValue) return null
    if (payment) verified.set('payment_obligation', payment.buttonValue)
    metering = { requested_metering_method: method.code, metering_method_text: method.text }
  } else if (codes.length || acknowledgements.length) return null
  if (payment && acknowledgements.length) return null
  const order = await readOrderConfirmation(customer, direction, reference, verified, async () => bundle)
  return order ? { order, ...(metering && { metering }) } : null
}
