import { privateJsonResponse, readWebJson } from '@/lib/api/webBoundary'
import { moveOutPayload, object } from '@/lib/customerPortal/writeValidation'
import { readMoveOutReceipt } from '@/lib/customerPortal/writeResponse'
import type { submitMoveOutAttempt } from '@/lib/customerPortal/moveOutAttempt'
import type { fetchOpsCustomerPortalBundle, OpsPortalIdentity } from '@/lib/ops/client'
import { OpsError } from '@/lib/ops/errors'
import { isStrictCalendarDate, moveOutDateBounds } from '@/lib/website/businessDate'
import { parseRequestedStartSelection } from '@/lib/website/requestedStart'

type Ports = {
  enabled: () => boolean
  authenticate: (token: string, signal: AbortSignal) => Promise<string | null>
  identity: (subject: string, token: string, signal: AbortSignal) => Promise<OpsPortalIdentity>
  bundle: typeof fetchOpsCustomerPortalBundle
  submit: typeof submitMoveOutAttempt
  available: (signal: AbortSignal) => Promise<boolean>
}

const failure = (status: number, error: string) => privateJsonResponse({ error }, { status })
const invalid = () => failure(400, 'Kontrollera datum och flyttuppgifter.')
const reference = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value)

export function mobileMove(kind: 'move-in' | 'move-out', ports: Ports) {
  return async (request: Request) => {
    if (!ports.enabled()) return failure(404, 'Mobilanslutningen är inte aktiverad.')
    if (request.method !== 'POST' || new URL(request.url).search) return invalid()
    const token = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token) return failure(401, 'Logga in igen.')
    if (!/^[A-Za-z0-9._:+~-]{8,200}$/.test(request.headers.get('idempotency-key') ?? '')) return invalid()

    try {
      const subject = await ports.authenticate(token, request.signal)
      if (!subject) return failure(401, 'Logga in igen.')
      const parsed = await readWebJson<unknown>(request, { maxBytes: 4096 })
      if (!parsed.ok) return parsed.response
      const body = object(parsed.value)
      const allowed = kind === 'move-in' ? ['date'] : ['date', 'facilityReference', 'contractReference']
      if (!body || Object.keys(body).some(key => !allowed.includes(key)) || !isStrictCalendarDate(body.date)) return invalid()
      const { date, facilityReference, contractReference } = body
      const identity = await ports.identity(subject, token, request.signal)
      if (identity.userId !== subject || (!identity.externalCustomerId && !identity.customerNumber)) {
        return failure(409, 'Kundkopplingen kunde inte bekräftas.')
      }
      if (kind === 'move-in') {
        // Inflyttning kräver en ny offert för den nya adressen. Ett datum är inte en beställning.
        if (!parseRequestedStartSelection({ mode: 'specific_date', requestedDate: date }).ok) return invalid()
        if (!await ports.available(request.signal)) return failure(409, 'Det går inte att teckna nytt elavtal just nu.')
        return privateJsonResponse({ data: { accepted: true, status: 'checkout_required', date } })
      }

      if (!reference(facilityReference) || (contractReference !== undefined && !reference(contractReference)) ||
          date > moveOutDateBounds().max) return invalid()
      const moveOut = moveOutPayload({ facility_reference: facilityReference, requested_move_out_date: date,
        customer_contract_reference: contractReference, reason: 'customer_requested_move_out' })
      if (!moveOut) return invalid()

      // Samma beständiga nyckel som på webben. Låt utkorgen läsa ett sparat kvitto
      // innan den kontrollerar datum och nuvarande anläggning för en ny anmälan.
      const result = await ports.submit({ identity, moveOut, verifyNewAttempt: async () => {
        const bundle = await ports.bundle(identity)
        const missing = bundle.bundleStatus?.unavailableSections
        if (missing?.includes('sites') || !bundle.sites.some(site => site.facility_reference === facilityReference) ||
            (contractReference && (missing?.includes('contracts') || !bundle.contracts.some(contract =>
              contract.contract_reference === contractReference && contract.facility_reference === facilityReference)))) {
          throw new OpsError('Anläggningen kunde inte verifieras.', 409)
        }
      } })
      const data = { accepted: true, date, facilityReference }
      if (result.pending) return privateJsonResponse({ data: { ...data, status: 'pending' } }, { status: 202 })
      const receipt = readMoveOutReceipt(result.receipt, facilityReference, date, contractReference)
      if (!receipt) return failure(503, 'Kvittot kunde inte bekräftas.')
      return privateJsonResponse({ data: { ...data, status: 'submitted', reference: receipt.completion_reference } })
    } catch (error) {
      if (error instanceof OpsError) {
        if (error.status === 400 || error.status === 422) return invalid()
        if ([403, 404, 409].includes(error.status)) return failure(409, 'Flyttuppgifterna behöver kontrolleras.')
        if (error.status === 429) return failure(429, 'För många försök. Vänta en stund.')
      }
      return failure(503, 'Flytten kunde inte bekräftas. Försök igen med samma uppgifter.')
    }
  }
}
