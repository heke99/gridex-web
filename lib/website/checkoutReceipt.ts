import type { OpsWebsiteApplicationStatus } from '@/lib/ops/client/types'

type Checkout = OpsWebsiteApplicationStatus['checkout']

/** A lifecycle stage or an agreement status alone is not a successful checkout. */
export function signedCheckout(checkout?: Checkout | null) {
  return checkout?.thank_you_ready === true && checkout.outcome === 'agreement_signed' &&
    (checkout.page_state === 'success' || checkout.page_state === 'success_action_required') &&
    (checkout.agreement?.status === 'signed' || checkout.agreement?.status === 'active') &&
    Boolean(checkout.agreement.signed_at && Number.isFinite(Date.parse(checkout.agreement.signed_at)))
}

export function needsCustomerAction(checkout?: Checkout | null) {
  return checkout?.customer_action_required === true || checkout?.page_state === 'action_required' ||
    checkout?.page_state === 'success_action_required'
}

export function confirmationMessage(status?: Checkout['confirmation_email']['status']) {
  switch (status) {
    case 'not_expected': return 'Ingen avtalsbekräftelse förväntas ännu.'
    case 'pending': return 'Avtalsbekräftelsen förbereds.'
    case 'queued': return 'Avtalsbekräftelsen är köad.'
    case 'sent': return 'Avtalsbekräftelsen har skickats.'
    case 'delivered': return 'Avtalsbekräftelsen har levererats till mottagarens mejlserver.'
    case 'failed': return 'Avtalsbekräftelsen kunde inte levereras. Vi följer upp ärendet.'
    default: return 'Leveransstatus för avtalsbekräftelsen saknas.'
  }
}
