import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,AppState,Pressable,Text,View} from 'react-native';
import type {MobileTheme} from '../../../packages/mobile-foundation/src/brand';
import {currentMarketPrice,nextMarketEntry,relativeMarketDate,marketPriceUrl,parseMarketDay,priceAreas,type MarketDay,type PriceArea} from './marketPriceData';
const ore=(value:number)=>`${(value*100).toLocaleString('sv-SE',{maximumFractionDigits:2})} öre/kWh`;
const marketTimeFormatter = new Intl.DateTimeFormat('sv-SE', {
 timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset',
});
const time = (value: string) => marketTimeFormatter.format(new Date(value));
const dayOptions = [[-1, 'Igår'], [0, 'Idag'], [1, 'Imorgon']] as const;
type CachedDay = { day: MarketDay; checkedAt: number; refreshAt: number };
const marketDays = new Map<string, CachedDay>();

export function MarketPrices({origin,theme:t,initialArea='SE3',onAreaChange}:{origin?:string;theme:MobileTheme;initialArea?:PriceArea;onAreaChange?:(area:PriceArea)=>void}){
 const [area, setArea] = useState<PriceArea>(initialArea);
 const [, setLoaded] = useState<CachedDay | null>(null);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const [refreshCount, setRefreshCount] = useState(0);
 const handledRefresh = useRef(0);
 const [now, setNow] = useState(() => Date.now());
 const [dayOffset, setDayOffset] = useState<-1 | 0 | 1>(0);
 const [showIntervals, setShowIntervals] = useState(false);
 const [active, setActive] = useState(AppState.currentState === 'active');
 const date = relativeMarketDate(dayOffset, new Date(now));
 const url = origin ? marketPriceUrl(origin, area, date, process.env.EXPO_PUBLIC_PRICES_PATH) : null;
 const cached = url ? marketDays.get(url) : undefined;
 const refreshAt = cached?.refreshAt;
 const quarter = Math.floor(now / 900_000);
 useEffect(() => {
  if (!active) return;
  const boundary = setTimeout(() => setNow(Date.now()), Math.max(0, (quarter + 1) * 900_000 - Date.now()));
  return () => clearTimeout(boundary);
 }, [active, quarter]);
 const retryWindow = refreshAt !== undefined && now >= refreshAt ? Math.floor(now / (5 * 60_000)) : 0;

 useEffect(() => {
  const sub = AppState.addEventListener('change', state => {
   if (state === 'active') setNow(Date.now());
   setActive(state === 'active');
  });
  return () => sub.remove();
 }, []);

 useEffect(() => {
  if (!active) return;
  const timer = setInterval(() => setNow(Date.now()), 60_000);
  return () => clearInterval(timer);
 }, [active]);

 useEffect(() => {
  let current = true;
  const controller = new AbortController();
  setError('');
  if (!url || !active) {
   setBusy(false);
   return () => controller.abort();
  }
  const manual = handledRefresh.current !== refreshCount;
  handledRefresh.current = refreshCount;
  const existing = marketDays.get(url);
  if (!manual && existing && Date.now() < existing.refreshAt) {
   setBusy(false);
   return () => controller.abort();
  }

  setBusy(true);
  const timer = setTimeout(() => controller.abort(), 15_000);
  void (async () => {
   try {
    const response = await fetch(url, {
     signal: controller.signal,
     redirect: 'error',
    });
    if (!response.ok) throw Error('Unavailable');
    const parsed = parseMarketDay(await response.json(), area, date);
    if (controller.signal.aborted) throw Error('Timed out');
    if (current) {
     const checkedAt = Date.now();
     const historical = date < relativeMarketDate(0, new Date(checkedAt));
     const ttl = historical && parsed.entries.length ? 3 * 60 * 60_000 : parsed.entries.length ? 15 * 60_000 : 5 * 60_000;
     const entry = { day: parsed, checkedAt, refreshAt: checkedAt + ttl };
     marketDays.delete(url);
     marketDays.set(url, entry);
     if (marketDays.size > 12) marketDays.delete(marketDays.keys().next().value!);
     setLoaded(entry);
    }
   } catch {
    if (current) setError('Elpriserna kunde inte hämtas. Försök igen.');
   } finally {
    clearTimeout(timer);
    if (current) setBusy(false);
   }
  })();
  return () => {
   current = false;
   controller.abort();
   clearTimeout(timer);
  };
 }, [url, area, active, refreshCount, retryWindow, date]);

 if (!origin) return <Text style={{color:t.muted}}>Pristjänsten är inte ansluten.</Text>;
 const shownDay = active ? cached?.day ?? null : null;
 const current=shownDay?currentMarketPrice(shownDay,now):null;
 const next = shownDay && dayOffset === 0 ? nextMarketEntry(shownDay,now) : null;
 const prices = shownDay?.entries.map(entry => entry.sekPerKwh) ?? [];
 const range = prices.length ? prices.reduce(
  ([low, high], price) => [Math.min(low, price), Math.max(high, price)],
  [prices[0], prices[0]],
 ) : null;
 return <View style={{gap:14,backgroundColor:t.surface,padding:20,borderRadius:20}}>
  <Text accessibilityRole="header" style={{color:t.text,fontSize:20}}>Spotpriser</Text>
  <View style={{flexDirection:'row',gap:12,flexWrap:'wrap'}}>{priceAreas.map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:value===area}} onPress={()=>{setShowIntervals(false);setArea(value);onAreaChange?.(value);}} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:value===area?t.accent:t.muted}}>{value}</Text></Pressable>)}</View>
  <View style={{flexDirection:'row',gap:16,flexWrap:'wrap'}}>
   {dayOptions.map(([offset,label])=><Pressable key={offset} accessibilityRole="button" accessibilityState={{selected:offset===dayOffset}} onPress={()=>{setShowIntervals(false);setDayOffset(offset);}} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:offset===dayOffset?t.accent:t.muted}}>{label}</Text></Pressable>)}
  </View>
  {busy&&<ActivityIndicator accessibilityLabel="Hämtar elpriser" color={t.accent}/>}
  {shownDay&&<>
   <Text style={{color:t.text}}>{shownDay.date} · {shownDay.area}</Text>
   {dayOffset===0&&<Text style={{color:t.text,fontSize:24}}>Just nu: {current===null?'Uppgift saknas':ore(current)}</Text>}
   {next&&<Text style={{color:t.text}}>Nästa publicerade intervall från {time(next.timeStart)}: {ore(next.sekPerKwh)}</Text>}
   <Text style={{color:t.text}}>{shownDay.complete ? 'Dygnsmedel' : 'Medelpris för publicerade intervall'}: {shownDay.average===null?'Uppgift saknas':ore(shownDay.average)}</Text>
   {!shownDay.complete && shownDay.entries.length > 0 && <Text style={{color:t.muted}}>Priserna täcker bara delar av dygnet.</Text>}
   {cached && <Text style={{color:t.muted}}>Senast hämtat {relativeMarketDate(0, new Date(cached.checkedAt))} {time(new Date(cached.checkedAt).toISOString())}</Text>}
   {range&&<Text style={{color:t.text}}>Lägsta: {ore(range[0])} · Högsta: {ore(range[1])}</Text>}
   <Text style={{color:t.muted}}>Källa: {shownDay.source}</Text><Text style={{color:t.muted}}>{shownDay.disclaimer}</Text>
   {shownDay.entries.length===0&&<Text style={{color:t.muted}}>Inga priser har publicerats för det valda dygnet.</Text>}
   {shownDay.entries.length>0&&<Pressable accessibilityRole="button" accessibilityState={{expanded:showIntervals}} onPress={()=>setShowIntervals(value=>!value)} style={{minHeight:48,justifyContent:'center'}}>
    <Text style={{color:t.accent}}>{showIntervals?'Dölj intervallpriser':`Visa alla ${shownDay.entries.length} intervallpriser`}</Text>
   </Pressable>}
   {showIntervals&&shownDay.entries.map(entry=><View key={entry.timeStart} style={{flexDirection:'row',justifyContent:'space-between',gap:10}}><Text style={{color:t.muted}}>{time(entry.timeStart)}–{time(entry.timeEnd)}</Text><Text style={{color:t.text}}>{ore(entry.sekPerKwh)}{Date.parse(entry.timeStart)<=now&&now<Date.parse(entry.timeEnd)?' · Pågår':''}</Text></View>)}
  </>}
  {error!==''&&<Text accessibilityRole="alert" style={{color:t.text}}>{error}</Text>}
  <Pressable accessibilityRole="button" disabled={busy} onPress={()=>{setNow(Date.now());setRefreshCount(value=>value+1);}} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:t.accent}}>Uppdatera elpriser</Text></Pressable>
 </View>;
}
