import { invoiceAdjustments } from '../../../packages/mobile-foundation/src/invoiceAdjustments'
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';

export type Resource = 'contracts' | 'sites' | 'invoices' | 'support' | 'profile' | 'notifications' | 'documents' | 'powers' | 'archive' | 'acceptances';
export type CustomerRow = { reference: string; [key: string]: string | number | null };
const bindingMessages = {
  customer_binding_required: 'Koppla kundkontot för att se dina kunduppgifter.',
  customer_binding_pending: 'Kundkopplingen slutförs fortfarande. Försök hämta uppgifterna igen om en stund.',
  customer_binding_out_of_sync: 'Kundkopplingen behöver kontrolleras av kundservice.',
};
export type CustomerBindingProblem = keyof typeof bindingMessages;
export function customerBindingProblem(status: number, code: unknown): CustomerBindingProblem | null {
  return status === 409 && typeof code === 'string' && Object.hasOwn(bindingMessages, code) ? code as CustomerBindingProblem : null;
}
export function customerBindingMessage(problem: CustomerBindingProblem) {
  return bindingMessages[problem];
}

export class ConsumptionReadError extends Error {
  readonly kind: 'rate_limited' | 'temporarily_unavailable' | 'access_unverified' | 'snapshot_unverified' | 'binding_unverified';
  readonly retryAt: number | null;
  constructor(kind: ConsumptionReadError['kind'], retryAt: number | null = null) {
    super('Consumption read could not be completed');
    this.kind = kind;
    this.retryAt = retryAt;
  }
}

export function consumptionReadError(status: number, code: unknown, retryAfter: string | null) {
  const wait = retryAfter !== null && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1_000 : 0;
  const retryAt = wait > 0 && Number.isFinite(new Date(Date.now() + wait).getTime()) ? Date.now() + wait : null;
  if (status === 429) return new ConsumptionReadError('rate_limited', retryAt);
  if (code === 'consumption_temporarily_unavailable') return new ConsumptionReadError('temporarily_unavailable', retryAt);
  if (code === 'consumption_access_unverified') return new ConsumptionReadError('access_unverified');
  if (code === 'consumption_snapshot_unverified') return new ConsumptionReadError('snapshot_unverified');
  return new Error('Consumption unavailable');
}
const fields: Record<Resource, string[]> = {
  contracts: ['name', 'status', 'startDate'],
  sites: ['address', 'postalCode', 'city', 'facilityId', 'priceArea', 'status'],
  invoices: ['number', 'status', 'currency', 'dueDate', 'paidAt'],
  profile: ['name','email','phone','customerNumber','customerType','status'],
  notifications: ['title','message','severity','status','readAt','createdAt','entityType','entityId'],
  documents: ['title','type','version','status','createdAt','availability'],
  archive: ['verification','status','archiveStatus','scope','contractReference','facilityReference','digest'],
  powers: ['scope','status','acceptedAt','validFrom','validTo'],
  acceptances: ['type','documentCode','version','acceptedAt','source'],
  support: ['title', 'description', 'status', 'createdAt', 'updatedAt'],
};
const contractText = ['requestedStartDate', 'confirmedStartDate', 'actualStartDate', 'facilityReference', 'lifecycle', 'energyDirection', 'priceModel', 'priceArea', 'autoRenew'];
const contractNumbers = ['monthlyFee', 'invoiceFee', 'fixedPrice', 'markup', 'variableFee', 'bindingMonths', 'noticeDays', 'noticeMonths'];

export function electricityInvoicePeriod(start: unknown, end: unknown): {periodStart?: string; periodEnd?: string} {
  const date = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.+(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return null;
    const formatted = formatCustomerDate(value);
    return formatted === '—' ? null : formatted;
  };
  const periodStart = date(start), periodEnd = date(end);
  if (periodStart && periodEnd && periodStart > periodEnd) return {};
  return {...(periodStart ? {periodStart} : {}),...(periodEnd ? {periodEnd} : {})};
}

export function parseCustomerRows(resource: Resource, body: unknown): CustomerRow[] {
  const rows = (body as { data?: Record<string, unknown> })?.data?.[resource];
  if (!Array.isArray(rows)) throw new Error('Invalid customer response');
  return rows.map(row => {
    if (!row || typeof row.reference !== 'string' || !row.reference
      || fields[resource].some(k => row[k] !== null && typeof row[k] !== 'string' &&
        !(row[k] === undefined && (k === 'paidAt' || k === 'entityType' || k === 'entityId')))
      || (resource === 'invoices' && row.amount !== null && (typeof row.amount !== 'number' || !Number.isFinite(row.amount)))) throw new Error('Invalid customer row');
    const contractFields = resource === 'contracts' ? [
      ...contractText.filter(key => typeof row[key] === 'string'),
      ...contractNumbers.filter(key => typeof row[key] === 'number' && Number.isFinite(row[key])),
    ] : [];
    const keys = ['reference', ...fields[resource], ...contractFields, ...(resource === 'invoices' ? ['amount'] : [])];
    const projected = Object.fromEntries(keys.map(k => [k, row[k] ?? null])) as CustomerRow;
    if (resource === 'documents' && typeof row.contractReference === 'string') projected.contractReference = row.contractReference;
    if (resource === 'powers' && typeof row.revokedAt === 'string') projected.revokedAt = row.revokedAt;
    if (resource === 'archive' && (!['archived_unverified','unavailable','missing','incomplete_evidence'].includes(row.archiveStatus) ||
      (row.digest !== null && (row.archiveStatus !== 'archived_unverified' || !row.verification || !/^[a-f0-9]{64}$/.test(row.digest))))) {
      throw new Error('Invalid archive entry');
    }
    if (resource === 'invoices' && typeof row.issuer === 'string' && row.issuer.length <= 160 && row.issuer.trim()) {
      projected.issuer = row.issuer.trim();
    }
    return resource === 'invoices' ? {...projected,...invoiceAdjustments(row, 'app'),...electricityInvoicePeriod(row.periodStart,row.periodEnd)} : projected;
  });
}
/** Password reset stays in the existing verified web flow; never append tokens. */
export function recoveryUrl(api: string): string {
  const origin = new URL(api);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Invalid recovery origin');
  return new URL('/login/forgot-password', origin.origin).href;
}
