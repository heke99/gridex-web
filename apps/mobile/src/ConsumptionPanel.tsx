import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { MobileBrand } from '../../../packages/mobile-foundation/src/brand';
import { MAX_CONSUMPTION_ITEMS, MAX_DAILY_CONSUMPTION_ITEMS, consumptionSelection, summarizeDailyConsumption, type DailyConsumption, type Consumption, type ConsumptionSelection } from '../../../packages/customer-backend/consumption.mjs';
import type { ConsumptionPreference } from './useCustomerAccount';
import { ConsumptionReadError, parseCustomerRows, type CustomerRow } from './customerData';

type Read = (kind: 'sites' | 'consumption', query: Record<string, string>, signal: AbortSignal) => Promise<unknown>;
const stockholmDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit'});
const formatKwh = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const stockholmClock = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const localDate = (value: Date) => stockholmDate.format(value);
/** Calendar days in Stockholm, including 23/25-hour DST days. Wire instants stay UTC. */
export function consumptionPeriod(days: number, now = new Date()) {
  if (![7,30].includes(days)) throw new Error('Invalid period');
  const [year,month,day] = localDate(now).split('-').map(Number);
  const end = Date.UTC(year,month-1,day+1);
  const midnight = (utc: number) => {
    const parts = stockholmClock.formatToParts(new Date(utc));
    const n = (key: string) => Number(parts.find(p=>p.type===key)?.value);
    const offset = Date.UTC(n('year'),n('month')-1,n('day'),n('hour'),n('minute'),n('second'))-utc;
    return new Date(utc-offset).toISOString();
  };
  return {from:midnight(end-days*86400000),to:midnight(end)};
}
export function parseConsumption(body: unknown, expected: ConsumptionSelection): Consumption {
  const value = (body as {data?:{consumption?:Consumption}})?.data?.consumption;
  if (!value || value.facility !== expected.facility || value.from !== expected.from || value.to !== expected.to || typeof value.complete !== 'boolean' || !Array.isArray(value.items) || value.items.length > MAX_CONSUMPTION_ITEMS) throw new Error('Invalid consumption response');
  consumptionSelection(value && {facility:value.facility,from:value.from,to:value.to});
  const seen = new Set<string>(); const seriesEnds = new Map<string,number>(); let sum = 0;
  for (const row of value.items) {
    if (!row || typeof row !== 'object') throw new Error('Invalid consumption interval');
    const series = row.series ?? '';
    if (row.series !== undefined && (typeof row.series !== 'string' || !/^[A-Za-z0-9_-]{1,240}$/.test(row.series))) throw new Error('Invalid meter series');
    if (!row || typeof row.reference !== 'string' || !/^[A-Za-z0-9_-]{1,240}$/.test(row.reference) || seen.has(row.reference) || typeof row.kwh !== 'number' || !Number.isFinite(row.kwh) || row.kwh < 0 || typeof row.from !== 'string' || typeof row.to !== 'string' || !Number.isFinite(Date.parse(row.from)) || !Number.isFinite(Date.parse(row.to)) || Date.parse(row.from) < (seriesEnds.get(series) ?? Date.parse(expected.from)) || Date.parse(row.to) <= Date.parse(row.from) || Date.parse(row.to) > Date.parse(expected.to)) throw new Error('Invalid consumption interval');
    seen.add(row.reference); seriesEnds.set(series,Date.parse(row.to)); sum += row.kwh;
  }
  if (!Number.isFinite(sum) || !Number.isFinite(value.totalKwh) || Math.abs(sum - value.totalKwh) > 0.000001) throw new Error('Invalid consumption total');
  return { ...expected, items: value.items.map(r=>({reference:r.reference,from:r.from,to:r.to,kwh:r.kwh,...(r.series===undefined?{}:{series:r.series})})), totalKwh:sum, complete:value.complete,
    ...(value.consistency === 'rechecked' ? { consistency: 'rechecked' } : {}) };
}
export function parseDailyConsumption(body: unknown, expected: ConsumptionSelection): DailyConsumption {
  const value = (body as { data?: { consumption?: DailyConsumption } })?.data?.consumption;
  if (!value || typeof value !== 'object' || !('days' in value)) return summarizeDailyConsumption(parseConsumption(body, expected));
  if (value.facility !== expected.facility || value.from !== expected.from || value.to !== expected.to ||
      typeof value.complete !== 'boolean' || !Array.isArray(value.days) || value.days.length > 33) throw new Error('Invalid daily consumption');
  const first = localDate(new Date(expected.from));
  const last = localDate(new Date(Date.parse(expected.to) - 1));
  const validDate = (date: unknown): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date >= first && date <= last && new Date(Date.parse(date)).toJSON()?.slice(0, 10) === date;
  let previous = '';
  let total = 0;
  let intervals = 0;
  const days = value.days.map(day => {
    if (!day || !validDate(day.date) || day.date <= previous ||
        !Number.isFinite(day.kwh) || day.kwh < 0 || !Number.isSafeInteger(day.intervals) || day.intervals <= 0) {
      throw new Error('Invalid consumption day');
    }
    previous = day.date;
    total += day.kwh;
    intervals += day.intervals;
    return { date: day.date, kwh: day.kwh, intervals: day.intervals };
  });
  const unallocatedKwh = value.unallocatedKwh ?? 0;
  const unallocatedIntervals = value.unallocatedIntervals ?? 0;
  if (!Number.isFinite(unallocatedKwh) || unallocatedKwh < 0 || !Number.isSafeInteger(unallocatedIntervals) ||
      unallocatedIntervals < 0 || intervals + unallocatedIntervals > MAX_DAILY_CONSUMPTION_ITEMS || (!unallocatedIntervals && unallocatedKwh !== 0)) {
    throw new Error('Invalid unallocated consumption');
  }
  total += unallocatedKwh;
  if (!Number.isFinite(total) || !Number.isFinite(value.totalKwh) ||
      Math.abs(total - value.totalKwh) > Math.max(0.000001, total * 1e-12)) {
    throw new Error('Invalid daily consumption total');
  }
  const coverage = value.coverage;
  if (coverage !== undefined) {
    previous = '';
    if (!Array.isArray(coverage) || coverage.length > 33 || coverage.some(day => {
      if (!day || !validDate(day.date) || day.date <= previous ||
          !['full', 'partial', 'missing', 'outside_delivery'].includes(day.state) ||
          !Number.isSafeInteger(day.expectedMs) || !Number.isSafeInteger(day.observedMs) ||
          day.expectedMs < 0 || day.observedMs < 0 || day.observedMs > day.expectedMs ||
          (day.state === 'outside_delivery') !== (day.expectedMs === 0) ||
          (day.state === 'full' && day.observedMs !== day.expectedMs) ||
          (day.state === 'missing' && day.observedMs > 0)) return true;
      previous = day.date;
      return false;
    })) throw new Error('Invalid consumption coverage');
  }
  const segments = value.segments;
  if (segments !== undefined) {
    let from = expected.from;
    if (!Array.isArray(segments) || segments.length < 2 || segments.length > 6 || segments.some(segment => {
      if (!segment || segment.from !== from || typeof segment.complete !== 'boolean') return true;
      consumptionSelection({ facility: expected.facility, from, to: segment.to });
      from = segment.to;
      return false;
    }) || from !== expected.to || value.complete !== segments.every(segment => segment.complete)) throw new Error('Invalid consumption segments');
  }
  return { ...expected, days, totalKwh: total, complete: value.complete,
    ...(value.consistency === 'rechecked' ? { consistency: 'rechecked' } : {}),
    ...(unallocatedIntervals ? { unallocatedKwh, unallocatedIntervals } : {}), ...(coverage ? { coverage } : {}), ...(segments ? { segments } : {}) };
}
export function ConsumptionPanel({ theme:t, read, initialPreference, onPreferenceChange }: {
  theme: MobileBrand['theme'];
  read: Read;
  initialPreference?: ConsumptionPreference;
  onPreferenceChange?: (selection: ConsumptionPreference) => void;
}) {
  const [sites, setSites] = useState<CustomerRow[] | null>(null);
  const [preferredFacility, setPreferredFacility] = useState(initialPreference?.facility ?? '');
  const [days, setDays] = useState(initialPreference?.days ?? 7);
  const [siteRefresh, setSiteRefresh] = useState(0);
  const [siteError, setSiteError] = useState('');
  const [data, setData] = useState<DailyConsumption | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const waitUntil = useRef(0);
  const [waitingUntil, setWaitingUntil] = useState(0);
  const facility = sites?.find(row => row.reference === preferredFacility)?.reference ?? sites?.[0]?.reference ?? '';

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    async function readSites() {
      const available = new Map<string, CustomerRow>();
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const body = await read('sites', cursor ? { cursor } : {}, controller.signal);
        if (!current) return;
        if (controller.signal.aborted) throw new Error('Site lookup expired');
        for (const row of parseCustomerRows('sites', body)) available.set(row.reference, row);
        const page = (body as { page?: { hasMore?: boolean; nextCursor?: unknown } })?.page;
        if (!page?.hasMore) break;
        const next = page.nextCursor;
        if (typeof next !== 'string' || !next.trim() || next.length > 2048 || seen.has(next) || seen.size >= 19) {
          throw new Error('Incomplete site list');
        }
        seen.add(next);
        cursor = next;
      } while (cursor);
      setSites([...available.values()]);
    }
    void readSites().catch(reason => {
      if (!current) return;
      if (reason instanceof ConsumptionReadError && reason.kind === 'binding_unverified') setSites([]);
      else setSiteError('Anläggningarna kunde inte hämtas. Försök igen.');
    }).finally(() => clearTimeout(timeout));
    return () => { current = false; controller.abort(); clearTimeout(timeout); };
  }, [read, siteRefresh]);

  useEffect(() => {
    if (!waitingUntil) return;
    let timer: ReturnType<typeof setTimeout>;
    function releaseWait() {
      const remaining = waitingUntil - Date.now();
      if (remaining > 0) timer = setTimeout(releaseWait, Math.min(remaining, 2_147_483_647));
      else { waitUntil.current = 0; setWaitingUntil(0); }
    }
    releaseWait();
    return () => clearTimeout(timer);
  }, [waitingUntil]);

  useEffect(() => {
    if (!facility || waitUntil.current > Date.now()) return;
    const controller = new AbortController();
    let current = true;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const selection = { facility, ...consumptionPeriod(days) };
    void (async () => {
      await Promise.resolve();
      if (!current) return;
      setReading(true);
      setData(null);
      setError('');
      const result = parseDailyConsumption(await read('consumption', selection, controller.signal), selection);
      if (controller.signal.aborted) throw new Error('Consumption lookup expired');
      if (current) setData(result);
    })().catch(reason => {
      if (!current) return;
      if (reason instanceof ConsumptionReadError) {
        if (reason.retryAt !== null) {
          waitUntil.current = reason.retryAt;
          setWaitingUntil(reason.retryAt);
        }
        const message = {
          rate_limited: 'Kundsystemet begränsar antalet förfrågningar.',
          temporarily_unavailable: 'Kundsystemet kan inte hämta förbrukningen just nu.',
          access_unverified: 'Åtkomsten till den valda anläggningen kunde inte bekräftas.',
          snapshot_unverified: 'Kundsystemet kunde inte bekräfta samma mätunderlag för hela läsningen. Försök igen.',
          binding_unverified: '',
        };
        setError(message[reason.kind]);
        return;
      }
      setError('Förbrukningen kan inte visas just nu. Leveransperioden måste kunna verifieras. Kontrollera vald anläggning eller försök igen.');
    }).finally(() => { clearTimeout(timeout); if (current) setReading(false); });
    return () => { current = false; controller.abort(); clearTimeout(timeout); };
  }, [read, facility, days, siteRefresh]);

  const busy = (sites === null && !siteError) || reading;
  const waiting = waitingUntil !== 0;
  const daily = data?.days ?? [];
  const coverageByDate = new Map(data?.coverage?.map(day => [day.date, day]));
  const datesWithValues = new Set(daily.map(day => day.date));
  const max = Math.max(1, ...daily.map(day => day.kwh));
  const button={minHeight:48,padding:12,borderWidth:1,borderColor:t.muted,borderRadius:10};
  return <View style={{gap:12}}>
    <Text accessibilityRole="header" style={{color:t.text,fontSize:22}}>Din förbrukning</Text>
    <Text style={{color:t.muted}}>Välj anläggning och period. Period och startdygn visas i svensk tid. Saknade mätvärden räknas inte som noll.</Text>
    {sites?.map(site=><Pressable key={site.reference} accessibilityRole="button" accessibilityState={{selected:facility===site.reference}} onPress={()=>{if (site.reference !== facility) { setData(null); setPreferredFacility(site.reference); onPreferenceChange?.({ facility: site.reference, days }); }}} style={[button,{borderColor:facility===site.reference?t.accent:t.muted}]}><Text style={{color:t.text}}>{site.address??site.facilityId??site.reference}</Text></Pressable>)}
    <View style={{flexDirection:'row',gap:8}}>{[7,30].map(n=><Pressable key={n} accessibilityRole="button" accessibilityState={{selected:days===n}} onPress={()=>{if (n !== days) { setData(null); setDays(n); onPreferenceChange?.({ facility, days: n }); }}} style={[button,{borderColor:days===n?t.accent:t.muted}]}><Text style={{color:t.text}}>{n} dagar</Text></Pressable>)}</View>
    {busy&&<ActivityIndicator accessibilityLabel="Hämtar förbrukning" color={t.accent}/>}
    {!busy&&!siteError&&!error&&!sites?.length&&<Text style={{color:t.muted}}>Du har inga hämtade anläggningar.</Text>}
    {(siteError || error) && <Text accessibilityRole="alert" style={{color:t.text}}>{siteError || error}</Text>}
    {waiting && <Text style={{color:t.muted}}>Försök igen efter {new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short',
    }).format(new Date(waitingUntil))}.</Text>}
    {data&&<>
      <Text style={{color:t.text}}>{daily.length || data.unallocatedIntervals
        ? `${data.totalKwh.toLocaleString('sv-SE',{maximumFractionDigits:2})} kWh i hämtade mätvärden`
        : 'Mätvärden saknas'}</Text>
      <Text style={{color:t.muted}}>{localDate(new Date(data.from))} – {localDate(new Date(data.to))} (slutgränsen ingår inte). {data.complete?'Alla tillgängliga sidor har hämtats.':'Fler sidor kan finnas.'}</Text>
      <Text style={{color:t.muted}}>Dagar med hämtade mätvärden: {daily.length} av {days}.</Text>
      {data.consistency === 'rechecked' && <Text style={{color:t.muted}}>Preliminära värden. Två läsningar gav samma resultat, men mätvärdena kan korrigeras.</Text>}
      {data.segments && !data.complete && <Text style={{color:t.muted}}>Färdiga delperioder: {data.segments.filter(segment => segment.complete).length} av {data.segments.length}.</Text>}
      {Boolean(data.unallocatedIntervals) && <Text style={{color:t.muted}}>Vissa intervall passerar midnatt. {data.unallocatedKwh?.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kWh ingår i periodens summa och visas utan fördelning per dygn.</Text>}
      {daily.map(({date,kwh})=>{
        const coverage = coverageByDate.get(date);
        const label = coverage?.state === 'full' ? 'Full täckning' : coverage?.state === 'partial'
          ? `Delvis täckt (${Math.floor(100 * coverage.observedMs / coverage.expectedMs)} %)` : null;
        return <View key={date} accessible accessibilityLabel={[`${date}: ${formatKwh(kwh)} kilowattimmar`, label].filter(Boolean).join('. ')} style={{gap:4}}>
          <Text style={{color:t.text}}>{date}: {formatKwh(kwh)} kWh</Text>
          {label && <Text style={{color:t.muted}}>{label}</Text>}
          <View style={{height:12,width:`${100*kwh/max}%`,backgroundColor:t.accent,borderRadius:4}}/>
        </View>;
      })}
      {data.coverage?.filter(day => !datesWithValues.has(day.date)).map(day =>
        <Text key={day.date} style={{color:t.muted}}>{day.date}: {day.state === 'outside_delivery' ? 'Utanför leveransperioden' :
          day.state === 'missing' ? 'Mätvärden saknas' : 'Dygnet är ofullständigt'}</Text>)}
    </>}
    <Pressable accessibilityRole="button" disabled={busy || waiting} accessibilityState={{disabled:busy || waiting}} onPress={()=>{setData(null);setSites(null);setReading(false);setSiteError('');setError('');setSiteRefresh(v=>v+1);}} style={button}><Text style={{color:t.accent}}>Hämta förbrukning igen</Text></Pressable>
  </View>;
}
