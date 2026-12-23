export const MAX_CONSUMPTION_ITEMS = 6400;
export const MAX_DAILY_CONSUMPTION_ITEMS = 12800;
const reference = /^[A-Za-z0-9_-]{1,240}$/;
const series = v => v === undefined || typeof v === 'string' && reference.test(v);
function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return NaN;
  const date = new Date(value);
  const timestamp = date.getTime();
  return Number.isFinite(timestamp) && date.toISOString() === value ? timestamp : NaN;
}

function selectionBounds(value) {
  if (!value || Object.keys(value).some(key => !['facility', 'from', 'to'].includes(key)) ||
      typeof value.facility !== 'string' || !reference.test(value.facility)) throw new Error('Invalid consumption selection');
  const from = instant(value.from), to = instant(value.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || !value.from.endsWith('.000Z') || !value.to.endsWith('.000Z')) {
    throw new Error('Invalid consumption selection');
  }
  const duration = to - from;
  if (duration <= 0 || duration > 32 * 86400000) throw new Error('Invalid consumption period');
  return { from, to };
}

export function consumptionSelection(value) {
  selectionBounds(value);
  return { facility: value.facility, from: value.from, to: value.to };
}

/** Trusted provider must supply authoritative customer delivery windows for this facility.
 * Ownership or meter installation dates are NOT substitutes for delivery authorization. */
export function projectConsumption(input, selection, { daily = false } = {}) {
  const bounds = selectionBounds(selection);
  const { facility } = selection;
  if (!input || !Array.isArray(input.deliveryWindows) || !input.deliveryWindows.length ||
      !Array.isArray(input.items) || input.items.length > (daily ? MAX_DAILY_CONSUMPTION_ITEMS : MAX_CONSUMPTION_ITEMS) || typeof input.complete !== 'boolean') {
    throw new Error('Verified delivery windows required');
  }
  const windows = input.deliveryWindows.map(window => {
    const from = instant(window.from), to = instant(window.to);
    if (!series(window.series) || window.facility !== facility || !(from < to)) throw new Error('Invalid delivery window');
    return { from, to, series: window.series };
  });
  const seen = new Set();
  const selected = [];
  for (const row of input.items) {
    if (!row || !series(row.series) || typeof row.reference !== 'string' || !reference.test(row.reference) ||
        row.facility !== facility || typeof row.kwh !== 'number' || !Number.isFinite(row.kwh) || row.kwh < 0 || seen.has(row.reference)) {
      throw new Error('Invalid consumption row');
    }
    const from = instant(row.from), to = instant(row.to);
    if (!(from < to)) throw new Error('Invalid consumption row');
    seen.add(row.reference);
    if (from < bounds.from || to > bounds.to || !windows.some(window =>
      window.series === row.series && from >= window.from && to <= window.to)) continue;
    selected.push({ row, from, to });
  }
  selected.sort((a, b) => a.from - b.from);

  // Overlapping revisions cannot be summed safely.
  const seriesEnds = new Map();
  let totalKwh = 0;
  const items = selected.map(({ row, from, to }) => {
    const key = row.series ?? '';
    if (from < (seriesEnds.get(key) ?? -Infinity)) throw new Error('Overlapping consumption intervals');
    seriesEnds.set(key, to);
    totalKwh += row.kwh;
    return { reference: row.reference, from: row.from, to: row.to, kwh: row.kwh, ...(row.series === undefined ? {} : { series: row.series }) };
  });
  if (!Number.isFinite(totalKwh)) throw new Error('Invalid total');
  return { facility, from: selection.from, to: selection.to, items, totalKwh, complete: input.complete,
    ...(input.consistency === 'rechecked' ? { consistency: 'rechecked' } : {}) };
}
export const DAILY_CONSUMPTION_MEDIA_TYPE = 'application/vnd.gridex.consumption-daily+json';

const stockholmDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
});
const stockholmOffset = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' });
const DAY = 86_400_000;

function localMidnight(date) {
  const nominalMidnight = Date.parse(`${date}T00:00:00Z`);
  const offset = stockholmOffset.formatToParts(new Date(nominalMidnight)).find(part => part.type === 'timeZoneName')?.value ?? '';
  const hours = /[+−-](\d\d):(\d\d)$/.exec(offset);
  if (!hours) throw new Error('Swedish day boundary unavailable');
  const minutes = (Number(hours[1]) * 60 + Number(hours[2])) * (hours[0][0] === '+' ? 1 : -1);
  return nominalMidnight - minutes * 60_000;
}

function coveredTime(ranges) {
  let length = 0;
  let previousEnd = -Infinity;
  for (const [from, to] of ranges.sort((left, right) => left[0] - right[0])) {
    length += Math.max(0, to - Math.max(previousEnd, from));
    previousEnd = Math.max(previousEnd, to);
  }
  return length;
}

function deliveryCoverage(period, observed, crossing, windows, segments) {
  const seriesWindows = new Map();
  for (const window of windows) {
    const group = seriesWindows.get(window.series ?? '') ?? [];
    group.push([Date.parse(window.from), Date.parse(window.to)]);
    seriesWindows.set(window.series ?? '', group);
  }
  const periodFrom = Date.parse(period.from), periodTo = Date.parse(period.to);
  const ranges = segments?.map(segment => ({ from: Date.parse(segment.from), to: Date.parse(segment.to), complete: segment.complete }));
  const days = [];
  let date = stockholmDate.format(new Date(periodFrom));
  for (let midnight = localMidnight(date); midnight < periodTo;) {
    const nextDate = new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
    const nextMidnight = localMidnight(nextDate);
    const from = Math.max(midnight, periodFrom), to = Math.min(nextMidnight, periodTo);
    const complete = ranges ? ranges.every(range => range.complete || range.from >= to || range.to <= from) : period.complete;
    let expectedMs = 0;
    const observedMs = observed.get(date) ?? 0;
    const unallocated = crossing.some(([start, end]) => start < to && end > from);
    for (const group of seriesWindows.values()) {
      const eligible = group.filter(([start, end]) => start < to && end > from)
        .map(([start, end]) => [Math.max(start, from), Math.min(end, to)]);
      expectedMs += coveredTime(eligible);
    }
    const state = expectedMs === 0 ? 'outside_delivery' :
      observedMs === expectedMs && complete && !unallocated ? 'full' :
      observedMs > 0 || unallocated || !complete ? 'partial' : 'missing';
    days.push({ date, state, expectedMs, observedMs });
    date = nextDate;
    midnight = nextMidnight;
  }
  return days;
}

export function summarizeDailyConsumption({ items, ...period }, deliveryWindows, segments) {
  const days = new Map();
  const observed = new Map(), crossing = [];
  const start = Date.parse(period.from), end = Date.parse(period.to);
  let unallocatedKwh = 0;
  let unallocatedIntervals = 0;
  for (const row of items) {
    const from = Date.parse(row.from), to = Date.parse(row.to);
    const date = stockholmDate.format(from);
    const crossesMidnight = date !== stockholmDate.format(to - 1);
    // Reuse the local day instead of parsing each interval again for every day.
    if (deliveryWindows) {
      if (crossesMidnight || from < start || to > end) crossing.push([from, to]);
      else observed.set(date, (observed.get(date) ?? 0) + to - from);
    }
    if (crossesMidnight) {
      unallocatedKwh += row.kwh;
      unallocatedIntervals++;
      continue;
    }
    const day = days.get(date) ?? { date, kwh: 0, intervals: 0 };
    day.kwh += row.kwh;
    day.intervals++;
    days.set(date, day);
  }
  return { ...period, days: [...days.values()], ...(unallocatedIntervals ? { unallocatedKwh, unallocatedIntervals } : {}),
    ...(deliveryWindows ? { coverage: deliveryCoverage(period, observed, crossing, deliveryWindows, segments) } : {}), ...(segments ? { segments } : {}) };
}

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export function createConsumptionHandler({enabled=()=>true,authenticate,authenticateRequest,load,mapFailure}) {
 const reply=(status,body)=>Response.json(body,{status,headers});
 return async request=>{
  const cancelled = () => new Response(null, { status: 499, headers });
  if(request.signal.aborted)return cancelled();
  if(!enabled())return reply(404,{error:'Not found'});
  if(request.method!=='GET')return reply(405,{error:'Method not allowed'});
  const query=new URL(request.url).searchParams;let selection;
  try{if([...query.keys()].some(k=>!['facility','from','to'].includes(k))||['facility','from','to'].some(k=>query.getAll(k).length!==1))throw new Error();selection=consumptionSelection(Object.fromEntries(query));}catch{return reply(400,{error:'Invalid period or facility'});}
  const token=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/.exec(request.headers.get('authorization')??'')?.[1];
  if(!authenticateRequest&&!token)return reply(401,{error:'Authentication required'});
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
  try {
   const binding = authenticateRequest ? await authenticateRequest(request, signal) : await authenticate(token, signal);
   signal.throwIfAborted();
   if (!binding) return reply(401, { error: 'Authentication required' });
   const daily = request.headers.get('accept') === DAILY_CONSUMPTION_MEDIA_TYPE;
   const provider = await load(binding, selection, signal, { daily });
   signal.throwIfAborted();
   const consumption = projectConsumption(provider, selection, { daily });
   return Response.json({ data: { consumption: daily ? summarizeDailyConsumption(consumption, provider.deliveryWindows, provider.segments) : consumption } }, {
    headers: daily ? { ...headers, 'Content-Type': DAILY_CONSUMPTION_MEDIA_TYPE, Vary: 'Accept' } : { ...headers, Vary: 'Accept' },
   });
  } catch (error) {
   if (request.signal.aborted) return cancelled();
   const failure = mapFailure?.(error);
   if (failure) return Response.json({ error: failure.message, code: failure.code }, {
    status: failure.status, headers: { ...headers, ...failure.headers },
   });
   return reply(503, { error: 'Förbrukningen kan inte visas innan leveransperioden har verifierats.' });
  }
 };
}
