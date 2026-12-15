import { loadChargingInvoices } from '@/lib/charging/accountLink'
import { chargingMobileReply, readMobileCharging } from '@/lib/mobile/chargingRead'
import { isChargingInvoiceCursor } from '@/packages/mobile-foundation/src/chargingInvoices'
import { isChargingOverviewId } from '@/packages/mobile-foundation/src/chargingOverview'

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const fields = [...query]
  if (new Set(query.keys()).size !== fields.length || fields.some(([key,value]) =>
    key === 'account' ? !isChargingOverviewId(value) : key === 'cursor' ? !isChargingInvoiceCursor(value) : true)) {
    return chargingMobileReply(400,{error:'Ett giltigt laddkonto och en giltig sidmarkör krävs vid sidindelning.'})
  }
  const account = query.get('account')?.toLowerCase() ?? null
  const cursor = query.get('cursor')
  if (cursor && !account) return chargingMobileReply(400,{error:'Välj laddkonto för att läsa nästa fakturasida.'})

  return readMobileCharging(request, (subject, signal, requestId) =>
    loadChargingInvoices(subject,{account,cursor},signal,requestId), 'invoices')
}
