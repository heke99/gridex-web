export const MAX_CONSUMPTION_ITEMS: number;
export const MAX_DAILY_CONSUMPTION_ITEMS: number;
export type ConsumptionSelection = {facility:string;from:string;to:string};
export type Consumption = ConsumptionSelection & {items:Array<{reference:string;from:string;to:string;kwh:number;series?:string}>;totalKwh:number;complete:boolean;consistency?:"rechecked"};
export function consumptionSelection(value:unknown):ConsumptionSelection;
export function projectConsumption(input:unknown,selection:ConsumptionSelection,options?:{daily?:boolean}):Consumption;
export type ConsumptionReadFailure = { status: number; code: string; message: string; headers?: Record<string,string> };
export type ConsumptionAuthentication = { authenticate:(token:string,signal:AbortSignal)=>Promise<unknown>; authenticateRequest?:never } |
  { authenticateRequest:(request:Request,signal:AbortSignal)=>Promise<unknown>; authenticate?:never };
export function createConsumptionHandler(deps:ConsumptionAuthentication & {enabled?:()=>boolean;load:(binding:unknown,selection:ConsumptionSelection,signal:AbortSignal,options:{daily:boolean})=>Promise<unknown>;mapFailure?:(error:unknown)=>ConsumptionReadFailure | null}):(request:Request)=>Promise<Response>;

export const DAILY_CONSUMPTION_MEDIA_TYPE: string;
export type DailyCoverage = {date:string;state:'full'|'partial'|'missing'|'outside_delivery';expectedMs:number;observedMs:number};
export type ConsumptionSegment = {from:string;to:string;complete:boolean};
export type DailyConsumption = Omit<Consumption, 'items'> & { days: Array<{ date: string; kwh: number; intervals: number }>; unallocatedKwh?: number; unallocatedIntervals?: number; coverage?: DailyCoverage[]; segments?: ConsumptionSegment[] };
export function summarizeDailyConsumption(consumption: Consumption, deliveryWindows?: Array<{facility:string;series?:string;from:string;to:string}>, segments?: ConsumptionSegment[]): DailyConsumption;
