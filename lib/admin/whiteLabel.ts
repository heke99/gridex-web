export type CompanyBrand = {
  host: string
  name: string
  logoUrl: string
  accent: string
  supportUrl: string
  privacyUrl: string
  accountId: string | null
}
export type BrandRow = {
  id:string
  name:string
  host:string
  logo_url:string
  support_url:string
  privacy_url:string
  accent:string
  account_id:string|null
  published:boolean
  version:number
}
export const brandColumns = 'id,name,host,logo_url,support_url,privacy_url,accent,account_id,published,version'
export const isAccountId = (id: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
export function companyHost(host:string) {
  const name = host.trim().toLowerCase()
  if (name.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name)) return null
  return /(^|\.)(gridex\.se|flexexa\.com|localhost|local|internal|vercel\.app|supabase\.co)$/.test(name) ? null : name
}
function companyUrl(raw:string) {
  if (!raw || raw.length>2048 || /[\s<>"'\\]/.test(raw)) return false
  try {
    const url=new URL(raw)
    return url.protocol==='https:' && !url.username && !url.password && !url.port && !!companyHost(url.hostname)
  } catch { return false }
}

export function asBrand(input:CompanyBrand):CompanyBrand|null {
  const host=companyHost(input.host)
  const name=input.name.trim()
  if (!host || name.length<2 || name.length>120 || /gridex|flexexa|[<>]/i.test(name)
    || !/^#[a-fA-F0-9]{6}$/.test(input.accent) || ![input.logoUrl,input.privacyUrl,input.supportUrl].every(companyUrl)
    || (input.accountId!==null && !isAccountId(input.accountId))) return null
  return {host,name,logoUrl:input.logoUrl,accent:input.accent,supportUrl:input.supportUrl,privacyUrl:input.privacyUrl,
    accountId:input.accountId?.toLowerCase()??null}
}
export function publicBrand(row:BrandRow,host:string) {
  if(!row.published || row.host!==host || !row.account_id) return null
  return asBrand({host:row.host,name:row.name,logoUrl:row.logo_url,supportUrl:row.support_url,
    privacyUrl:row.privacy_url,accent:row.accent,accountId:row.account_id})
}
