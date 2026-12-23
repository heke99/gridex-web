// The server may cap a single response, so never infer missing permissions from a partial list.
type RecordPage<T> = PromiseLike<{data:T[]|null;error:{message:string}|null;count:number|null}>
export async function collect<T>(read:(from:number,to:number)=>RecordPage<T>) {
  const rows:T[] = []
  do {
    const {data,error,count} = await read(rows.length,rows.length + 499)
    if (error || !data) throw new Error('Uppgifterna kunde inte läsas.')
    rows.push(...data)
    if (!data.length || (typeof count==='number' && rows.length>=count)) return rows
  } while (true)
}

export type CatalogItem = {id:string;name:string;description:string|null}
export const panel='min-w-0 rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6'
export const field='mt-1 block w-full min-w-0 min-h-11 rounded-xl border border-white/20 bg-black px-3 py-2 text-white'
