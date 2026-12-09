// Central helper for translating backend status codes to customer-friendly text.
// This file defines functions for displaying status labels, next step descriptions and missing field labels
// consistently across the customer portal. If a status or field is unknown the helper will return a safe fallback.

export function statusLabel(status?: string | null): string {
  // Normalize null/undefined to empty string
  const code = status ?? ''
  switch (code) {
    case 'application_received':
      return 'Teckning mottagen'
    case 'needs_facility_data':
    case 'facility_data_requested':
      return 'Anläggningsuppgifter kontrolleras'
    case 'awaiting_customer_action':
      return 'Komplettering kan behövas'
    case 'awaiting_grid_owner_response':
      return 'Väntar på nätägare'
    case 'facility_verified':
      return 'Anläggning verifierad'
    case 'ready_for_switch':
      return 'Redo för nästa steg'
    case 'switch_requested':
      return 'Leverantörsbyte påbörjat'
    case 'switch_confirmed':
      return 'Leverantörsbyte bekräftat'
    case 'active_customer':
    case 'active':
      return 'Aktiv kund'
    case 'accepted':
      return 'Godkänt'
    case 'revoked':
      return 'Återkallad'
    case 'expired':
      return 'Utgången'
    case 'rejected_or_cancelled':
      return 'Avbruten eller nekad'
    default:
      return 'Status uppdateras'
  }
}

export function contractStatusLabel(status?: string | null): string {
  switch (status) {
    case 'draft': return 'Utkast'
    case 'pending_signature': return 'Väntar på signering'
    case 'signature_failed': return 'Signering misslyckades'
    case 'signed': return 'Signerat'
    case 'active': return 'Aktivt'
    case 'terminated': return 'Uppsagt'
    case 'cancelled': return 'Avbrutet'
    case 'expired': return 'Utgånget'
    default: return statusLabel(status)
  }
}

export function supplierSwitchStatusLabel(status: string): string | null {
  switch (status) {
    case 'pending':
    case 'ready_for_switch': return 'Leverantörsbytet förbereds'
    case 'submitted':
    case 'sent':
    case 'requested':
    case 'processing':
    case 'in_progress':
    case 'queued':
    case 'switch_requested': return 'Leverantörsbytet behandlas'
    case 'blocked':
    case 'missing_data':
    case 'awaiting_data':
    case 'awaiting_customer_action': return 'Vi inväntar komplettering'
    case 'awaiting_grid_owner_response': return 'Väntar på nätägare'
    case 'accepted': return 'Bytet är godkänt, inväntar leveransstart'
    case 'confirmed':
    case 'switch_confirmed': return 'Leverantörsbytet är bekräftat'
    case 'complete':
    case 'completed':
    case 'switched': return 'Leverantörsbytet är klart'
    case 'rejected':
    case 'declined':
    case 'failed':
    case 'cancelled':
    case 'canceled':
    case 'rejected_or_cancelled': return 'Leverantörsbytet behöver hanteras'
    default: return null
  }
}

export function powerOfAttorneyStatusLabel(status?: string | null): string {
  switch (status) {
    case 'signed': return 'Signerad'
    case 'active': return 'Giltig'
    case 'revoked': return 'Återkallad'
    case 'expired': return 'Utgången'
    default: return statusLabel(status)
  }
}

export function powerOfAttorneyScopeLabel(scope: string): string {
  switch (scope) {
    case 'supplier_switch': return 'Leverantörsbyte'
    case 'facility_information_lookup':
    case 'facility_data_request': return 'Inhämtning av anläggningsuppgifter'
    case 'metering_point_lookup': return 'Inhämtning av mätpunktsuppgifter'
    case 'metering_values': return 'Mottagning av mätvärden'
    default: return 'Okänt ändamål'
  }
}

export function statusDescription(status?: string | null): string {
  // Provides a short explanation for the given status when displaying on the thank-you page.
  const code = status ?? ''
  switch (code) {
    case 'needs_facility_data':
    case 'facility_data_requested':
      return 'Vi har tagit emot din teckning och kontrollerar dina anläggningsuppgifter. Du behöver inte teckna igen.'
    case 'awaiting_customer_action':
      return 'Vi har tagit emot din teckning. Om vi behöver komplettering kontaktar vi dig.'
    case 'awaiting_grid_owner_response':
      return 'Vi har tagit emot din teckning och väntar på uppgifter från nätägaren.'
    case 'facility_verified':
      return 'Dina anläggningsuppgifter är verifierade och vi förbereder nästa steg.'
    case 'ready_for_switch':
      return 'Din teckning är mottagen och uppgifterna är redo för nästa steg.'
    case 'switch_requested':
      return 'Din teckning är mottagen och leverantörsbytet är påbörjat.'
    case 'switch_confirmed':
      return 'Ditt leverantörsbyte är bekräftat.'
    case 'active_customer':
    case 'active':
      return 'Ditt avtal är aktivt. Du kan följa dina uppgifter på Mina sidor.'
    case 'rejected_or_cancelled':
      return 'Teckning kunde inte gå vidare. Kontakta oss om du vill veta mer.'
    default:
      return 'Vi har tagit emot din teckning och går vidare med nästa steg.'
  }
}

export function nextStepDescription(step?: string | null): string {
  // Translate next step codes into human friendly descriptions.
  const code = step ?? ''
  switch (code) {
    case 'facility_data_requested':
      return 'Vi begär eller kontrollerar anläggningsuppgifter.'
    case 'awaiting_grid_owner_response':
      return 'Vi väntar på svar från nätägaren.'
    case 'awaiting_customer_action':
      return 'Vi kontaktar dig om något behöver kompletteras.'
    case 'ready_for_switch':
      return 'Vi förbereder leverantörsbyte.'
    case 'switch_requested':
      return 'Leverantörsbytet är skickat för behandling.'
    default:
      return 'Vi återkommer om vi behöver något mer.'
  }
}

export function missingFieldLabel(field: string | null | undefined): string {
  // Maps missing field identifiers returned from OPS to customer-friendly notes.
  switch (field) {
    case 'metering_point_id':
      return 'Mätpunkts-ID saknas eller behöver kontrolleras.'
    case 'facility_id':
      return 'Anläggnings-ID saknas eller behöver kontrolleras.'
    case 'facility_verified':
      return 'Anläggningsuppgifter behöver verifieras.'
    case 'power_of_attorney':
      return 'Fullmakt behöver sparas eller verifieras.'
    case 'requested_start_date':
      return 'Startdatum behöver kontrolleras.'
    default:
      return 'En uppgift behöver kontrolleras innan nästa steg.'
  }
}
