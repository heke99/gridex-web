/** The local cache may use a legacy customer number as an external ID. */
export function portalCustomerReferences(profile: {
  customer_number?: string | null; contract_customer_ref?: string | null; external_customer_id?: string | null
} | null) {
  const customerNumber = profile?.customer_number?.trim() || profile?.contract_customer_ref?.trim() || null
  const external = profile?.external_customer_id?.trim() || null
  const externalCustomerId = external && external !== customerNumber && !/^DX-\d+$/i.test(external) ? external : null
  return { customerNumber, externalCustomerId }
}

export function portalBindingProblem(code: string | null | undefined) {
  switch (code) {
    case 'customer_binding_required': return { code, message: 'Koppla kundkontot för att se kunduppgifterna.' }
    case 'customer_binding_pending': return { code, message: 'Kundkopplingen slutförs fortfarande.' }
    case 'customer_portal_link_out_of_sync':
    case 'customer_portal_link_required':
      return { code: 'customer_binding_out_of_sync', message: 'Kundkopplingen behöver kontrolleras av kundservice.' }
    default: return null
  }
}
