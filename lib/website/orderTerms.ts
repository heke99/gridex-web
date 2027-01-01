import { z } from 'zod'

const price = z.string().regex(/^\d{1,7}(?:\.\d{1,6})?$/)
const adjustment = z.string().regex(/^-?\d{1,7}(?:\.\d{1,6})?$/)
const word = z.string().refine(value => Boolean(value.trim()))
export const paymentVersion = 'payment_obligation_v1'
export const publicTerms = z.strictObject({
  payment_obligation: z.strictObject({ version: z.literal(paymentVersion), text: word, button: word }),
  production_receipt_terms: z.strictObject({
    sequence_number: z.string().regex(/^[1-9]\d*$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/), valid_from: word, created_at: word,
    terms_text: word, examples: word.optional(), optional_payment: word.optional(),
    price_model: z.strictObject({
      kind: z.enum(['quarter_hour', 'fixed']), negativePrice: z.enum(['floor_zero', 'pay_negative_spot_only']),
      adjustmentOrePerKwh: adjustment, monthlyFeeSekExVat: price, fixedOrePerKwh: price.optional(),
      monthlyFeePartialMonth: z.enum(['per_day', 'full']).optional(), sharedUnusedCompensated: z.boolean().optional(),
    }).refine(model => model.kind !== 'fixed' || model.fixedOrePerKwh !== undefined),
  }).refine(value => value.price_model.negativePrice === 'pay_negative_spot_only'
    ? Boolean(value.examples && value.optional_payment) : value.optional_payment === undefined).optional(),
})

export type OrderReview = z.infer<typeof publicTerms> & { buttonValue: string }
export type OrderConfirmation = {
  payment_obligation: { version: typeof paymentVersion; accepted: true }
  production_receipt_terms?: { sha256: string; accepted: boolean }
}

export function needsOrderReview(customer: string, direction?: string | null) {
  return customer === 'private' && direction === 'consumption'
}

export const methodSchema = z.strictObject({
  code: z.enum(['Z03', 'Z04']), label: word,
  text: z.string().max(512).refine(value => Boolean(value.trim())),
})
export type MethodReview = z.infer<typeof methodSchema> & { buttonValue: string }
export type MethodEvidence = { requested_metering_method: MethodReview['code']; metering_method_text: string }
