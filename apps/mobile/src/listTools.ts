import type {CustomerRow,Resource} from './customerData';
import { formatCustomerDate } from '../../../packages/mobile-foundation/src/customerDate';
import { contractStatusLabel, customerDocumentStatusLabel, customerInvoiceStatusLabel, customerSiteStatusLabel, customerSupportStatusLabel, powerOfAttorneyStatusLabel, statusLabel } from '../../../packages/mobile-foundation/src/customerDetails';
import { chargingInvoiceStatusLabels } from '../../../packages/mobile-foundation/src/chargingInvoices';
const statusLabels: Partial<Record<Resource, (status: string) => string>> = {
 contracts: contractStatusLabel, sites: customerSiteStatusLabel, support: customerSupportStatusLabel, documents: customerDocumentStatusLabel, powers: powerOfAttorneyStatusLabel, archive: powerOfAttorneyStatusLabel,
 notifications: status => status === 'read' ? 'Läst' : status === 'unread' ? 'Oläst' : 'Lässtatus saknas',
};
/** Unknown codes get a neutral text. A code is never shown to the customer. */
export function customerRowStatus(resource: Resource, row: CustomerRow): string {
 const {status} = row;
 if (resource === 'invoices') {
  if (row.invoiceSource === 'charging' && (status === 'open' || status === 'paid' || status === 'uncollectible')) return chargingInvoiceStatusLabels[status];
  return customerInvoiceStatusLabel(typeof status === 'string' ? status : null);
 }
 return typeof status === 'string' && status ? (statusLabels[resource] ?? statusLabel)(status) : 'Uppgift saknas';
}
const searchFields: Partial<Record<Resource, string[]>> = {
 invoices: ['number','issuer','periodStart','periodEnd'],
 support: ['title', 'description'],
 contracts: ['name'],
 sites: ['address', 'postalCode', 'city', 'facilityId'],
 documents: ['title', 'type', 'contractReference'],
 archive: ['verification', 'contractReference', 'facilityReference'],
 notifications: ['title', 'message'],
};

export function visibleCustomerRows(resource: Resource, rows: CustomerRow[], query: string, status: string, orderByInvoicePeriod = false) {
 const needle = query.trim().normalize('NFC').toLocaleLowerCase('sv-SE');
 const keys = ['reference', ...(searchFields[resource] ?? [])];
 const visible = rows.filter(row => (status === 'all' || customerRowStatus(resource, row) === status) && (
  !needle || keys.some(key => {
   const value = row[key];
   return typeof value === 'string' && value.normalize('NFC').toLocaleLowerCase('sv-SE').includes(needle);
  })
 ));
 const timestamp = (row: CustomerRow, key: string) => {
  const value = row[key];
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
 };
 const sortDate = resource === 'invoices'
  ? (row: CustomerRow) => orderByInvoicePeriod ? timestamp(row,'periodStart') ?? timestamp(row,'periodEnd') : timestamp(row,'dueDate')
  : resource === 'support' ? (row: CustomerRow) => timestamp(row, 'updatedAt') ?? timestamp(row, 'createdAt')
  : resource === 'contracts' ? (row: CustomerRow) => timestamp(row, 'actualStartDate') ?? timestamp(row, 'confirmedStartDate') ?? timestamp(row, 'startDate')
  : null;
 if (!sortDate) return visible;
 const direction = resource === 'invoices' && !orderByInvoicePeriod ? 1 : -1;
 // Parse dates once per visible row, including when a search narrows the list.
 const rank = (row: CustomerRow) => row.lifecycle === 'current' ? 0 : row.lifecycle === 'upcoming' ? 1 : row.lifecycle === 'ended' ? 3 : 2;
 return visible.map(row => ({ row, date: sortDate(row), group: resource === 'contracts' ? rank(row) : 0 }))
 .sort((first, second) => {
  if (first.group !== second.group) return first.group - second.group;
  const a = first.date, b = second.date;
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return direction * (a - b);
 }).map(item => item.row);
}
export function loadedSummary(resource:Resource,rows:CustomerRow[]){
 const statuses=new Map<string,number>();for(const row of rows){const key=customerRowStatus(resource,row);statuses.set(key,(statuses.get(key)??0)+1);}
 return {count:rows.length,label:resource==='invoices'?'hämtade fakturor':resource==='support'?'hämtade ärenden':'hämtade poster',statuses:[...statuses].sort(([a],[b])=>a.localeCompare(b,'sv-SE'))};
}
export function calendarDate(value:unknown){
 const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value) ? formatCustomerDate(value, true) : '—';
 return date === '—' ? 'Uppgift saknas' : date;
}
