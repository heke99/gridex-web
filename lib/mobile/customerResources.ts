import { invoiceAdjustments } from '../../packages/mobile-foundation/src/invoiceAdjustments'
import { customerContractPriceModel, customerContractProjections } from '../customerPortal/contractProjection';
import { projectInvoicePeriod } from '../../packages/customer-backend/projection.mjs';

export type Resource = 'contracts' | 'sites' | 'invoices';
type Row = Record<string, unknown>;
const text = (r: Row, key: string) => typeof r[key] === 'string' ? r[key] as string : null;
const record = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};

/** Whitelist customer-facing fields; never forward an unfiltered OPS payload. */
export function normalizeResource(resource: Resource, payload: unknown): Row[] {
  const data = record(payload).data;
  const rows = Array.isArray(data) ? data : record(data)[resource];
  if (!Array.isArray(rows)) throw new Error('Invalid resource envelope');
  const projected = resource === 'contracts' ? customerContractProjections(rows.map(record)) : [];
  return rows.map((value, index) => {
    const row = record(value);
    const refKey = { contracts: 'contract_reference', sites: 'facility_reference', invoices: 'invoice_reference' }[resource];
    const reference = text(row, refKey);
    if (!reference) throw new Error('Missing resource reference');
    if (resource === 'contracts') {
      const contract = projected[index];
      const model = customerContractPriceModel(contract.pricing.contract_type);
      const noticeDays = contract.pricing.notice_days;
      const details = {
        requestedStartDate: contract.requestedStartDate, confirmedStartDate: contract.confirmedStartDate, actualStartDate: contract.actualStartDate,
        facilityReference: contract.facilityReference, lifecycle: contract.status === null ? null : contract.lifecycle, energyDirection: contract.pricing.energy_direction,
        priceModel: model === 'unknown' ? null : model, priceArea: contract.pricing.price_area,
        monthlyFee: contract.pricing.monthly_fee_sek, invoiceFee: contract.pricing.invoice_fee_sek,
        fixedPrice: contract.pricing.fixed_price_ore_per_kwh, markup: contract.pricing.markup_ore_per_kwh, variableFee: contract.pricing.variable_fee_ore_per_kwh,
        bindingMonths: contract.pricing.binding_months, noticeDays: noticeDays || null,
        // Installed apps only know months: a day-based notice must not be shown as "0 månader".
        noticeMonths: noticeDays ? null : contract.pricing.notice_months,
        autoRenew: contract.pricing.auto_renew_enabled === null ? null : contract.pricing.auto_renew_enabled ? 'yes' : 'no',
      };
      return { reference, name: text(row, 'contract_name'), status: contract.status, startDate: contract.startDate,
        ...Object.fromEntries(Object.entries(details).filter(([, value]) => value !== null)) };
    }
    if (resource === 'sites') {
      const address = record(row.address);
      return { reference, address: text(address, 'street'), postalCode: text(address, 'postal_code'), city: text(address, 'city'),
        facilityId: text(row, 'facility_id'), priceArea: text(row, 'price_area'), status: text(row, 'status') };
    }
    return { reference, number: text(row, 'invoice_number'), status: text(row, 'status'),
      ...invoiceAdjustments(row, 'ops'),
      amount: typeof row.amount_inc_vat === 'number' && Number.isFinite(row.amount_inc_vat) ? row.amount_inc_vat : null,
      currency: text(row, 'currency'), dueDate: text(row, 'due_date'), paidAt: text(row, 'paid_at'),
      ...projectInvoicePeriod(row.period_start, row.period_end) };
  });
}
