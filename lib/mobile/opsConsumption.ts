import { MAX_CONSUMPTION_ITEMS, MAX_DAILY_CONSUMPTION_ITEMS, consumptionSelection, createConsumptionHandler, type ConsumptionAuthentication, type ConsumptionSelection } from '@/packages/customer-backend/consumption.mjs';
import { opsCustomerFetch, type OpsPortalIdentity } from '@/lib/ops/client';
import { isOpsError, OpsError, opsRetryAfterHeaders } from '@/lib/ops/errors';
import { stockholmCalendarDate, stockholmDayBounds } from '@/lib/website/businessDate';
import { portalBindingProblem } from '@/lib/customerPortal/identityReferences';

type Row = Record<string, unknown>;
export type ScopedRead = (path: string, identity: OpsPortalIdentity, signal: AbortSignal) => Promise<unknown>;
const record = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const ref = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,240}$/.test(v);
function instant(value: unknown) {
  const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m) throw new Error('Invalid OPS instant');
  const [y,month,day,hour,minute,second] = m.slice(1,7).map(Number);
  const date = new Date(Date.UTC(y,month-1,day));
  const parsed = new Date(value as string);
  const timestamp = parsed.getTime();
  if (date.getUTCFullYear()!==y || date.getUTCMonth()!==month-1 || date.getUTCDate()!==day || hour>23 || minute>59 || second>59 || !Number.isFinite(timestamp)) throw new Error('Invalid OPS instant');
  return { iso: parsed.toISOString(), timestamp };
}
function nextPage(value: unknown): string | null {
  const p = record(value);
  if (typeof p.has_more !== 'boolean' || (p.next_cursor !== null && (typeof p.next_cursor !== 'string' || !p.next_cursor || p.next_cursor.length>2048)) || p.has_more && !p.next_cursor || !p.has_more && p.next_cursor!==null) throw new Error('Unverified OPS pagination');
  return p.has_more ? p.next_cursor as string : null;
}
function snapshotRevision(payload: Row): string | null {
  const meta = record(payload.meta);
  if (!('snapshot_revision' in meta)) return null;
  const revision = meta.snapshot_revision;
  if (typeof revision !== 'string' || !/^[\x21-\x7e]{1,240}$/.test(revision)) inconsistentSnapshot();
  return revision;
}
function inconsistentSnapshot(): never {
  throw new OpsError('Förbrukningens underlag kunde inte läsas som en sammanhängande revision.', 503, {
    code: 'consumption_snapshot_unverified', retryable: true,
  });
}
type Instant = ReturnType<typeof instant>;
type Window = { point: string; from: Instant; to: Instant };
type Reading = {reference: string; facility: string; from: string; to: string; kwh: number; series: string};
type Segment = { from: number; to: number };
const dayMs = 86_400_000;
const openWindowEnd = instant('9999-12-31T00:00:00.000Z');

function consumptionSegments(start: number, end: number, enabled: boolean): Segment[] {
  if (!enabled || end - start <= 8 * dayMs) return [{ from: start, to: end }];
  const segments: Segment[] = [];
  for (let from = start; from < end;) {
    const firstDay = stockholmCalendarDate(new Date(from));
    const nextWeek = new Date(Date.parse(firstDay) + 7 * dayMs).toISOString().slice(0, 10);
    const to = Math.min(end, stockholmDayBounds(nextWeek).start);
    segments.push({ from, to });
    from = to;
  }
  return segments;
}

/** Independent customer-consumption-v1 supplement; never inferred from the legacy DTO.
 * Legacy/missing/incomplete proof must stop BEFORE metering reads. No DB access. */
export async function loadOpsConsumption(identity: OpsPortalIdentity, request: ConsumptionSelection, read: ScopedRead, requestSignal?: AbortSignal, { daily = false } = {}) {
  const selection = consumptionSelection(request);
  const start = Date.parse(selection.from), end = Date.parse(selection.to);
  if (!identity || typeof identity.userId!=='string' || !identity.userId) throw new Error('Verified binding required');
  const binding = Object.freeze({userId:identity.userId,customerNumber:identity.customerNumber,externalCustomerId:identity.externalCustomerId});
  const deadline = Date.now() + 15_000;
  const timeout = AbortSignal.timeout(15_000);
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, timeout, ...(requestSignal ? [requestSignal] : [])]);
  const fetchPage = async (resource: 'sites' | 'metering-values', query: URLSearchParams) => {
    signal.throwIfAborted();
    if (Date.now() >= deadline) throw new Error('Consumption deadline exceeded');
    const suffix = query.size ? `?${query}` : '';
    const value = await read(`/api/v1/customer/consumption/${resource}${suffix}`, binding, signal);
    signal.throwIfAborted();
    if (Date.now() >= deadline) throw new Error('Consumption deadline exceeded');
    return record(value);
  };
  async function readSupply() {
    const points = new Map<string, string>();
    const facilities = new Set<string>();
    const siteCursors = new Set<string>();
    let cursor: string | null = null;
    for (let index = 0; index < 10; index++) {
      const query = new URLSearchParams();
      if (cursor) {
        query.set('cursor', cursor);
        query.set('limit', '100');
      }
      const payload = await fetchPage('sites', query);
      const data = record(payload.data);
      const access = record(data.delivery_access);
      if (!Array.isArray(data.sites) || data.sites.length > 100 ||
          !Array.isArray(data.metering_points) || data.metering_points.length > 1000) {
        throw new Error('Invalid OPS sites');
      }
      if (access.version !== 'customer-supply-periods-v1' || access.complete !== true ||
          !Array.isArray(access.windows) || access.windows.length > 1000) {
        throw new Error('OPS delivery capability unavailable');
      }
      const pageFacilities = new Set<string>();
      let facilityId: string | null = null;
      for (const value of data.sites) {
        const site = record(value);
        if (!ref(site.facility_reference) || facilities.has(site.facility_reference)) throw new Error('Ambiguous site reference');
        facilities.add(site.facility_reference);
        pageFacilities.add(site.facility_reference);
        if (site.facility_reference !== selection.facility) continue;
        if (typeof site.facility_id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(site.facility_id)) throw new Error('Facility ID unavailable');
        facilityId = site.facility_id;
      }
      for (const value of data.metering_points) {
        const point = record(value);
        if (!ref(point.metering_point_reference) || !ref(point.facility_reference) ||
            !pageFacilities.has(point.facility_reference) || points.has(point.metering_point_reference)) {
          throw new Error('Ambiguous meter scope');
        }
        points.set(point.metering_point_reference, point.facility_reference);
      }
      const windows: Window[] = [];
      for (const value of access.windows) {
        const w = record(value);
        if (!ref(w.facility_reference) || !pageFacilities.has(w.facility_reference) ||
            !ref(w.metering_point_reference) || points.get(w.metering_point_reference) !== w.facility_reference) {
          throw new Error('Foreign delivery window');
        }
        const from = instant(w.from), to = w.to === null ? openWindowEnd : instant(w.to);
        if (from.timestamp >= to.timestamp) throw new Error('Invalid delivery range');
        if (w.facility_reference === selection.facility) windows.push({ point: w.metering_point_reference, from, to });
      }
      cursor = nextPage(record(payload.page).sites);
      if (facilityId) {
        if (!windows.length) throw new Error('Owned facility delivery unavailable');
        const deliveryRevision = snapshotRevision(payload);
        const supportsTimeSegments = Boolean(deliveryRevision && record(payload.meta).metering_range_basis === 'period_start');
        return { windows, points, deliveryRevision, supportsTimeSegments, facilityId };
      }
      if (!cursor) break;
      if (siteCursors.has(cursor) || index === 9) throw new Error('Incomplete facility scan');
      siteCursors.add(cursor);
    }
    throw new Error('Owned facility delivery unavailable');
  }

  const { windows, points, deliveryRevision, supportsTimeSegments, facilityId } = await readSupply();
  const providerWindows=windows.map(w=>({facility:selection.facility,series:w.point,from:w.from.iso,to:w.to.iso}));
  if(!windows.some(w=>w.from.timestamp<end&&w.to.timestamp>start))return {deliveryWindows:providerWindows,items:[],complete:true};
  const segments = consumptionSegments(start, end, daily && supportsTimeSegments);
  const segmented = segments.length > 1;
  const seen = new Set<string>();
  const pageSize = 100;
  // A daily response emits summaries. Raw callers keep the established row cap.
  const itemBudget = daily ? MAX_DAILY_CONSUMPTION_ITEMS : MAX_CONSUMPTION_ITEMS;
  const pageBudget = segmented ? Math.floor(itemBudget / (pageSize * segments.length)) : end - start > 20 * dayMs ? itemBudget / pageSize : 40;
  let recheck = false;

  async function readSegment(segment: Segment) {
    const items: Reading[] = [];
    const from = new Date(segment.from).toISOString(), to = new Date(segment.to).toISOString();
    const cursors = new Set<string>();
    let cursor: string | null = null;
    // A segment starting in a delivery gap can be skipped only if it has no permitted starts.
    if (!windows.some(window => window.from.timestamp < segment.to && window.to.timestamp > segment.from)) {
      return { items, from, to, complete: true };
    }
    for (let index = 0; index < pageBudget; index++) {
      const query = new URLSearchParams({ limit: String(pageSize), from, to, facility_id: facilityId });
      if (cursor) query.set('cursor', cursor);
      const payload = await fetchPage('metering-values', query);
      const next = nextPage(payload.page);
      const revision = snapshotRevision(payload);
      if ((segmented || cursor || next || revision) && revision !== deliveryRevision) inconsistentSnapshot();
      if (next && !deliveryRevision) recheck = true;
      if (!Array.isArray(payload.data) || payload.data.length > pageSize) throw new Error('Invalid metering page');
      for (const value of payload.data) {
        const row = record(value);
        if (!ref(row.metering_value_reference) || seen.has(row.metering_value_reference) || !ref(row.metering_point_reference) || points.get(row.metering_point_reference) !== selection.facility) throw new Error('Foreign or duplicate metering row');
        seen.add(row.metering_value_reference);
        if (!['current', 'replaced', 'superseded', 'void'].includes(String(row.revision_status))) throw new Error('Revision authority unavailable');
        if (row.revision_status !== 'current') continue;
        if (row.direction !== 'consumption' || row.unit !== 'kWh' || row.status !== 'stored' || typeof row.quantity_kwh !== 'number' || !Number.isFinite(row.quantity_kwh) || row.quantity_kwh < 0) throw new Error('Unsupported metering quantity');
        const intervalFrom = instant(row.period_start), intervalTo = instant(row.period_end);
        if (intervalFrom.timestamp >= intervalTo.timestamp) throw new Error('Invalid metering range');
        if (segmented && (intervalFrom.timestamp < segment.from || intervalFrom.timestamp >= segment.to)) inconsistentSnapshot();
        if (!windows.some(w => w.point === row.metering_point_reference && intervalFrom.timestamp >= w.from.timestamp && intervalTo.timestamp <= w.to.timestamp)) continue;
        items.push({ reference: row.metering_value_reference, facility: selection.facility, series: row.metering_point_reference, from: intervalFrom.iso, to: intervalTo.iso, kwh: row.quantity_kwh });
      }
      if (!next) return { items, from, to, complete: true };
      if (cursors.has(next)) throw new Error('Meter cursor loop');
      cursors.add(next);
      cursor = next;
    }
    return { items, from, to, complete: false };
  }

  const results: Awaited<ReturnType<typeof readSegment>>[] = [];
  try {
    for (let offset = 0; offset < segments.length; offset += 2) {
      results.push(...await Promise.all(segments.slice(offset, offset + 2).map(readSegment)));
    }
    // The published supplement has cursors but no snapshot token. Only accept
    // provisional totals after two matching scans and a fresh delivery check.
    // A provider advertising a revision always uses the strict path above.
    if (recheck) {
      seen.clear();
      const first = results[0];
      const second = await readSegment(segments[0]);
      if (first.complete !== second.complete || first.items.length !== second.items.length ||
          first.items.some((a, i) => {
            const b = second.items[i];
            return a.reference !== b.reference || a.series !== b.series ||
              a.from !== b.from || a.to !== b.to || a.kwh !== b.kwh;
          })) inconsistentSnapshot();
      const current = await readSupply();
      if (current.deliveryRevision || current.facilityId !== facilityId ||
          current.windows.length !== windows.length || windows.some((w, i) => {
            const other = current.windows[i];
            return w.point !== other.point || w.from.timestamp !== other.from.timestamp || w.to.timestamp !== other.to.timestamp;
          })) inconsistentSnapshot();
    }
  } catch (error) {
    stop.abort();
    throw error;
  }
  return { deliveryWindows: providerWindows, items: results.flatMap(segment => segment.items),
    ...(recheck ? { consistency: 'rechecked' as const } : {}),
    complete: results.every(segment => segment.complete),
    ...(segmented ? { segments: results.map(({ from, to, complete }) => ({ from, to, complete })) } : {}) };
}

export function createOpsConsumptionHandler(authentication: ConsumptionAuthentication & { enabled?: () => boolean }) {
  return createConsumptionHandler({
    ...authentication,
    load: (binding, selection, requestSignal, options) => loadOpsConsumption(binding as OpsPortalIdentity, selection,
      (path, identity, signal) => opsCustomerFetch(path, identity, { signal }), requestSignal, options),
    mapFailure: error => {
      if (isOpsError(error)) {
        const binding = portalBindingProblem(error.code);
        if (binding) return { status: 409, ...binding };
        if (error.code === 'consumption_snapshot_unverified') return { status: 503, code: error.code,
          message: 'Kundsystemet kunde inte bekräfta samma mätunderlag för hela läsningen. Försök igen.' };
        if (error.status === 429) return { status: 429, code: 'consumption_rate_limited',
          message: 'Kundsystemet begränsar antalet förfrågningar.', headers: opsRetryAfterHeaders(error) };
        if (error.status === 403) return { status: 503, code: 'consumption_access_unverified',
          message: 'Åtkomsten till anläggningen kunde inte bekräftas.' };
        if (error.status >= 500) return { status: 503, code: 'consumption_temporarily_unavailable',
          message: 'Kundsystemet är tillfälligt otillgängligt.', headers: opsRetryAfterHeaders(error) };
      }
      if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return {
        status: 503, code: 'consumption_temporarily_unavailable', message: 'Kundsystemet svarade inte i tid.',
      };
      return null;
    },
  });
}
