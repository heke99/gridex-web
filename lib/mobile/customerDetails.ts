import { invoiceAdjustments } from '../../packages/mobile-foundation/src/invoiceAdjustments'
import type { InvoiceDetail, SupportCase, SupportDetail } from '../../packages/mobile-foundation/src/customerDetails';

export const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const text = (row: Record<string, unknown>, key: string) => typeof row[key] === 'string' ? row[key] as string : null;
const reference = (row: Record<string, unknown>, key: string) => {
  const value = text(row, key); if (!value || !/^[A-Za-z0-9_-]{1,240}$/.test(value)) throw new Error('Invalid resource reference'); return value;
};
const amount = (row: Record<string, unknown>, key: string) => {
  const value = row[key]; if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid monetary value'); return value;
};

/** Return only HTTPS links on explicitly configured provider origins; never proxy/fetch URLs. */
export function approvedDocumentUrl(value: unknown, origins: readonly string[]): string | null {
  if (typeof value !== 'string' || value.length > 16000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
    const allowed = origins.some(origin => {
      try { const o = new URL(origin); return o.protocol === 'https:' && o.pathname === '/' && !o.search && !o.hash && !o.username && !o.password && o.origin === url.origin; }
      catch { return false; }
    });
    if (!allowed) return null;
    // The same Supabase host also serves unrelated APIs and storage buckets.
    // Storage verifies the signature and expiry when the customer opens the file.
    if (url.hostname.endsWith('.supabase.co')) {
      const match = /^\/storage\/v1\/object\/sign\/(customer-documents|contract-pdfs)\/(.+)$/.exec(url.pathname);
      if (!match || url.searchParams.getAll('token').length !== 1 || !url.searchParams.get('token')?.trim()) return null;
      for (const part of match[2].split('/')) {
        const name = decodeURIComponent(part);
        if (!name || name === '.' || name === '..' || /[\\/%]/.test(name)) return null;
      }
    }
    return url.href;
  } catch { return null; }
}

export function configuredDocumentOrigins(): string[] {
  return (process.env.GRIDEX_MOBILE_DOCUMENT_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean)
}

export function documentAllowsLookup(row: Record<string, unknown>, origins: readonly string[], invoiceAttachment = false): boolean {
  const status = text(row, 'status')
  if (status && ['revoked', 'deleted', 'withdrawn', 'draft', 'pending', 'unpublished', 'unavailable'].includes(status)) return false
  // A list can omit the link pending a fresh lookup. Explicit null means no link.
  if (!origins.length) return false
  if (Object.hasOwn(row, 'secure_url')) return approvedDocumentUrl(row.secure_url, origins) !== null
  if (status && ['available', 'published', 'sent', 'signed', 'released'].includes(status)) return true
  return !status && invoiceAttachment
}

function invoiceData(payload: unknown, expected: string) {
  const data = record(record(payload).data); const invoice = record(data.invoice);
  if (reference(invoice, 'invoice_reference') !== expected) throw new Error('Invoice identity mismatch');
  if (!Array.isArray(data.documents)) throw new Error('Invalid invoice documents');
  return { invoice, lines: data.lines, documents: data.documents };
}

export function invoiceDetail(payload: unknown, expected: string, origins: readonly string[]): InvoiceDetail {
  const { invoice, lines, documents } = invoiceData(payload, expected);
  if (!Array.isArray(lines)) throw new Error('Invalid invoice lines');
  return {
    reference: expected, number: text(invoice, 'invoice_number'), status: text(invoice, 'status'), currency: text(invoice, 'currency'),
    ...invoiceAdjustments(invoice, 'ops'),
    amount: amount(invoice, 'amount_inc_vat'), amountExVat: amount(invoice, 'amount_ex_vat'), vatAmount: amount(invoice, 'vat_amount'),
    dueDate: text(invoice, 'due_date'), paidAt: text(invoice, 'paid_at'), issuedAt: text(invoice, 'issued_at'), periodStart: text(invoice, 'period_start'), periodEnd: text(invoice, 'period_end'),
    lines: lines.map(value => { const line = record(value); return { reference: reference(line, 'line_reference'), description: text(line, 'description'), quantity: amount(line, 'quantity'), unitPrice: amount(line, 'unit_price'), amountExVat: amount(line, 'amount_ex_vat'), vatAmount: amount(line, 'vat_amount'), amountIncVat: amount(line, 'amount_inc_vat') }; }),
    documents: documents.map(value => { const doc = record(value); return { reference: reference(doc, 'document_reference'), title: text(doc, 'title'), type: text(doc, 'document_type'), available: documentAllowsLookup(doc, origins, true) }; }),
  };
}

/** Called after re-authentication and a fresh same-customer invoice read on every click. */
export function invoiceDocument(payload: unknown, expected: string, docRef: string, origins: readonly string[]) {
  const { documents } = invoiceData(payload, expected);
  const matches = documents.map(record).filter(doc => text(doc, 'document_reference') === docRef);
  if (matches.length !== 1 || !documentAllowsLookup(matches[0], origins, true)) throw new Error('Document is not available for this invoice');
  const url = approvedDocumentUrl(matches[0].secure_url, origins);
  if (!url) throw new Error('Document link unavailable');
  return { reference: docRef, url };
}

export function supportCase(value: unknown): SupportCase {
  const row = record(value); const title = text(row, 'title'); const status = text(row, 'status');
  if (!title || !['received', 'in_progress', 'resolved', 'closed'].includes(status ?? '')) throw new Error('Invalid customer-visible case');
  return { reference: reference(row, 'case_reference'), title, description: text(row, 'description'), status: status!, createdAt: text(row, 'created_at'), updatedAt: text(row, 'updated_at') };
}
export function supportCases(payload: unknown): SupportCase[] {
  const data = record(payload).data; if (!Array.isArray(data)) throw new Error('Invalid support envelope');
  return data.map(supportCase);
}
export function supportDetail(detail: unknown, messages: unknown, expected: string): SupportDetail {
  const row = supportCase(record(detail).data);
  if (row.reference !== expected) throw new Error('Support identity mismatch');
  const data = record(messages).data; if (!Array.isArray(data)) throw new Error('Invalid messages envelope');
  const page = record(record(messages).page);
  const thread = supportMessages(data);

  // OPS saves the original description and its opening event at the same instant.
  const openings = row.createdAt && row.description
    ? thread.filter(message => message.author === 'customer' && message.kind === 'message' &&
      message.createdAt === row.createdAt && message.body === row.description)
    : [];
  return {
    ...row,
    description: openings.length === 1 ? null : row.description,
    moreMessages: typeof page.has_more === 'boolean' ? page.has_more : null,
    messages: thread,
  };
}

export function supportMessages(data: unknown) {
  if (!Array.isArray(data)) throw new Error('Invalid messages envelope');
  return data.map(value => {
    const message = record(value); const author = text(message, 'author_type'); const kind = text(message, 'kind'); const body = text(message, 'body');
    // Internal notes and staff identities never cross the mobile boundary.
    if ((author !== 'customer' && author !== 'staff') || (kind !== 'message' && kind !== 'phone_summary') || body === null) throw new Error('Invalid public message');
    return { reference: reference(message, 'message_reference'), author, kind, body, createdAt: text(message, 'created_at') } as const;
  });
}
