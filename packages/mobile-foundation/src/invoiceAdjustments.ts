/** The API supplies each figure independently. Never derive a balance from the gross total. */
export type InvoiceAdjustments = {
  amountToPay?: number
  creditedAmount?: number | null
  remainingAmount?: number | null
}

export function invoiceAdjustments(row: Record<string, unknown>, source: 'ops' | 'app'): InvoiceAdjustments {
  const values: InvoiceAdjustments = {}
  for (const [name, wire] of [
    ['amountToPay', 'amount_to_pay'], ['creditedAmount', 'credited_amount'], ['remainingAmount', 'remaining_amount'],
  ] as const) {
    const key = source === 'ops' ? wire : name
    if (!Object.hasOwn(row, key)) continue
    const value = row[key]
    if (value === null && name !== 'amountToPay') values[name] = null
    else if (typeof value === 'number' && Number.isFinite(value) && value >= 0) values[name] = value
    else throw new Error('Invalid invoice adjustment')
  }
  return values
}

export function invoiceAdjustmentLines(invoice: InvoiceAdjustments, status?: string | null, paidAt?: string | null, gross?: number | null) {
  const { amountToPay, creditedAmount, remainingAmount } = invoice
  const lines: { label: string; amount: number | null }[] = []
  if (amountToPay !== undefined) lines.push({ label: 'Efter produktionsersättning', amount: amountToPay })
  if (creditedAmount != null && creditedAmount > 0) lines.push({ label: 'Krediterat', amount: creditedAmount })
  // Remaining is net of credits, not necessarily an outstanding debt after payment.
  const payable = !paidAt && ['issued', 'sent', 'overdue'].includes(status ?? '') && !(gross != null && gross < 0)
  const net = remainingAmount !== undefined ? remainingAmount
    : creditedAmount === null || (creditedAmount ?? 0) > 0 ? null : amountToPay
  if (net === null) lines.push({ label: 'Belopp efter krediteringar', amount: null })
  else if (net !== undefined && payable) lines.push({ label: 'Att betala', amount: net })
  else if (net !== undefined && (creditedAmount ?? 0) > 0) lines.push({ label: 'Efter krediteringar', amount: net })
  return lines
}
