import { supabaseService } from '@/lib/supabase/service'
import { brandColumns, companyHost, publicBrand, type BrandRow } from '@/lib/admin/whiteLabel'

export const dynamic='force-dynamic'

export async function GET(req:Request) {
  const values=new URL(req.url).searchParams.getAll('host')
  const host=values.length===1 ? companyHost(values[0]) : null
  const headers=new Headers({'Cache-Control':'private, no-store',Vary:'Origin','X-Content-Type-Options':'nosniff'})
  const origin=req.headers.get('origin')
  const missing=()=>new Response(null,{status:404,headers})
  const unavailable=()=>new Response(null,{status:503,headers})
  if(!host || values[0]!==host || (origin && origin!=='https://'+host)) return missing()
  try {
    const {data,error}=await supabaseService.from('gridex_charging_brands').select(brandColumns)
      .eq('published',true).eq('host',host).maybeSingle<BrandRow>()
    if(error) return unavailable()
    const brand=data && publicBrand(data,host)
    if(!brand?.accountId) return missing()
    headers.set('Access-Control-Allow-Origin','https://'+host)
    return Response.json(brand,{headers})
  } catch { return unavailable() }
}
