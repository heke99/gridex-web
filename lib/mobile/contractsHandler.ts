import { OpsError } from '../ops/errors';
import { withAbort } from '../ops/httpSafety';
import { CustomerMessageError } from '../customerPortal/customerMessages';
import { portalBindingProblem } from '../customerPortal/identityReferences';
export type MobileContract = { reference: string; name: string | null; status: string | null; startDate: string | null };
type Dependencies = {
  enabled: () => boolean;
  authenticate: (token: string, signal: AbortSignal) => Promise<string | null>;
  contracts: (subject: string, token: string, cursor: string | undefined, signal: AbortSignal) => Promise<Response | unknown[] | { items: unknown[]; page: { hasMore: boolean | null; nextCursor: string | null } }>;
};
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers });

/** No customer identifiers are accepted from the device, including query strings. */
export function createContractsHandler(deps: Dependencies, resource: 'contracts' | 'sites' | 'invoices' | 'invoiceDetail' | 'invoiceDocument' | 'support' | 'supportDetail' | 'profile' | 'notifications' | 'documents' | 'powers' | 'acceptances' | 'customerDocument' | 'archive' = 'contracts', allowCursor = false) {
  return async (request: Request): Promise<Response> => {
    if (!deps.enabled()) return reply(404, { error: 'Mobilanslutningen är inte aktiverad.' });
    const query = new URL(request.url).searchParams;
    const version = query.get('version');
    if ([...query.keys()].some(k => !(allowCursor && k === 'cursor') && !(resource === 'customerDocument' && k === 'version')) ||
      query.getAll('cursor').length > 1 || (query.has('cursor') && (!query.get('cursor')?.trim() || query.get('cursor')!.length > 2048)) ||
      query.getAll('version').length > 1 || (version !== null && (!version.trim() || version.length > 240))) return reply(400, { error: 'Otillåtna parametrar.' });
    const value = request.headers.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(value);
    if (!match) return reply(401, { error: 'Logga in för att fortsätta.' });
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
    try {
      signal.throwIfAborted();
      const subject = await withAbort(deps.authenticate(match[1], signal), signal);
      if (!subject) return reply(401, { error: 'Din inloggning behöver förnyas.' });
      const contracts = await withAbort(deps.contracts(subject, match[1], query.get('cursor') ?? undefined, signal), signal);
      if (contracts instanceof Response) return contracts
      return reply(200, { data: { [resource]: Array.isArray(contracts) ? contracts : contracts.items }, ...(!Array.isArray(contracts) ? { page: contracts.page } : {}) });
    } catch (error) {
      if (request.signal.aborted) return new Response(null, { status: 499, headers });
      const binding = error instanceof OpsError ? portalBindingProblem(error.code) : null;
      if (binding) return reply(409, { code: binding.code, error: binding.message });
      if (resource === 'notifications' && error instanceof CustomerMessageError) return reply(error.status, { code: error.code, error: error.message });
      if ((resource === 'support' || resource === 'supportDetail') && query.has('cursor') &&
        error instanceof OpsError && error.status === 400 && error.code === 'invalid_cursor') {
        return reply(400, { code: 'invalid_cursor', error: 'Sidmarkören är ogiltig. Hämta listan igen.' });
      }
      if (resource === 'invoiceDetail' && error instanceof OpsError && [403, 404].includes(error.status)) {
        return reply(404, { code: 'invoice_not_found', error: 'Fakturan hittades inte.' });
      }
      if (resource === 'supportDetail' && error instanceof OpsError && [403, 404].includes(error.status)) {
        return reply(404, { code: 'support_case_not_found', error: 'Ärendet hittades inte.' });
      }
      // Never reflect SDK/OPS errors or credentials to the device/logs.
      return reply(503, { error: 'Kunduppgifterna kan inte hämtas just nu.' });
    }
  };
}
