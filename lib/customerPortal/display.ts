export { formatCustomerDate } from '../../packages/mobile-foundation/src/customerDate'
export { customerInvoiceStatusLabel } from '../../packages/mobile-foundation/src/customerDetails'

export function formatCustomerCurrency(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return 'Inväntas'
  // Preserve the amount without silently changing an invalid currency to SEK.
  try {
    if (currency && /^[A-Z]{3}$/.test(currency)) return new Intl.NumberFormat('sv-SE', { style: 'currency', currency }).format(value)
  } catch {
    // Keep the numeric amount when formatting an unknown currency fails.
  }
  return `${new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)} (valuta saknas)`
}
