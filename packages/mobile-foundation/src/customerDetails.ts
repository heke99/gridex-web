export type InvoiceLine = { reference: string; description: string | null; quantity: number | null; unitPrice: number | null; amountExVat: number | null; vatAmount: number | null; amountIncVat: number | null };
export type InvoiceDocument = { reference: string; title: string | null; type: string | null; available: boolean };
export type InvoiceDetail = import('./invoiceAdjustments').InvoiceAdjustments & {
  reference: string; number: string | null; status: string | null; currency: string | null;
  amount: number | null; amountExVat?: number | null; vatAmount?: number | null; dueDate: string | null; paidAt?: string | null; issuedAt: string | null; periodStart: string | null; periodEnd: string | null;
  lines: InvoiceLine[]; documents: InvoiceDocument[];
};
export type SupportCase = { reference: string; title: string; description: string | null; status: string; createdAt: string | null; updatedAt: string | null };
export type SupportMessage = { reference: string; author: 'customer' | 'staff'; kind: 'message' | 'phone_summary'; body: string; createdAt: string | null };
export type SupportDetail = SupportCase & { messages: SupportMessage[]; moreMessages: boolean | null };

export function customerInvoiceStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case 'paid': return 'Betald';
    case 'overdue': return 'Förfallen';
    case 'sent':
    case 'issued': return 'Skickad';
    case 'draft': return 'Förbereds';
    case 'cancelled': return 'Makulerad';
    case 'credited': return 'Krediterad';
    case 'disputed': return 'Bestridd';
    default: return 'Status uppdateras';
  }
}

export function statusLabel(status?: string | null): string {
  // Normalize null/undefined to empty string
  const code = status ?? '';
  switch (code) {
    case 'application_received':
      return 'Teckning mottagen';
    case 'needs_facility_data':
    case 'facility_data_requested':
      return 'Anläggningsuppgifter kontrolleras';
    case 'awaiting_customer_action':
      return 'Komplettering kan behövas';
    case 'awaiting_grid_owner_response':
      return 'Väntar på nätägare';
    case 'facility_verified':
      return 'Anläggning verifierad';
    case 'ready_for_switch':
      return 'Redo för nästa steg';
    case 'switch_requested':
      return 'Leverantörsbyte påbörjat';
    case 'switch_confirmed':
      return 'Leverantörsbyte bekräftat';
    case 'active_customer':
    case 'active':
      return 'Aktiv kund';
    case 'accepted':
      return 'Godkänt';
    case 'revoked':
      return 'Återkallad';
    case 'expired':
      return 'Utgången';
    case 'rejected_or_cancelled':
      return 'Avbruten eller nekad';
    default:
      return 'Status uppdateras';
  }
}

export function contractStatusLabel(status?: string | null): string {
  switch (status) {
    case 'draft': return 'Utkast';
    case 'pending_signature': return 'Väntar på signering';
    case 'signature_failed': return 'Signering misslyckades';
    case 'signed': return 'Signerat';
    case 'active': return 'Aktivt';
    case 'terminated': return 'Uppsagt';
    case 'cancelled': return 'Avbrutet';
    case 'expired': return 'Utgånget';
    default: return statusLabel(status);
  }
}

export function powerOfAttorneyStatusLabel(status?: string | null): string {
  switch (status) {
    case 'signed': return 'Signerad';
    case 'active': return 'Giltig';
    case 'revoked': return 'Återkallad';
    case 'expired': return 'Utgången';
    default: return statusLabel(status);
  }
}

export function powerOfAttorneyScopeLabel(scope: string): string {
  switch (scope) {
    case 'supplier_switch': return 'Leverantörsbyte';
    case 'facility_information_lookup':
    case 'facility_data_request': return 'Inhämtning av anläggningsuppgifter';
    case 'metering_point_lookup': return 'Inhämtning av mätpunktsuppgifter';
    case 'metering_values': return 'Mottagning av mätvärden';
    default: return 'Okänt ändamål';
  }
}

export function customerSiteStatusLabel(status?: string | null): string {
  return status === 'active' ? 'Aktiv' : statusLabel(status);
}

export function customerSupportStatusLabel(status?: string | null): string {
  switch (status) {
    case 'received': return 'Öppet';
    case 'in_progress': return 'Under behandling';
    case 'resolved': return 'Löst';
    case 'closed': return 'Avslutat';
    default: return 'Status uppdateras';
  }
}

export function customerDocumentStatusLabel(status?: string | null): string {
  switch (status) {
    case 'available':
    case 'published': return 'Publicerat';
    case 'sent': return 'Skickat';
    case 'draft': return 'Förbereds';
    default: return 'Status uppdateras';
  }
}

export function formatCustomerAmount(value: number, currency: string | null, maximumFractionDigits = 2): string {
  return `${value.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits })} ${currency ?? '(valuta saknas)'}`;
}
